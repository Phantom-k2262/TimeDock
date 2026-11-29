import { Hono } from "hono";
import { AttendanceExportFormatSchema } from "@timesheet/shared";
import { allowedExportFormats, canEditProfileField, canUseExportFormat, defaultProfileFieldsByCategory } from "@timesheet/shared/account-policy";
import { getSessionUser } from "../auth/guard";
import { attendanceFilename, createAttendanceWorkbookFromTemplate, effectiveOvertimeComment, summarizeAttendanceEntries, validateAbcsAttendanceExport } from "../attendance/export";
import { logRequestStage } from "../observability";
import { businessDays } from "../attendance/japanese-holidays";
import { normalizeAttendanceWorkCode } from "@timesheet/shared/attendance-work-codes";
import { listAttendanceSubjects, resolveAttendanceSubject } from "../auth/subject-access";
import { leavePresenceRemote, readPresenceRemote, touchPresenceRemote } from "../attendance/presence";

type Bindings = { DB: D1Database; FILES: R2Bucket; APP_ENV: string; PRESENCE?: DurableObjectNamespace };
export const attendanceRoutes = new Hono<{ Bindings: Bindings }>();

function error(c: any, status: 400 | 401 | 403 | 404 | 422 | 503, message: string) {
  return c.json({ error: { code: status === 401 ? "UNAUTHENTICATED" : status === 403 ? "FORBIDDEN" : status === 404 ? "NOT_FOUND" : status === 503 ? "TEMPLATE_NOT_CONFIGURED" : "VALIDATION_ERROR", message, requestId: c.get("requestId") ?? crypto.randomUUID() } }, status);
}
function month(value: unknown) {
  return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : null;
}

export async function deleteAttendanceEntry(db: Pick<D1Database, "prepare">, entryId: string, userId: string) {
  return db.prepare("DELETE FROM attendance_entries WHERE id = ?1 AND user_id = ?2").bind(entryId, userId).run();
}

function validateAttendanceValues(body: Record<string, unknown> | null) {
  if (!body) return { error: "勤務実績の入力を確認してください" };
  if (body.startTime !== undefined && body.startTime !== null && typeof body.startTime !== "string") return { error: "開始時刻を確認してください" };
  if (body.endTime !== undefined && body.endTime !== null && typeof body.endTime !== "string") return { error: "終了時刻を確認してください" };
  const legacyBreakMinutes = Number(body.breakMinutes ?? 0);
  const ordinaryBreakMinutes = Number(body.ordinaryBreakMinutes ?? legacyBreakMinutes);
  const nightBreakMinutes = Number(body.nightBreakMinutes ?? 0);
  const breakMinutes = ordinaryBreakMinutes + nightBreakMinutes;
  if (![ordinaryBreakMinutes, nightBreakMinutes].every((value) => Number.isInteger(value) && value >= 0 && value <= 1440) || breakMinutes > 1440) return { error: "普通休憩・深夜休憩の合計時間を確認してください" };
  const workCode = body.workCode === undefined ? undefined : normalizeAttendanceWorkCode(body.workCode);
  if (workCode === null) return { error: "勤務種類を確認してください" };
  return { ordinaryBreakMinutes, nightBreakMinutes, breakMinutes, workCode };
}

const templatePatterns: Record<string, string> = {
  aaaa_sp: "%作業実績表（SP派遣用）%",
  abcs_regular: "ABCS正社員（普通）勤務表%",
  leave_request: "休暇・遅刻・早退申請書%",
  sp_report: "作業報告書・作業実績報告書(SP用)%",
};

async function attendanceTemplate(c: any, format: string) {
  const pattern = templatePatterns[format];
  if (!pattern) return null;
  const row = await c.env.DB.prepare("SELECT id, name, r2_key FROM templates WHERE active = 1 AND (export_format = ?1 OR (export_format IS NULL AND name LIKE ?2)) ORDER BY created_at DESC LIMIT 1").bind(format, pattern).first() as { id: string; name: string; r2_key: string } | null;
  if (!row) return null;
  const object = await c.env.FILES.get(row.r2_key);
  return object ? { ...row, data: new Uint8Array(await object.arrayBuffer()) } : null;
}

async function currentUser(c: any) {
  const resolved = await resolveAttendanceSubject(c);
  return resolved?.subject ?? null;
}

attendanceRoutes.get("/subjects", async (c) => {
  const result = await listAttendanceSubjects(c);
  if (!result) return error(c, 403, "他ユーザーの勤怠を参照する権限がありません");
  return c.json({ users: result.users });
});

attendanceRoutes.get("/presence", async (c) => {
  const resolved = await resolveAttendanceSubject(c, false); if (!resolved) return error(c, 403, "対象ユーザーを参照する権限がありません");
  const targetMonth = month(c.req.query("month")); if (!targetMonth) return error(c, 400, "対象年月を確認してください");
  const participants = await readPresenceRemote(c.env, { tenantId: resolved.subject.tenantId ?? "none", subjectId: resolved.subject.id, month: targetMonth });
  return c.json({ participants, count: participants.length });
});

