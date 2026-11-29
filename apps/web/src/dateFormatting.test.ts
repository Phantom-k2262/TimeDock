import { describe, expect, it } from "vitest";
import { formatDurationMs, formatTokyoDateTime, localizeDateTimesInText } from "./dateFormatting";

describe("date formatting", () => {
  it("formats UTC timestamps in JST", () => {
    expect(formatTokyoDateTime("2026-11-29T10:48:00.000Z")).toBe("2026/11/29 19:48");
  });

  it("keeps minute precision for maintenance durations", () => {
    expect(formatDurationMs(2 * 60_000)).toBe("2分");
    expect(formatDurationMs((24 * 60 + 2 * 60 + 30) * 60_000)).toBe("1日2時間30分");
  });

  it("localizes ISO timestamps embedded in legacy text", () => {
    expect(localizeDateTimesInText("開始: 2026-11-29T10:48:00.000Z")).toBe("開始: 2026/11/29 19:48");
  });
});
