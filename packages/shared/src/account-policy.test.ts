import { describe, expect, it } from "vitest";
import { allowedAttendanceTabs, allowedExportFormats, canEditProfileField, canUseAttendanceWorkCode, canUseExportFormat } from "./account-policy.js";

describe("account category policy", () => {
  it("allows ABCS formats for ABC, Bees, and ABCS", () => {
    for (const category of ["ABC", "Bees", "ABCS"] as const) {
      expect(allowedExportFormats(category)).toEqual(["aaaa_sp", "abcs_regular", "leave_request"]);
      expect(canUseExportFormat(category, "sp_report")).toBe(false);
    }
  });

  it("allows only SP report for SP", () => {
    expect(allowedExportFormats("SP")).toEqual(["sp_report"]);
    expect(canUseExportFormat("SP", "sp_report")).toBe(true);
    expect(canUseExportFormat("SP", "abcs_regular")).toBe(false);
  });

  it("keeps legacy users without a category compatible", () => {
    expect(allowedExportFormats(null)).toHaveLength(4);
  });

  it("opens every common field for ABC-family users and only SP fields for SP", () => {
    for (const category of ["ABC", "Bees", "ABCS"] as const) {
      expect(canEditProfileField(category, "dispatchDestinationAddress")).toBe(true);
      expect(canEditProfileField(category, "workLocationAddress")).toBe(true);
    }
    expect(canEditProfileField("SP", "companyName")).toBe(true);
    expect(canEditProfileField("SP", "contractResponsibleName")).toBe(true);
    expect(canEditProfileField("SP", "projectName")).toBe(true);
    expect(canEditProfileField("SP", "workPattern")).toBe(false);
    expect(canEditProfileField("SP", "statutoryHoliday")).toBe(false);
    expect(canEditProfileField("SP", "dispatchDestinationAddress")).toBe(false);
    expect(canEditProfileField("SP", "employeeCode")).toBe(false);
    expect(canEditProfileField("SP", "dispatchDestinationPostalCode")).toBe(false);
    expect(canEditProfileField("SP", "workLocationPostalCode")).toBe(false);
  });

  it("shows the attendance work-code control for ABC-family users only", () => {
    for (const category of ["ABC", "Bees", "ABCS"] as const) expect(canUseAttendanceWorkCode(category)).toBe(true);
    expect(canUseAttendanceWorkCode("SP")).toBe(false);
  });

  it("exposes only the category-specific attendance tabs", () => {
    expect(allowedAttendanceTabs("ABC")).toEqual(["work", "leave", "expense"]);
    expect(allowedAttendanceTabs("Bees")).toEqual(["work", "leave", "expense"]);
    expect(allowedAttendanceTabs("ABCS")).toEqual(["work", "leave", "expense"]);
    expect(allowedAttendanceTabs("SP")).toEqual(["work", "expense", "report"]);
    expect(allowedAttendanceTabs(undefined)).toEqual(["work"]);
  });
});
