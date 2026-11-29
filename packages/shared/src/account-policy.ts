import type { AccountCategory, AttendanceExportFormat } from "./contracts.js";

export const accountCategories: AccountCategory[] = ["ABC", "Bees", "ABCS", "SP"];
export const abcsExportFormats: AttendanceExportFormat[] = ["aaaa_sp", "abcs_regular", "leave_request"];
export const exportFormatsByCategory: Record<AccountCategory, AttendanceExportFormat[]> = {
  ABC: abcsExportFormats,
  Bees: abcsExportFormats,
  ABCS: abcsExportFormats,
  SP: ["sp_report"],
};

export const spSpecificProfileFields = [
  "employeeCode",
  "nameKana",
  "divisionName",
  "departmentName",
  "clientName",
  "dispatchWorkContent",
  "dispatchDestinationPostalCode",
  "dispatchDestinationOfficeName",
  "dispatchDestinationAddress",
  "workLocationOrgUnit",
  "workLocationPostalCode",
  "workLocationAddress",
] as const;

export const spProfileFields = ["companyName", "contractResponsibleName", "projectName"] as const;

export const profileFieldDefinitions = [
  ["employeeCode", "社員コード"], ["nameKana", "氏名カナ"], ["companyName", "会社名"], ["contractResponsibleName", "受託責任者名"], ["divisionName", "所属事業部名"], ["departmentName", "所属部署名"], ["projectName", "案件名"], ["clientName", "顧客名"], ["dispatchWorkContent", "派遣業務内容"], ["dispatchDestinationPostalCode", "派遣先郵便番号"], ["dispatchDestinationOfficeName", "派遣先事業所名"], ["dispatchDestinationAddress", "派遣先住所"], ["workLocationOrgUnit", "就業場所組織単位"], ["workLocationPostalCode", "就業場所郵便番号"], ["workLocationAddress", "就業場所住所"], ["workPattern", "勤務形態"], ["statutoryHoliday", "法定休日"],
] as const;

export const defaultProfileFieldsByCategory: Record<AccountCategory, string[]> = {
  ABC: profileFieldDefinitions.map(([field]) => field),
  Bees: profileFieldDefinitions.map(([field]) => field),
  ABCS: profileFieldDefinitions.map(([field]) => field),
  SP: [...spProfileFields],
};

export function canEditProfileField(category: AccountCategory | null | undefined, field: string): boolean {
  return !category || (category === "SP" ? (spProfileFields as readonly string[]).includes(field) : true);
}

export function allowedExportFormats(category: AccountCategory | null | undefined): AttendanceExportFormat[] {
  return category ? exportFormatsByCategory[category] : ["aaaa_sp", "abcs_regular", "leave_request", "sp_report"];
}

export function canUseExportFormat(category: AccountCategory | null | undefined, format: AttendanceExportFormat): boolean {
  return allowedExportFormats(category).includes(format);
}

export function canUseAttendanceWorkCode(category: AccountCategory | null | undefined): boolean {
  return category !== "SP";
}

export type AttendanceTab = "work" | "leave" | "expense" | "report";

const attendanceTabsByCategory: Record<AccountCategory, readonly AttendanceTab[]> = {
  ABC: ["work", "leave", "expense"],
  Bees: ["work", "leave", "expense"],
  ABCS: ["work", "leave", "expense"],
  SP: ["work", "expense", "report"],
};

export function allowedAttendanceTabs(category: AccountCategory | null | undefined): readonly AttendanceTab[] {
  return category ? attendanceTabsByCategory[category] : ["work"];
}
