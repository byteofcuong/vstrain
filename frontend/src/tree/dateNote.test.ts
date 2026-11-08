import { describe, expect, it } from "vitest";

import { dateNote, rootYear, type DateNoteInput } from "./dateNote";

const input = (patch: Partial<DateNoteInput> = {}): DateNoteInput => ({
  caveat: null,
  axis: "time",
  layout: "rect",
  defaultAxis: "time",
  rootYear: 1913,
  globalTreeUrl: "https://nextstrain.org/dengue",
  ...patch,
});

const keys = (note: ReturnType<typeof dateNote>) => note?.lines.map((line) => line.key);

describe("ghi chú về ngày (Phase 62b, W6)", () => {
  it("cây không có lý do riêng: chỉ hiện khi trục ngang là thời gian", () => {
    const note = dateNote(input());
    expect(note?.short).toBe("dateNoteShort");
    expect(keys(note)).toEqual(["dateNoteRepeat", "dateNoteFocal"]);
    expect(note?.link).toBe("https://nextstrain.org/dengue");
    expect(dateNote(input({ axis: "div" }))).toBeNull();
    // Clock luôn đặt ngày trên trục ngang, kể cả khi trục đã chọn là khoảng cách.
    expect(dateNote(input({ axis: "div", layout: "clock" }))?.short).toBe("dateNoteShort");
    expect(dateNote(input({ layout: "radial" }))?.short).toBe("dateNoteShort");
  });

  it("cây gộp nhiều serotype: luôn hiện, ghi năm gốc và vì sao mở ở trục khoảng cách", () => {
    for (const axis of ["time", "div"] as const) {
      const note = dateNote(input({ caveat: "shared_clock", axis, defaultAxis: "div", rootYear: 1372 }));
      expect(note?.short).toBe("dateNoteSharedClockShort");
      expect(keys(note)).toEqual([
        "dateNoteSharedClock",
        "dateNoteRootYear",
        "dateNoteOpensOnDivergence",
        "dateNoteRepeat",
        "dateNoteFocal",
      ]);
      expect(note?.lines[1].values).toEqual({ year: "1372" });
    }
  });

  it("đoạn gen ngắn: câu riêng; không biết năm gốc hay mặc định là thời gian thì bỏ câu đó", () => {
    const note = dateNote(input({ caveat: "short_segment", axis: "div", defaultAxis: "div" }));
    expect(note?.short).toBe("dateNoteShortSegmentShort");
    expect(keys(note)).toEqual([
      "dateNoteShortSegment",
      "dateNoteOpensOnDivergence",
      "dateNoteRepeat",
      "dateNoteFocal",
    ]);
    expect(keys(dateNote(input({ caveat: "shared_clock", rootYear: null })))).toEqual([
      "dateNoteSharedClock",
      "dateNoteRepeat",
      "dateNoteFocal",
    ]);
  });

  it("không có cây toàn cầu thì không có link", () => {
    expect(dateNote(input({ globalTreeUrl: null }))?.link).toBeNull();
  });
});

describe("rootYear", () => {
  const tree = (parent: number[], numDate: number[]) => ({
    parent: Int32Array.from(parent),
    numDate: Float64Array.from(numDate),
  });

  it("năm của gốc (node không có cha), làm tròn xuống", () => {
    expect(rootYear(tree([1, -1, 1], [2020.5, 1372.6, 2019]))).toBe(1372);
  });

  it("gốc không có ngày thì không biết", () => {
    expect(rootYear(tree([-1, 0], [NaN, 2020]))).toBeNull();
  });
});
