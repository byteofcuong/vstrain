import { describe, expect, it } from "vitest";

import { colorize, UNKNOWN_COLOR } from "./colors";
import { parseColumn, type ColumnFile } from "./columns";
import { randomTree, smallTree } from "./fixtures";
import { AUSPICE_COLORS } from "./palette";
import { parseTree } from "./parse";

// 0 gốc → 1 A (2 a1, 3 a2), 4 B (5 b1, 6 b2, 7 b3); tip theo thứ tự a1, a2, b1, b2, b3.
const tree = parseTree(smallTree());
const column = (file: Partial<ColumnFile> & Pick<ColumnFile, "values" | "codes">) =>
  parseColumn({ key: "country", scope: "tip", type: "categorical", ...file }, tree);
const colorOf = (coloring: ReturnType<typeof colorize>, value: number) => coloring.colors[coloring.slotOfValue[value]];

describe("colorize, như calcColorScale của Auspice", () => {
  it("giá trị có trong scale của workflow mang đúng màu đó, theo thứ tự của scale", () => {
    const coloring = colorize(
      column({
        values: ["Thailand", "Vietnam"],
        codes: [0, 1, 1, 1, -1],
        colors: { Vietnam: "#aa0000", Thailand: "#00bb00" },
      }),
    );

    expect(coloring.order).toEqual([1, 0]); // Vietnam trước, như trong scale
    expect([colorOf(coloring, 0), colorOf(coloring, 1)]).toEqual(["#00bb00", "#aa0000"]);
    expect(Array.from(coloring.tipSlots)).toEqual([0, 1, 1, 1, -1]);
  });

  it("giá trị ngoài scale xếp sau, theo thứ tự xuất hiện trong cây, mang dải xám", () => {
    // Laos xuất hiện ở tip a1, Cambodia ở b1: Laos trước.
    const coloring = colorize(
      column({
        values: ["Cambodia", "Laos", "Vietnam"],
        codes: [1, 2, 0, 2, 2],
        colors: { Vietnam: "#aa0000" },
      }),
    );

    expect(coloring.order).toEqual([2, 1, 0]);
    // Dải từ #BDC3C6 tới #868992 chia theo số giá trị ngoài scale (`createListOfColors`).
    expect(colorOf(coloring, 1)).toBe("#bdc3c6");
    expect(colorOf(coloring, 0)).toBe("#a2a6ac");
  });

  it("cột không có scale: bảng màu colors[n] của Auspice, xếp theo số node mang giá trị (nhiều trước)", () => {
    const coloring = colorize(column({ values: ["a", "b", "c"], codes: [2, 1, 2, 2, 1] }));

    expect(coloring.order).toEqual([2, 1, 0]);
    expect(coloring.order.map((value) => colorOf(coloring, value))).toEqual(AUSPICE_COLORS[3]);
  });

  it("đếm cả node trong với cột theo node, và hoà thì theo thứ tự chữ", () => {
    // y có ở gốc, A và a1 (3 node); x có ở B và ba tip của B (4 node); z có ở a2 (1 node).
    const coloring = colorize(
      parseColumn(
        { key: "region", scope: "node", type: "categorical", values: ["x", "y", "z"], codes: [1, 1, 1, 2, 0, 0, 0, 0] },
        tree,
      ),
    );

    expect(coloring.order).toEqual([0, 1, 2]);
    expect(Array.from(coloring.nodeSlots!)).toEqual([1, 1, 1, 2, 0, 0, 0, 0]);
    const tied = colorize(column({ values: ["b", "a"], codes: [0, 1, -1, -1, -1] }));
    expect(tied.order).toEqual([1, 0]);
  });

  it("genotype (clade) theo thứ tự chữ, không theo số mẫu", () => {
    const coloring = colorize(
      parseColumn(
        {
          key: "clade",
          scope: "node",
          type: "categorical",
          values: ["I", "II", "III"],
          codes: [0, 2, 2, 2, 1, 2, 2, 2],
        },
        tree,
      ),
    );

    expect(coloring.order).toEqual([0, 1, 2]);
  });

  it("không gộp giá trị: 40 giá trị đều có màu, lặp bảng 36 màu cuối", () => {
    const big = parseTree(randomTree(400, 5));
    const values = Array.from({ length: 40 }, (_, v) => `c${String(v).padStart(2, "0")}`);
    const codes = Array.from({ length: 400 }, (_, tip) => tip % 40);
    const coloring = colorize(parseColumn({ key: "country", scope: "tip", type: "categorical", values, codes }, big));

    expect(coloring.order).toHaveLength(40);
    const last = AUSPICE_COLORS[AUSPICE_COLORS.length - 1];
    expect(coloring.order.map((value) => colorOf(coloring, value))).toEqual(
      Array.from({ length: 40 }, (_, rank) => last[rank % last.length]),
    );
  });

  it("boolean: giá trị đúng xanh, giá trị khác vàng", () => {
    const coloring = colorize(column({ type: "boolean", values: ["false", "true", "yes"], codes: [0, 1, 2, -1, 0] }));

    expect([0, 1, 2].map((value) => colorOf(coloring, value))).toEqual(["#cbb742", "#4c90c0", "#4c90c0"]);
  });

  it("màu của giá trị thiếu là màu không rõ của Auspice", () => {
    expect(UNKNOWN_COLOR).toBe("#adb1b3");
  });
});

describe("tên trùng thuộc tính của Object (Phase 61, C6, V5)", () => {
  it("giá trị constructor, toString, __proto__ ngoài scale mang màu xám như mọi giá trị ngoài scale", () => {
    const coloring = colorize(
      column({
        values: ["Vietnam", "constructor", "toString", "__proto__"],
        codes: [0, 1, 2, 3, 0],
        colors: { Vietnam: "#aa0000" },
      }),
    );
    expect(colorOf(coloring, 0)).toBe("#aa0000");
    for (const code of [1, 2, 3]) expect(colorOf(coloring, code)).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("scale có khoá __proto__ (dựng bằng Object.fromEntries) tô đúng giá trị đó", () => {
    const coloring = colorize(
      column({
        values: ["__proto__", "constructor"],
        codes: [0, 1, 0, 1, 0],
        colors: Object.fromEntries([
          ["__proto__", "#112233"],
          ["constructor", "#445566"],
        ]),
      }),
    );
    expect([colorOf(coloring, 0), colorOf(coloring, 1)]).toEqual(["#112233", "#445566"]);
  });
});
