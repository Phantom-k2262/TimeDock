import { Hono } from "hono";
import { getSessionUser, requireAccountManager } from "../auth/guard";
import { getActiveMaintenance, publicMaintenance, type MaintenanceRow } from "../operations/maintenance";

type Bindings = { DB: D1Database; APP_ENV: string };
export const operationsRoutes = new Hono<{ Bindings: Bindings }>();
const roles = ["member", "verifier", "system_operator", "system_admin"] as const;

function error(c: any, status: 400 | 401 | 403 | 404 | 409 | 422 | 503, code: string, message: string, details?: unknown) {
  return c.json({ error: { code, message, ...(details ? { details } : {}), requestId: c.get("requestId") ?? crypto.randomUUID() } }, status);
}
function parseDate(value: unknown) { if (typeof value !== "string") return null; const normalized = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ? `${value}:00+09:00` : value; const date = new Date(normalized); return Number.isNaN(date.getTime()) ? null : date.toISOString(); }
function formatJstDate(value: string) { return new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(value)); }
function parseBool(value: unknown) { return value === true || value === 1 || value === "1"; }
function effectiveStatus(row: Pick<MaintenanceRow, "status" | "starts_at" | "ends_at">) { if (row.status === "cancelled" || row.status === "completed") return row.status; const now = Date.now(); const starts = new Date(row.starts_at).getTime(); const ends = new Date(row.ends_at).getTime(); return now < starts ? "scheduled" : now < ends ? "running" : "completed"; }
function audit(db: D1Database, actorId: string, entityType: string, entityId: string, action: string, details: Record<string, unknown>, now: string) {
  return db.prepare("INSERT INTO audit_events (id, actor_id, entity_type, entity_id, action, details_json, request_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)").bind(crypto.randomUUID(), actorId, entityType, entityId, action, JSON.stringify(details), crypto.randomUUID(), now);
}
async function manager(c: any) { return await requireAccountManager(c); }
type Audience = { all?: boolean; roles?: string[]; categories?: string[]; tenantIds?: string[]; userIds?: string[] };
function parseAudience(value: unknown): Audience { return value && typeof value === "object" ? value as Audience : {}; }
async function resolveAudience(db: D1Database, audience: Audience, actor: { role: string; tenantId?: string }) {
  const rows = await db.prepare("SELECT id, account_type, role, account_category, primary_tenant_id, disabled_at FROM users WHERE disabled_at IS NULL").all<Record<string, unknown>>();
  const roleSet = new Set((audience.roles ?? []).map(String)); const categorySet = new Set((audience.categories ?? []).map(String)); const tenantSet = new Set((audience.tenantIds ?? []).map(String)); const userSet = new Set((audience.userIds ?? []).map(String));
  return rows.results.filter((row) => {
    const role = String(row.account_type ?? row.role); const category = row.account_category ? String(row.account_category) : ""; const tenant = row.primary_tenant_id ? String(row.primary_tenant_id) : "";
    if (actor.role === "verifier" && (role === "system_admin" || role === "system_operator" || tenant !== (actor.tenantId ?? ""))) return false;
    const matched = audience.all || userSet.has(String(row.id)) || roleSet.has(role) || categorySet.has(category) || tenantSet.has(tenant);
    return matched;
  }).map((row) => String(row.id));
}
async function publishDue(db: D1Database, now = new Date()) {
  const due = await db.prepare("SELECT * FROM announcements WHERE status='scheduled' AND publish_at<=?1").bind(now.toISOString()).all<Record<string, unknown>>();
  for (const row of due.results) {
    const creator = await db.prepare("SELECT account_type,role,primary_tenant_id FROM users WHERE id=?1").bind(row.created_by).first<Record<string, unknown>>();
    const users = await resolveAudience(db, parseAudience(JSON.parse(String(row.audience_json))), { role: String(creator?.account_type ?? creator?.role ?? "member"), tenantId: creator?.primary_tenant_id ? String(creator.primary_tenant_id) : undefined });
    const updated = await db.prepare("UPDATE announcements SET status='published',updated_at=?1 WHERE id=?2 AND status='scheduled'").bind(now.toISOString(), row.id).run();
    if (!updated.meta.changes) continue;
    await db.batch(users.flatMap((userId) => [
      db.prepare("INSERT OR IGNORE INTO announcement_targets (announcement_id,user_id,created_at) VALUES (?1,?2,?3)").bind(row.id, userId, now.toISOString()),
      db.prepare("INSERT OR IGNORE INTO site_notifications (id,user_id,announcement_id,kind,title,body,link,created_at) VALUES (?1,?2,?3,?4,?5,?6,'/announcements',?7)").bind(crypto.randomUUID(), userId, row.id, row.kind, row.title, row.body, now.toISOString()),
    ]));
  }
}
async function maintenanceAnnouncementStatements(db: D1Database, maintenanceId: string, name: string, startsAt: string, endsAt: string, message: string, createdBy: string, status: "scheduled" | "published", now: string, actor: { role: string; tenantId?: string }) {
  const id = crypto.randomUUID();
  const body = `${message}\n\n開始: ${formatJstDate(startsAt)}\n終了予定: ${formatJstDate(endsAt)}`;
  const statements: D1PreparedStatement[] = [db.prepare("INSERT INTO announcements (id,title,body,kind,importance,audience_json,publish_at,expires_at,status,created_by,maintenance_id,created_at,updated_at) VALUES (?1,?2,?3,'maintenance','important','{\"all\":true}',?4,?5,?6,?7,?8,?9,?9)").bind(id, `メンテナンス予定: ${name}`, body, startsAt, endsAt, status, createdBy, maintenanceId, now)];
  if (status === "published") {
    const ids = await resolveAudience(db, { all: true }, actor);
    for (const userId of ids) statements.push(db.prepare("INSERT OR IGNORE INTO announcement_targets (announcement_id,user_id,created_at) VALUES (?1,?2,?3)").bind(id, userId, now), db.prepare("INSERT OR IGNORE INTO site_notifications (id,user_id,announcement_id,kind,title,body,link,created_at) VALUES (?1,?2,?3,'maintenance',?4,?5,'/announcements',?6)").bind(crypto.randomUUID(), userId, id, `メンテナンス予定: ${name}`, body, now));
  }
  return statements;
}

