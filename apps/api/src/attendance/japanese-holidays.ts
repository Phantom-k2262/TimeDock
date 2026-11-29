const FIXED_HOLIDAYS: Array<[number, number]> = [[1, 1], [2, 11], [2, 23], [4, 29], [5, 3], [5, 4], [5, 5], [8, 11], [11, 3], [11, 23]];

function pad(value: number) { return String(value).padStart(2, "0"); }
function dateKey(year: number, month: number, day: number) { return `${year}-${pad(month)}-${pad(day)}`; }
function vernalEquinoxDay(year: number) { return Math.floor(20.8431 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4)); }
function autumnalEquinoxDay(year: number) { return Math.floor(23.2488 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4)); }

/** Japanese national holidays for the range used by the application. */
export function japaneseHolidays(year: number): Set<string> {
  const holidays = new Set<string>();
  for (const [month, day] of FIXED_HOLIDAYS) holidays.add(dateKey(year, month, day));
  const addNthMonday = (month: number, nth: number) => {
    const first = new Date(Date.UTC(year, month - 1, 1));
    const day = 1 + ((8 - first.getUTCDay()) % 7) + (nth - 1) * 7;
    holidays.add(dateKey(year, month, day));
  };
  addNthMonday(1, 2); addNthMonday(7, 3); addNthMonday(9, 3); addNthMonday(10, 2);
  holidays.add(dateKey(year, 2, 23));
  holidays.add(dateKey(year, 3, vernalEquinoxDay(year)));
  holidays.add(dateKey(year, 9, autumnalEquinoxDay(year)));
  // One-off and renamed holidays relevant to modern records.
  if (year === 2019) { holidays.add(dateKey(year, 4, 30)); holidays.add(dateKey(year, 5, 1)); holidays.add(dateKey(year, 10, 22)); }
  if (year === 2020) { holidays.add(dateKey(year, 7, 23)); holidays.add(dateKey(year, 7, 24)); holidays.add(dateKey(year, 8, 10)); holidays.add(dateKey(year, 7, 20)); holidays.delete(dateKey(year, 10, 12)); }
  if (year === 2021) { holidays.add(dateKey(year, 7, 22)); holidays.add(dateKey(year, 7, 23)); holidays.add(dateKey(year, 8, 8)); holidays.add(dateKey(year, 8, 9)); holidays.delete(dateKey(year, 10, 11)); }
  // Substitute holidays: a Sunday holiday moves to the next non-holiday weekday.
  for (const key of [...holidays]) {
    const date = new Date(`${key}T00:00:00Z`);
    if (date.getUTCDay() !== 0) continue;
    const substitute = new Date(date);
    do { substitute.setUTCDate(substitute.getUTCDate() + 1); } while (substitute.getUTCDay() === 0 || holidays.has(substitute.toISOString().slice(0, 10)));
    holidays.add(substitute.toISOString().slice(0, 10));
  }
  // Citizens' holidays: a weekday between two holidays.
  for (let month = 1; month <= 12; month += 1) {
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    for (let day = 2; day < last; day += 1) {
      const key = dateKey(year, month, day);
      const date = new Date(`${key}T00:00:00Z`);
      if (date.getUTCDay() === 0 || holidays.has(key)) continue;
      const previous = dateKey(year, month, day - 1);
      const next = dateKey(year, month, day + 1);
      if (holidays.has(previous) && holidays.has(next)) holidays.add(key);
    }
  }
  return holidays;
}

export function businessDays(targetMonth: string): string[] {
  const [year, month] = targetMonth.split("-").map(Number);
  const holidays = japaneseHolidays(year);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return Array.from({ length: last }, (_, index) => dateKey(year, month, index + 1)).filter((key) => {
    const day = new Date(`${key}T00:00:00Z`).getUTCDay();
    return day !== 0 && day !== 6 && !holidays.has(key);
  });
}
