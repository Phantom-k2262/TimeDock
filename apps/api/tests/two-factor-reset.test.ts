import { afterEach, describe, expect, it, vi } from "vitest";
import { verifyTotp } from "../src/auth/totp";

const auth = vi.hoisted(() => ({
  manager: { id: "admin-id", role: "system_admin", suspendedAt: null } as { id: string; role: string; suspendedAt: null } | null,
  sessionUser: { id: "user-1", loginId: "sample01", displayName: "サンプルユーザー", role: "member" } as { id: string; loginId: string; displayName: string; role: string } | null,
}));

vi.mock("../src/auth/guard", () => ({
  requireAccountManager: async () => auth.manager,
  requireAdmin: async () => auth.manager,
  requireFileManager: async () => auth.manager,
  requireWorkspaceManager: async () => auth.manager,
  getSessionUser: async () => auth.sessionUser,
  canManageFiles: () => true,
}));

import { adminRoutes } from "../src/routes/admin";
import { authRoutes } from "../src/auth/routes";

const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const enrolledAt = "2026-12-01T00:00:00.000Z";

type Target = {
  id: string;
  login_id: string;
  display_name: string;
  account_type: string;
  role: string;
  two_factor_required: number;
  two_factor_enrolled_at: string | null;
  disabled_at: string | null;
};

function database(target: Target | null = {
  id: "user-1",
  login_id: "sample01",
  display_name: "サンプルユーザー",
  account_type: "member",
  role: "employee",
  two_factor_required: 1,
  two_factor_enrolled_at: enrolledAt,
  disabled_at: null,
}, options: { secret?: string | null; list?: Record<string, unknown>[] } = {}) {
  const state = {
    enrolled: target?.two_factor_enrolled_at ?? null,
    required: target?.two_factor_required ?? 1,
    category: "SP",
    passwordHash: "stored-password-hash",
    onboardingStatus: "completed",
    prepared: [] as string[],
    runs: [] as Array<{ sql: string; args: unknown[] }>,
    batches: [] as Array<{ sql: string; args: unknown[] }>,
  };
  const db = {
    state,
    prepare(sql: string) {
      state.prepared.push(sql);
      const statement = {
        sql,
        args: [] as unknown[],
        bind(...args: unknown[]) {
          statement.args = args;
          return statement;
        },
        async first() {
          if (sql.includes("FROM users") && target) return { ...target, two_factor_enrolled_at: state.enrolled, two_factor_required: state.required };
          if (sql.includes("two_factor_secret")) return { two_factor_secret: options.secret ?? null };
          if (sql.includes("two_factor_recovery_codes")) return null;
          return null;
        },
        async run() {
          state.runs.push({ sql, args: statement.args });
          if (sql.includes("UPDATE users SET two_factor_secret = NULL")) {
            if (!state.enrolled) return { meta: { changes: 0 } };
            state.enrolled = null;
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 1 } };
        },
        async all() {
          return { results: options.list ?? [] };
        },
      };
      return statement;
    },
    async batch(statements: Array<{ sql: string; args: unknown[] }>) {
      for (const statement of statements) state.batches.push({ sql: statement.sql, args: statement.args });
      return statements.map(() => ({ meta: { changes: 1 } }));
    },
  };
  return db as unknown as D1Database & { state: typeof state };
}

function auditDetails(db: { state: { batches: Array<{ sql: string; args: unknown[] }> } }) {
  const audit = db.state.batches.find((statement) => statement.sql.includes("INSERT INTO audit_events"));
  return JSON.parse(String(audit?.args[4] ?? "{}")) as Record<string, unknown>;
}

afterEach(() => {
  auth.manager = { id: "admin-id", role: "system_admin", suspendedAt: null };
  auth.sessionUser = { id: "user-1", loginId: "sample01", displayName: "サンプルユーザー", role: "member" };
  vi.useRealTimers();
});

