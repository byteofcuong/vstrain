import { describe, expect, it } from "vitest";

import { UNKNOWN_COLOR } from "../tree/colors";
import { makePies, meanColor, pieRadius, slicePath, type PieInput } from "./pies";

const COLORS: Record<number, string> = { 0: "#ff0000", 1: "#00ff00", 2: "#0000ff" };

function input(fields: Partial<PieInput> = {}): PieInput {
  return {
    areaCount: 3,
    // Tip 0–3 ở địa bàn 0, tip 4–5 ở địa bàn 1, tip 6 không đặt được.
    areaOfTip: Int32Array.from([0, 0, 0, 0, 1, 1, -1]),
    visible: Uint8Array.from([1, 1, 1, 1, 1, 1, 1]),
    codes: Int32Array.from([2, 0, 0, -1, 1, 1, 0]),
    order: [0, 1, 2],
    color: (code) => COLORS[code],
    extra: null,
    continuous: null,
    ...fields,
  };
}

describe("makePies (M1)", () => {
  it("cuts each area into slices in legend order, with a grey slice last for tips without a value", () => {
    const [first, second, third] = makePies(input());

    expect(first!.count).toBe(4);
    expect(first!.slices.map(({ code, count, color }) => [code, count, color])).toEqual([
      [0, 2, "#ff0000"],
      [2, 1, "#0000ff"],
      [-1, 1, UNKNOWN_COLOR],
    ]);
    expect(second!.slices.map(({ code, count }) => [code, count])).toEqual([[1, 2]]);
    // Không có tip nào đặt được ở địa bàn 2.
    expect(third).toBeNull();
  });

  it("gives each slice an angle in proportion, starting at the top and closing the circle", () => {
    const [first] = makePies(input());
    const slices = first!.slices;

    expect(slices[0].start).toBe(0);
    expect(slices[0].end).toBeCloseTo(Math.PI);
    expect(slices[1].start).toBeCloseTo(Math.PI);
    expect(slices.at(-1)!.end).toBeCloseTo(2 * Math.PI);
  });

  it("counts only the tips on show", () => {
    const [first, second] = makePies(input({ visible: Uint8Array.from([1, 0, 0, 1, 0, 0, 1]) }));

    expect(first!.count).toBe(2);
    expect(first!.slices.map(({ code, count }) => [code, count])).toEqual([
      [2, 1],
      [-1, 1],
    ]);
    expect(second).toBeNull();
  });

  it("adds the provisional tips on show, coloured by their own value", () => {
    const extra = {
      areaOf: Int32Array.from([1, 2, 0]),
      visible: Uint8Array.from([1, 1, 0]),
      codes: Int32Array.from([0, -1, 2]),
    };
    const [first, second, third] = makePies(input({ extra }));

    expect(first!.count).toBe(4);
    expect(second!.slices.map(({ code, count }) => [code, count])).toEqual([
      [0, 1],
      [1, 2],
    ]);
    expect(third!.slices.map(({ code, count }) => [code, count])).toEqual([[-1, 1]]);
  });
});

describe("a continuous colouring (M5)", () => {
  it("gives each area one circle in the mean colour of its tips on show", () => {
    const colors = ["#ff0000", "#0000ff", "#0000ff", "#ff0000", "#00ff00", "#00ff00", "#000000"];
    const [first, second] = makePies(
      input({ continuous: { tipColor: (tip) => colors[tip], extraColor: () => "#000000" } }),
    );

    expect(first!.slices).toEqual([]);
    expect(first!.mean).toBe("#800080");
    expect(second!.mean).toBe("#00ff00");
  });

  it("averages the red, green and blue channels as Auspice does", () => {
    expect(meanColor(["#ffffff", "#000000"])).toBe("#808080");
    expect(meanColor(["#102030"])).toBe("#102030");
  });
});

describe("pieRadius (M2)", () => {
  it("follows demeCountMultiplier / sqrt(max(sqrt(visibleTips × nodes), demeCountMinimum)) × sqrt(count)", () => {
    // sqrt(1.700 × 3.399) ≈ 2.403,8 > 500; 150 / sqrt(2.403,8) ≈ 3,0594; × sqrt(205) ≈ 43,80 pixel.
    expect(pieRadius(205, 1700, 3399)).toBeCloseTo(43.8, 1);
  });

  it("does not grow the pies of a small tree past the minimum", () => {
    // sqrt(10 × 19) ≈ 13,8 < 500, nên mẫu số là sqrt(500).
    expect(pieRadius(4, 10, 19)).toBeCloseTo((150 / Math.sqrt(500)) * 2, 6);
  });
});

describe("slicePath", () => {
  it("draws a wedge from the centre, clockwise from the top", () => {
    expect(slicePath(10, 20, 5, 0, Math.PI / 2)).toBe("M10,20L10,15A5,5 0 0 1 15,20Z");
  });

  it("uses the long arc for a slice past half the circle", () => {
    expect(slicePath(0, 0, 1, 0, 1.5 * Math.PI)).toContain("A1,1 0 1 1");
  });
});