operationsRoutes.get("/status", async (c) => {
  const active = await getActiveMaintenance(c.env.DB);
  const user = await getSessionUser(c, true);
  const bypass = user?.role === "system_admin" || user?.role === "system_operator";
  return c.json({ active: Boolean(active), bypass, maintenance: active ? publicMaintenance(active) : null });
});

operationsRoutes.get("/maintenance", async (c) => {
  const current = await manager(c); if (!current) return error(c, 403, "FORBIDDEN", "メンテナンス管理権限が必要です");
  const rows = await c.env.DB.prepare("SELECT * FROM maintenance_schedules ORDER BY starts_at DESC LIMIT 100").all<MaintenanceRow>();
  return c.json({ schedules: rows.results.map((row) => ({ ...publicMaintenance({ ...row, effective_status: effectiveStatus(row) }), createdAt: row.created_at, updatedAt: row.updated_at, autoAnnounce: Boolean(row.auto_announce) })) });
});

operationsRoutes.post("/maintenance", async (c) => {
  const current = await manager(c); if (!current) return error(c, 403, "FORBIDDEN", "メンテナンス管理権限が必要です");
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const startsAt = parseDate(body?.startsAt); const endsAt = parseDate(body?.endsAt); const name = typeof body?.name === "string" ? body.name.trim() : ""; const message = typeof body?.message === "string" ? body.message.trim() : "";
  const now = new Date().toISOString();
  if (!name || !message || !startsAt || !endsAt || new Date(startsAt) >= new Date(endsAt)) return error(c, 422, "VALIDATION_ERROR", "名称、メッセージ、開始・終了日時を確認してください");
  if (new Date(startsAt) < new Date(now)) return error(c, 422, "VALIDATION_ERROR", "過去の日時は予約できません");
  const duplicate = await c.env.DB.prepare("SELECT id FROM maintenance_schedules WHERE created_by=?1 AND name=?2 AND starts_at=?3 AND ends_at=?4 AND created_at>?5 LIMIT 1").bind(current.id, name, startsAt, endsAt, new Date(Date.now() - 30000).toISOString()).first<{ id: string }>();
  if (duplicate) return c.json({ id: duplicate.id, duplicate: true }, 200);
  const overlap = await c.env.DB.prepare("SELECT id FROM maintenance_schedules WHERE status IN ('scheduled','running') AND starts_at < ?2 AND ends_at > ?1 LIMIT 1").bind(startsAt, endsAt).first();
  if (overlap) return error(c, 409, "CONFLICT", "既存のメンテナンス予定と時間帯が重複しています");
  const id = crypto.randomUUID(); const autoAnnounce = parseBool(body?.autoAnnounce);
  const status = new Date(startsAt) <= new Date(now) ? "running" : "scheduled";
  const statements = [c.env.DB.prepare("INSERT INTO maintenance_schedules (id,name,starts_at,ends_at,message,auto_announce,status,created_by,created_at,updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?9)").bind(id, name, startsAt, endsAt, message, autoAnnounce ? 1 : 0, status, current.id, now), audit(c.env.DB, current.id, "maintenance", id, "maintenance_schedule_create", { name, startsAt, endsAt, autoAnnounce }, now)];
  if (autoAnnounce) statements.push(...await maintenanceAnnouncementStatements(c.env.DB, id, name, startsAt, endsAt, message, current.id, status === "running" ? "published" : "scheduled", now, current));
  await c.env.DB.batch(statements);
  return c.json({ id }, 201);
});

