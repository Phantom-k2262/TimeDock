import { describe, expect, it, vi } from "vitest";

const current = vi.hoisted(() => ({ id: "admin-id", role: "system_admin", suspendedAt: null }));
vi.mock("../src/auth/guard", () => ({
  requireAdmin: async () => current,
  requireAccountManager: async () => current,
}));

import { adminRoutes } from "../src/routes/admin";

const target = { id: "deleted-id", login_id: "former-user", display_name: "退職者", account_type: "member", role: "employee", disabled_at: "2026-11-01T00:00:00.000Z", suspended_at: null };

function database({ blocking = false, activeAdmins = 2, targetDisabled = true, targetRole = "employee" } = {}) {
  const batches: string[][] = [];
  const db = {
    batches,
    prepare(sql: string) {
      return {
        async first<T>() {
          if (sql.includes("COUNT(*) AS count FROM users")) return { count: activeAdmins } as T;
          return null as T;
        },
        bind(...args: unknown[]) {
          return {
            async first<T>() {
              if (sql.includes("SELECT id, login_id, display_name, disabled_at") || sql.includes("SELECT id, login_id, display_name, account_type") || sql.includes("SELECT login_id, display_name, account_type")) return { ...target, disabled_at: targetDisabled ? target.disabled_at : null, role: targetRole } as T;
              if (sql.includes("COUNT(*) AS count FROM users")) return { count: activeAdmins } as T;
              if (sql.includes("COUNT(*) AS count FROM")) return { count: blocking ? 1 : 0 } as T;
              return null as T;
            },
            async run() { return { meta: { changes: 1 } }; },
            async all<T>() { return { results: [] as T[] }; },
            sql,
            _sql: sql,
            args,
          };
        },
      };
    },
    async batch(statements: Array<{ sql?: string }>) {
      batches.push(statements.map((statement) => statement.sql ?? (statement as { _sql?: string })._sql ?? ""));
      return statements.map(() => ({ meta: { changes: 1 } }));
    },
  } as unknown as D1Database & { batches: string[][] };
  return db;
}

describe("account deletion safety", () => {
  it("blocks permanent deletion when business data exists", async () => {
    const db = database({ blocking: true });
    const response = await adminRoutes.request("/users/deleted-id/permanent", { method: "DELETE" }, { DB: db, APP_ENV: "test" });
    expect(response.status).toBe(409);
    expect((await response.json()) as { error: { code: string; details: { blocking: unknown[] } } }).toMatchObject({ error: { code: "ACCOUNT_HAS_DATA", details: { blocking: expect.any(Array) } } });
    expect(db.batches).toHaveLength(0);
  });

  it("physically deletes only an eligible account in one database batch", async () => {
    const db = database();
    const response = await adminRoutes.request("/users/deleted-id/permanent", { method: "DELETE" }, { DB: db, APP_ENV: "test" });
    expect(response.status).toBe(204);
    expect(db.batches).toHaveLength(1);
    expect(db.batches[0].some((sql) => sql.includes("DELETE FROM users"))).toBe(true);
    expect(db.batches[0].some((sql) => sql.includes("INSERT INTO audit_events"))).toBe(true);
    expect(db.batches[0].some((sql) => sql.includes("DELETE FROM attendance_entries"))).toBe(false);
  });

  it("protects the last effective system administrator from suspension", async () => {
    const db = database({ activeAdmins: 1, targetDisabled: false, targetRole: "admin" });
    const response = await adminRoutes.request("/users/other/suspension", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ suspended: true }) }, { DB: db, APP_ENV: "test" });
    expect(response.status).toBe(409);
    expect((await response.json()) as { error: { code: string } }).toMatchObject({ error: { code: "LAST_SYSTEM_ADMIN" } });
    expect(db.batches).toHaveLength(0);
  });
});
