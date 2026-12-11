import { Hono } from "hono";
import { AdminUserCreateRequestSchema, AdminUserUpdateRequestSchema, PasswordPolicySchema, WorkspaceCreateRequestSchema } from "@timesheet/shared";
import { AccountCategorySchema } from "@timesheet/shared";
import { accountCategories, defaultProfileFieldsByCategory, profileFieldDefinitions } from "@timesheet/shared/account-policy";
import { hashPassword } from "../auth/password";
import { canManageFiles, requireAccountManager, requireAdmin, requireFileManager, requireWorkspaceManager } from "../auth/guard";
import { getSessionUser } from "../auth/guard";
import { allowedExportFormats, canUseExportFormat } from "@timesheet/shared/account-policy";
import { AttendanceExportFormatSchema } from "@timesheet/shared";
import { attendanceFilename, createAttendanceWorkbookFromTemplate, effectiveOvertimeComment, validateAbcsAttendanceExport } from "../attendance/export";
import { zipSync } from "fflate";

type AdminBindings = { DB: D1Database; FILES: R2Bucket; APP_ENV: string };
export const adminRoutes = new Hono<{ Bindings: AdminBindings }>();

function error(c: any, status: 400 | 401 | 403 | 404 | 409 | 422 | 500 | 503, code: string, message: string, details?: Record<string, unknown>) {
  return c.json({ error: { code, message, ...(details ? { details } : {}), requestId: c.get("requestId") ?? crypto.randomUUID() } }, status);
}

function user(row: Record<string, unknown>) {
  const legacyRole = row.role === "admin" ? "system_admin" : row.role === "approver" ? "verifier" : "member";
    return { id: row.id, loginId: row.login_id, displayName: row.display_name, role: row.account_type ?? legacyRole, accountCategory: row.account_category ?? null, tenantId: row.primary_tenant_id, tenantName: row.tenant_name, tenantIds: row.tenant_ids ? String(row.tenant_ids).split(",") : [], tenantNames: row.tenant_names ? String(row.tenant_names).split("、") : [], disabledAt: row.disabled_at ?? null, suspendedAt: row.suspended_at ?? null, twoFactorRequired: row.two_factor_required !== 0, twoFactorEnrolled: Boolean(row.two_factor_enrolled_at), twoFactorStatus: row.two_factor_enrolled_at ? "enrolled" : Number(row.two_factor_reset_pending) === 1 ? "pending_reenroll" : "not_enrolled", onboardingEnabled: row.onboarding_enabled !== 0, onboardingRequired: row.onboarding_required === 1, onboardingStatus: row.onboarding_status ?? "completed", onboardingCurrentStep: String(row.onboarding_current_step ?? ""), onboardingCompletedAt: row.onboarding_completed_at ?? null, onboardingTourVersion: String(row.onboarding_tour_version ?? "v1") };
}

function tenant(row: Record<string, unknown>) {
  return { id: row.id, name: row.name, memberCount: Number(row.member_count ?? 0), workspaceCount: Number(row.workspace_count ?? 0) };
}

async function adminOrForbidden(c: any) {
  const current = await requireAdmin(c);
  return current ?? error(c, 403, "FORBIDDEN", "管理者権限が必要です");
}

async function systemAdminOrForbidden(c: any) {
  const current = await requireAdmin(c);
  return current ?? error(c, 403, "FORBIDDEN", "システム管理者権限が必要です");
}

async function activeSystemAdminCount(db: D1Database) {
  const row = await db.prepare("SELECT COUNT(*) AS count FROM users WHERE (account_type = 'system_admin' OR role = 'admin') AND disabled_at IS NULL AND suspended_at IS NULL").first<{ count: number }>();
  return Number(row?.count ?? 0);
}

function writeUserAudit(db: D1Database, actorId: string, targetId: string, action: string, details: Record<string, unknown>, now: string) {
  return db.prepare("INSERT INTO audit_events (id, actor_id, entity_type, entity_id, action, details_json, request_id, created_at) VALUES (?1, ?2, 'user', ?3, ?4, ?5, ?6, ?7)").bind(crypto.randomUUID(), actorId, targetId, action, JSON.stringify(details), crypto.randomUUID(), now);
}

async function accountManagerOrForbidden(c: any) {
  const current = await requireAccountManager(c);
  return current ?? error(c, 403, "FORBIDDEN", "アカウント管理権限が必要です");
}

async function fileManagerOrForbidden(c: any) {
  const current = await requireFileManager(c);
  if (current && canManageFiles(current.role)) return current;
  return error(c, 403, "FORBIDDEN", "フォルダ管理権限が必要です");
}

async function workspaceManagerOrForbidden(c: any) {
  const current = await requireWorkspaceManager(c);
  return current ?? error(c, 403, "FORBIDDEN", "ワークスペース管理権限が必要です");
}

