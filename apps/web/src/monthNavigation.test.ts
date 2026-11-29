import { describe, expect, it } from "vitest";
import { currentMonth, shiftMonth } from "./monthNavigation";

describe("month navigation", () => {
  it("moves exactly one month across year boundaries", () => {
    expect(shiftMonth("2026-11", -1)).toBe("2026-10");
    expect(shiftMonth("2026-11", 1)).toBe("2026-12");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
  });

  it("handles leap-year February without using a day-of-month overflow", () => {
    expect(shiftMonth("2024-02", -1)).toBe("2024-01");
    expect(shiftMonth("2024-02", 1)).toBe("2024-03");
  });

  it("uses the local calendar month for the current-month shortcut", () => {
    expect(currentMonth(new Date(2026, 10, 27, 0, 30))).toBe("2026-11");
  });
});
