import { useMemo } from "react";

function daysInMonth(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  return Number.isFinite(year) && Number.isFinite(monthNumber) ? new Date(year, monthNumber, 0).getDate() : 31;
}

export function MonthDaySelect({ label, month, value, onChange, required = true }: {
  label: string;
  month: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
}) {
  const days = useMemo(() => Array.from({ length: daysInMonth(month) }, (_, index) => index + 1), [month]);
  const day = value.startsWith(`${month}-`) ? Number(value.slice(-2)) : 1;
  const setDay = (nextDay: number) => onChange(`${month}-${String(nextDay).padStart(2, "0")}`);
  return <label className="month-day-field">{label}<div className="month-day-controls">
    <select value={days.includes(day) ? day : 1} onChange={(event) => setDay(Number(event.target.value))} required={required}>
      {days.map((item) => <option key={item} value={item}>{item}日</option>)}
    </select>
    <button type="button" className="date-shortcut" onClick={() => setDay(1)}>月初</button>
    <button type="button" className="date-shortcut" onClick={() => {
      const today = new Date();
      setDay(today.getFullYear() === Number(month.slice(0, 4)) && today.getMonth() + 1 === Number(month.slice(5, 7)) ? today.getDate() : 1);
    }}>今日</button>
  </div></label>;
}
