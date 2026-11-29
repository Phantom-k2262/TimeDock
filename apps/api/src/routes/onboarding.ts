import { Hono } from "hono";
import { getSessionUser } from "../auth/guard";
import { requireAccountManager } from "../auth/guard";

type Bindings = { DB: D1Database; FILES: R2Bucket; APP_ENV: string };
export const onboardingRoutes = new Hono<{ Bindings: Bindings }>();
type OnboardingStatus = "pending" | "in_progress" | "deferred" | "completed";

function error(c: any, status: 400 | 401 | 403 | 404, code: string, message: string) {
  return c.json({ error: { code, message, requestId: c.get("requestId") ?? crypto.randomUUID() } }, status);
}

function shape(row: Record<string, unknown> | null | undefined) {
  return {
    enabled: row?.enabled !== 0,
    required: row?.required === 1,
    status: (row?.status as OnboardingStatus | undefined) ?? "completed",
    currentStep: String(row?.current_step ?? ""),
    startedAt: row?.started_at ?? null,
    completedAt: row?.completed_at ?? null,
    tourVersion: String(row?.tour_version ?? "v1"),
  };
}

async function ensureRow(db: D1Database, userId: string) {
  const now = new Date().toISOString();
  await db.prepare("INSERT OR IGNORE INTO user_onboarding (user_id, enabled, required, status, current_step, tour_version, created_at, updated_at) VALUES (?1, 1, 0, 'pending', '', 'v1', ?2, ?2)").bind(userId, now).run();
  return db.prepare("SELECT enabled, required, status, current_step, started_at, completed_at, tour_version FROM user_onboarding WHERE user_id = ?1").bind(userId).first<Record<string, unknown>>();
}

onboardingRoutes.get("/status", async (c) => {
  const user = await getSessionUser(c, true);
  if (!user) return error(c, 401, "UNAUTHENTICATED", "ログインが必要です");
  const row = await ensureRow(c.env.DB, user.id);
  const onboarding = shape(row);
  return c.json({ onboarding, shouldShow: onboarding.enabled && onboarding.status !== "completed" });
});

onboardingRoutes.patch("/progress", async (c) => {
  const user = await getSessionUser(c, true);
  if (!user) return error(c, 401, "UNAUTHENTICATED", "ログインが必要です");
  const body = await c.req.json().catch(() => null) as { action?: unknown; currentStep?: unknown } | null;
  const action = body?.action;
  const currentStep = typeof body?.currentStep === "string" ? body.currentStep.slice(0, 100) : "";
  if (!["start", "progress", "defer", "complete"].includes(String(action))) return error(c, 400, "VALIDATION_ERROR", "オンボーディング状態を確認してください");
  const now = new Date().toISOString();
  await ensureRow(c.env.DB, user.id);
  const sql = action === "start"
    ? "UPDATE user_onboarding SET status = 'in_progress', current_step = COALESCE(NULLIF(?1, ''), current_step), started_at = COALESCE(started_at, ?2), updated_at = ?2 WHERE user_id = ?3"
    : action === "defer"
      ? "UPDATE user_onboarding SET status = 'deferred', current_step = COALESCE(NULLIF(?1, ''), current_step), updated_at = ?2 WHERE user_id = ?3"
      : action === "complete"
        ? "UPDATE user_onboarding SET status = 'completed', current_step = COALESCE(NULLIF(?1, ''), current_step), completed_at = COALESCE(completed_at, ?2), updated_at = ?2 WHERE user_id = ?3"
        : "UPDATE user_onboarding SET status = 'in_progress', current_step = ?1, started_at = COALESCE(started_at, ?2), updated_at = ?2 WHERE user_id = ?3";
  await c.env.DB.prepare(sql).bind(currentStep, now, user.id).run();
  return c.json({ onboarding: shape(await c.env.DB.prepare("SELECT enabled, required, status, current_step, started_at, completed_at, tour_version FROM user_onboarding WHERE user_id = ?1").bind(user.id).first()) });
});

onboardingRoutes.get("/users/:id", async (c) => {
  const current = await requireAccountManager(c);
  if (!current) return error(c, 403, "FORBIDDEN", "アカウント管理権限が必要です");
  const row = await c.env.DB.prepare("SELECT enabled, required, status, current_step, started_at, completed_at, tour_version FROM user_onboarding WHERE user_id = ?1").bind(c.req.param("id")).first<Record<string, unknown>>();
  if (!row) return error(c, 404, "NOT_FOUND", "オンボーディング設定が見つかりません");
  return c.json({ onboarding: shape(row) });
});

onboardingRoutes.patch("/users/:id", async (c) => {
  const current = await requireAccountManager(c);
  if (!current) return error(c, 403, "FORBIDDEN", "アカウント管理権限が必要です");
  const targetId = c.req.param("id");
  const body = await c.req.json().catch(() => null) as { enabled?: unknown; required?: unknown; reset?: unknown } | null;
  if (typeof body?.enabled !== "boolean" && typeof body?.required !== "boolean" && body?.reset !== true) return error(c, 400, "VALIDATION_ERROR", "オンボーディング設定を確認してください");
  const now = new Date().toISOString();
  await ensureRow(c.env.DB, targetId);
  await c.env.DB.prepare("UPDATE user_onboarding SET enabled = COALESCE(?1, enabled), required = COALESCE(?2, required), status = CASE WHEN ?3 = 1 THEN 'pending' ELSE status END, current_step = CASE WHEN ?3 = 1 THEN '' ELSE current_step END, started_at = CASE WHEN ?3 = 1 THEN NULL ELSE started_at END, completed_at = CASE WHEN ?3 = 1 THEN NULL ELSE completed_at END, updated_at = ?4 WHERE user_id = ?5").bind(typeof body.enabled === "boolean" ? (body.enabled ? 1 : 0) : null, typeof body.required === "boolean" ? (body.required ? 1 : 0) : null, body.reset === true ? 1 : 0, now, targetId).run();
  return c.json({ ok: true, onboarding: shape(await c.env.DB.prepare("SELECT enabled, required, status, current_step, started_at, completed_at, tour_version FROM user_onboarding WHERE user_id = ?1").bind(targetId).first()) });
});
