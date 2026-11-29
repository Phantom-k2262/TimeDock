export const attendanceWorkCodes = [
  "",
  "*",
  "F",
  "Y",
  "H",
  "T",
  "TH",
  "TM",
  "THM",
  "D",
  "DH",
  "K",
  "KH",
] as const;

export type AttendanceWorkCode = (typeof attendanceWorkCodes)[number];

export const attendanceWorkCodeLabels: Record<AttendanceWorkCode, string> = {
  "": "就業日",
  "*": "休日／休日出勤",
  F: "フレックス",
  Y: "有休",
  H: "半休",
  T: "特休（有給）",
  TH: "半特休（有給）",
  TM: "特休（無給）",
  THM: "半特休（無給）",
  D: "代休",
  DH: "半代休",
  K: "欠勤",
  KH: "半欠勤",
};

export const legacyAttendanceWorkCodeAliases: Record<string, AttendanceWorkCode> = {
  TN: "TM",
  THN: "THM",
};

export function normalizeAttendanceWorkCode(value: unknown): AttendanceWorkCode | null {
  if (typeof value !== "string") return null;
  if ((attendanceWorkCodes as readonly string[]).includes(value)) return value as AttendanceWorkCode;
  return legacyAttendanceWorkCodeAliases[value] ?? null;
}

