import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { ProfileFieldGroups } from "./ProfileFieldGroups";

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

const profile = {
  companyName: "ABCシステム株式会社",
  contractResponsibleName: "受託責任者",
  projectName: "北國銀行コアバンキング",
  workPattern: "通常勤務",
  statutoryHoliday: "日",
};

function render(category: "ABC" | "Bees" | "ABCS" | "SP", value = profile) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => root.render(<ProfileFieldGroups profile={value} category={category} policy={null} onChange={() => undefined} />));
  return { container, root };
}

describe("category controlled common profile fields", () => {
  it("does not render SP work conditions or their section", () => {
    const { container } = render("SP");
    expect(container.textContent).not.toContain("勤務条件");
    expect(container.textContent).not.toContain("勤務形態");
    expect(container.textContent).not.toContain("法定休日");
    expect(container.querySelector("select")).toBeNull();
  });

  it.each(["ABC", "Bees", "ABCS"] as const)("keeps work conditions visible for %s", (category) => {
    const { container } = render(category);
    expect(container.textContent).toContain("勤務条件");
    expect(Array.from(container.querySelectorAll("select")).map((select) => select.value)).toEqual(["通常勤務", "日"]);
  });

  it("retains saved condition values when switching ABCS to SP and back", () => {
    const { container, root } = render("ABCS");
    act(() => root.render(<ProfileFieldGroups profile={profile} category="SP" policy={null} onChange={() => undefined} />));
    expect(container.textContent).not.toContain("勤務条件");
    act(() => root.render(<ProfileFieldGroups profile={profile} category="ABCS" policy={null} onChange={() => undefined} />));
    expect(Array.from(container.querySelectorAll("select")).map((select) => select.value)).toEqual(["通常勤務", "日"]);
  });
});
