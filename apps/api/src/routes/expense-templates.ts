import { Hono } from "hono";
import { getSessionUser } from "../auth/guard";

type Bindings = { DB: D1Database; FILES: R2Bucket; APP_ENV: string };
type Draft = Record<string, unknown>;

export type ExpenseTemplateRow = {
  id: string;
  name: string;
  draft_json: string;
  created_at: string;
  updated_at: string;
};

export const expenseTemplateRoutes = new Hono<{ Bindings: Bindings }>();

function error(c: any, status: 400 | 401 | 404 | 409, message: string) {
  return c.json({ error: { code: status === 401 ? "UNAUTHENTICATED" : status === 404 ? "NOT_FOUND" : status === 409 ? "CONFLICT" : "VALIDATION_ERROR", message, requestId: c.get("requestId") ?? crypto.randomUUID() } }, status);
}

async function currentUser(c: any) {
  const user = await getSessionUser(c);
  return user && !user.suspendedAt ? user : null;
}

function readDraft(value: unknown): Draft | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const draft = value as Draft;
  const fields = ["category", "receipt", "businessName", "reason", "usageInstitution", "origin", "destination", "unitPrice", "quantity", "billingCompany"];
  if (fields.some((field) => draft[field] !== undefined && typeof draft[field] !== "string")) return null;
  return Object.fromEntries(fields.map((field) => [field, typeof draft[field] === "string" ? draft[field] : ""]));
}

function serialize(row: ExpenseTemplateRow) {
  let draft: Draft = {};
  try { draft = JSON.parse(row.draft_json) as Draft; } catch { /* malformed legacy data is not exposed */ }
  return { id: row.id, name: row.name, draft, createdAt: row.created_at, updatedAt: row.updated_at };
}

expenseTemplateRoutes.get("/", async (c) => {
  const user = await currentUser(c);
  if (!user) return error(c, 401, "ログインが必要です");
  const query = (c.req.query("q") ?? "").trim();
  const rows = await c.env.DB.prepare("SELECT id, name, draft_json, created_at, updated_at FROM expense_templates WHERE owner_user_id = ?1 AND (?2 = '' OR name LIKE ?3) ORDER BY updated_at DESC, name ASC").bind(user.id, query, `%${query}%`).all<ExpenseTemplateRow>();
  return c.json({ templates: rows.results.map(serialize) });
});

expenseTemplateRoutes.get("/:id", async (c) => {
  const user = await currentUser(c);
  if (!user) return error(c, 401, "ログインが必要です");
  const row = await c.env.DB.prepare("SELECT id, name, draft_json, created_at, updated_at FROM expense_templates WHERE id = ?1 AND owner_user_id = ?2").bind(c.req.param("id"), user.id).first<ExpenseTemplateRow>();
  if (!row) return error(c, 404, "経費テンプレートが見つかりません");
  return c.json({ template: serialize(row) });
});

expenseTemplateRoutes.post("/", async (c) => {
  const user = await currentUser(c);
  if (!user) return error(c, 401, "ログインが必要です");
  const body = await c.req.json().catch(() => null) as { name?: unknown; draft?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const draft = readDraft(body?.draft);
  if (!name || name.length > 100 || !draft) return error(c, 400, "テンプレート名と入力内容を確認してください");
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    await c.env.DB.prepare("INSERT INTO expense_templates (id, owner_user_id, name, draft_json, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5)").bind(id, user.id, name, JSON.stringify(draft), now).run();
  } catch (cause) {
    if (String(cause).toLowerCase().includes("unique")) return error(c, 409, "同じ名前の経費テンプレートが既にあります");
    throw cause;
  }
  return c.json({ template: { id, name, draft, createdAt: now, updatedAt: now } }, 201);
});

expenseTemplateRoutes.patch("/:id", async (c) => {
  const user = await currentUser(c);
  if (!user) return error(c, 401, "ログインが必要です");
  const body = await c.req.json().catch(() => null) as { name?: unknown; draft?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const draft = readDraft(body?.draft);
  if (!name || name.length > 100 || !draft) return error(c, 400, "テンプレート名と入力内容を確認してください");
  const now = new Date().toISOString();
  try {
    const result = await c.env.DB.prepare("UPDATE expense_templates SET name = ?1, draft_json = ?2, updated_at = ?3 WHERE id = ?4 AND owner_user_id = ?5").bind(name, JSON.stringify(draft), now, c.req.param("id"), user.id).run();
    if (!result.meta.changes) return error(c, 404, "経費テンプレートが見つかりません");
  } catch (cause) {
    if (String(cause).toLowerCase().includes("unique")) return error(c, 409, "同じ名前の経費テンプレートが既にあります");
    throw cause;
  }
  return c.json({ template: { id: c.req.param("id"), name, draft, updatedAt: now } });
});

expenseTemplateRoutes.delete("/:id", async (c) => {
  const user = await currentUser(c);
  if (!user) return error(c, 401, "ログインが必要です");
  const result = await c.env.DB.prepare("DELETE FROM expense_templates WHERE id = ?1 AND owner_user_id = ?2").bind(c.req.param("id"), user.id).run();
  if (!result.meta.changes) return error(c, 404, "経費テンプレートが見つかりません");
  return c.json({ ok: true });
});