attendanceRoutes.post("/presence", async (c) => {
  const resolved = await resolveAttendanceSubject(c, false); if (!resolved) return error(c, 403, "対象ユーザーを参照する権限がありません");
  const targetMonth = month(c.req.query("month")); if (!targetMonth) return error(c, 400, "対象年月を確認してください");
  const body = await c.req.json().catch(() => null) as { editing?: unknown } | null;
  const participants = await touchPresenceRemote(c.env, { actorId: resolved.actor.id, displayName: resolved.actor.displayName, role: resolved.actor.role, subjectId: resolved.subject.id, month: targetMonth, tenantId: resolved.subject.tenantId ?? "none", editing: body?.editing === true });
  return c.json({ ok: true, participants });
});

attendanceRoutes.delete("/presence", async (c) => {
  const resolved = await resolveAttendanceSubject(c, false); if (!resolved) return error(c, 403, "対象ユーザーを参照する権限がありません");
  const targetMonth = month(c.req.query("month")); if (!targetMonth) return error(c, 400, "対象年月を確認してください");
  await leavePresenceRemote(c.env, { tenantId: resolved.subject.tenantId ?? "none", subjectId: resolved.subject.id, month: targetMonth, actorId: resolved.actor.id }); return c.body(null, 204);
});

async function enabledProfileFields(c: any, category: string | null | undefined) {
  if (!category) return null;
  const rows = await c.env.DB.prepare("SELECT field_name, enabled FROM account_category_profile_fields WHERE account_category = ?1").bind(category).all() as { results: Array<Record<string, unknown>> };
  return new Set(rows.results.length ? rows.results.filter((row) => Number(row.enabled) === 1).map((row) => String(row.field_name)) : defaultProfileFieldsByCategory[category as keyof typeof defaultProfileFieldsByCategory] ?? []);
}