operationsRoutes.patch("/maintenance/:id", async (c) => {
  const current = await manager(c); if (!current) return error(c, 403, "FORBIDDEN", "メンテナンス管理権限が必要です");
  const id = c.req.param("id"); const body = await c.req.json().catch(() => null) as Record<string, unknown> | null; const existing = await c.env.DB.prepare("SELECT * FROM maintenance_schedules WHERE id = ?1").bind(id).first<MaintenanceRow>();
  if (!existing) return error(c, 404, "NOT_FOUND", "メンテナンス予定が見つかりません");
  const action = body?.action; const now = new Date().toISOString();
  if (action === "cancel" || action === "finish") {
    const status = action === "cancel" ? "cancelled" : "completed";
    const announcement = await c.env.DB.prepare("SELECT id,title,body FROM announcements WHERE maintenance_id=?1 AND status IN ('scheduled','published') LIMIT 1").bind(id).first<{ id: string; title: string; body: string }>();
    const statements: D1PreparedStatement[] = [c.env.DB.prepare("UPDATE maintenance_schedules SET status = ?1, updated_at = ?2 WHERE id = ?3 AND status IN ('scheduled','running')").bind(status, now, id), audit(c.env.DB, current.id, "maintenance", id, action === "cancel" ? "maintenance_cancel" : "maintenance_finish", {}, now)];
    if (announcement) statements.push(c.env.DB.prepare("UPDATE announcements SET status='withdrawn',title=?1,body=?2,updated_at=?3 WHERE id=?4").bind(action === "cancel" ? "メンテナンス中止のお知らせ" : "メンテナンス終了のお知らせ", `${announcement.body}\n\n${action === "cancel" ? "このメンテナンスは中止されました。" : "このメンテナンスは終了しました。"}`, now, announcement.id), c.env.DB.prepare("UPDATE site_notifications SET title=?1,body=?2 WHERE announcement_id=?3").bind(action === "cancel" ? "メンテナンス中止のお知らせ" : "メンテナンス終了のお知らせ", action === "cancel" ? "このメンテナンスは中止されました。" : "このメンテナンスは終了しました。", announcement.id));
    await c.env.DB.batch(statements);
    return c.json({ ok: true });
  }
  const startsAt = parseDate(body?.startsAt) ?? existing.starts_at; const endsAt = parseDate(body?.endsAt) ?? existing.ends_at; const name = typeof body?.name === "string" ? body.name.trim() : existing.name; const message = typeof body?.message === "string" ? body.message.trim() : existing.message;
  if (!name || !message || new Date(startsAt) >= new Date(endsAt)) return error(c, 422, "VALIDATION_ERROR", "メンテナンス内容を確認してください");
  if (new Date(endsAt) <= new Date(now) || (existing.status === "scheduled" && new Date(startsAt) < new Date(now))) return error(c, 422, "VALIDATION_ERROR", "過去の日時は指定できません");
  const overlap = await c.env.DB.prepare("SELECT id FROM maintenance_schedules WHERE id <> ?3 AND status IN ('scheduled','running') AND starts_at < ?2 AND ends_at > ?1 LIMIT 1").bind(startsAt, endsAt, id).first();
  if (overlap) return error(c, 409, "CONFLICT", "既存のメンテナンス予定と時間帯が重複しています");
  const linkedAnnouncement = await c.env.DB.prepare("SELECT id FROM announcements WHERE maintenance_id=?1 AND status IN ('scheduled','published') LIMIT 1").bind(id).first<{ id: string }>();
  const statements: D1PreparedStatement[] = [c.env.DB.prepare("UPDATE maintenance_schedules SET name=?1,starts_at=?2,ends_at=?3,message=?4,updated_at=?5 WHERE id=?6").bind(name, startsAt, endsAt, message, now, id), audit(c.env.DB, current.id, "maintenance", id, "maintenance_update", { name, startsAt, endsAt, before: { name: existing.name, startsAt: existing.starts_at, endsAt: existing.ends_at, message: existing.message }, after: { name, startsAt, endsAt, message } }, now)];
  if (linkedAnnouncement) { const title = `メンテナンス予定: ${name}`; const bodyText = `${message}\n\n開始: ${formatJstDate(startsAt)}\n終了予定: ${formatJstDate(endsAt)}`; statements.push(c.env.DB.prepare("UPDATE announcements SET title=?1,body=?2,publish_at=?3,expires_at=?4,updated_at=?5 WHERE id=?6").bind(title, bodyText, startsAt, endsAt, now, linkedAnnouncement.id), c.env.DB.prepare("UPDATE site_notifications SET title=?1,body=?2 WHERE announcement_id=?3").bind(title, bodyText, linkedAnnouncement.id)); }
  await c.env.DB.batch(statements);
  return c.json({ ok: true });
});

