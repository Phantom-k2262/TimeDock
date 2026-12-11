import { Modal } from "./Modal";
import { resolveTwoFactorStatus, twoFactorRegistrationLabel, type TwoFactorRegistrationStatus, type TwoFactorResetSubject } from "./twoFactorStatus";

export function TwoFactorSettingsSection({
  required,
  requiredDisabled,
  user,
  busy,
  onRequiredChange,
  onReset,
}: {
  required: boolean;
  requiredDisabled?: boolean;
  user: TwoFactorResetSubject;
  busy?: boolean;
  onRequiredChange: (required: boolean) => void;
  onReset: () => void;
}) {
  const status: TwoFactorRegistrationStatus = resolveTwoFactorStatus(user);
  const blocked = user.role === "system_admin" || status !== "enrolled" || Boolean(user.disabledAt);
  const hint = user.role === "system_admin" ? "システム管理者は二段階認証の対象外です。" : status === "pending_reenroll" ? "再設定が完了するまでリセットは不要です。" : status === "not_enrolled" ? "未設定のアカウントはリセットできません。" : "";
  return (
    <section className="account-two-factor-settings" aria-labelledby="account-two-factor-settings-title">
      <div className="section-heading">
        <div>
          <h3 id="account-two-factor-settings-title">二段階認証設定</h3>
        </div>
      </div>
      <label className="checkbox-field">
        <input type="checkbox" checked={required} disabled={requiredDisabled} onChange={(event) => onRequiredChange(event.target.checked)} />
        二段階認証を必須にする
      </label>
      <div className="two-factor-status-row">
        <span>登録状態</span>
        <strong className={`status two-factor-status-${status}`}>{twoFactorRegistrationLabel(status)}</strong>
      </div>
      <div className="two-factor-reset-card">
        <h4><span className="two-factor-warning-icon" aria-hidden="true">!</span>二段階認証のリセット</h4>
        <p>端末の機種変更・紛失などにより認証できない場合に使用します。リセット後、利用者は二段階認証を再設定する必要があります。</p>
        <button type="button" className="danger-outline-button" onClick={() => { if (!blocked && !busy) onReset(); }} disabled={blocked || busy}>
          <span aria-hidden="true">↻</span>二段階認証をリセット
        </button>
        {hint && <p className="field-help">{hint}</p>}
      </div>
    </section>
  );
}

export function TwoFactorResetConfirm({
  displayName,
  loginId,
  busy,
  onCancel,
  onConfirm,
}: {
  displayName: string;
  loginId: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal onClose={onCancel} ariaLabel="二段階認証のリセット確認" className="two-factor-reset-dialog" closeOnBackdrop={!busy}>
      <header className="dialog-header">
        <h2>対象ユーザーの二段階認証をリセットしますか？</h2>
      </header>
      <div className="dialog-body">
        <p>現在登録されている認証情報が無効になります。対象ユーザーは次回ログイン時に二段階認証を再設定する必要があります。</p>
        <dl className="two-factor-reset-target">
          <div><dt>氏名</dt><dd>{displayName}</dd></div>
          <div><dt>ログインID</dt><dd>{loginId}</dd></div>
        </dl>
      </div>
      <footer className="dialog-footer">
        <button type="button" className="secondary-button" onClick={onCancel} disabled={busy}>キャンセル</button>
        <button type="button" className="danger-solid-button" onClick={onConfirm} disabled={busy}>{busy ? "処理中…" : "リセットする"}</button>
      </footer>
    </Modal>
  );
}
