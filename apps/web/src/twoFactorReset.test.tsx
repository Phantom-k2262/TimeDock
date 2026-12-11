import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { TwoFactorResetConfirm, TwoFactorSettingsSection } from "./TwoFactorSettings";
import { resolveTwoFactorStatus, twoFactorRegistrationLabel, twoFactorResetBlockReason } from "./twoFactorStatus";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
afterEach(() => {
  act(() => {
    for (const root of roots.splice(0)) root.unmount();
  });
  document.body.innerHTML = "";
});

function render(node: ReactNode) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => root.render(node));
  return container;
}

const enrolled = { role: "member", twoFactorEnrolled: true, twoFactorStatus: "enrolled" as const };

describe("two-factor registration status", () => {
  it("keeps enrollment separate from the required flag and names the reset-pending state", () => {
    expect(twoFactorRegistrationLabel("enrolled")).toBe("設定済み");
    expect(twoFactorRegistrationLabel("not_enrolled")).toBe("未設定");
    expect(twoFactorRegistrationLabel("pending_reenroll")).toBe("リセット後・再設定待ち");
    expect(resolveTwoFactorStatus({ role: "member", twoFactorEnrolled: false, twoFactorStatus: "pending_reenroll" })).toBe("pending_reenroll");
    expect(twoFactorResetBlockReason(enrolled)).toBeNull();
    expect(twoFactorResetBlockReason({ role: "member", twoFactorEnrolled: false })).toMatch(/未設定/);
    expect(twoFactorResetBlockReason({ role: "system_admin", twoFactorEnrolled: true })).toMatch(/システム管理者/);
  });
});

describe("two-factor reset controls", () => {
  it("shows enrollment and disables reset until a device is enrolled", () => {
    const onReset = vi.fn();
    const view = render(<TwoFactorSettingsSection required user={enrolled} onRequiredChange={() => undefined} onReset={onReset} />);
    expect(view.textContent).toContain("二段階認証を必須にする");
    expect(view.textContent).toContain("設定済み");
    expect(view.textContent).toContain("端末の機種変更・紛失などにより認証できない場合に使用します。");
    const button = view.querySelector("button");
    expect(button?.disabled).toBe(false);
    act(() => button?.click());
    expect(onReset).toHaveBeenCalledOnce();

    const unset = render(<TwoFactorSettingsSection required user={{ role: "member", twoFactorStatus: "not_enrolled" }} onRequiredChange={() => undefined} onReset={onReset} />);
    expect(unset.textContent).toContain("未設定");
    const disabled = unset.querySelector("button");
    expect(disabled?.disabled).toBe(true);
    act(() => disabled?.click());
    expect(onReset).toHaveBeenCalledOnce();
  });

  it("uses one confirmation for cancel and execute, and names the target", () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    render(<TwoFactorResetConfirm displayName="サンプルユーザー" loginId="sample01" onCancel={onCancel} onConfirm={onConfirm} />);
    expect(document.body.textContent).toContain("対象ユーザーの二段階認証をリセットしますか？");
    expect(document.body.textContent).toContain("現在登録されている認証情報が無効になります。対象ユーザーは次回ログイン時に二段階認証を再設定する必要があります。");
    expect(document.body.textContent).toContain("サンプルユーザー");
    expect(document.body.textContent).toContain("sample01");
    const cancel = Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent === "キャンセル");
    const execute = Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent === "リセットする");
    expect(cancel).toBeTruthy();
    expect(execute).toBeTruthy();
    act(() => cancel?.click());
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();
    act(() => execute?.click());
    expect(onConfirm).toHaveBeenCalledOnce();
  });
});

describe("live account admin wiring", () => {
  it("keeps reset on the routed account page and shares one action between the menu and editor", () => {
    const source = readFileSync(resolve(process.cwd(), "src/main.tsx"), "utf8");
    const page = source.slice(source.indexOf("function AccountListPage()"), source.indexOf("function OnboardingSettingsPanel()"));
    expect(source).toContain('if (path === "/admin/users") return <AdminUsersPage />');
    expect(source).toContain("function AdminUsersPage() { return <AccountListPage />");
    expect(page).toContain("function openTwoFactorReset");
    expect(page).toContain("function confirmTwoFactorReset");
    expect(page).toContain("onClick={() => openTwoFactorReset(item)}");
    expect(page).toContain("onReset={() => openTwoFactorReset(editing)}");
    expect(page).toContain("<TwoFactorResetConfirm");
    expect(page).toContain("二段階認証をリセットしました。対象ユーザーは次回ログイン時に再設定が必要です。");
    expect(page).toContain("OnboardingSettingsFields");
    expect(page).toContain("onboardingEnabled");
    expect(source).toContain("初回ログイン時にツアーを表示する");
    expect(page).toContain('"/api/v1/admin/users"');
    expect(page).toContain("`/api/v1/admin/users/${editing.id}`");
    expect(page).toContain("`/api/v1/admin/users/${item.id}/2fa/reset`");
    expect(page).toContain('className="dialog-header"');
    expect(page).toContain('className="dialog-body"');
    expect(page).toContain('className="dialog-footer form-actions"');
    const resetFlow = page.slice(page.indexOf("function openTwoFactorReset"), page.indexOf("return <Shell>"));
    expect(resetFlow).not.toContain("window.confirm");
    expect(resetFlow).not.toContain("confirm(");
    const css = readFileSync(resolve(process.cwd(), "src/style.css"), "utf8");
    expect(css).toContain(".account-edit-modal.form-panel");
    expect(css).toContain(".account-edit-modal .dialog-body");
    expect(css).toMatch(/\.account-edit-modal\.form-panel \{[^}]*overflow:\s*hidden/s);
  });
});
