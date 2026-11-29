import { describe, expect, it } from "vitest";
import { attendanceWorkCodeLabels, attendanceWorkCodes, normalizeAttendanceWorkCode } from "./attendance-work-codes.js";

describe("attendance work codes", () => {
  it("defines the 13 user-facing work classifications", () => {
    expect(attendanceWorkCodes).toHaveLength(13);
    expect(attendanceWorkCodes).toContain("");
    expect(attendanceWorkCodes).toContain("TM");
    expect(attendanceWorkCodes).toContain("THM");
    expect(attendanceWorkCodeLabels[""]).toBe("就業日");
  });

  it("keeps legacy stored aliases readable", () => {
    expect(normalizeAttendanceWorkCode("TN")).toBe("TM");
    expect(normalizeAttendanceWorkCode("THN")).toBe("THM");
    expect(normalizeAttendanceWorkCode("unknown")).toBeNull();
  });
});
