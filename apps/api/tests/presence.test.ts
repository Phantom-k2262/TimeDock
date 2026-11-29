import { describe, expect, it } from "vitest";
import { readPresence, touchPresence } from "../src/attendance/presence";

describe("attendance presence", () => {
  it("keeps rooms separated by subject and month and omits internal identifiers", () => {
    const room = touchPresence({ actorId: "actor-a", displayName: "検証者", role: "verifier", subjectId: "subject-a", month: "2026-11", tenantId: "tenant-a", editing: false });
    touchPresence({ actorId: "actor-b", displayName: "本人", role: "member", subjectId: "subject-a", month: "2026-11", tenantId: "tenant-a", editing: true });
    touchPresence({ actorId: "actor-c", displayName: "別月", role: "member", subjectId: "subject-a", month: "2026-12", tenantId: "tenant-a", editing: false });
    const result = readPresence(room);
    expect(result).toHaveLength(2);
    expect(result).toEqual(expect.arrayContaining([{ displayName: "検証者", role: "verifier", isSubject: false, editing: false }, { displayName: "本人", role: "member", isSubject: false, editing: true }]));
    expect(JSON.stringify(result)).not.toContain("actor-a");
    expect(JSON.stringify(result)).not.toContain("subject-a");
  });
});
