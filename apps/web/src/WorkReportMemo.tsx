import type { FormEvent } from "react";

export type AccountCategory = "ABC" | "Bees" | "ABCS" | "SP" | null | undefined;

export function shouldShowWorkReportMemo(category: AccountCategory): boolean {
  return category !== "SP";
}

export function WorkReportMemo({ category, value, onChange, onSubmit }: { category: AccountCategory; value: string; onChange: (value: string) => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  if (!shouldShowWorkReportMemo(category)) return null;
  return <details className="work-report-note"><summary><span><strong>当月残業・勤務実績メモ</strong><small>{value.trim() ? "入力済み" : "未入力"}</small></span><span className="work-report-note-chevron" aria-hidden="true" /></summary><form onSubmit={onSubmit}><label>メモ<span className="field-help">残業に対するコメントや、勤務実績に関する補足を記入します。</span><textarea value={value} onChange={(event) => onChange(event.target.value)} rows={4} /></label><button type="submit" className="secondary-button">メモを保存</button></form></details>;
}
