import { UserSchema, type Role } from "@timesheet/shared";
import { getSessionUser } from "./guard";
import type { SessionUser } from "./session";

export type AttendanceSubject = SessionUser;

type SubjectRow = {
  id: string;
  login_id: string;
  display_name: string;
  account_type?: string | null;
  role?: string | null;
  account_category?: "ABC" | "Bees" | "ABCS" | "SP" | null;
  primary_tenant_id?: string | null;
  suspended_at?: string | null;
  disabled_at?: string | null;
};

function roleOf(row: SubjectRow): Role {
  const legacy = row.role === "admin" ? "system_admin" : row.role === "approver" ? "verifier" : "member";
  const role = row.account_type ?? legacy;
  return ["system_admin", "system_operator", "verifier", "member"].includes(role) ? role as Role : "member";
}

function toSubject(row: SubjectRow): AttendanceSubject {
  return {
    ...UserSchema.parse({
      id: row.id,
      loginId: row.login_id,
      displayName: row.display_name,
      role: roleOf(row),
      accountCategory: row.account_category ?? null,
    }),
    tenantId: row.primary_tenant_id ? String(row.primary_tenant_id) : undefined,
    suspendedAt: row.suspended_at ?? null,
  };
}

/** Resolve the data subject without ever changing the authenticated session. */
export async function resolveAttendanceSubject(c: any, requireEdit = c.req.method !== "GET"): Promise<{ actor: SessionUser; subject: AttendanceSubject } | null> {
  const actor = await getSessionUser(c);
  if (!actor || actor.suspendedAt) return null;
  const requestedId = c.req.query("subjectUserId");
  if (!requestedId || requestedId === actor.id) return { actor, subject: actor };

  const row = await c.env.DB.prepare("SELECT id, login_id, display_name, account_type, role, account_category, primary_tenant_id, suspended_at, disabled_at FROM users WHERE id = ?1").bind(requestedId).first() as SubjectRow | null;
  if (!row || row.disabled_at || row.suspended_at) return null;

  const targetRole = roleOf(row);
  const permitted = actor.role === "system_admin"
    || (actor.role === "verifier"
      && targetRole !== "system_admin"
      && targetRole !== "system_operator"
      && (actor.tenantId ?? null) === (row.primary_tenant_id ?? null));
  if (!permitted || (requireEdit && c.req.query("subjectEdit") !== "1")) return null;
  return { actor, subject: toSubject(row) };
}

export async function listAttendanceSubjects(c: any) {
  const actor = await getSessionUser(c);
  if (!actor || actor.suspendedAt || (actor.role !== "system_admin" && actor.role !== "verifier")) return null;
  const rows = actor.role === "system_admin"
    ? await c.env.DB.prepare("SELECT id, login_id, display_name, account_type, role, account_category, primary_tenant_id, suspended_at, disabled_at FROM users ORDER BY display_name, id").all() as { results: SubjectRow[] }
    : await c.env.DB.prepare("SELECT id, login_id, display_name, account_type, role, account_category, primary_tenant_id, suspended_at, disabled_at FROM users WHERE disabled_at IS NULL AND (primary_tenant_id = ?1 OR (primary_tenant_id IS NULL AND ?1 IS NULL)) ORDER BY display_name, id").bind(actor.tenantId ?? null).all() as { results: SubjectRow[] };
  return { actor, users: rows.results.map((row) => ({
    id: row.id,
    displayName: row.display_name,
    role: roleOf(row),
    accountCategory: row.account_category ?? null,
    disabled: Boolean(row.disabled_at),
    suspended: Boolean(row.suspended_at),
  })) };
}