operationsRoutes.get("/announcements", async (c) => {
  const user = await getSessionUser(c); if (!user) return error(c, 403, "FORBIDDEN", "ログインが必要です");
  await publishDue(c.env.DB);
  const rows = await c.env.DB.prepare("SELECT a.id,a.title,a.body,a.kind,a.importance,a.publish_at,a.expires_at,a.status,a.created_at,n.id AS notification_id,n.read_at FROM announcements a JOIN announcement_targets t ON t.announcement_id=a.id AND t.user_id=?1 LEFT JOIN site_notifications n ON n.announcement_id=a.id AND n.user_id=?1 WHERE a.status='published' AND a.publish_at<=?2 AND (a.expires_at IS NULL OR a.expires_at>?2) ORDER BY a.publish_at DESC LIMIT 100").bind(user.id, new Date().toISOString()).all();
  return c.json({ announcements: rows.results });
});

operationsRoutes.get("/announcements/manage", async (c) => {
  const user = await getSessionUser(c); if (!user || !["system_admin", "system_operator", "verifier"].includes(user.role)) return error(c, 403, "FORBIDDEN", "お知らせ管理権限が必要です");
  const rows = await c.env.DB.prepare("SELECT * FROM announcements WHERE created_by=?1 OR ?2='system_admin' ORDER BY created_at DESC LIMIT 100").bind(user.id, user.role).all();
  return c.json({ announcements: rows.results });
});