attendanceRoutes.get("/month", async (c) => {
  const user = await currentUser(c);
  if (!user) return error(c, 401, "ログインが必要です");
  const targetMonth = month(c.req.query("month"));
  if (!targetMonth) return error(c, 400, "対象年月はYYYY-MM形式で指定してください");
  const [profile, entries, leaveRequests, expenses, report, monthlyInput, submission, profileFieldPolicy] = await Promise.all([
    c.env.DB.prepare("SELECT p.*, u.display_name FROM attendance_profiles p JOIN users u ON u.id = p.user_id WHERE p.user_id = ?1").bind(user.id).first<Record<string, unknown>>(),
    c.env.DB.prepare("SELECT id, work_date, start_time, end_time, break_minutes, work_code, CASE WHEN ordinary_break_minutes = 0 AND night_break_minutes = 0 AND break_minutes > 0 THEN break_minutes ELSE ordinary_break_minutes END AS ordinary_break_minutes, night_break_minutes, note FROM attendance_entries WHERE user_id = ?1 AND target_month = ?2 ORDER BY work_date").bind(user.id, targetMonth).all<Record<string, unknown>>(),
    c.env.DB.prepare("SELECT id, start_date, end_date, leave_type, reason, status FROM leave_requests WHERE user_id = ?1 AND target_month = ?2 ORDER BY start_date").bind(user.id, targetMonth).all<Record<string, unknown>>(),
    c.env.DB.prepare("SELECT id, expense_date, category, amount, description, receipt, business_name, reason, usage_period AS usage_institution, origin, destination, unit_price, quantity, billing_company FROM expense_items WHERE user_id = ?1 AND target_month = ?2 ORDER BY updated_at, id").bind(user.id, targetMonth).all<Record<string, unknown>>(),
    c.env.DB.prepare("SELECT id, summary, achievements, next_steps, overtime_comment FROM monthly_reports WHERE user_id = ?1 AND target_month = ?2").bind(user.id, targetMonth).first<Record<string, unknown>>(),
    c.env.DB.prepare("SELECT overtime_comment FROM attendance_monthly_inputs WHERE user_id = ?1 AND target_month = ?2").bind(user.id, targetMonth).first<Record<string, unknown>>(),
    c.env.DB.prepare("SELECT status, submitted_at FROM attendance_submissions WHERE user_id = ?1 AND target_month = ?2").bind(user.id, targetMonth).first<Record<string, unknown>>(),
    enabledProfileFields(c, user.accountCategory),
  ]);
  return c.json({ profile, profileFieldPolicy: profileFieldPolicy ? [...profileFieldPolicy] : null, entries: entries.results, leaveRequests: leaveRequests.results, expenses: expenses.results, report, monthlyInput, summary: summarizeAttendanceEntries(entries.results), submission });
});
attendanceRoutes.put("/profile", async (c) => {
  const user = await currentUser(c);
  if (!user) return error(c, 401, "ログインが必要です");
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (body?.contractResponsibleName !== undefined && typeof body.contractResponsibleName !== "string") return error(c, 400, "受託責任者名を確認してください");
  const fields = ["employeeCode", "nameKana", "companyName", "divisionName", "departmentName", "projectName", "clientName", "dispatchWorkContent", "dispatchDestinationPostalCode", "dispatchDestinationOfficeName", "dispatchDestinationAddress", "workLocationOrgUnit", "workLocationPostalCode", "workLocationAddress", "workPattern", "statutoryHoliday"] as const;
  if (!body || fields.some((field) => body[field] !== undefined && typeof body[field] !== "string")) return error(c, 400, "共通項目を確認してください");
  if (body.workPattern !== undefined && body.workPattern !== "" && body.workPattern !== "通常勤務" && body.workPattern !== "シフト勤務") return error(c, 400, "勤務形態を確認してください");
  const holidays = ["", "日", "月", "火", "水", "木", "金", "土", "定まっていない"];
  if (body.statutoryHoliday !== undefined && !holidays.includes(String(body.statutoryHoliday))) return error(c, 400, "法定休日を確認してください");
  const currentProfile = await c.env.DB.prepare("SELECT employee_code, name_kana, company_name, division_name, department_name, project_name, client_name, dispatch_work_content, dispatch_destination_postal_code, dispatch_destination_office_name, dispatch_destination_address, work_location_org_unit, work_location_postal_code, work_location_address, work_pattern, statutory_holiday FROM attendance_profiles WHERE user_id = ?1").bind(user.id).first<Record<string, unknown>>();
  const contractResponsible = await c.env.DB.prepare("SELECT contract_responsible_name FROM attendance_profiles WHERE user_id = ?1").bind(user.id).first<{ contract_responsible_name?: string | null }>();
  if (currentProfile) currentProfile.contract_responsible_name = contractResponsible?.contract_responsible_name ?? null;
  const restrictedProfileFields: Record<string, string> = { employeeCode: "employee_code", nameKana: "name_kana", companyName: "company_name", divisionName: "division_name", departmentName: "department_name", projectName: "project_name", clientName: "client_name", dispatchWorkContent: "dispatch_work_content", dispatchDestinationPostalCode: "dispatch_destination_postal_code", dispatchDestinationOfficeName: "dispatch_destination_office_name", dispatchDestinationAddress: "dispatch_destination_address", workLocationOrgUnit: "work_location_org_unit", workLocationPostalCode: "work_location_postal_code", workLocationAddress: "work_location_address", workPattern: "work_pattern", statutoryHoliday: "statutory_holiday" };
  restrictedProfileFields.contractResponsibleName = "contract_responsible_name";
  const configuredFields = await enabledProfileFields(c, user.accountCategory);
  if (configuredFields) for (const [field, column] of Object.entries(restrictedProfileFields)) if (!configuredFields.has(field) && body[field] !== undefined && String(body[field] ?? "") !== String(currentProfile?.[column] ?? "")) return error(c, 403, "所属カテゴリーではこの入力項目を変更できません");
  for (const [field, column] of Object.entries(restrictedProfileFields)) if (body[field] === undefined) body[field] = currentProfile?.[column] ?? null;
  const postalCodePattern = /^(?:\d{7}|\d{3}-\d{4})$/;
  for (const field of ["dispatchDestinationPostalCode", "workLocationPostalCode"] as const) {
    const value = String(body[field] ?? "");
    if (value !== "" && !postalCodePattern.test(value)) return error(c, 400, "郵便番号は7桁、または xxx-xxxx 形式で入力してください");
  }
  const now = new Date().toISOString();
  await c.env.DB.prepare("INSERT INTO attendance_profiles (user_id, employee_code, name_kana, company_name, division_name, department_name, project_name, client_name, dispatch_work_content, dispatch_destination_postal_code, dispatch_destination_office_name, dispatch_destination_address, work_location_org_unit, work_location_postal_code, work_location_address, work_pattern, statutory_holiday, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?18) ON CONFLICT(user_id) DO UPDATE SET employee_code = excluded.employee_code, name_kana = excluded.name_kana, company_name = excluded.company_name, division_name = excluded.division_name, department_name = excluded.department_name, project_name = excluded.project_name, client_name = excluded.client_name, dispatch_work_content = excluded.dispatch_work_content, dispatch_destination_postal_code = excluded.dispatch_destination_postal_code, dispatch_destination_office_name = excluded.dispatch_destination_office_name, dispatch_destination_address = excluded.dispatch_destination_address, work_location_org_unit = excluded.work_location_org_unit, work_location_postal_code = excluded.work_location_postal_code, work_location_address = excluded.work_location_address, work_pattern = excluded.work_pattern, statutory_holiday = excluded.statutory_holiday, updated_at = excluded.updated_at").bind(user.id, body.employeeCode ?? null, body.nameKana ?? null, body.companyName ?? null, body.divisionName ?? null, body.departmentName ?? null, body.projectName ?? null, body.clientName ?? null, body.dispatchWorkContent ?? null, body.dispatchDestinationPostalCode ?? null, body.dispatchDestinationOfficeName ?? null, body.dispatchDestinationAddress ?? null, body.workLocationOrgUnit ?? null, body.workLocationPostalCode ?? null, body.workLocationAddress ?? null, body.workPattern ?? null, body.statutoryHoliday ?? null, now).run();
  if (body.contractResponsibleName !== undefined) await c.env.DB.prepare("UPDATE attendance_profiles SET contract_responsible_name = ?, updated_at = ? WHERE user_id = ?").bind(body.contractResponsibleName, now, user.id).run();
  return c.json({ ok: true });
});

