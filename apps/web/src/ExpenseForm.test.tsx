import { renderToStaticMarkup } from "react-dom/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { ExpenseForm, ExpenseList } from "./ExpenseForm";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("expense entry", () => {
  it("provides every SP detail field and shows the calculated amount", () => {
    const markup = renderToStaticMarkup(<ExpenseForm value={{
      expenseDate: "2026-11-04", category: "交通費", receipt: "〇", businessName: "顧客訪問",
      reason: "打合せ", usageInstitution: "1日", origin: "金沢", destination: "東京",
      unitPrice: "1200", quantity: "2", billingCompany: "顧客A",
    }} onChange={() => {}} onSubmit={() => {}} />);
    for (const label of ["利用日", "費目", "領収書", "行先・業務名", "事由", "利用機関", "出発地点", "到着地点", "単価", "回数", "請求先会社"]) expect(markup).toContain(label);
    expect(markup).toContain("2,400");
    expect(markup).toContain("顧客A");
  });

  it("shows saved detail without dropping the existing amount", () => {
    const markup = renderToStaticMarkup(<ExpenseList items={[{
      id: "expense-1", expense_date: "2026-11-04", category: "交通費", amount: 2400,
      business_name: "顧客訪問", reason: "打合せ", origin: "金沢", destination: "東京",
      unit_price: 1200, quantity: 2, billing_company: "顧客A",
    }]} />);
    for (const value of ["2,400円", "顧客訪問", "打合せ", "金沢 → 東京", "顧客A"]) expect(markup).toContain(value);
  });

  it("dispatches copy and delete actions for the selected record", async () => {
    const rootElement = document.createElement("div");
    document.body.appendChild(rootElement);
    const root = createRoot(rootElement);
    const item = { id: "expense-2", expense_date: "2026-11-05", category: "交通費", amount: 2400, receipt: "〇", business_name: "顧客訪問", reason: "打合せ", usage_institution: "JR", origin: "金沢", destination: "東京", unit_price: 1200, quantity: 2, billing_company: "顧客A" };
    let copied: typeof item | undefined;
    let deleted: typeof item | undefined;
    let resolveDelete: (() => void) | undefined;
    const onCopy = (event: Event) => { copied = (event as CustomEvent<typeof item>).detail; };
    const onDelete = (event: Event) => { const detail = (event as CustomEvent<{ item: typeof item; resolve: () => void }>).detail; deleted = detail.item; resolveDelete = detail.resolve; };
    window.addEventListener("timedock.expense-copy", onCopy);
    window.addEventListener("timedock.expense-delete", onDelete);
    await act(async () => { root.render(<ExpenseList items={[item]} />); });
    const buttons = [...rootElement.querySelectorAll("button")];
    await act(async () => { (buttons.find((button) => button.textContent === "入力欄へコピー") as HTMLButtonElement).click(); });
    expect(copied?.id).toBe(item.id);
    expect(copied?.business_name).toBe("顧客訪問");
    await act(async () => { (buttons.find((button) => button.textContent === "削除") as HTMLButtonElement).click(); });
    expect(deleted?.id).toBe(item.id);
    await act(async () => { resolveDelete?.(); });
    window.removeEventListener("timedock.expense-copy", onCopy);
    window.removeEventListener("timedock.expense-delete", onDelete);
    await act(async () => { root.unmount(); });
    rootElement.remove();
  });
});
