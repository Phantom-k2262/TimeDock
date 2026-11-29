import { describe, expect, it } from "vitest";
import { deleteAttendanceEntry } from "../src/routes/attendance";

type Row = { id: string; user_id: string };

function createFakeDb(rows: Row[]) {
  return {
    prepare(sql: string) {
      return {
        bind(entryId: string, userId: string) {
          return {
            async run() {
              expect(sql).toContain("DELETE FROM attendance_entries");
              const before = rows.length;
              const kept = rows.filter((row) => row.id !== entryId || row.user_id !== userId);
              rows.splice(0, rows.length, ...kept);
              return { meta: { changes: before - rows.length } };
            },
          };
        },
      };
    },
  } as unknown as Pick<D1Database, "prepare">;
}

describe("attendance entry deletion persistence", () => {
  it("deletes only the requested user's record and it stays absent after re-read", async () => {
    const rows = [
      { id: "entry-a", user_id: "user-a" },
      { id: "entry-b", user_id: "user-a" },
      { id: "entry-a", user_id: "user-b" },
    ];
    const db = createFakeDb(rows);

    const result = await deleteAttendanceEntry(db, "entry-a", "user-a");

    expect(result.meta.changes).toBe(1);
    expect(rows).toEqual([
      { id: "entry-b", user_id: "user-a" },
      { id: "entry-a", user_id: "user-b" },
    ]);
    expect(rows.some((row) => row.id === "entry-a" && row.user_id === "user-a")).toBe(false);
  });

  it("reports no change for a missing record so the caller can preserve the UI", async () => {
    const rows = [{ id: "entry-a", user_id: "user-a" }];
    const result = await deleteAttendanceEntry(createFakeDb(rows), "missing", "user-a");

    expect(result.meta.changes).toBe(0);
    expect(rows).toEqual([{ id: "entry-a", user_id: "user-a" }]);
  });
});
