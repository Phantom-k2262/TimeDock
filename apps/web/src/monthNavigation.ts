export function shiftMonth(value: string, offset: number): string {
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  if (!match || !Number.isInteger(offset)) return value;
  const index = Number(match[1]) * 12 + Number(match[2]) - 1 + offset;
  if (!Number.isInteger(index) || index < 0) return value;
  const year = Math.floor(index / 12);
  const month = index % 12 + 1;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
}

export function currentMonth(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}