attendanceRoutes.post("/entries", async (c) => {
  const user = await currentUser(c);
  if (!user) return error(c, 401, "ログインが必要です");
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const targetMonth = month(body?.targetMonth);
  if (!targetMonth || typeof body?.workDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.workDate)) return error(c, 400, "勤務日と対象年月を確認してください");
  if (body.startTime !== undefined && body.startTime !== null && typeof body.startTime !== "string") return error(c, 400, "開始時刻を確認してください");
  if (body.endTime !== undefined && body.endTime !== null && typeof body.endTime !== "string") return error(c, 400, "終了時刻を確認してください");
  const values = validateAttendanceValues(body);
  if (values.error) return error(c, 400, values.error);
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  await c.env.DB.prepare("INSERT INTO attendance_entries (id, user_id, target_month, work_date, start_time, end_time, break_minutes, ordinary_break_minutes, night_break_minutes, work_code, project_name, note, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, COALESCE(?10, ''), NULL, ?11, ?12, ?12) ON CONFLICT(user_id, work_date) DO UPDATE SET target_month = excluded.target_month, start_time = excluded.start_time, end_time = excluded.end_time, break_minutes = excluded.break_minutes, ordinary_break_minutes = excluded.ordinary_break_minutes, night_break_minutes = excluded.night_break_minutes, work_code = CASE WHEN ?10 IS NULL THEN attendance_entries.work_code ELSE excluded.work_code END, note = excluded.note, updated_at = excluded.updated_at").bind(id, user.id, targetMonth, body.workDate, body.startTime ?? null, body.endTime ?? null, values.breakMinutes, values.ordinaryBreakMinutes, values.nightBreakMinutes, values.workCode ?? null, body.note ?? null, now).run();
  return c.json({ ok: true }, 201);
});

async function bulkPreview(c: any, userId: string, targetMonth: string) {
  const days = businessDays(targetMonth);
  const existing = await c.env.DB.prepare("SELECT work_date FROM attendance_entries WHERE user_id = ?1 AND target_month = ?2").bind(userId, targetMonth).all() as { results: Array<{ work_date: string }> };
  const existingDates = new Set(existing.results.map((row) => row.work_date));
  return { businessDays: days.length, existingCount: existingDates.size, insertCount: days.filter((day) => !existingDates.has(day)).length, overwriteCount: days.filter((day) => existingDates.has(day)).length };
}

attendanceRoutes.post("/entries/bulk-preview", async (c) => {
  const user = await currentUser(c); if (!user) return error(c, 401, "ログインが必要です");
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null; const targetMonth = month(body?.targetMonth);
  if (!targetMonth) return error(c, 400, "対象年月を確認してください");
  const values = validateAttendanceValues(body); if (values.error) return error(c, 400, values.error);
  return c.json({ targetMonth, ...(await bulkPreview(c, user.id, targetMonth)) });
});

attendanceRoutes.post("/entries/bulk", async (c) => {
  const user = await currentUser(c); if (!user) return error(c, 401, "ログインが必要です");
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null; const targetMonth = month(body?.targetMonth);
  if (!targetMonth) return error(c, 400, "対象年月を確認してください");
  const mode = body?.mode === "overwrite" ? "overwrite" : body?.mode === "missing" ? "missing" : null;
  if (!mode) return error(c, 400, "登録方法を確認してください");
  const values = validateAttendanceValues(body); if (values.error) return error(c, 400, values.error);
  const days = businessDays(targetMonth); const existing = await c.env.DB.prepare("SELECT work_date FROM attendance_entries WHERE user_id = ?1 AND target_month = ?2").bind(user.id, targetMonth).all() as { results: Array<{ work_date: string }> };
  const existingDates = new Set(existing.results.map((row) => row.work_date)); const targets = mode === "missing" ? days.filter((day) => !existingDates.has(day)) : days; const now = new Date().toISOString();
  const statements = targets.map((workDate) => c.env.DB.prepare("INSERT INTO attendance_entries (id, user_id, target_month, work_date, start_time, end_time, break_minutes, ordinary_break_minutes, night_break_minutes, work_code, project_name, note, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, '', NULL, ?10, ?11, ?11) ON CONFLICT(user_id, work_date) DO UPDATE SET start_time = excluded.start_time, end_time = excluded.end_time, break_minutes = excluded.break_minutes, ordinary_break_minutes = excluded.ordinary_break_minutes, night_break_minutes = excluded.night_break_minutes, note = excluded.note, updated_at = excluded.updated_at").bind(crypto.randomUUID(), user.id, targetMonth, workDate, body!.startTime ?? null, body!.endTime ?? null, values.breakMinutes, values.ordinaryBreakMinutes, values.nightBreakMinutes, body!.note ?? null, now));
  if (statements.length) await c.env.DB.batch(statements);
  return c.json({ ok: true, targetMonth, mode, processed: targets.length });
});

