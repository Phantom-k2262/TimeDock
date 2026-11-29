import { canEditProfileField } from "@timesheet/shared/account-policy";

type AccountCategory = "ABC" | "Bees" | "ABCS" | "SP";

type ProfileFieldGroupsProps = {
  profile: Record<string, string>;
  category?: AccountCategory | null;
  policy: string[] | null;
  onChange: (key: string, value: string) => void;
};

export function ProfileFieldGroups({ profile, category, policy, onChange }: ProfileFieldGroupsProps) {
  const enabled = (field: string) => canEditProfileField(category, field) && (policy ? policy.includes(field) : true);
  const label = (field: string, text: string) => category === "SP" && field === "companyName" ? "受託会社名" : category === "SP" && field === "projectName" ? "件名" : text;
  const textField = (field: string, text: string, className = "") => enabled(field) ? <label className={className} key={field}>{label(field, text)}<input value={profile[field] ?? ""} onChange={(event) => onChange(field, event.target.value)} /></label> : null;
  const postalField = (field: string, text: string) => enabled(field) ? <label className="profile-postal" key={field}>{text}<input value={profile[field] ?? ""} onChange={(event) => onChange(field, event.target.value)} pattern="(?:[0-9]{7}|[0-9]{3}-[0-9]{4})" maxLength={8} inputMode="numeric" placeholder="例：9200000 または 920-0000" /></label> : null;
  const conditionFields = enabled("workPattern") || enabled("statutoryHoliday") ? <fieldset className="profile-group"><legend>勤務条件</legend><div className="profile-group-grid">{enabled("workPattern") && <label>勤務形態<select value={profile.workPattern ?? ""} onChange={(event) => onChange("workPattern", event.target.value)}><option value="">選択してください</option><option value="通常勤務">通常勤務</option><option value="シフト勤務">シフト勤務</option></select></label>}{enabled("statutoryHoliday") && <label>法定休日<select value={profile.statutoryHoliday ?? ""} onChange={(event) => onChange("statutoryHoliday", event.target.value)}><option value="">選択してください</option>{["日", "月", "火", "水", "木", "金", "土", "定まっていない"].map((day) => <option key={day} value={day}>{day}</option>)}</select></label>}</div></fieldset> : null;
  if (category === "SP") return <div className="profile-groups"><fieldset className="profile-group"><legend>帳票情報</legend><div className="profile-group-grid">{textField("companyName", "会社名")}{textField("contractResponsibleName", "受託責任者名")}{textField("projectName", "案件名")}</div></fieldset>{conditionFields}</div>;
  return <div className="profile-groups"><fieldset className="profile-group"><legend>社員情報</legend><div className="profile-group-grid">{textField("employeeCode", "社員コード")}{textField("nameKana", "氏名カナ")}</div></fieldset><fieldset className="profile-group"><legend>所属情報</legend><div className="profile-group-grid">{textField("companyName", "会社名")}{textField("contractResponsibleName", "受託責任者名")}{textField("divisionName", "所属事業部名")}{textField("departmentName", "所属部署名")}</div></fieldset><fieldset className="profile-group"><legend>案件情報</legend><div className="profile-group-grid">{textField("projectName", "案件名")}{textField("clientName", "顧客名")}</div></fieldset><fieldset className="profile-group"><legend>派遣先情報</legend><div className="profile-group-grid">{textField("dispatchWorkContent", "派遣業務内容", "profile-wide-field")}{textField("dispatchDestinationOfficeName", "派遣先事業所名")}{postalField("dispatchDestinationPostalCode", "派遣先郵便番号")}{textField("dispatchDestinationAddress", "派遣先住所", "profile-wide-field")}</div></fieldset><fieldset className="profile-group"><legend>就業場所情報</legend><div className="profile-group-grid">{textField("workLocationOrgUnit", "就業場所組織単位")}{postalField("workLocationPostalCode", "就業場所郵便番号")}{textField("workLocationAddress", "就業場所住所", "profile-wide-field")}</div></fieldset>{conditionFields}</div>;
}
