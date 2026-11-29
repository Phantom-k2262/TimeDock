export type DashboardEntry = {
  work_date: string;
  start_time?: string | null;
  end_time?: string | null;
  ordinary_break_minutes?: number | null;
  night_break_minutes?: number | null;
  break_minutes?: number | null;
  note?: string | null;
};

export type DashboardExpense = {
  id: string;
  expense_date: string;
  category: string;
  amount: number;
  quantity?: number | null;
  receipt?: string | null;
  business_name?: string | null;
  reason?: string | null;
  usage_institution?: string | null;
  origin?: string | null;
  destination?: string | null;
  billing_company?: string | null;
};

export type DashboardLeave = { start_date: string; end_date: string; leave_type: string };

export function timeToMinutes(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value).trim();
  if (!text) return null;
  if (text.includes(":")) {
    const [hours, minutes] = text.split(":").map(Number);
    return Number.isFinite(hours) && Number.isFinite(minutes) ? hours * 60 + minutes : null;
  }
  const numeric = Number(text);
  if (!Number.isFinite(numeric)) return null;
  return Math.floor(numeric / 100) * 60 + numeric % 100;
}

export function actualWorkMinutes(entry: DashboardEntry): number | null {
  const start = timeToMinutes(entry.start_time);
  const endValue = timeToMinutes(entry.end_time);
  if (start === null || endValue === null) return null;
  const end = endValue <= start ? endValue + 1440 : endValue;
  const ordinary = Number(entry.ordinary_break_minutes ?? entry.break_minutes ?? 0);
  const night = Number(entry.night_break_minutes ?? 0);
  const result = end - start - ordinary - night;
  return Number.isFinite(result) && result >= 0 ? result : null;
}

export function deepNightWorkMinutes(entry: DashboardEntry): number | null {
  const start = timeToMinutes(entry.start_time);
  const endValue = timeToMinutes(entry.end_time);
  if (start === null || endValue === null) return null;
  const end = endValue <= start ? endValue + 1440 : endValue;
  const nightStart = 22 * 60;
  const nightEnd = 29 * 60;
  const overlap = Math.max(0, Math.min(end, nightEnd) - Math.max(start, nightStart));
  return Math.max(0, overlap - Number(entry.night_break_minutes ?? 0));
}

export function formatMinutes(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const sign = value < 0 ? "-" : "";
  const absolute = Math.abs(Math.round(value));
  return `${sign}${Math.floor(absolute / 60)}時間${absolute % 60}分`;
}

export function monthStart(month: string): string { return `${month}-01`; }

export function addMonths(month: string, offset: number): string {
  const [year, currentMonth] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, currentMonth - 1 + offset, 1));
  return date.toISOString().slice(0, 7);
}

export function daysInMonth(month: string): number {
  const [year, currentMonth] = month.split("-").map(Number);
  return new Date(Date.UTC(year, currentMonth, 0)).getUTCDate();
}

export function periodFromQuery(currentMonth: string, preset: string | undefined, start: string | undefined, end: string | undefined) {
  if (preset === "month" && start && /^\d{4}-(0[1-9]|1[0-2])$/.test(start)) return { start: monthStart(start), end: `${start}-${String(daysInMonth(start)).padStart(2, "0")}` };
  if (preset === "custom" && start && end) return { start: start < end ? start : end, end: start < end ? end : start };
  if (preset === "previous") { const previous = addMonths(currentMonth, -1); return { start: monthStart(previous), end: `${previous}-${String(daysInMonth(previous)).padStart(2, "0")}` }; }
  const count = preset === "three" ? 3 : preset === "six" ? 6 : preset === "twelve" ? 12 : 1;
  const first = addMonths(currentMonth, -(count - 1));
  return { start: monthStart(first), end: `${currentMonth}-${String(daysInMonth(currentMonth)).padStart(2, "0")}` };
}

export function summarizeEntries(entries: DashboardEntry[]) {
  const rows = entries.map((entry) => ({ ...entry, workMinutes: actualWorkMinutes(entry), nightWorkMinutes: deepNightWorkMinutes(entry) }));
  const valid = rows.filter((row) => row.workMinutes !== null);
  const sum = (key: "workMinutes" | "nightWorkMinutes") => valid.reduce((total, row) => total + Number(row[key] ?? 0), 0);
  return { rows, totalMinutes: sum("workMinutes"), nightWorkMinutes: sum("nightWorkMinutes"), ordinaryBreakMinutes: entries.reduce((total, row) => total + Number(row.ordinary_break_minutes ?? 0), 0), nightBreakMinutes: entries.reduce((total, row) => total + Number(row.night_break_minutes ?? 0), 0), invalidCount: rows.length - valid.length, maxMinutes: valid.length ? Math.max(...valid.map((row) => row.workMinutes ?? 0)) : 0, averageStartMinutes: averageTime(entries.map((row) => timeToMinutes(row.start_time)).filter((value): value is number => value !== null)), averageEndMinutes: averageTime(entries.map((row) => timeToMinutes(row.end_time)).filter((value): value is number => value !== null)) };
}

function averageTime(values: number[]) { return values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null; }

export function maxConsecutiveDates(dates: string[]): number {
  const sorted = [...new Set(dates)].sort(); let best = 0; let current = 0; let previous: string | null = null;
  for (const date of sorted) { const parsed = new Date(`${date}T00:00:00Z`); const expected = previous ? new Date(`${previous}T00:00:00Z`) : null; if (expected) expected.setUTCDate(expected.getUTCDate() + 1); current = expected && parsed.getTime() === expected.getTime() ? current + 1 : 1; best = Math.max(best, current); previous = date; }
  return best;
}