attendanceRoutes.get("/entries/bulk-clear/preview", async (c) => {
  const user = await currentUser(c); if (!user) return error(c, 401, "ログインが必要です"); const targetMonth = month(c.req.query("month")); if (!targetMonth) return error(c, 400, "対象年月を確認してください");
  const row = await c.env.DB.prepare("SELECT COUNT(*) AS count FROM attendance_entries WHERE user_id = ?1 AND target_month = ?2").bind(user.id, targetMonth).first<{ count: number }>(); return c.json({ targetMonth, count: Number(row?.count ?? 0) });
});

attendanceRoutes.post("/entries/bulk-clear", async (c) => {
  const user = await currentUser(c); if (!user) return error(c, 401, "ログインが必要です"); const body = await c.req.json().catch(() => null) as Record<string, unknown> | null; const targetMonth = month(body?.targetMonth); if (!targetMonth) return error(c, 400, "対象年月を確認してください");
  const result = await c.env.DB.prepare("DELETE FROM attendance_entries WHERE user_id = ?1 AND target_month = ?2").bind(user.id, targetMonth).run(); return c.json({ ok: true, targetMonth, deleted: result.meta.changes ?? 0 });
});

attendanceRoutes.delete("/entries/:id", async (c) => {
  const user = await currentUser(c);
  if (!user) return error(c, 401, "ログインが必要です");
  const result = await deleteAttendanceEntry(c.env.DB, c.req.param("id"), user.id);
  if (!result.meta.changes) return error(c, 404, "勤務実績が見つかりません");
  return c.body(null, 204);
});

attendanceRoutes.delete("/month", async (c) => {
  const user = await currentUser(c);
  if (!user) return error(c, 401, "ログインが必要です");
  const targetMonth = month(c.req.query("month"));
  if (!targetMonth) return error(c, 400, "対象年月を確認してください");
  const results = await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM attendance_submissions WHERE user_id = ?1 AND target_month = ?2").bind(user.id, targetMonth),
    c.env.DB.prepare("DELETE FROM attendance_entries WHERE user_id = ?1 AND target_month = ?2").bind(user.id, targetMonth),
    c.env.DB.prepare("DELETE FROM leave_requests WHERE user_id = ?1 AND target_month = ?2").bind(user.id, targetMonth),
    c.env.DB.prepare("DELETE FROM expense_items WHERE user_id = ?1 AND target_month = ?2").bind(user.id, targetMonth),
    c.env.DB.prepare("DELETE FROM monthly_reports WHERE user_id = ?1 AND target_month = ?2").bind(user.id, targetMonth),
    c.env.DB.prepare("DELETE FROM attendance_monthly_inputs WHERE user_id = ?1 AND target_month = ?2").bind(user.id, targetMonth),
  ]);
  const deleted = results.reduce((total, result) => total + (result.meta.changes ?? 0), 0);
  return c.json({ ok: true, targetMonth, deleted });
});

attendanceRoutes.post("/leave", async (c) => {
  const user = await currentUser(c);
  if (!user) return error(c, 401, "ログインが必要です");
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const targetMonth = month(body?.targetMonth);
  if (!targetMonth || typeof body?.startDate !== "string" || typeof body?.endDate !== "string" || typeof body?.leaveType !== "string") return error(c, 400, "休暇申請の入力を確認してください");
  const now = new Date().toISOString();
  await c.env.DB.prepare("INSERT INTO leave_requests (id, user_id, target_month, start_date, end_date, leave_type, reason, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)").bind(crypto.randomUUID(), user.id, targetMonth, body.startDate, body.endDate, body.leaveType, body.reason ?? null, now).run();
  return c.json({ ok: true }, 201);
});