operationsRoutes.post("/announcements", async (c) => {
  const user = await getSessionUser(c); if (!user || !["system_admin", "system_operator", "verifier"].includes(user.role)) return error(c, 403, "FORBIDDEN", "お知らせ作成権限が必要です");
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null; const title = typeof body?.title === "string" ? body.title.trim() : ""; const text = typeof body?.body === "string" ? body.body.trim() : ""; const publishAt = parseDate(body?.publishAt) ?? new Date().toISOString(); const expiresAt = body?.expiresAt ? parseDate(body.expiresAt) : null; const kind = ["general", "attendance", "system", "maintenance"].includes(String(body?.kind)) ? String(body?.kind) : "general"; const importance = body?.importance === "important" ? "important" : "normal"; const status = body?.status === "draft" ? "draft" : new Date(publishAt) <= new Date() ? "published" : "scheduled"; const audience = parseAudience(body?.audience);
  if (!title || !text || (expiresAt && new Date(expiresAt) <= new Date(publishAt))) return error(c, 422, "VALIDATION_ERROR", "タイトル、本文、公開日時を確認してください");
  const duplicate = await c.env.DB.prepare("SELECT id,status FROM announcements WHERE created_by=?1 AND title=?2 AND body=?3 AND created_at>?4 LIMIT 1").bind(user.id, title, text, new Date(Date.now() - 30000).toISOString()).first<{ id: string; status: string }>();
  if (duplicate) return c.json({ id: duplicate.id, status: duplicate.status, duplicate: true }, 200);
  const ids = status === "published" ? await resolveAudience(c.env.DB, audience, user) : []; if (user.role === "verifier" && !ids.length && status !== "draft") return error(c, 422, "VALIDATION_ERROR", "宛先を確認してください");
  const now = new Date().toISOString(); const id = crypto.randomUUID(); const statements = [c.env.DB.prepare("INSERT INTO announcements (id,title,body,kind,importance,audience_json,publish_at,expires_at,status,created_by,created_at,updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?11)").bind(id, title, text, kind, importance, JSON.stringify(audience), publishAt, expiresAt, status, user.id, now), audit(c.env.DB, user.id, "announcement", id, status === "published" ? "announcement_publish" : "announcement_create", { title, kind, audience }, now)];
  for (const userId of ids) statements.push(c.env.DB.prepare("INSERT INTO announcement_targets (announcement_id,user_id,created_at) VALUES (?1,?2,?3)" ).bind(id, userId, now), c.env.DB.prepare("INSERT INTO site_notifications (id,user_id,announcement_id,kind,title,body,link,created_at) VALUES (?1,?2,?3,?4,?5,?6,'/announcements',?7)").bind(crypto.randomUUID(), userId, id, kind, title, text, now));
  await c.env.DB.batch(statements); return c.json({ id, status, targetCount: ids.length }, 201);
});

operationsRoutes.post("/announcements/:id/publish", async (c) => {
  const user = await getSessionUser(c); if (!user || !["system_admin", "system_operator", "verifier"].includes(user.role)) return error(c, 403, "FORBIDDEN", "お知らせ公開権限が必要です");
  const id = c.req.param("id"); const row = await c.env.DB.prepare("SELECT * FROM announcements WHERE id=?1").bind(id).first<Record<string, unknown>>(); if (!row) return error(c, 404, "NOT_FOUND", "お知らせが見つかりません"); if (user.role !== "system_admin" && row.created_by !== user.id) return error(c, 403, "FORBIDDEN", "作成者本人またはシステム管理者のみ公開できます");
  const now = new Date().toISOString(); const audience = parseAudience(JSON.parse(String(row.audience_json))); const ids = await resolveAudience(c.env.DB, audience, user); if (!ids.length) return error(c, 422, "VALIDATION_ERROR", "宛先を確認してください");
  const updated = await c.env.DB.prepare("UPDATE announcements SET status='published',publish_at=?1,updated_at=?1 WHERE id=?2 AND status IN ('draft','scheduled')").bind(now, id).run(); if (!updated.meta.changes) return error(c, 409, "CONFLICT", "公開できない状態です");
  const statements: D1PreparedStatement[] = [audit(c.env.DB, user.id, "announcement", id, "announcement_publish", { targetCount: ids.length }, now)]; for (const userId of ids) statements.push(c.env.DB.prepare("INSERT OR IGNORE INTO announcement_targets (announcement_id,user_id,created_at) VALUES (?1,?2,?3)").bind(id, userId, now), c.env.DB.prepare("INSERT OR IGNORE INTO site_notifications (id,user_id,announcement_id,kind,title,body,link,created_at) VALUES (?1,?2,?3,?4,?5,?6,'/announcements',?7)").bind(crypto.randomUUID(), userId, id, row.kind, row.title, row.body, now)); await c.env.DB.batch(statements); return c.json({ ok: true, targetCount: ids.length });
});

