import { Hono } from "hono";
import { getSessionUser } from "../auth/guard";
import { resolveAttendanceSubject } from "../auth/subject-access";
import { businessDays } from "../attendance/japanese-holidays";
import { addMonths, actualWorkMinutes, daysInMonth, maxConsecutiveDates, monthStart, periodFromQuery, summarizeEntries, timeToMinutes, type DashboardEntry, type DashboardExpense, type DashboardLeave } from "../dashboard/analytics";
import { classifyLaborDays, summarizeLabor } from "../dashboard/labor";

type Bindings = { DB: D1Database; APP_ENV: string };
export const dashboardRoutes = new Hono<{ Bindings: Bindings }>();

function error(c: any, status: 400 | 401 | 403, message: string) { return c.json({ error: { code: status === 401 ? "UNAUTHENTICATED" : status === 403 ? "FORBIDDEN" : "VALIDATION_ERROR", message, requestId: c.get("requestId") ?? crypto.randomUUID() } }, status); }
function validDate(value: string | undefined): value is string { return !!value && /^\d{4}-\d{2}-\d{2}$/.test(value); }
function eachDate(start: string, end: string) { const result: string[] = []; const date = new Date(`${start}T00:00:00Z`); const last = new Date(`${end}T00:00:00Z`); while (date <= last && result.length < 400) { result.push(date.toISOString().slice(0, 10)); date.setUTCDate(date.getUTCDate() + 1); } return result; }
function shiftDate(date: string, amount: number) { const value = new Date(`${date}T00:00:00Z`); value.setUTCDate(value.getUTCDate() + amount); return value.toISOString().slice(0, 10); }
function monthRange(start: string, end: string) { const result: string[] = []; let current = start.slice(0, 7); const last = end.slice(0, 7); while (current <= last && result.length < 24) { result.push(current); current = addMonths(current, 1); } return result; }
function isOnLeave(date: string, leaves: DashboardLeave[]) { return leaves.some((leave) => leave.start_date <= date && leave.end_date >= date); }
function labelForBilling(company: string | null | undefined) { return company?.trim() ? company.trim() : "自社請求"; }
function labelForInstitution(value: string | null | undefined) { return value?.trim() ? value.trim() : "未設定"; }

