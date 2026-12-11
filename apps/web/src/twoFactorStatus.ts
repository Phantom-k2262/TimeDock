export type TwoFactorRegistrationStatus = "enrolled" | "pending_reenroll" | "not_enrolled";

export type TwoFactorResetSubject = {
  role: string;
  twoFactorEnrolled?: boolean;
  twoFactorStatus?: TwoFactorRegistrationStatus;
  disabledAt?: string | null;
};

export function resolveTwoFactorStatus(user: TwoFactorResetSubject): TwoFactorRegistrationStatus {
  if (user.twoFactorStatus) return user.twoFactorStatus;
  return user.twoFactorEnrolled ? "enrolled" : "not_enrolled";
}

export function twoFactorRegistrationLabel(status: TwoFactorRegistrationStatus) {
  if (status === "enrolled") return "設定済み";
  if (status === "pending_reenroll") return "リセット後・再設定待ち";
  return "未設定";
}

export function twoFactorResetBlockReason(user: TwoFactorResetSubject) {
  if (user.disabledAt) return "削除済みアカウントはリセットできません";
  if (user.role === "system_admin") return "システム管理者の二段階認証はリセットできません";
  const status = resolveTwoFactorStatus(user);
  if (status === "pending_reenroll") return "二段階認証は再設定待ちのためリセットできません";
  if (status !== "enrolled") return "二段階認証は未設定のためリセットできません";
  return null;
}
