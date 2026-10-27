import { describe, expect, it } from "vitest";

import { smallTree } from "./fixtures";
import { parseTree } from "./parse";
import { clockRegression, rateText } from "./regression";

// Cây nhỏ: gốc năm 2000; tip a1 (2015; 0,02), a2 (2020; 0,04), b1 (2012; 0,015), b2 (2018; 0,03), b3 (không ngày).
const tree = parseTree(smallTree());
const all = () => new Uint8Array(tree.tipCount).fill(1);

describe("clockRegression, as Auspice's calculateRegressionThroughRoot", () => {
  it("fits a line through the root over the tips that are shown and have a date", () => {
    const fit = clockRegression(tree, all());

    // Σ div·(ngày − 2000) = 0,3 + 0,8 + 0,18 + 0,54; Σ (ngày − 2000)² = 225 + 400 + 144 + 324. b3 bị bỏ.
    // Độ phân kỳ lưu dạng Float32: chỉ khớp tới khoảng tám chữ số.
    const slope = 1.82 / 1093;
    expect(fit?.slope).toBeCloseTo(slope, 9);
    expect(fit?.intercept).toBeCloseTo(-2000 * slope, 6);
  });

  it("uses only the tips that are shown", () => {
    const shown = all();
    shown[0] = 0;
    shown[1] = 0;

    expect(clockRegression(tree, shown)?.slope).toBeCloseTo((0.18 + 0.54) / (144 + 324), 9);
  });

  it("gives nothing when no shown tip has a date, or the root has none", () => {
    const onlyUndated = new Uint8Array(tree.tipCount);
    onlyUndated[4] = 1;
    expect(clockRegression(tree, onlyUndated)).toBeNull();

    const file = smallTree();
    file.numDate[0] = null;
    expect(clockRegression(parseTree(file), all())).toBeNull();
  });

  it("gives nothing when every shown tip is as old as the root", () => {
    const file = smallTree();
    file.numDate = file.numDate.map((value) => (value === null ? null : 2000));
    expect(clockRegression(parseTree(file), all())).toBeNull();
  });
});

describe("rateText, as Auspice's makeRegressionText for the clock layout", () => {
  it("writes substitutions per site per year with three significant digits when divergence is per site", () => {
    expect(rateText(1.82 / 1093, 0.04)).toEqual({ rate: "1.67e-3", perSite: true });
    expect(rateText(0.002, 5)).toEqual({ rate: "2.00e-3", perSite: true });
  });

  it("writes substitutions per year as formatDivergence does when divergence counts mutations", () => {
    expect(rateText(12.34567, 40)).toEqual({ rate: "12.346", perSite: false });
    expect(rateText(0.054321, 40)).toEqual({ rate: "0.0543", perSite: false });
    expect(rateText(0.001234, 40)).toEqual({ rate: "1.234e-3", perSite: false });
  });
});