dashboardRoutes.get("", async (c) => {
  const requestedSubjectId = c.req.query("subjectUserId");
  const context = await resolveAttendanceSubject(c, false);
  if (requestedSubjectId && !context) return error(c, 403, "対象ユーザーの勤怠を参照する権限がありません");
  const user = context?.subject ?? await getSessionUser(c);
  if (!user || user.suspendedAt) return error(c, 401, "ログインが必要です");
  const currentMonth = new Date().toISOString().slice(0, 7);
  const preset = c.req.query("preset") ?? "current";
  const requestedStart = c.req.query("start"); const requestedEnd = c.req.query("end");
  const period = periodFromQuery(currentMonth, preset, requestedStart, requestedEnd);
  if (!validDate(period.start) || !validDate(period.end)) return error(c, 400, "期間を確認してください");
  const trendStart = monthStart(addMonths(period.end.slice(0, 7), -11));
  const queryStart = trendStart < period.start ? trendStart : period.start;
  const laborStart = shiftDate(queryStart, -6); const laborEnd = shiftDate(period.end, 6);
  const months = monthRange(trendStart, period.end);
  const [entryRows, expenseRows, leaveRows, profile] = await Promise.all([
    c.env.DB.prepare("SELECT work_date, start_time, end_time, ordinary_break_minutes, night_break_minutes, break_minutes, note FROM attendance_entries WHERE user_id = ?1 AND work_date >= ?2 AND work_date <= ?3 ORDER BY work_date").bind(user.id, queryStart < laborStart ? queryStart : laborStart, laborEnd).all<DashboardEntry>(),
    c.env.DB.prepare("SELECT id, expense_date, category, amount, receipt, business_name, reason, usage_period AS usage_institution, origin, destination, quantity, billing_company FROM expense_items WHERE user_id = ?1 AND expense_date >= ?2 AND expense_date <= ?3 ORDER BY expense_date, updated_at, id").bind(user.id, queryStart, period.end).all<DashboardExpense>(),
    c.env.DB.prepare("SELECT start_date, end_date, leave_type FROM leave_requests WHERE user_id = ?1 AND end_date >= ?2 AND start_date <= ?3 ORDER BY start_date").bind(user.id, laborStart, laborEnd).all<DashboardLeave>(),
    c.env.DB.prepare("SELECT work_pattern, statutory_holiday FROM attendance_profiles WHERE user_id = ?1").bind(user.id).first<{ work_pattern?: string | null; statutory_holiday?: string | null }>(),
  ]);
  const entries = entryRows.results; const expenses = expenseRows.results; const leaves = leaveRows.results;
  const periodEntries = entries.filter((entry) => entry.work_date >= period.start && entry.work_date <= period.end);
  const periodExpenses = expenses.filter((expense) => expense.expense_date >= period.start && expense.expense_date <= period.end);
  const today = new Date().toISOString().slice(0, 10);
  const actualEntries = periodEntries.filter((entry) => entry.work_date <= today);
  const plannedEntries = periodEntries.filter((entry) => entry.work_date > today);
  const summary = summarizeEntries(actualEntries);
  const laborAllDays = classifyLaborDays(entries, leaves, profile ?? {}, laborStart, laborEnd, today);
  const laborDays = laborAllDays.filter((day) => day.date >= period.start && day.date <= period.end);
  const labor = summarizeLabor(entries, laborAllDays, profile ?? {}, period.start, period.end);
  const elapsedEnd = today < period.end ? today : period.end;
  const expectedDates = eachDate(period.start, period.end).filter((date) => businessDays(date.slice(0, 7)).includes(date));
  const elapsedExpectedDates = expectedDates.filter((date) => date <= elapsedEnd);
  const entryByDate = new Map(periodEntries.map((entry) => [entry.work_date, entry]));
  const missingDates = elapsedExpectedDates.filter((date) => !entryByDate.has(date) && !isOnLeave(date, leaves));
  const expectedMinutes = expectedDates.length * 8 * 60;
  const totalExpense = periodExpenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const selfExpense = periodExpenses.filter((expense) => !expense.billing_company?.trim()).reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const customerExpense = totalExpense - selfExpense;
  const monthlyTrend = months.map((month) => { const monthEntries = entries.filter((entry) => entry.work_date.startsWith(month)); const monthExpenses = expenses.filter((expense) => expense.expense_date.startsWith(month)); return { month, workMinutes: summarizeEntries(monthEntries).totalMinutes, expectedMinutes: businessDays(month).length * 480, expenseAmount: monthExpenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0) }; });
  const daily = eachDate(period.start, period.end).map((date) => { const entry = entryByDate.get(date); const minutes = entry ? actualWorkMinutes(entry) : null; const expected = expectedDates.includes(date); const future = date > today; return { date, workMinutes: future ? null : minutes, plannedMinutes: future ? minutes : null, expectedMinutes: expected ? 480 : 0, status: entry ? (future ? "planned" : expected ? "worked" : "holiday_work") : (future ? "future" : expected && !isOnLeave(date, leaves) ? "missing" : isOnLeave(date, leaves) ? "leave" : "holiday"), startTime: entry?.start_time ?? null, endTime: entry?.end_time ?? null, ordinaryBreakMinutes: Number(entry?.ordinary_break_minutes ?? entry?.break_minutes ?? 0), nightBreakMinutes: Number(entry?.night_break_minutes ?? 0), note: entry?.note ?? null }; });
  const weekdayBuckets = Array.from({ length: 7 }, (_, weekday) => { const values = actualEntries.filter((entry) => new Date(`${entry.work_date}T00:00:00Z`).getUTCDay() === weekday).map(actualWorkMinutes).filter((value): value is number => value !== null); return { weekday, averageMinutes: values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null, count: values.length }; });
  const byCategory = new Map<string, number>(); const byBilling = new Map<string, number>(); const byInstitution = new Map<string, number>(); const byRoute = new Map<string, { count: number; usageCount: number; amount: number }>();
  for (const expense of periodExpenses) { const amount = Number(expense.amount || 0); byCategory.set(expense.category || "未設定", (byCategory.get(expense.category || "未設定") ?? 0) + amount); const billing = labelForBilling(expense.billing_company); byBilling.set(billing, (byBilling.get(billing) ?? 0) + amount); const institution = labelForInstitution(expense.usage_institution); byInstitution.set(institution, (byInstitution.get(institution) ?? 0) + amount); if (expense.category === "交通費") { const route = `${expense.origin?.trim() || "未設定"} → ${expense.destination?.trim() || "未設定"}`; const current = byRoute.get(route) ?? { count: 0, usageCount: 0, amount: 0 }; byRoute.set(route, { count: current.count + 1, usageCount: current.usageCount + Math.max(1, Number(expense.quantity ?? 1)), amount: current.amount + amount }); } }
  const sortAmounts = (map: Map<string, number>) => [...map.entries()].map(([label, amount]) => ({ label, amount })).sort((a, b) => b.amount - a.amount);
  const currentEntries = entries.filter((entry) => entry.work_date.startsWith(currentMonth) && entry.work_date <= today); const currentActual = summarizeEntries(currentEntries).totalMinutes; const remainingExpected = businessDays(currentMonth).filter((date) => date > today).length; const averageCurrent = currentEntries.length ? currentActual / currentEntries.length : 0; const forecastMinutes = currentEntries.length >= 3 && period.end >= `${currentMonth}-01` ? Math.round(currentActual + averageCurrent * remainingExpected) : null;
  const duplicateKeys = new Set<string>(); periodExpenses.forEach((expense, index) => { const key = `${expense.expense_date}|${expense.category}|${expense.amount}|${expense.business_name ?? ""}|${expense.reason ?? ""}`; const duplicate = periodExpenses.findIndex((candidate) => `${candidate.expense_date}|${candidate.category}|${candidate.amount}|${candidate.business_name ?? ""}|${candidate.reason ?? ""}` === key) !== index; if (duplicate) duplicateKeys.add(key); });
  return c.json({ period, preset, profile, summary: { ...summary, expectedMinutes, differenceMinutes: summary.totalMinutes - expectedMinutes, workdayCount: actualEntries.length, plannedWorkdayCount: plannedEntries.length, plannedMinutes: plannedEntries.reduce((sum, entry) => sum + (actualWorkMinutes(entry) ?? 0), 0), missingCount: missingDates.length, missingDates, holidayWorkdayCount: actualEntries.filter((entry) => !expectedDates.includes(entry.work_date)).length, holidayWorkMinutes: actualEntries.filter((entry) => !expectedDates.includes(entry.work_date)).reduce((sum, entry) => sum + (actualWorkMinutes(entry) ?? 0), 0), consecutiveWorkdays: maxConsecutiveDates(actualEntries.map((entry) => entry.work_date)), forecastMinutes, expenseTotal: totalExpense, selfExpense, customerExpense, expenseCount: periodExpenses.length, averageExpense: periodExpenses.length ? Math.round(totalExpense / periodExpenses.length) : 0 }, monthlyTrend, daily, weekdayBuckets, labor: { ...labor, days: labor.days }, expenseByCategory: sortAmounts(byCategory), expenseByBilling: sortAmounts(byBilling), expenseByInstitution: sortAmounts(byInstitution), expenseByRoute: [...byRoute.entries()].map(([label, value]) => ({ label, ...value })).sort((a, b) => b.amount - a.amount), checks: { missingDates, receiptMissingCount: periodExpenses.filter((expense) => !expense.receipt?.trim()).length, invalidWorkCount: summary.invalidCount, duplicateExpenseCount: duplicateKeys.size } });
});