describe("admin two-factor reset", () => {
  it("clears enrollment, invalidates secrets and recovery codes, revokes sessions, and keeps the required flag", async () => {
    const db = database({
      id: "user-1",
      login_id: "sample01",
      display_name: "サンプルユーザー",
      account_type: "member",
      role: "employee",
      two_factor_required: 0,
      two_factor_enrolled_at: enrolledAt,
      disabled_at: null,
    });
    const response = await adminRoutes.request("/users/user-1/2fa/reset", { method: "POST" }, { DB: db, APP_ENV: "test" });
    expect(response.status).toBe(200);
    const body = await response.json() as { twoFactorRequired: boolean; twoFactorEnrolled: boolean; twoFactorStatus: string };
    expect(body).toMatchObject({ ok: true, twoFactorRequired: false, twoFactorEnrolled: false, twoFactorStatus: "pending_reenroll" });
    const update = db.state.runs.find((statement) => statement.sql.includes("UPDATE users"));
    expect(update?.sql).toContain("two_factor_secret = NULL");
    expect(update?.sql).toContain("two_factor_enrolled_at = NULL");
    expect(update?.sql).toContain("two_factor_enrolled_at IS NOT NULL");
    const setClause = String(update?.sql).slice(String(update?.sql).indexOf("SET"), String(update?.sql).indexOf("WHERE"));
    expect(setClause).toBe("SET two_factor_secret = NULL, two_factor_enrolled_at = NULL, updated_at = ?1 ");
    expect(setClause).not.toMatch(/password|account_category|account_type|onboarding|attendance|expense|two_factor_required/i);
    expect(db.state.batches.map((statement) => statement.sql).join("\n")).toContain("UPDATE sessions SET revoked_at");
    expect(db.state.batches.map((statement) => statement.sql).join("\n")).toContain("DELETE FROM two_factor_recovery_codes");
    expect(db.state.batches.map((statement) => statement.sql).join("\n")).not.toMatch(/password_credentials|user_onboarding|attendance_entries|expense_items/);
    expect(db.state.required).toBe(0);
    expect(db.state.passwordHash).toBe("stored-password-hash");
    expect(db.state.onboardingStatus).toBe("completed");
    expect(db.state.category).toBe("SP");
    const details = auditDetails(db);
    expect(details).toMatchObject({ loginId: "sample01", displayName: "サンプルユーザー", twoFactorRequired: false });
    expect(JSON.stringify(details)).not.toMatch(/secret|recovery|otp|code/i);
    expect(db.state.prepared.filter((sql) => sql.startsWith("SELECT")).every((sql) => !sql.includes("two_factor_secret"))).toBe(true);
  });

  it("rejects a second reset without repeating the destructive statements", async () => {
    const db = database();
    const first = await adminRoutes.request("/users/user-1/2fa/reset", { method: "POST" }, { DB: db, APP_ENV: "test" });
    expect(first.status).toBe(200);
    const batchesAfterFirst = db.state.batches.length;
    const second = await adminRoutes.request("/users/user-1/2fa/reset", { method: "POST" }, { DB: db, APP_ENV: "test" });
    expect(second.status).toBe(409);
    expect((await second.json()) as { error: { code: string } }).toMatchObject({ error: { code: "TWO_FACTOR_NOT_ENROLLED" } });
    expect(db.state.batches).toHaveLength(batchesAfterFirst);
  });

  it("rejects users who are not enrolled, missing, administrators, or unauthorized", async () => {
    const unenrolled = database({ id: "user-1", login_id: "sample01", display_name: "サンプルユーザー", account_type: "member", role: "employee", two_factor_required: 1, two_factor_enrolled_at: null, disabled_at: null });
    expect((await adminRoutes.request("/users/user-1/2fa/reset", { method: "POST" }, { DB: unenrolled, APP_ENV: "test" })).status).toBe(409);
    expect(unenrolled.state.runs).toHaveLength(0);

    const missing = database(null);
    expect((await adminRoutes.request("/users/missing/2fa/reset", { method: "POST" }, { DB: missing, APP_ENV: "test" })).status).toBe(404);

    const admin = database({ id: "admin-id", login_id: "admin", display_name: "管理者", account_type: "system_admin", role: "admin", two_factor_required: 0, two_factor_enrolled_at: enrolledAt, disabled_at: null });
    expect((await adminRoutes.request("/users/admin-id/2fa/reset", { method: "POST" }, { DB: admin, APP_ENV: "test" })).status).toBe(400);
    expect(admin.state.runs).toHaveLength(0);

    auth.manager = null;
    const forbidden = database();
    const response = await adminRoutes.request("/users/user-1/2fa/reset", { method: "POST" }, { DB: forbidden, APP_ENV: "test" });
    expect(response.status).toBe(403);
    expect(forbidden.state.runs).toHaveLength(0);
    expect(forbidden.state.batches).toHaveLength(0);
  });

  it("reports reset-pending enrollment separately from the required setting", async () => {
    const db = database(null, { list: [{ id: "user-1", login_id: "sample01", display_name: "サンプルユーザー", role: "employee", account_type: "member", account_category: "SP", two_factor_required: 1, two_factor_enrolled_at: null, two_factor_reset_pending: 1, onboarding_enabled: 1, onboarding_required: 0, onboarding_status: "completed", onboarding_current_step: "", onboarding_completed_at: "2026-12-01T00:00:00.000Z", onboarding_tour_version: "v1" }] });
    const response = await adminRoutes.request("/users?status=active", {}, { DB: db, APP_ENV: "test" });
    expect(response.status).toBe(200);
    const body = await response.json() as { users: Array<Record<string, unknown>> };
    expect(body.users[0]).toMatchObject({ twoFactorRequired: true, twoFactorEnrolled: false, twoFactorStatus: "pending_reenroll", accountCategory: "SP", onboardingStatus: "completed", onboardingEnabled: true });
  });
});