attendanceRoutes.post("/expenses", async (c) => {
  const user = await currentUser(c);
  if (!user) return error(c, 401, "ログインが必要です");
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const targetMonth = month(body?.targetMonth);
  const category = String(body?.category ?? "");
  const receipt = String(body?.receipt ?? "");
  const unitPrice = body?.unitPrice === undefined || body?.unitPrice === "" ? null : Number(body.unitPrice);
  const quantity = body?.quantity === undefined || body?.quantity === "" ? null : Number(body.quantity);
  const legacyAmount = body?.amount === undefined || body?.amount === "" ? null : Number(body.amount);
  const amount = unitPrice !== null && quantity !== null ? unitPrice * quantity : legacyAmount;
  const detailFields = ["description", "businessName", "reason", "usageInstitution", "usagePeriod", "origin", "destination", "billingCompany"] as const;
  if (!targetMonth || typeof body?.expenseDate !== "string" || typeof body?.category !== "string" || !["", "〇"].includes(receipt) || detailFields.some((field) => body[field] !== undefined && typeof body[field] !== "string") || (unitPrice === null) !== (quantity === null) || (unitPrice !== null && (!Number.isSafeInteger(unitPrice) || unitPrice < 0)) || (quantity !== null && (!Number.isSafeInteger(quantity) || quantity < 1)) || amount === null || !Number.isSafeInteger(amount) || amount < 0) return error(c, 400, "経費の入力を確認してください");
  const now = new Date().toISOString();
  await c.env.DB.prepare("INSERT INTO expense_items (id, user_id, target_month, expense_date, category, amount, description, receipt, business_name, reason, usage_period, origin, destination, unit_price, quantity, billing_company, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?17)").bind(crypto.randomUUID(), user.id, targetMonth, body.expenseDate, category, amount, body.description ?? body.reason ?? null, receipt || null, body.businessName ?? null, body.reason ?? body.description ?? null, body.usageInstitution ?? body.usagePeriod ?? null, body.origin ?? null, body.destination ?? null, unitPrice, quantity, body.billingCompany ?? null, now).run();
  return c.json({ ok: true }, 201);
});

attendanceRoutes.delete("/expenses/:id", async (c) => {
  const user = await currentUser(c);
  if (!user) return error(c, 401, "ログインが必要です");
  const result = await c.env.DB.prepare("DELETE FROM expense_items WHERE id = ?1 AND user_id = ?2").bind(c.req.param("id"), user.id).run();
  if (!result.meta.changes) return error(c, 404, "経費明細が見つかりません");
  return c.json({ ok: true });
});

attendanceRoutes.post("/expenses/reorder", async (c) => {
  const user = await currentUser(c);
  if (!user) return error(c, 401, "ログインが必要です");
  const body = await c.req.json().catch(() => null) as { targetMonth?: unknown; ids?: unknown } | null;
  const targetMonth = month(body?.targetMonth);
  const ids = Array.isArray(body?.ids) && body.ids.every((id) => typeof id === "string") ? body.ids as string[] : null;
  if (!targetMonth || !ids || ids.length === 0 || new Set(ids).size !== ids.length) return error(c, 400, "経費の並び順を確認してください");
  const existing = await c.env.DB.prepare("SELECT id FROM expense_items WHERE user_id = ?1 AND target_month = ?2").bind(user.id, targetMonth).all<{ id: string }>();
  const existingIds = new Set(existing.results.map((row) => row.id));
  if (ids.length !== existingIds.size || ids.some((id) => !existingIds.has(id))) return error(c, 400, "経費の並び順を確認してください");
  const baseTime = Date.now();
  await c.env.DB.batch(ids.map((id, index) => c.env.DB.prepare("UPDATE expense_items SET updated_at = ?1 WHERE id = ?2 AND user_id = ?3 AND target_month = ?4").bind(new Date(baseTime + index).toISOString(), id, user.id, targetMonth)));
  return c.json({ ok: true, targetMonth, count: ids.length });
});

attendanceRoutes.put("/monthly-report", async (c) => {
  const user = await currentUser(c);
  if (!user) return error(c, 401, "ログインが必要です");
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const targetMonth = month(body?.targetMonth);
  if (!body || !targetMonth || ["summary", "achievements", "nextSteps", "overtimeComment"].some((field) => body[field] !== undefined && typeof body[field] !== "string")) return error(c, 400, "月次報告の入力を確認してください");
  const now = new Date().toISOString();
  await c.env.DB.prepare("INSERT INTO monthly_reports (id, user_id, target_month, summary, achievements, next_steps, overtime_comment, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8) ON CONFLICT(user_id, target_month) DO UPDATE SET summary = excluded.summary, achievements = excluded.achievements, next_steps = excluded.next_steps, overtime_comment = excluded.overtime_comment, updated_at = excluded.updated_at").bind(crypto.randomUUID(), user.id, targetMonth, body.summary ?? null, body.achievements ?? null, body.nextSteps ?? null, body.overtimeComment ?? null, now).run();
  return c.json({ ok: true });
});

attendanceRoutes.put("/monthly-input", async (c) => {
  const user = await currentUser(c);
  if (!user) return error(c, 401, "ログインが必要です");
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const targetMonth = month(body?.targetMonth);
  if (!body || !targetMonth || (body.overtimeComment !== undefined && typeof body.overtimeComment !== "string")) return error(c, 400, "勤務表の月次入力を確認してください");
  const now = new Date().toISOString();
  await c.env.DB.prepare("INSERT INTO attendance_monthly_inputs (user_id, target_month, overtime_comment, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4) ON CONFLICT(user_id, target_month) DO UPDATE SET overtime_comment = excluded.overtime_comment, updated_at = excluded.updated_at").bind(user.id, targetMonth, body.overtimeComment ?? null, now).run();
  return c.json({ ok: true });
});

