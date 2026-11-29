import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KpiSummaryStrip } from "./KpiSummaryStrip";

declare global { var IS_REACT_ACT_ENVIRONMENT: boolean; }
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
afterEach(() => {
  act(() => { for (const root of roots.splice(0)) root.unmount(); });
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("KpiSummaryStrip", () => {
  it("shows a skeleton first and the shared monthly summary after loading", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        summary: { totalMinutes: 750, expectedMinutes: 960, workdayCount: 3, plannedWorkdayCount: 1, plannedMinutes: 450, missingCount: 2, forecastMinutes: 1200 },
        labor: { legalOvertimeMinutes: null },
      }),
    } as Response);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);

    act(() => { root.render(<KpiSummaryStrip month="2026-11" refreshKey="initial" />); });
    expect(container.querySelector(".attendance-kpi-skeleton")).not.toBeNull();
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });

    expect(container.textContent).toContain("12時間30分");
    expect(container.textContent).toContain("16時間0分");
    expect(container.textContent).toContain("勤務実績未登録");
    expect(container.querySelector(".attendance-progress-track")).not.toBeNull();
  });
});