operationsRoutes.patch("/announcements/:id", async (c) => {
  const user = await getSessionUser(c); if (!user || !["system_admin", "system_operator", "verifier"].includes(user.role)) return error(c, 403, "FORBIDDEN", "お知らせ管理権限が必要です");
  const id = c.req.param("id"); const row = await c.env.DB.prepare("SELECT * FROM announcements WHERE id=?1").bind(id).first<Record<string, unknown>>(); if (!row) return error(c, 404, "NOT_FOUND", "お知らせが見つかりません"); if (user.role !== "system_admin" && row.created_by !== user.id) return error(c, 403, "FORBIDDEN", "作成者本人またはシステム管理者のみ変更できます");
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null; const now = new Date().toISOString(); if (body?.action === "withdraw") { await c.env.DB.batch([c.env.DB.prepare("UPDATE announcements SET status='withdrawn',updated_at=?1 WHERE id=?2").bind(now, id), c.env.DB.prepare("UPDATE site_notifications SET body='このお知らせは公開取り消しされました。' WHERE announcement_id=?1").bind(id), audit(c.env.DB, user.id, "announcement", id, "announcement_withdraw", {}, now)]); return c.json({ ok: true }); }
  const title = typeof body?.title === "string" ? body.title.trim() : String(row.title); const text = typeof body?.body === "string" ? body.body.trim() : String(row.body); if (!title || !text) return error(c, 422, "VALIDATION_ERROR", "タイトルと本文を確認してください"); await c.env.DB.batch([c.env.DB.prepare("UPDATE announcements SET title=?1,body=?2,updated_at=?3 WHERE id=?4 AND status IN ('draft','scheduled')").bind(title, text, now, id), audit(c.env.DB, user.id, "announcement", id, "announcement_update", {}, now)]); return c.json({ ok: true });
});

operationsRoutes.post("/announcements/:id/read", async (c) => {
  const user = await getSessionUser(c); if (!user) return error(c, 403, "FORBIDDEN", "ログインが必要です");
  const id = c.req.param("id"); const result = await c.env.DB.prepare("UPDATE site_notifications SET read_at=?1 WHERE announcement_id=?2 AND user_id=?3").bind(new Date().toISOString(), id, user.id).run();
  if (!result.meta.changes) return error(c, 404, "NOT_FOUND", "通知が見つかりません"); return c.json({ ok: true });
});

operationsRoutes.post("/notifications/:id/read", async (c) => {
  const user = await getSessionUser(c); if (!user) return error(c, 403, "FORBIDDEN", "ログインが必要です");
  const result = await c.env.DB.prepare("UPDATE site_notifications SET read_at=?1 WHERE id=?2 AND user_id=?3").bind(new Date().toISOString(), c.req.param("id"), user.id).run();
  if (!result.meta.changes) return error(c, 404, "NOT_FOUND", "通知が見つかりません"); return c.json({ ok: true });
});

operationsRoutes.get("/notifications", async (c) => {
  const user = await getSessionUser(c); if (!user) return error(c, 401, "UNAUTHENTICATED", "ログインが必要です");
  await publishDue(c.env.DB);
  const rows = await c.env.DB.prepare("SELECT n.id,n.announcement_id,n.title,n.body,n.kind,n.link,n.created_at,n.read_at,a.status AS announcement_status FROM site_notifications n JOIN announcements a ON a.id=n.announcement_id WHERE n.user_id=?1 AND a.status IN ('published','withdrawn') AND a.publish_at<=?2 ORDER BY n.created_at DESC LIMIT 50").bind(user.id, new Date().toISOString()).all();
  const unread = await c.env.DB.prepare("SELECT COUNT(*) AS count FROM site_notifications n JOIN announcements a ON a.id=n.announcement_id WHERE n.user_id=?1 AND n.read_at IS NULL AND a.status IN ('published','withdrawn') AND a.publish_at<=?2").bind(user.id, new Date().toISOString()).first<{ count: number }>();
  return c.json({ notifications: rows.results, unreadCount: Number(unread?.count ?? 0) });
});

operationsRoutes.post("/notifications/read-all", async (c) => {
  const user = await getSessionUser(c); if (!user) return error(c, 401, "UNAUTHENTICATED", "ログインが必要です");
  await c.env.DB.prepare("UPDATE site_notifications SET read_at=?1 WHERE user_id=?2 AND read_at IS NULL").bind(new Date().toISOString(), user.id).run(); return c.json({ ok: true });
});