attendanceRoutes.post("/submit", async (c) => {
  const user = await currentUser(c);
  if (!user) return error(c, 401, "ログインが必要です");
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const targetMonth = month(body?.targetMonth);
  if (!targetMonth) return error(c, 400, "対象年月を確認してください");
  if (canUseExportFormat(user.accountCategory, "abcs_regular")) {
    const [profile, entries, report, monthlyInput] = await Promise.all([
      c.env.DB.prepare("SELECT p.*, u.display_name FROM attendance_profiles p JOIN users u ON u.id = p.user_id WHERE p.user_id = ?1").bind(user.id).first<Record<string, unknown>>(),
      c.env.DB.prepare("SELECT work_date, start_time, end_time, break_minutes, work_code, CASE WHEN ordinary_break_minutes = 0 AND night_break_minutes = 0 AND break_minutes > 0 THEN break_minutes ELSE ordinary_break_minutes END AS ordinary_break_minutes, night_break_minutes, note FROM attendance_entries WHERE user_id = ?1 AND target_month = ?2 ORDER BY work_date").bind(user.id, targetMonth).all<Record<string, unknown>>(),
      c.env.DB.prepare("SELECT overtime_comment FROM monthly_reports WHERE user_id = ?1 AND target_month = ?2").bind(user.id, targetMonth).first<Record<string, unknown>>(),
      c.env.DB.prepare("SELECT overtime_comment FROM attendance_monthly_inputs WHERE user_id = ?1 AND target_month = ?2").bind(user.id, targetMonth).first<Record<string, unknown>>(),
    ]);
    const validation = validateAbcsAttendanceExport(profile, entries.results, targetMonth, effectiveOvertimeComment(report, monthlyInput));
    if (validation.errors.length) return c.json({ error: { code: "VALIDATION_ERROR", message: validation.errors.join("\n"), requestId: crypto.randomUUID() }, errors: validation.errors, warnings: validation.warnings }, 422);
  }
  const now = new Date().toISOString();
  await c.env.DB.prepare("INSERT INTO attendance_submissions (id, user_id, target_month, status, submitted_at, created_at, updated_at) VALUES (?1, ?2, ?3, 'submitted', ?4, ?4, ?4) ON CONFLICT(user_id, target_month) DO UPDATE SET status = 'submitted', submitted_at = excluded.submitted_at, updated_at = excluded.updated_at").bind(crypto.randomUUID(), user.id, targetMonth, now).run();
  return c.json({ ok: true, submittedAt: now });
});

attendanceRoutes.get("/export/validate", async (c) => {
  const resolved = await resolveAttendanceSubject(c, false);
  if (!resolved) return error(c, 401, "ログインが必要です");
  const { actor, subject: user } = resolved;
  const targetMonth = month(c.req.query("month"));
  if (!targetMonth) return error(c, 400, "対象年月はYYYY-MM形式で指定してください");
  const requested = c.req.query("format");
  const parsedFormat = requested ? AttendanceExportFormatSchema.safeParse(requested) : null;
  if (requested && !parsedFormat?.success) return error(c, 403, "指定された出力形式は利用できません");
  const allowedFormats = allowedExportFormats(user.accountCategory);
  const format = parsedFormat?.success ? parsedFormat.data : allowedFormats[0];
  if (!canUseExportFormat(user.accountCategory, format)) return error(c, 403, `対象ユーザー（${user.displayName}）の所属カテゴリーでは指定された出力形式を利用できません`);
  if (format !== "abcs_regular") return c.json({ ok: true, errors: [], warnings: [] });
  const [profile, entries, report, monthlyInput] = await Promise.all([
    c.env.DB.prepare("SELECT p.*, u.display_name FROM attendance_profiles p JOIN users u ON u.id = p.user_id WHERE p.user_id = ?1").bind(user.id).first<Record<string, unknown>>(),
    c.env.DB.prepare("SELECT work_date, start_time, end_time, break_minutes, work_code, CASE WHEN ordinary_break_minutes = 0 AND night_break_minutes = 0 AND break_minutes > 0 THEN break_minutes ELSE ordinary_break_minutes END AS ordinary_break_minutes, night_break_minutes, note FROM attendance_entries WHERE user_id = ?1 AND target_month = ?2 ORDER BY work_date").bind(user.id, targetMonth).all<Record<string, unknown>>(),
    c.env.DB.prepare("SELECT overtime_comment FROM monthly_reports WHERE user_id = ?1 AND target_month = ?2").bind(user.id, targetMonth).first<Record<string, unknown>>(),
    c.env.DB.prepare("SELECT overtime_comment FROM attendance_monthly_inputs WHERE user_id = ?1 AND target_month = ?2").bind(user.id, targetMonth).first<Record<string, unknown>>(),
  ]);
  return c.json({ ok: true, summary: summarizeAttendanceEntries(entries.results), ...validateAbcsAttendanceExport(profile, entries.results, targetMonth, effectiveOvertimeComment(report, monthlyInput)) });
});

