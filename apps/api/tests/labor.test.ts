import { describe, expect, it } from "vitest";
import { classifyLaborDays, summarizeLabor } from "../src/dashboard/labor";
import type { DashboardEntry } from "../src/dashboard/analytics";

const entry = (date: string, start: string, end: string, ordinaryBreakMinutes = 60, nightBreakMinutes = 0): DashboardEntry => ({ work_date: date, start_time: start, end_time: end, ordinary_break_minutes: ordinaryBreakMinutes, night_break_minutes: nightBreakMinutes, break_minutes: ordinaryBreakMinutes, note: null });

describe("labor analytics", () => {
  it("detects insufficient statutory break without changing entered data", () => {
    const days = classifyLaborDays([entry("2026-11-02", "09:00", "17:30", 0)], [], { work_pattern: "通常勤務", statutory_holiday: "日" }, "2026-11-02", "2026-11-02", "2026-11-26");
    expect(days[0]?.workMinutes).toBe(510);
    expect(days[0]?.ordinaryBreakMinutes).toBe(0);
    expect(days[0]?.insufficientBreak).toBe(true);
  });

  it("counts daily overtime but excludes statutory holiday work", () => {
    const days = classifyLaborDays([entry("2026-11-02", "09:00", "18:00", 0), entry("2026-11-08", "09:00", "18:00", 0)], [], { work_pattern: "通常勤務", statutory_holiday: "日" }, "2026-11-02", "2026-11-08", "2026-11-26");
    const result = summarizeLabor([entry("2026-11-02", "09:00", "18:00", 0), entry("2026-11-08", "09:00", "18:00", 0)], days, { work_pattern: "通常勤務", statutory_holiday: "日" }, "2026-11-02", "2026-11-08");
    expect(result.statutoryHolidayWorkMinutes).toBe(540);
    expect(result.legalOvertimeMinutes).toBe(60);
  });

  it("adds weekly excess only once and supports overnight night work", () => {
    const entries = Array.from({ length: 5 }, (_, index) => entry(`2026-11-${String(index + 2).padStart(2, "0")}`, "09:00", "17:00", 0));
    entries.push(entry("2026-11-07", "09:00", "10:00", 0));
    const days = classifyLaborDays(entries, [], { work_pattern: "通常勤務", statutory_holiday: "日" }, "2026-11-02", "2026-11-08", "2026-11-26");
    const result = summarizeLabor(entries, days, { work_pattern: "通常勤務", statutory_holiday: "日" }, "2026-11-02", "2026-11-08");
    expect(result.legalOvertimeMinutes).toBe(60);
    const night = classifyLaborDays([entry("2026-11-03", "22:00", "05:00", 60)], [], { work_pattern: "通常勤務", statutory_holiday: "日" }, "2026-11-03", "2026-11-03", "2026-11-26");
    expect(night[0]?.nightWorkMinutes).toBeGreaterThan(0);
  });

  it("keeps unsupported work patterns and missing statutory holiday configuration unknown", () => {
    const days = classifyLaborDays([entry("2026-11-02", "09:00", "18:00")], [], { work_pattern: "シフト勤務", statutory_holiday: null }, "2026-11-02", "2026-11-02", "2026-11-26");
    const result = summarizeLabor([entry("2026-11-02", "09:00", "18:00")], days, { work_pattern: "シフト勤務", statutory_holiday: null }, "2026-11-02", "2026-11-02");
    expect(result.legalOvertimeMinutes).toBeNull();
    expect(result.statutoryHolidayWorkdayCount).toBeNull();
  });

  it("marks future entries as plans instead of actual work", () => {
    const days = classifyLaborDays([entry("2026-11-30", "09:00", "17:30")], [], { work_pattern: "通常勤務", statutory_holiday: "日" }, "2026-11-30", "2026-11-30", "2026-11-26");
    expect(days[0]?.status).toBe("予定");
    expect(days[0]?.workMinutes).toBeNull();
  });

  it("does not report no findings when an interval warning exists", () => {
    const entries = [entry("2026-11-02", "09:00", "22:00"), entry("2026-11-03", "08:00", "17:00")];
    const days = classifyLaborDays(entries, [], { work_pattern: "通常勤務", statutory_holiday: "日" }, "2026-11-02", "2026-11-03", "2026-11-26");
    const result = summarizeLabor(entries, days, { work_pattern: "通常勤務", statutory_holiday: "日" }, "2026-11-02", "2026-11-03");
    expect(result.checks.some((check) => check.code === "short-interval" && check.status === "open")).toBe(true);
    expect(result.checks.some((check) => check.code === "no-findings")).toBe(false);
  });

  it("keeps statutory and national holiday attributes on holiday work", () => {
    const days = classifyLaborDays([entry("2026-11-03", "09:00", "17:00")], [], { work_pattern: "通常勤務", statutory_holiday: "火" }, "2026-11-03", "2026-11-03", "2026-11-26");
    expect(days[0]?.holidayKinds).toEqual(expect.arrayContaining(["法定休日", "祝日"]));
    expect(days[0]?.status).toBe("法定休日勤務");
  });

  it("calculates overnight interval from the actual end datetime", () => {
    const entries = [entry("2026-11-02", "22:00", "05:00"), entry("2026-11-03", "15:00", "23:00")];
    const days = classifyLaborDays(entries, [], { work_pattern: "通常勤務", statutory_holiday: "日" }, "2026-11-02", "2026-11-03", "2026-11-26");
    const result = summarizeLabor(entries, days, { work_pattern: "通常勤務", statutory_holiday: "日" }, "2026-11-02", "2026-11-03");
    expect(result.intervalMinutes[0]?.minutes).toBe(600);
  });

  it("keeps the 18-day overtime regression total and adds one planned day to forecast", () => {
    const actualDates = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-23", "2026-11-24", "2026-11-25"];
    const entries = [...actualDates.map((date) => entry(date, "09:00", "22:30", 0)), entry("2026-11-26", "09:00", "22:30", 0)];
    const profile = { work_pattern: "通常勤務", statutory_holiday: "日" };
    const days = classifyLaborDays(entries, [], profile, "2026-11-01", "2026-11-30", "2026-11-25");
    const result = summarizeLabor(entries, days, profile, "2026-11-01", "2026-11-30");
    expect(result.legalOvertimeMinutes).toBe(99 * 60);
    expect(result.forecastOvertimeMinutes).toBe(104 * 60 + 30);
  });
});