const exportTemplatePatterns: Record<string, string> = { aaaa_sp: "%作業実績表（SP派遣用）%", abcs_regular: "ABCS正社員（普通）勤務表%", leave_request: "休暇・遅刻・早退申請書%", sp_report: "作業報告書・作業実績報告書(SP用)%" };
function safeZipPart(value: string) { return value.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").trim().replace(/\.+$/g, "") || "未設定"; }
const exportFormatNames: Record<string, string> = { aaaa_sp: "作業実績表", abcs_regular: "ABCS勤務表", leave_request: "休暇・遅刻・早退申請書", sp_report: "作業報告書" };
function validationIssues(displayName: string, targetMonth: string, format: string, messages: string[]) {
  return messages.map((message) => {
    const separator = message.indexOf("：");
    const field = separator >= 0 ? message.slice(0, separator) : "帳票入力内容";
    return { userName: displayName, targetMonth, report: exportFormatNames[format] ?? format, format, field, message: separator >= 0 ? message.slice(separator + 1) : message };
  });
}

adminRoutes.get("/user-export/subjects", async (c) => {
  const current = await fileManagerOrForbidden(c); if (!current.id) return current;
  const rows = current.role === "system_admin"
    ? await c.env.DB.prepare("SELECT id, display_name, account_type, role, account_category, disabled_at, suspended_at, primary_tenant_id FROM users ORDER BY display_name, id").all()
    : await c.env.DB.prepare("SELECT id, display_name, account_type, role, account_category, disabled_at, suspended_at, primary_tenant_id FROM users WHERE disabled_at IS NULL AND (primary_tenant_id = ?1 OR (primary_tenant_id IS NULL AND ?1 IS NULL)) AND COALESCE(account_type, role) NOT IN ('system_admin','admin','system_operator') ORDER BY display_name, id").bind(current.tenantId ?? null).all();
  const users = (rows.results as Array<Record<string, unknown>>).map((row) => {
    const role = row.account_type ?? (row.role === "admin" ? "system_admin" : row.role === "approver" ? "verifier" : "member");
    const category = row.account_category as "ABC" | "Bees" | "ABCS" | "SP" | null;
    return { id: row.id, displayName: row.display_name, role, accountCategory: category, disabled: Boolean(row.disabled_at), suspended: Boolean(row.suspended_at), formats: allowedExportFormats(category) };
  });
  return c.json({ users });
});

adminRoutes.post("/user-export", async (c) => {
  const current = await fileManagerOrForbidden(c); if (!current.id) return current;
  const body = await c.req.json().catch(() => null) as { targetMonth?: unknown; selections?: unknown } | null;
  const targetMonth = typeof body?.targetMonth === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(body.targetMonth) ? body.targetMonth : null;
  const selections = Array.isArray(body?.selections) ? body.selections : [];
  if (!targetMonth || !selections.length || selections.length > 100) return error(c, 400, "VALIDATION_ERROR", "対象年月と出力対象を確認してください");
  const requested = selections.filter((item): item is { userId: string; format: string } => Boolean(item && typeof item === "object" && typeof (item as any).userId === "string" && typeof (item as any).format === "string"));
  if (!requested.length) return error(c, 400, "VALIDATION_ERROR", "出力対象を確認してください");
  const validationErrors: Array<Record<string, unknown>> = [];
  for (const selection of requested) {
    const parsedFormat = AttendanceExportFormatSchema.safeParse(selection.format); if (!parsedFormat.success) return error(c, 403, "FORBIDDEN", "指定された帳票は利用できません");
    const row = await c.env.DB.prepare("SELECT id, display_name, account_type, role, account_category, disabled_at, suspended_at, primary_tenant_id FROM users WHERE id = ?1").bind(selection.userId).first() as Record<string, unknown> | null;
    if (!row || (current.role === "verifier" && (row.disabled_at || row.suspended_at || ["system_admin", "system_operator", "admin"].includes(String(row.account_type ?? row.role)) || (current.tenantId ?? null) !== (row.primary_tenant_id ?? null)))) return error(c, 404, "NOT_FOUND", "出力対象が見つかりません");
    const category = row.account_category as "ABC" | "Bees" | "ABCS" | "SP" | null;
    if (!canUseExportFormat(category, parsedFormat.data)) return error(c, 403, "FORBIDDEN", "対象ユーザーの所属カテゴリーではこの帳票を出力できません");
    if (parsedFormat.data !== "abcs_regular") continue;
    const [profile, entries, report, monthlyInput] = await Promise.all([
      c.env.DB.prepare("SELECT p.*, u.display_name FROM attendance_profiles p JOIN users u ON u.id = p.user_id WHERE p.user_id = ?1").bind(selection.userId).first(),
      c.env.DB.prepare("SELECT work_date, start_time, end_time, break_minutes, work_code, ordinary_break_minutes, night_break_minutes, project_name, note FROM attendance_entries WHERE user_id = ?1 AND target_month = ?2 ORDER BY work_date").bind(selection.userId, targetMonth).all(),
      c.env.DB.prepare("SELECT overtime_comment FROM monthly_reports WHERE user_id = ?1 AND target_month = ?2").bind(selection.userId, targetMonth).first(),
      c.env.DB.prepare("SELECT overtime_comment FROM attendance_monthly_inputs WHERE user_id = ?1 AND target_month = ?2").bind(selection.userId, targetMonth).first(),
    ]);
    const validation = validateAbcsAttendanceExport(profile as Record<string, unknown> | null, (entries.results ?? []) as Array<Record<string, unknown>>, targetMonth, effectiveOvertimeComment(report as Record<string, unknown> | null, monthlyInput as Record<string, unknown> | null));
    validationErrors.push(...validationIssues(String(row.display_name), targetMonth, parsedFormat.data, validation.errors));
  }
  if (validationErrors.length) return error(c, 422, "VALIDATION_ERROR", "入力内容を確認してください", { errors: validationErrors });
  if (c.req.query("validate") === "1") return c.json({ ok: true, errors: [] });
  const files: Record<string, Uint8Array> = {};
  const usedFolders = new Map<string, number>();
  const folderByUser = new Map<string, string>();
  let reportCount = 0;
  for (const selection of requested) {
    const parsedFormat = AttendanceExportFormatSchema.safeParse(selection.format); if (!parsedFormat.success) return error(c, 403, "FORBIDDEN", "指定された帳票は利用できません");
    const row = await c.env.DB.prepare("SELECT id, display_name, account_type, role, account_category, disabled_at, suspended_at, primary_tenant_id FROM users WHERE id = ?1").bind(selection.userId).first() as Record<string, unknown> | null;
    if (!row || (current.role === "verifier" && (row.disabled_at || row.suspended_at || ["system_admin", "system_operator", "admin"].includes(String(row.account_type ?? row.role)) || (current.tenantId ?? null) !== (row.primary_tenant_id ?? null)))) return error(c, 404, "NOT_FOUND", "出力対象が見つかりません");
    const category = row.account_category as "ABC" | "Bees" | "ABCS" | "SP" | null;
    if (!canUseExportFormat(category, parsedFormat.data)) return error(c, 403, "FORBIDDEN", "対象ユーザーの所属カテゴリーではこの帳票を出力できません");
    const pattern = exportTemplatePatterns[parsedFormat.data];
    const template = await c.env.DB.prepare("SELECT name, r2_key FROM templates WHERE active = 1 AND (export_format = ?1 OR (export_format IS NULL AND name LIKE ?2)) ORDER BY created_at DESC LIMIT 1").bind(parsedFormat.data, pattern).first() as { name: string; r2_key: string } | null;
    if (!template) return error(c, 503, "TEMPLATE_NOT_CONFIGURED", "出力テンプレートが未登録です");
    const object = await c.env.FILES.get(template.r2_key); if (!object) return error(c, 503, "TEMPLATE_NOT_CONFIGURED", "出力テンプレートを読み込めません");
    const [profile, entries, leaveRequests, expenses, report, monthlyInput] = await Promise.all([
      c.env.DB.prepare("SELECT p.*, u.display_name FROM attendance_profiles p JOIN users u ON u.id = p.user_id WHERE p.user_id = ?1").bind(selection.userId).first(),
      c.env.DB.prepare("SELECT work_date, start_time, end_time, break_minutes, work_code, ordinary_break_minutes, night_break_minutes, project_name, note FROM attendance_entries WHERE user_id = ?1 AND target_month = ?2 ORDER BY work_date").bind(selection.userId, targetMonth).all(),
      c.env.DB.prepare("SELECT start_date, end_date, leave_type, reason, status FROM leave_requests WHERE user_id = ?1 AND target_month = ?2 ORDER BY start_date").bind(selection.userId, targetMonth).all(),
      c.env.DB.prepare("SELECT expense_date, category, amount, description, receipt, business_name, reason, usage_period AS usage_institution, origin, destination, unit_price, quantity, billing_company FROM expense_items WHERE user_id = ?1 AND target_month = ?2 ORDER BY updated_at, id").bind(selection.userId, targetMonth).all(),
      c.env.DB.prepare("SELECT summary, achievements, next_steps, overtime_comment FROM monthly_reports WHERE user_id = ?1 AND target_month = ?2").bind(selection.userId, targetMonth).first(),
      c.env.DB.prepare("SELECT overtime_comment FROM attendance_monthly_inputs WHERE user_id = ?1 AND target_month = ?2").bind(selection.userId, targetMonth).first(),
    ]);
    const entryRows = (entries.results ?? []) as Array<Record<string, unknown>>;
    if (parsedFormat.data === "abcs_regular") { const validation = validateAbcsAttendanceExport(profile as Record<string, unknown> | null, entryRows, targetMonth, effectiveOvertimeComment(report as Record<string, unknown> | null, monthlyInput as Record<string, unknown> | null)); if (validation.errors.length) return error(c, 422, "VALIDATION_ERROR", validation.errors.join("\n")); }
    const effectiveMonthlyInput = { ...((monthlyInput as Record<string, unknown> | null) ?? {}), overtime_comment: effectiveOvertimeComment(report as Record<string, unknown> | null, monthlyInput as Record<string, unknown> | null) };
    const workbook = createAttendanceWorkbookFromTemplate(new Uint8Array(await object.arrayBuffer()), { format: parsedFormat.data, month: targetMonth, generatedAt: new Date().toISOString(), displayName: String(row.display_name), profile: profile ?? { display_name: row.display_name }, entries: entryRows, leaveRequests: leaveRequests.results ?? [], expenses: expenses.results ?? [], report, monthlyInput: effectiveMonthlyInput, submissionReady: parsedFormat.data === "abcs_regular", validationWarnings: [] });
    let folder = folderByUser.get(selection.userId); if (!folder) { const base = safeZipPart(String(row.display_name)); const count = (usedFolders.get(base) ?? 0) + 1; usedFolders.set(base, count); folder = count > 1 ? `${base} (${count})` : base; folderByUser.set(selection.userId, folder); }
    const filename = attendanceFilename(parsedFormat.data, targetMonth, String(row.display_name), template.name, String((profile as Record<string, unknown> | null)?.project_name ?? ""));
    files[`${folder}/${safeZipPart(filename)}`] = workbook; reportCount++;
  }
  const zip = zipSync(files, { level: 6 });
  const now = new Date().toISOString(); await c.env.DB.prepare("INSERT INTO audit_events (id, actor_id, entity_type, entity_id, action, details_json, request_id, created_at) VALUES (?1, ?2, 'attendance_export', ?3, 'bulk_export', ?4, ?5, ?6)").bind(crypto.randomUUID(), current.id, targetMonth, JSON.stringify({ targetMonth, userCount: new Set(requested.map((item) => item.userId)).size, reportCount }), crypto.randomUUID(), now).run();
  return new Response(zip as unknown as BodyInit, { headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`${targetMonth.replace("-", "")}_勤務表.zip`)}`, "Cache-Control": "private, no-store" } });
});

async function categoryProfileFields(c: any, category: string) {
  const rows = await c.env.DB.prepare("SELECT field_name, enabled FROM account_category_profile_fields WHERE account_category = ?1").bind(category).all() as { results: Array<Record<string, unknown>> };
  if (!rows.results.length) return new Set(defaultProfileFieldsByCategory[category as keyof typeof defaultProfileFieldsByCategory] ?? []);
  return new Set(rows.results.filter((row) => Number(row.enabled) === 1).map((row) => String(row.field_name)));
}

adminRoutes.get("/category-profile-fields", async (c) => {
  const current = await accountManagerOrForbidden(c); if (!current.id) return current;
  const categories = await Promise.all(accountCategories.map(async (category) => ({ category, fields: [...await categoryProfileFields(c, category)] })));
  return c.json({ definitions: profileFieldDefinitions.map(([field, label]) => ({ field, label })), categories });
});

adminRoutes.put("/category-profile-fields/:category", async (c) => {
  const current = await accountManagerOrForbidden(c); if (!current.id) return current;
  const category = c.req.param("category"); if (!accountCategories.includes(category as typeof accountCategories[number])) return error(c, 400, "VALIDATION_ERROR", "所属カテゴリーを確認してください");
  const body = await c.req.json().catch(() => null) as { fields?: unknown } | null;
  const fields = Array.isArray(body?.fields) && body.fields.every((field) => typeof field === "string") ? body.fields as string[] : null;
  const knownFields = new Set<string>(profileFieldDefinitions.map(([field]) => field));
  if (!fields || fields.some((field) => !knownFields.has(field))) return error(c, 400, "VALIDATION_ERROR", "入力項目の設定を確認してください");
  const now = new Date().toISOString();
  await c.env.DB.batch(profileFieldDefinitions.map(([field]) => c.env.DB.prepare("INSERT INTO account_category_profile_fields (account_category, field_name, enabled, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(account_category, field_name) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at").bind(category, field, fields.includes(field) ? 1 : 0, now)));
  await c.env.DB.prepare("INSERT INTO audit_events (id, actor_id, entity_type, entity_id, action, details_json, request_id, created_at) VALUES (?1, ?2, 'account_category_profile_fields', ?3, 'update', ?4, ?5, ?6)").bind(crypto.randomUUID(), current.id, category, JSON.stringify({ category, fields }), crypto.randomUUID(), now).run();
  return c.json({ ok: true, category, fields });
});

adminRoutes.get("/users", async (c) => {
  const current = await accountManagerOrForbidden(c);
  if (!current.id) return current;
  const q = (c.req.query("q") ?? "").trim();
  const role = c.req.query("role") ?? "";
  const accountCategory = c.req.query("accountCategory") ?? "";
  const tenantId = c.req.query("tenantId") ?? "";
  const status = c.req.query("status") ?? "";
  const sort = ["display_name", "login_id", "role", "created_at"].includes(c.req.query("sort") ?? "") ? c.req.query("sort")! : "display_name";
  const order = c.req.query("order") === "desc" ? "DESC" : "ASC";
  const where = ["1 = 1"];
  const values: string[] = [];
  if (q) { where.push("(u.login_id LIKE ? OR u.display_name LIKE ?)"); values.push(`%${q}%`, `%${q}%`); }
  if (["system_admin", "system_operator", "verifier", "member"].includes(role)) { where.push("u.account_type = ?"); values.push(role); }
  if (accountCategory === "" || AccountCategorySchema.safeParse(accountCategory).success) { if (accountCategory) { where.push("u.account_category = ?"); values.push(accountCategory); } }
  if (tenantId) { where.push("u.primary_tenant_id = ?"); values.push(tenantId); }
  if (status === "active") where.push("u.disabled_at IS NULL AND u.suspended_at IS NULL");
  if (status === "suspended") where.push("u.suspended_at IS NOT NULL AND u.disabled_at IS NULL");
  if (status === "disabled") where.push("u.disabled_at IS NOT NULL");
  const rows = await c.env.DB.prepare(`SELECT u.id, u.login_id, u.display_name, u.role, u.account_type, u.account_category, u.primary_tenant_id, t.name AS tenant_name, GROUP_CONCAT(tm.tenant_id) AS tenant_ids, GROUP_CONCAT(tall.name, '、') AS tenant_names, u.disabled_at, u.suspended_at, u.two_factor_required, u.two_factor_enrolled_at, COALESCE(uo.enabled, 0) AS onboarding_enabled, COALESCE(uo.required, 0) AS onboarding_required, COALESCE(uo.status, 'completed') AS onboarding_status, COALESCE(uo.current_step, '') AS onboarding_current_step, uo.completed_at AS onboarding_completed_at, COALESCE(uo.tour_version, 'v1') AS onboarding_tour_version, CASE WHEN u.two_factor_enrolled_at IS NOT NULL THEN 0 WHEN EXISTS (SELECT 1 FROM audit_events ae WHERE ae.entity_type = 'user' AND ae.entity_id = u.id AND ae.action = 'two_factor_reset') THEN 1 ELSE 0 END AS two_factor_reset_pending FROM users u LEFT JOIN tenants t ON t.id = u.primary_tenant_id LEFT JOIN tenant_members tm ON tm.user_id = u.id LEFT JOIN tenants tall ON tall.id = tm.tenant_id AND tall.deleted_at IS NULL LEFT JOIN user_onboarding uo ON uo.user_id = u.id WHERE ${where.join(" AND ")} GROUP BY u.id ORDER BY u.${sort} ${order}`).bind(...values).all<Record<string, unknown>>();
  return c.json({ users: rows.results.map(user) });
});

adminRoutes.get("/tenants", async (c) => {
  const current = await accountManagerOrForbidden(c);
  if (!current.id) return current;
  const rows = await c.env.DB.prepare("SELECT t.id, t.name, COUNT(DISTINCT tm.user_id) AS member_count, COUNT(DISTINCT w.id) AS workspace_count FROM tenants t LEFT JOIN tenant_members tm ON tm.tenant_id = t.id LEFT JOIN workspaces w ON w.tenant_id = t.id AND w.deleted_at IS NULL WHERE t.deleted_at IS NULL GROUP BY t.id ORDER BY t.name").all<Record<string, unknown>>();
  return c.json({ tenants: rows.results.map(tenant) });
});

adminRoutes.post("/tenants", async (c) => {
  const current = await accountManagerOrForbidden(c);
  if (!current.id) return current;
  const body = await c.req.json().catch(() => null) as { name?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 100) return error(c, 400, "VALIDATION_ERROR", "テナント名を確認してください");
  const id = crypto.randomUUID();
  try {
    await c.env.DB.prepare("INSERT INTO tenants (id, name, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)").bind(id, name, new Date().toISOString()).run();
  } catch {
    return error(c, 409, "CONFLICT", "そのテナント名はすでに使われています");
  }
  return c.json({ tenant: { id, name, memberCount: 0, workspaceCount: 0 } }, 201);
});

adminRoutes.delete("/tenants/:id", async (c) => {
  const current = await accountManagerOrForbidden(c);
  if (!current.id) return current;
  if (c.req.param("id") === "00000000-0000-4000-8000-000000000001") return error(c, 400, "VALIDATION_ERROR", "既定テナントは削除できません");
  const result = await c.env.DB.prepare("UPDATE tenants SET deleted_at = COALESCE(deleted_at, ?1), updated_at = ?1 WHERE id = ?2 AND deleted_at IS NULL").bind(new Date().toISOString(), c.req.param("id")).run();
  if (!result.meta.changes) return error(c, 404, "NOT_FOUND", "テナントが見つかりません");
  return c.body(null, 204);
});

adminRoutes.post("/users", async (c) => {
  const current = await accountManagerOrForbidden(c);
  if (!current.id) return current;
  const parsed = AdminUserCreateRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success || parsed.data.password !== parsed.data.passwordConfirmation) return error(c, 400, "VALIDATION_ERROR", "入力内容を確認してください。パスワードは英字・数字・記号を含む8〜20文字で、確認入力と一致させてください");
  if (parsed.success && parsed.data.role === "system_admin" && current.role !== "system_admin") return error(c, 403, "FORBIDDEN", "システム管理者を作成できるのはシステム管理者だけです");
  const existing = await c.env.DB.prepare("SELECT id FROM users WHERE login_id = ?1").bind(parsed.data.loginId).first();
  if (existing) return error(c, 409, "CONFLICT", "そのログインIDはすでに使われています");
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const tenantIds = Array.from(new Set(parsed.data.tenantIds?.length ? parsed.data.tenantIds : parsed.data.tenantId ? [parsed.data.tenantId] : []));
  if (tenantIds.length) {
    const placeholders = tenantIds.map(() => "?").join(",");
    const targetTenants = await c.env.DB.prepare(`SELECT id FROM tenants WHERE id IN (${placeholders}) AND deleted_at IS NULL`).bind(...tenantIds).all<{ id: string }>();
    if (targetTenants.results.length !== tenantIds.length) return error(c, 400, "VALIDATION_ERROR", "テナントを確認してください");
  }
  const tenantId = tenantIds[0] ?? null;
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO users (id, login_id, display_name, role, account_type, account_category, primary_tenant_id, two_factor_required, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)").bind(id, parsed.data.loginId, parsed.data.displayName, parsed.data.role === "system_admin" ? "admin" : parsed.data.role === "verifier" ? "approver" : "employee", parsed.data.role, parsed.data.accountCategory ?? null, tenantId, parsed.data.role === "system_admin" ? 0 : parsed.data.twoFactorRequired === false ? 0 : 1, now),
    c.env.DB.prepare("INSERT INTO password_credentials (user_id, hash, algorithm, params_json, updated_at) VALUES (?1, ?2, 'pbkdf2-sha256', '{\"iterations\":100000,\"hash\":\"SHA-256\",\"keyLength\":256}', ?3)").bind(id, await hashPassword(parsed.data.password), now),
    c.env.DB.prepare("INSERT INTO user_onboarding (user_id, enabled, required, status, current_step, tour_version, created_at, updated_at) VALUES (?1, ?2, ?3, 'pending', '', 'v1', ?4, ?4)").bind(id, parsed.data.onboardingEnabled === false ? 0 : 1, parsed.data.onboardingRequired === true ? 1 : 0, now),
    ...tenantIds.map((assignedTenantId) => c.env.DB.prepare("INSERT INTO tenant_members (tenant_id, user_id, created_at) VALUES (?1, ?2, ?3)").bind(assignedTenantId, id, now)),
  ]);
  return c.json({ user: { id, loginId: parsed.data.loginId, displayName: parsed.data.displayName, role: parsed.data.role, accountCategory: parsed.data.accountCategory ?? null, tenantId, disabledAt: null } }, 201);
});

adminRoutes.patch("/users/:id", async (c) => {
  const current = await accountManagerOrForbidden(c);
  if (!current.id) return current;
  const parsed = AdminUserUpdateRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success || !parsed.data.displayName && !parsed.data.loginId && !parsed.data.role && parsed.data.accountCategory === undefined && parsed.data.twoFactorRequired === undefined && parsed.data.onboardingEnabled === undefined && parsed.data.onboardingRequired === undefined && !parsed.data.tenantId && !parsed.data.tenantIds) return error(c, 400, "VALIDATION_ERROR", "アカウント情報を確認してください");
  if (parsed.data.role === "system_admin" && current.role !== "system_admin") return error(c, 403, "FORBIDDEN", "システム管理者の変更はシステム管理者だけが行えます");
  if (parsed.data.accountCategory !== undefined && parsed.data.accountCategory !== null && !AccountCategorySchema.safeParse(parsed.data.accountCategory).success) return error(c, 400, "VALIDATION_ERROR", "所属カテゴリーを確認してください");
  if (parsed.data.loginId) {
    const duplicate = await c.env.DB.prepare("SELECT id FROM users WHERE login_id = ?1 AND id <> ?2").bind(parsed.data.loginId, c.req.param("id")).first();
    if (duplicate) return error(c, 409, "CONFLICT", "そのログインIDはすでに使われています");
  }
  const legacyRole = parsed.data.role === undefined ? null : parsed.data.role === "system_admin" ? "admin" : parsed.data.role === "verifier" ? "approver" : "employee";
  const assignedTenantIds = Array.from(new Set(parsed.data.tenantIds?.length ? parsed.data.tenantIds : parsed.data.tenantId ? [parsed.data.tenantId] : []));
  const targetTenantId = assignedTenantIds[0];
  if (assignedTenantIds.length) {
    const tenantRows = await c.env.DB.prepare(`SELECT id FROM tenants WHERE id IN (${assignedTenantIds.map(() => "?").join(",")}) AND deleted_at IS NULL`).bind(...assignedTenantIds).all();
    if (tenantRows.results.length !== assignedTenantIds.length) return error(c, 400, "VALIDATION_ERROR", "テナントを確認してください");
  }
  const target = await c.env.DB.prepare("SELECT login_id, display_name, account_type, account_category, two_factor_required FROM users WHERE id = ?1").bind(c.req.param("id")).first<Record<string, unknown>>();
  if (!target) return error(c, 404, "NOT_FOUND", "ユーザーが見つかりません");
  if (parsed.data.twoFactorRequired !== undefined && (target.account_type === "system_admin" || target.account_type === "system_admin" || target.account_type === "admin")) return error(c, 400, "VALIDATION_ERROR", "システム管理者には二段階認証を設定できません");
  const now = new Date().toISOString();
  const result = await c.env.DB.prepare("UPDATE users SET login_id = COALESCE(?1, login_id), display_name = COALESCE(?2, display_name), role = COALESCE(?3, role), account_type = COALESCE(?4, account_type), account_category = CASE WHEN ?5 THEN ?6 ELSE account_category END, primary_tenant_id = COALESCE(?7, primary_tenant_id), two_factor_required = COALESCE(?8, two_factor_required), updated_at = ?9 WHERE id = ?10").bind(parsed.data.loginId ?? null, parsed.data.displayName ?? null, legacyRole, parsed.data.role ?? null, parsed.data.accountCategory !== undefined ? 1 : 0, parsed.data.accountCategory ?? null, targetTenantId ?? null, parsed.data.twoFactorRequired === undefined ? null : parsed.data.twoFactorRequired ? 1 : 0, now, c.req.param("id")).run();
  if (!result.meta.changes) return error(c, 404, "NOT_FOUND", "ユーザーが見つかりません");
  if (parsed.data.role !== undefined || parsed.data.accountCategory !== undefined || parsed.data.twoFactorRequired !== undefined || targetTenantId !== undefined) {
    await c.env.DB.prepare("UPDATE sessions SET revoked_at = COALESCE(revoked_at, ?1) WHERE user_id = ?2").bind(now, c.req.param("id")).run();
  }
  if (assignedTenantIds.length) {
    await c.env.DB.prepare("DELETE FROM tenant_members WHERE user_id = ?1").bind(c.req.param("id")).run();
    await c.env.DB.batch(assignedTenantIds.map((assignedTenantId) => c.env.DB.prepare("INSERT INTO tenant_members (tenant_id, user_id, created_at) VALUES (?1, ?2, ?3)").bind(assignedTenantId, c.req.param("id"), new Date().toISOString())));
  }
  await c.env.DB.prepare("INSERT INTO audit_events (id, actor_id, entity_type, entity_id, action, details_json, request_id, created_at) VALUES (?1, ?2, 'user', ?3, 'update', ?4, ?5, ?6)").bind(crypto.randomUUID(), current.id, c.req.param("id"), JSON.stringify({ before: { loginId: target.login_id, displayName: target.display_name, role: target.account_type, accountCategory: target.account_category ?? null, twoFactorRequired: target.two_factor_required !== 0 }, after: parsed.data }), crypto.randomUUID(), now).run();
  return c.json({ ok: true });
});

adminRoutes.post("/users/:id/password", async (c) => {
  const current = await accountManagerOrForbidden(c);
  if (!current.id) return current;
  const body = await c.req.json().catch(() => null);
  const parsed = body && typeof body.password === "string" && typeof body.passwordConfirmation === "string" && PasswordPolicySchema.safeParse(body.password).success ? { data: body } : null;
  if (!parsed || parsed.data.password !== parsed.data.passwordConfirmation) return error(c, 400, "VALIDATION_ERROR", "パスワードは英字・数字・記号を含む8〜20文字で、確認入力と一致させてください");
  const result = await c.env.DB.prepare("UPDATE password_credentials SET hash = ?1, updated_at = ?2, failed_attempts = 0, blocked_until = NULL WHERE user_id = ?3").bind(await hashPassword(parsed.data.password), new Date().toISOString(), c.req.param("id")).run();
  if (!result.meta.changes) return error(c, 404, "NOT_FOUND", "ユーザーが見つかりません");
  await c.env.DB.prepare("UPDATE sessions SET revoked_at = COALESCE(revoked_at, ?1) WHERE user_id = ?2").bind(new Date().toISOString(), c.req.param("id")).run();
  return c.body(null, 204);
});

adminRoutes.patch("/users/:id/2fa", async (c) => {
  const current = await accountManagerOrForbidden(c);
  if (!current.id) return current;
  const body = await c.req.json().catch(() => null) as { required?: unknown } | null;
  if (typeof body?.required !== "boolean") return error(c, 400, "VALIDATION_ERROR", "二段階認証の設定を確認してください");
  const target = await c.env.DB.prepare("SELECT account_type, role FROM users WHERE id = ?1").bind(c.req.param("id")).first<{ account_type?: string; role?: string }>();
  if (!target) return error(c, 404, "NOT_FOUND", "ユーザーが見つかりません");
  if (target.account_type === "system_admin" || target.role === "admin") return error(c, 400, "VALIDATION_ERROR", "システム管理者には二段階認証を設定できません");
  await c.env.DB.prepare("UPDATE users SET two_factor_required = ?1, updated_at = ?2 WHERE id = ?3").bind(body.required ? 1 : 0, new Date().toISOString(), c.req.param("id")).run();
  return c.json({ ok: true, required: body.required });
});

adminRoutes.post("/users/:id/2fa/reset", async (c) => {
  const current = await accountManagerOrForbidden(c);
  if (!current.id) return current;
  const targetId = c.req.param("id");
  const target = await c.env.DB.prepare("SELECT id, login_id, display_name, account_type, role, two_factor_required, two_factor_enrolled_at, disabled_at FROM users WHERE id = ?1").bind(targetId).first<{ id: string; login_id: string; display_name: string; account_type?: string; role?: string; two_factor_required: number; two_factor_enrolled_at: string | null; disabled_at: string | null }>();
  if (!target || target.disabled_at) return error(c, 404, "NOT_FOUND", "ユーザーが見つかりません");
  if (target.account_type === "system_admin" || target.role === "admin") return error(c, 400, "VALIDATION_ERROR", "システム管理者の二段階認証はリセットできません");
  if (!target.two_factor_enrolled_at) return error(c, 409, "TWO_FACTOR_NOT_ENROLLED", "二段階認証は未設定のためリセットできません");
  const now = new Date().toISOString();
  const cleared = await c.env.DB.prepare("UPDATE users SET two_factor_secret = NULL, two_factor_enrolled_at = NULL, updated_at = ?1 WHERE id = ?2 AND disabled_at IS NULL AND two_factor_enrolled_at IS NOT NULL AND account_type != 'system_admin' AND COALESCE(role, '') != 'admin'").bind(now, targetId).run();
  if (!cleared.meta.changes) return error(c, 409, "TWO_FACTOR_NOT_ENROLLED", "二段階認証は未設定のためリセットできません");
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE sessions SET revoked_at = COALESCE(revoked_at, ?1) WHERE user_id = ?2 AND revoked_at IS NULL AND (created_at IS NULL OR created_at <= ?1)").bind(now, targetId),
    c.env.DB.prepare("DELETE FROM two_factor_recovery_codes WHERE user_id = ?1 AND created_at <= ?2").bind(targetId, now),
    writeUserAudit(c.env.DB, current.id, targetId, "two_factor_reset", { loginId: target.login_id, displayName: target.display_name, twoFactorRequired: target.two_factor_required !== 0 }, now),
  ]);
  return c.json({ ok: true, twoFactorRequired: target.two_factor_required !== 0, twoFactorEnrolled: false, twoFactorStatus: "pending_reenroll" });
});

adminRoutes.delete("/users/:id", async (c) => {
  const current = await accountManagerOrForbidden(c);
  if (!current.id) return current;
  const targetId = c.req.param("id");
  if (current.id === targetId) return error(c, 400, "VALIDATION_ERROR", "自分自身は無効化できません");
  const target = await c.env.DB.prepare("SELECT id, login_id, display_name, account_type, role, disabled_at, suspended_at FROM users WHERE id = ?1").bind(targetId).first<Record<string, unknown>>();
  if (!target) return error(c, 404, "NOT_FOUND", "ユーザーが見つかりません");
  if (target.disabled_at) return error(c, 409, "CONFLICT", "このアカウントはすでに削除済みです");
  if ((target.account_type === "system_admin" || target.role === "admin") && await activeSystemAdminCount(c.env.DB) <= 1) return error(c, 409, "LAST_SYSTEM_ADMIN", "最後の有効なシステム管理者は無効化できません");
  const now = new Date().toISOString();
  const result = await c.env.DB.batch([
    c.env.DB.prepare("UPDATE users SET disabled_at = ?1, suspended_at = NULL, updated_at = ?1 WHERE id = ?2 AND disabled_at IS NULL").bind(now, targetId),
    c.env.DB.prepare("UPDATE sessions SET revoked_at = COALESCE(revoked_at, ?1) WHERE user_id = ?2").bind(now, targetId),
    writeUserAudit(c.env.DB, current.id, targetId, "disable", { loginId: target.login_id, displayName: target.display_name }, now),
  ]);
  const userUpdate = result[0] as D1Result<unknown>;
  if (!userUpdate.meta.changes) return error(c, 404, "NOT_FOUND", "ユーザーが見つかりません");
  return c.body(null, 204);
});

adminRoutes.patch("/users/:id/restore", async (c) => {
  const current = await accountManagerOrForbidden(c);
  if (!current.id) return current;
  const targetId = c.req.param("id");
  const target = await c.env.DB.prepare("SELECT id, login_id, display_name, disabled_at FROM users WHERE id = ?1").bind(targetId).first<Record<string, unknown>>();
  if (!target) return error(c, 404, "NOT_FOUND", "ユーザーが見つかりません");
  if (!target.disabled_at) return error(c, 409, "CONFLICT", "削除済みアカウントではありません");
  const now = new Date().toISOString();
  const result = await c.env.DB.batch([
    c.env.DB.prepare("UPDATE users SET disabled_at = NULL, suspended_at = ?1, updated_at = ?1 WHERE id = ?2 AND disabled_at IS NOT NULL").bind(now, targetId),
    writeUserAudit(c.env.DB, current.id, targetId, "restore", { loginId: target.login_id, displayName: target.display_name, restoredAs: "suspended" }, now),
  ]);
  if (!(result[0] as D1Result<unknown>).meta.changes) return error(c, 404, "NOT_FOUND", "ユーザーが見つかりません");
  return c.json({ ok: true, suspended: true });
});

adminRoutes.delete("/users/:id/permanent", async (c) => {
  const current = await systemAdminOrForbidden(c);
  if (!current.id) return current;
  const targetId = c.req.param("id");
  if (current.id === targetId) return error(c, 400, "VALIDATION_ERROR", "自分自身は完全削除できません");
  const target = await c.env.DB.prepare("SELECT id, login_id, display_name, disabled_at FROM users WHERE id = ?1").bind(targetId).first<Record<string, unknown>>();
  if (!target) return error(c, 404, "NOT_FOUND", "ユーザーが見つかりません");
  if (!target.disabled_at) return error(c, 409, "ACCOUNT_NOT_DISABLED", "完全削除できるのは論理削除済みアカウントだけです");

  const checks: Array<[string, string]> = [
    ["attendance_entries", "勤怠実績"],
    ["leave_requests", "休暇・遅刻・早退申請"],
    ["expense_items", "経費精算"],
    ["monthly_reports", "月次報告書"],
    ["attendance_submissions", "勤怠申請"],
    ["attendance_monthly_inputs", "月次勤怠入力"],
    ["timesheets", "旧形式の勤務表"],
    ["file_versions", "勤務表ファイル履歴"],
    ["submissions", "提出履歴"],
    ["documents", "文書"],
    ["approver_assignments", "承認者割り当て"],
    ["workspaces", "ワークスペース"],
    ["folders", "フォルダ"],
    ["templates", "共有帳票テンプレート"],
  ];
  const blocking = (await Promise.all(checks.map(async ([table, label]) => {
    const column = table === "approver_assignments" ? "approver_id = ?1 OR employee_id = ?1"
      : table === "workspaces" ? "created_by = ?1"
      : table === "folders" ? "owner_user_id = ?1 OR created_by = ?1"
      : table === "templates" ? "created_by = ?1"
      : table === "file_versions" ? "created_by = ?1"
      : table === "submissions" ? "submitted_by = ?1 OR reviewed_by = ?1"
      : table === "documents" ? "owner_user_id = ?1 OR uploaded_by = ?1"
      : table === "timesheets" ? "user_id = ?1 OR lock_user_id = ?1"
      : "user_id = ?1";
    const row = await c.env.DB.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE ${column}`).bind(targetId).first<{ count: number }>();
    const count = Number(row?.count ?? 0);
    return count ? { table, label, count } : null;
  }))).filter((item): item is { table: string; label: string; count: number } => Boolean(item));
  if (blocking.length) return error(c, 409, "ACCOUNT_HAS_DATA", "業務データが存在するため完全削除できません", { blocking });

  const now = new Date().toISOString();
  const statements = [
    writeUserAudit(c.env.DB, current.id, targetId, "permanent_delete", { loginId: target.login_id, displayName: target.display_name, irreversible: true }, now),
    c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?1").bind(targetId),
    c.env.DB.prepare("DELETE FROM password_credentials WHERE user_id = ?1").bind(targetId),
    c.env.DB.prepare("DELETE FROM two_factor_recovery_codes WHERE user_id = ?1").bind(targetId),
    c.env.DB.prepare("DELETE FROM expense_templates WHERE owner_user_id = ?1").bind(targetId),
    c.env.DB.prepare("DELETE FROM attendance_profiles WHERE user_id = ?1").bind(targetId),
    c.env.DB.prepare("DELETE FROM idempotency_records WHERE user_id = ?1").bind(targetId),
    c.env.DB.prepare("DELETE FROM tenant_members WHERE user_id = ?1").bind(targetId),
    c.env.DB.prepare("DELETE FROM workspace_members WHERE user_id = ?1").bind(targetId),
    c.env.DB.prepare("DELETE FROM folder_permissions WHERE user_id = ?1").bind(targetId),
    c.env.DB.prepare("DELETE FROM invitations WHERE created_by = ?1").bind(targetId),
    c.env.DB.prepare("DELETE FROM users WHERE id = ?1 AND disabled_at IS NOT NULL").bind(targetId),
  ];
  const result = await c.env.DB.batch(statements);
  if (!(result.at(-1) as D1Result<unknown>).meta.changes) return error(c, 404, "NOT_FOUND", "削除済みアカウントが見つかりません");
  return c.body(null, 204);
});

