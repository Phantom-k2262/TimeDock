import { describe, expect, it } from "vitest";
import { primaryNavigation, shouldRedirectToDashboard } from "./navigationPolicy";

describe("navigation policy", () => {
  it("keeps only the current primary destinations", () => {
    expect(primaryNavigation.map((item) => item.label)).toEqual(["ダッシュボード", "勤怠入力"]);
    expect(primaryNavigation.map((item) => item.path) as readonly string[]).not.toContain("/documents");
  });

  it("redirects the root and legacy documents URL", () => {
    expect(shouldRedirectToDashboard("/")).toBe(true);
    expect(shouldRedirectToDashboard("/documents")).toBe(true);
    expect(shouldRedirectToDashboard("/attendance")).toBe(false);
  });
});
