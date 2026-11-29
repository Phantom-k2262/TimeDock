import { describe, expect, it } from "vitest";
import { allExportSelection, initialExportSelection, restoreExportSelection, type ExportSelectionUser } from "./userExportSelection";

const users: ExportSelectionUser[] = [
  { id: "member", formats: ["a", "b"], disabled: false, suspended: false, role: "member" },
  { id: "admin", formats: ["a"], disabled: false, suspended: false, role: "system_admin" },
  { id: "suspended", formats: ["a"], disabled: false, suspended: true, role: "member" },
];

describe("user export selection", () => {
  it("keeps the initial policy separate from search results", () => {
    expect(initialExportSelection(users)).toEqual({ member: ["a", "b"], admin: [], suspended: [] });
    expect(allExportSelection(users, true)).toEqual({ member: ["a", "b"], admin: ["a"], suspended: [] });
    expect(allExportSelection(users, false)).toEqual({ member: [], admin: [], suspended: [] });
  });

  it("restores a copied initial selection without sharing mutable arrays", () => {
    const initial = initialExportSelection(users);
    const restored = restoreExportSelection(users, initial);
    restored.member.push("c");
    expect(initial.member).toEqual(["a", "b"]);
  });
});