adminRoutes.patch("/users/:id/suspension", async (c) => {
  const current = await accountManagerOrForbidden(c);
  if (!current.id) return current;
  if (current.id === c.req.param("id")) return error(c, 400, "VALIDATION_ERROR", "自分自身は停止できません");
  const body = await c.req.json().catch(() => null) as { suspended?: unknown } | null;
  if (typeof body?.suspended !== "boolean") return error(c, 400, "VALIDATION_ERROR", "停止状態を確認してください");
  const target = await c.env.DB.prepare("SELECT login_id, display_name, account_type, role, disabled_at FROM users WHERE id = ?1").bind(c.req.param("id")).first<Record<string, unknown>>();
  if (!target || target.disabled_at) return error(c, 404, "NOT_FOUND", "有効なユーザーが見つかりません");
  if (body.suspended && (target.account_type === "system_admin" || target.role === "admin") && await activeSystemAdminCount(c.env.DB) <= 1) return error(c, 409, "LAST_SYSTEM_ADMIN", "最後の有効なシステム管理者は停止できません");
  const now = new Date().toISOString();
  const result = await c.env.DB.batch([
    c.env.DB.prepare("UPDATE users SET suspended_at = ?1, updated_at = ?2 WHERE id = ?3 AND disabled_at IS NULL").bind(body.suspended ? now : null, now, c.req.param("id")),
    writeUserAudit(c.env.DB, current.id, c.req.param("id"), body.suspended ? "suspend" : "resume", { loginId: target.login_id, displayName: target.display_name }, now),
  ]);
  const userUpdate = result[0] as D1Result<unknown>;
  if (!userUpdate.meta.changes) return error(c, 404, "NOT_FOUND", "有効なユーザーが見つかりません");
  return c.json({ ok: true, suspended: body.suspended });
});

