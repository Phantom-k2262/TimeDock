import { UserSchema } from "@timesheet/shared";
import { clearSessionCookie, hashSessionId, readSessionId, sessionIdleTimeout, sessionRefreshInterval, type SessionUser } from "./session";
export type { SessionUser } from "./session";

export async function getSessionUser(c: any, allowTwoFactorPending = false, touch = true): Promise<SessionUser | null> {
  const sessionId = readSessionId(c.req.raw);
  if (!sessionId || !c.env.DB) return null;
  const now = new Date();
  const nowIso = now.toISOString();
  const idleCutoff = new Date(now.getTime() - sessionIdleTimeout() * 1000).toISOString();
  const row = await c.env.DB.prepare("SELECT u.id, u.login_id, u.display_name, u.role, u.account_type, u.account_category, u.primary_tenant_id, u.two_factor_required, u.two_factor_enrolled_at, u.suspended_at, s.two_factor_verified_at, s.created_at, s.last_seen_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ?1 AND s.revoked_at IS NULL AND s.expires_at > ?2 AND s.last_seen_at > ?3 AND u.disabled_at IS NULL").bind(await hashSessionId(sessionId), nowIso, idleCutoff).first() as Record<string, unknown> | null;
  if (!row) {
    c.header("Set-Cookie", clearSessionCookie());
    return null;
  }
  const lastSeenAt = row.last_seen_at ? Date.parse(String(row.last_seen_at)) : 0;
  const backgroundRequest = c.req.header("X-TimeDock-Background") === "1";
  if (touch && !backgroundRequest && lastSeenAt > 0 && lastSeenAt < now.getTime() - sessionRefreshInterval() * 1000) {
    await c.env.DB.prepare("UPDATE sessions SET last_seen_at = ?1 WHERE id_hash = ?2 AND revoked_at IS NULL AND expires_at > ?1").bind(nowIso, await hashSessionId(sessionId)).run();
  }
  const legacyRole = row.role === "admin" ? "system_admin" : row.role === "approver" ? "verifier" : "member";
  if (!allowTwoFactorPending && row.account_type !== "system_admin" && row.two_factor_required !== 0 && (!row.two_factor_enrolled_at || !row.two_factor_verified_at)) return null;
  const accountCategory = (row.account_category as "ABC" | "Bees" | "ABCS" | "SP" | null) ?? null;
  return { ...UserSchema.parse({ id: row.id, loginId: row.login_id, displayName: row.display_name, role: row.account_type ?? legacyRole, accountCategory }), tenantId: row.primary_tenant_id ? String(row.primary_tenant_id) : undefined, suspendedAt: row.suspended_at as string | null };
}

export async function requireAdmin(c: any): Promise<SessionUser | null> {
  const user = await getSessionUser(c);
  return user?.role === "system_admin" && !user.suspendedAt ? user : null;
}

export async function requireAccountManager(c: any): Promise<SessionUser | null> {
  const user = await getSessionUser(c);
  return (user?.role === "system_admin" || user?.role === "system_operator") && !user.suspendedAt ? user : null;
}

export async function requireFileManager(c: any): Promise<SessionUser | null> {
  const user = await getSessionUser(c);
  return (user?.role === "system_admin" || user?.role === "verifier") && !user.suspendedAt ? user : null;
}

export async function requireWorkspaceManager(c: any): Promise<SessionUser | null> {
  const user = await getSessionUser(c);
  return (user?.role === "system_admin" || user?.role === "system_operator" || user?.role === "verifier") && !user.suspendedAt ? user : null;
}

export function canManageFiles(role: SessionUser["role"]) {
  return role === "system_admin" || role === "verifier";
}