attendanceRoutes.get("/export", async (c) => {
  const resolved = await resolveAttendanceSubject(c, false);
  if (!resolved) return error(c, 401, "ログインが必要です");
  const { actor, subject: user } = resolved;
  const targetMonth = month(c.req.query("month"));
  if (!targetMonth) return error(c, 400, "対象年月はYYYY-MM形式で指定してください");
  const requested = c.req.query("format");
  const parsedFormat = requested ? AttendanceExportFormatSchema.safeParse(requested) : null;
  if (requested && !parsedFormat?.success) return error(c, 403, "指定された出力形式は利用できません");
  const allowedFormats = allowedExportFormats(user.accountCategory);
  const format = parsedFormat?.success ? parsedFormat.data : allowedFormats[0];
  if (!canUseExportFormat(user.accountCategory, format)) return error(c, 403, `対象ユーザー（${user.displayName}）の所属カテゴリーでは指定された出力形式を利用できません`);
  logRequestStage(c, "attendance.data_query.start");
  const [profileRow, entries, leaveRequests, expenses, report, monthlyInput] = await Promise.all([
    c.env.DB.prepare("SELECT p.*, u.display_name FROM attendance_profiles p JOIN users u ON u.id = p.user_id WHERE p.user_id = ?1").bind(user.id).first<Record<string, unknown>>(),
    c.env.DB.prepare("SELECT work_date, start_time, end_time, break_minutes, work_code, CASE WHEN ordinary_break_minutes = 0 AND night_break_minutes = 0 AND break_minutes > 0 THEN break_minutes ELSE ordinary_break_minutes END AS ordinary_break_minutes, night_break_minutes, project_name, note FROM attendance_entries WHERE user_id = ?1 AND target_month = ?2 ORDER BY work_date").bind(user.id, targetMonth).all<Record<string, unknown>>(),
    c.env.DB.prepare("SELECT start_date, end_date, leave_type, reason, status FROM leave_requests WHERE user_id = ?1 AND target_month = ?2 ORDER BY start_date").bind(user.id, targetMonth).all<Record<string, unknown>>(),
    c.env.DB.prepare("SELECT expense_date, category, amount, description, receipt, business_name, reason, usage_period AS usage_institution, origin, destination, unit_price, quantity, billing_company FROM expense_items WHERE user_id = ?1 AND target_month = ?2 ORDER BY updated_at, id").bind(user.id, targetMonth).all<Record<string, unknown>>(),
    c.env.DB.prepare("SELECT summary, achievements, next_steps, overtime_comment FROM monthly_reports WHERE user_id = ?1 AND target_month = ?2").bind(user.id, targetMonth).first<Record<string, unknown>>(),
    c.env.DB.prepare("SELECT overtime_comment FROM attendance_monthly_inputs WHERE user_id = ?1 AND target_month = ?2").bind(user.id, targetMonth).first<Record<string, unknown>>(),
  ]);
  logRequestStage(c, "attendance.data_query.complete");
  let validationWarnings: string[] = [];
  if (format === "abcs_regular") {
    const validation = validateAbcsAttendanceExport(profileRow, entries.results, targetMonth, effectiveOvertimeComment(report, monthlyInput));
    if (validation.errors.length) return c.json({ error: { code: "VALIDATION_ERROR", message: validation.errors.join("\n"), requestId: crypto.randomUUID() }, errors: validation.errors, warnings: validation.warnings }, 422);
    validationWarnings = validation.warnings;
  }
  const template = await attendanceTemplate(c, format);
  logRequestStage(c, "xlsm.template_fetch.complete");
  if (!template) return error(c, 503, "出力テンプレートが未登録です。管理者がサンプルブックをテンプレートとして配置してください");
  const generatedAt = new Date().toISOString();
  logRequestStage(c, "xlsm.generation.start");
  const workbook = createAttendanceWorkbookFromTemplate(template.data, { format, month: targetMonth, generatedAt, displayName: user.displayName, profile: profileRow ?? { display_name: user.displayName }, entries: entries.results, leaveRequests: leaveRequests.results, expenses: expenses.results, report, monthlyInput: { ...(monthlyInput ?? {}), overtime_comment: effectiveOvertimeComment(report, monthlyInput) }, submissionReady: format === "abcs_regular", validationWarnings });
  logRequestStage(c, "xlsm.generation.complete");
  const isMacroEnabled = template.name.toLowerCase().endsWith(".xlsm");
  const filename = attendanceFilename(format, targetMonth, user.displayName, template.name, String(profileRow?.project_name ?? ""));
  const contentType = isMacroEnabled ? "application/vnd.ms-excel.sheet.macroEnabled.12" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  return new Response(workbook as unknown as BodyInit, { headers: { "Content-Type": contentType, "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`, "Cache-Control": "private, no-store", "X-TimeDock-Formula-Evaluation": "partial;deterministic-cache;deferred-to-excel", "X-TimeDock-VBA": isMacroEnabled ? "preserved-not-executed" : "not-present" } });
});