adminRoutes.get("/workspaces", async (c) => {
  const current = await workspaceManagerOrForbidden(c);
  if (!current.id) return current;
  const query = current.role === "verifier"
    ? "SELECT w.id, w.name, w.description, w.created_at, w.tenant_id, t.name AS tenant_name, w.sharing_mode, w.verification_mode, COUNT(wm.user_id) AS member_count FROM workspaces w JOIN tenants t ON t.id = w.tenant_id JOIN tenant_members tm ON tm.tenant_id = w.tenant_id AND tm.user_id = ?1 LEFT JOIN workspace_members wm ON wm.workspace_id = w.id WHERE w.deleted_at IS NULL AND t.deleted_at IS NULL GROUP BY w.id ORDER BY t.name, w.created_at DESC"
    : "SELECT w.id, w.name, w.description, w.created_at, w.tenant_id, t.name AS tenant_name, w.sharing_mode, w.verification_mode, COUNT(wm.user_id) AS member_count FROM workspaces w JOIN tenants t ON t.id = w.tenant_id LEFT JOIN workspace_members wm ON wm.workspace_id = w.id WHERE w.deleted_at IS NULL AND t.deleted_at IS NULL GROUP BY w.id ORDER BY t.name, w.created_at DESC";
  const rows = current.role === "verifier" ? await c.env.DB.prepare(query).bind(current.id).all<Record<string, unknown>>() : await c.env.DB.prepare(query).all<Record<string, unknown>>();
  return c.json({ workspaces: rows.results.map((row) => ({ id: row.id, name: row.name, description: row.description, createdAt: row.created_at, tenantId: row.tenant_id, tenantName: row.tenant_name, sharingMode: row.sharing_mode, verificationMode: row.verification_mode, memberCount: Number(row.member_count) })) });
});

