import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { WorkReportMemo, shouldShowWorkReportMemo } from "./WorkReportMemo";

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

function renderMemo(category: "ABC" | "Bees" | "ABCS" | "SP", value = "") {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => {
    root.render(<WorkReportMemo category={category} value={value} onChange={() => undefined} onSubmit={(event) => event.preventDefault()} />);
  });
  return { container, root };
}

function MemoPreservationHarness() {
  const [category, setCategory] = useState<"ABCS" | "SP">("SP");
  const [memo, setMemo] = useState("保存済みメモ");
  return <>
    <button type="button" onClick={() => setMemo((current) => current)}>共通項目を保存</button>
    <button type="button" onClick={() => setCategory("ABCS")}>ABCSに戻す</button>
    <WorkReportMemo category={category} value={memo} onChange={setMemo} onSubmit={(event) => event.preventDefault()} />
  </>;
}

describe("category controlled work report memo", () => {
  it("does not render the memo section for SP", () => {
    const { container } = renderMemo("SP");
    expect(container.querySelector(".work-report-note")).toBeNull();
    expect(shouldShowWorkReportMemo("SP")).toBe(false);
  });

  it.each(["ABC", "Bees", "ABCS"] as const)("renders the memo section for %s", (category) => {
    const { container } = renderMemo(category, "保存済みメモ");
    expect(container.querySelector(".work-report-note")).not.toBeNull();
    expect(container.querySelector("textarea")?.value).toBe("保存済みメモ");
    expect(shouldShowWorkReportMemo(category)).toBe(true);
  });

  it("keeps the controlled memo value when switching ABCS to SP and back", () => {
    const { container, root } = renderMemo("ABCS", "保存済みメモ");
    act(() => {
      root.render(<WorkReportMemo category="SP" value="保存済みメモ" onChange={() => undefined} onSubmit={(event) => event.preventDefault()} />);
    });
    expect(container.querySelector(".work-report-note")).toBeNull();
    act(() => {
      root.render(<WorkReportMemo category="ABCS" value="保存済みメモ" onChange={() => undefined} onSubmit={(event) => event.preventDefault()} />);
    });
    expect(container.querySelector("textarea")?.value).toBe("保存済みメモ");
  });

  it("does not clear the saved memo when an SP common-field save rerenders the form", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    act(() => root.render(<MemoPreservationHarness />));

    act(() => (container.querySelector("button") as HTMLButtonElement).click());
    expect(container.querySelector(".work-report-note")).toBeNull();

    act(() => (container.querySelectorAll("button")[1] as HTMLButtonElement).click());
    expect(container.querySelector("textarea")?.value).toBe("保存済みメモ");
  });
});
