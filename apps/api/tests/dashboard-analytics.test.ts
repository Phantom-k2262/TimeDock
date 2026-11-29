import { describe, expect, it } from "vitest";
import { actualWorkMinutes, addMonths, formatMinutes, maxConsecutiveDates, periodFromQuery, summarizeEntries, timeToMinutes } from "../src/dashboard/analytics";

describe("dashboard analytics", () => {
  it("parses HH:MM, HHMM and overnight work consistently", () => {
    expect(timeToMinutes("09:00")).toBe(540);
    expect(timeToMinutes("930")).toBe(570);
    expect(actualWorkMinutes({ work_date: "2026-11-01", start_time: "22:00", end_time: "05:00", ordinary_break_minutes: 30, night_break_minutes: 30 })).toBe(360);
    expect(formatMinutes(450)).toBe("7時間30分");
  });

  it("calculates period presets and consecutive days", () => {
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    expect(periodFromQuery("2026-11", "three", undefined, undefined)).toEqual({ start: "2026-09-01", end: "2026-11-30" });
    expect(maxConsecutiveDates(["2026-11-01", "2026-11-02", "2026-11-04", "2026-11-05", "2026-11-06"])).toBe(3);
  });

  it("summarizes actual, break and invalid work separately", () => {
    const result = summarizeEntries([
      { work_date: "2026-11-01", start_time: "09:00", end_time: "17:30", ordinary_break_minutes: 60, night_break_minutes: 0 },
      { work_date: "2026-11-02", start_time: "", end_time: "", ordinary_break_minutes: 0, night_break_minutes: 0 },
    ]);
    expect(result.totalMinutes).toBe(450);
    expect(result.ordinaryBreakMinutes).toBe(60);
    expect(result.invalidCount).toBe(1);
  });
});