adminRoutes.post("/workspaces", async (c) => {
  const current = await workspaceManagerOrForbidden(c);
  if (!current.id) return current;
  const parsed = WorkspaceCreateRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return error(c, 400, "VALIDATION_ERROR", "ワークスペース名を確認してください");
  const tenantId = parsed.data.tenantId ?? current.tenantId;
  const tenantExists = await c.env.DB.prepare("SELECT id FROM tenants WHERE id = ?1 AND deleted_at IS NULL").bind(tenantId).first();
  if (!tenantExists) return error(c, 400, "VALIDATION_ERROR", "テナントを確認してください");
  if (current.role === "verifier" && !await c.env.DB.prepare("SELECT 1 FROM tenant_members WHERE tenant_id = ?1 AND user_id = ?2").bind(tenantId, current.id).first()) return error(c, 403, "FORBIDDEN", "所属テナント以外には作成できません");
  const memberIds = parsed.data.memberIds.length ? parsed.data.memberIds : (await c.env.DB.prepare("SELECT u.id FROM users u JOIN tenant_members tm ON tm.user_id = u.id AND tm.tenant_id = ?1 WHERE u.disabled_at IS NULL").bind(tenantId).all<{ id: string }>()).results.map((row) => row.id);
  const permissionUserIds = parsed.data.sharingMode === "shared_box" ? Array.from(new Set(parsed.data.permissionUserIds)) : [];
  const permissionUsers = permissionUserIds.length ? await c.env.DB.prepare(`SELECT u.id FROM users u JOIN tenant_members tm ON tm.user_id = u.id AND tm.tenant_id = ?1 WHERE u.disabled_at IS NULL AND u.id IN (${permissionUserIds.map(() => "?").join(",")})`).bind(tenantId, ...permissionUserIds).all<{ id: string }>() : { results: [] };
  if (permissionUsers.results.length !== permissionUserIds.length) return error(c, 400, "VALIDATION_ERROR", "参照権限のユーザーを確認してください");
  const workspaceId = crypto.randomUUID();
  const rootId = crypto.randomUUID();
  const now = new Date().toISOString();
  const statements = [c.env.DB.prepare("INSERT INTO workspaces (id, name, description, created_by, created_at, updated_at, tenant_id, sharing_mode, verification_mode) VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6, ?7, ?8)").bind(workspaceId, parsed.data.name, parsed.data.description ?? null, current.id, now, tenantId, parsed.data.sharingMode, parsed.data.verificationMode), c.env.DB.prepare("INSERT INTO folders (id, name, parent_id, kind, owner_user_id, read_only, created_by, created_at, updated_at, workspace_id, permission_mode) VALUES (?1, ?2, NULL, 'shared', NULL, 0, ?3, ?4, ?4, ?5, ?6)").bind(rootId, parsed.data.name, current.id, now, workspaceId, parsed.data.permissionMode)];
  for (const permissionUserId of permissionUserIds) statements.push(c.env.DB.prepare("INSERT INTO folder_permissions (id, folder_id, user_id, role, can_read, can_write, created_at) VALUES (?1, ?2, ?3, NULL, 1, 0, ?4)").bind(crypto.randomUUID(), rootId, permissionUserId, now));
  for (const memberId of memberIds) {
    statements.push(c.env.DB.prepare("INSERT INTO workspace_members (workspace_id, user_id, created_at) VALUES (?1, ?2, ?3)").bind(workspaceId, memberId, now));
    if (parsed.data.sharingMode === "member_scoped") statements.push(c.env.DB.prepare("INSERT INTO folders (id, name, parent_id, kind, owner_user_id, read_only, created_by, created_at, updated_at, workspace_id, permission_mode) VALUES (?1, ?2, ?3, 'personal', ?4, 0, ?5, ?6, ?6, ?7, 'blacklist')").bind(crypto.randomUUID(), (await c.env.DB.prepare("SELECT display_name FROM users WHERE id = ?1").bind(memberId).first<{ display_name: string }>())?.display_name ?? "メンバー", rootId, memberId, current.id, now, workspaceId));
  }
  await c.env.DB.batch(statements);
  return c.json({ workspace: { id: workspaceId, name: parsed.data.name, description: parsed.data.description ?? null, memberCount: memberIds.length } }, 201);
});