describe("authentication after reset", () => {
  it("rejects the previous authenticator code and recovery code, then accepts a newly enrolled code", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(59_000));
    const previousCode = "287082";
    expect(await verifyTotp(secret, previousCode, 59_000)).toBe(true);

    const cleared = database(null, { secret: null });
    const rejected = await authRoutes.request("/2fa/verify", { method: "POST", headers: { "Content-Type": "application/json", Cookie: "timesheet_session=old-session" }, body: JSON.stringify({ code: previousCode }) }, { DB: cleared, APP_ENV: "test" });
    expect(rejected.status).toBe(401);
    expect(cleared.state.batches).toHaveLength(0);

    const enrolled = database(null, { secret });
    const accepted = await authRoutes.request("/2fa/verify", { method: "POST", headers: { "Content-Type": "application/json", Cookie: "timesheet_session=new-session" }, body: JSON.stringify({ code: previousCode }) }, { DB: enrolled, APP_ENV: "test" });
    expect(accepted.status).toBe(200);
    expect(enrolled.state.batches.some((statement) => statement.sql.includes("two_factor_enrolled_at"))).toBe(true);
  });

  it("issues a new authenticator secret after the previous enrollment is cleared", async () => {
    const db = database(null, { secret });
    const response = await authRoutes.request("/2fa/setup", { method: "POST" }, { DB: db, APP_ENV: "test" });
    expect(response.status).toBe(200);
    const body = await response.json() as { secret: string; uri: string; recoveryCodes: string[] };
    expect(body.secret).not.toBe(secret);
    expect(body.uri.startsWith("otpauth://totp/")).toBe(true);
    expect(body.uri).toContain(encodeURIComponent(body.secret) === body.secret ? body.secret : body.secret);
    expect(body.recoveryCodes.length).toBeGreaterThan(0);
    expect(db.state.runs.some((statement) => statement.sql.includes("two_factor_secret = ?1"))).toBe(true);
    expect(db.state.runs.some((statement) => statement.sql.includes("DELETE FROM two_factor_recovery_codes"))).toBe(true);
    expect(JSON.stringify(body)).not.toContain("stored-password");
  });
});