adminRoutes.delete("/workspaces/:id", async (c) => {
  const current = await workspaceManagerOrForbidden(c);
  if (!current.id) return current;
  const result = current.role === "verifier"
    ? await c.env.DB.prepare("UPDATE workspaces SET deleted_at = COALESCE(deleted_at, ?1), updated_at = ?1 WHERE id = ?2 AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM tenant_members tm WHERE tm.tenant_id = workspaces.tenant_id AND tm.user_id = ?3)").bind(new Date().toISOString(), c.req.param("id"), current.id).run()
    : await c.env.DB.prepare("UPDATE workspaces SET deleted_at = COALESCE(deleted_at, ?1), updated_at = ?1 WHERE id = ?2 AND deleted_at IS NULL").bind(new Date().toISOString(), c.req.param("id")).run();
  if (!result.meta.changes) return error(c, 404, "NOT_FOUND", "ワークスペースが見つかりません");
  return c.body(null, 204);
});

adminRoutes.patch("/folders/:id", async (c) => {
  const current = await fileManagerOrForbidden(c);
  if (!current.id) return current;
  const body = await c.req.json().catch(() => null);
  const parsed = body && (body.name === undefined || (typeof body.name === "string" && body.name.trim().length > 0 && body.name.trim().length <= 100)) && (body.readOnly === undefined || typeof body.readOnly === "boolean") && (body.permissionMode === undefined || ["whitelist", "blacklist"].includes(body.permissionMode)) ? { data: body } : null;
  if (!parsed) return error(c, 400, "VALIDATION_ERROR", "フォルダ設定を確認してください");
  const result = await c.env.DB.prepare("UPDATE folders SET name = COALESCE(?1, name), read_only = COALESCE(?2, read_only), permission_mode = COALESCE(?3, permission_mode), updated_at = ?4 WHERE id = ?5").bind(parsed.data.name ?? null, parsed.data.readOnly === undefined ? null : (parsed.data.readOnly ? 1 : 0), parsed.data.permissionMode ?? null, new Date().toISOString(), c.req.param("id")).run();
  if (!result.meta.changes) return error(c, 404, "NOT_FOUND", "フォルダが見つかりません");
  return c.json({ ok: true });
});

adminRoutes.put("/folders/:id/permissions", async (c) => {
  const current = await fileManagerOrForbidden(c);
  if (!current.id) return current;
  const body = await c.req.json().catch(() => null);
  const parsed = body && ["whitelist", "blacklist"].includes(body.mode) && Array.isArray(body.userIds) && body.userIds.every((id: unknown) => typeof id === "string") && (body.canWrite === undefined || typeof body.canWrite === "boolean") ? { data: { ...body, canWrite: body.canWrite ?? false } } : null;
  if (!parsed) return error(c, 400, "VALIDATION_ERROR", "参照権限の設定を確認してください");
  const folderId = c.req.param("id");
  const exists = await c.env.DB.prepare("SELECT id FROM folders WHERE id = ?1").bind(folderId).first();
  if (!exists) return error(c, 404, "NOT_FOUND", "フォルダが見つかりません");
  const statements = [c.env.DB.prepare("UPDATE folders SET permission_mode = ?1, updated_at = ?2 WHERE id = ?3").bind(parsed.data.mode, new Date().toISOString(), folderId), c.env.DB.prepare("DELETE FROM folder_permissions WHERE folder_id = ?1").bind(folderId)];
  for (const userId of parsed.data.userIds) statements.push(c.env.DB.prepare("INSERT INTO folder_permissions (id, folder_id, user_id, role, can_read, can_write, created_at) VALUES (?1, ?2, ?3, NULL, 1, ?4, ?5)").bind(crypto.randomUUID(), folderId, userId, parsed.data.canWrite ? 1 : 0, new Date().toISOString()));
  await c.env.DB.batch(statements);
  return c.json({ ok: true });
});

adminRoutes.get("/audit", async (c) => {
  const current = await accountManagerOrForbidden(c);
  if (!current.id) return current;
  const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 100) || 100, 1), 500);
  const rows = await c.env.DB.prepare(`SELECT a.id, a.entity_type, a.entity_id, a.action, a.details_json, a.request_id, a.created_at, u.login_id AS actor_login_id, u.display_name AS actor_display_name FROM audit_events a LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.created_at DESC LIMIT ?1`).bind(limit).all<Record<string, unknown>>();
  return c.json({ events: rows.results.map((row) => ({ id: row.id, entityType: row.entity_type, entityId: row.entity_id, action: row.action, details: row.details_json, requestId: row.request_id, createdAt: row.created_at, actorLoginId: row.actor_login_id ?? null, actorDisplayName: row.actor_display_name ?? null })) });
});
