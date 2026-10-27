import { describe, expect, it } from "vitest";

import { AXIS_BAND, LEFT_BAND, type Scene } from "./draw";
import { draw, namedPaint, scene, THEME, type Line } from "./draw.testkit";
import { smallTree } from "./fixtures";
import { computePositions } from "./layout";
import { parseTree } from "./parse";

// Cây nhỏ: ngày 2000–2020, độ phân kỳ 0–0,04; canvas 101 × 101, cây phủ [0, 100] × [0, 100].
const tree = parseTree(smallTree());
const positions = computePositions(tree, "clock", "time");
const clock = (changes: Partial<NonNullable<Scene["clock"]>> = {}): Scene["clock"] => ({
  showBranches: true,
  regression: null,
  label: "",
  labelY: 30,
  ...changes,
});
const clockScene = (overrides: Partial<Scene> = {}) =>
  scene(tree, "clock", 100, { paint: namedPaint(tree), clock: clock(), ...overrides });
const at = (node: number) => [positions.x[node] * 100, positions.y[node] * 100];
const branchLines = (lines: Line[]) => lines.filter((line) => /^b\d+$/.test(line.style));

describe("drawTree, clock layout (Phase 41)", () => {
  it("joins every node to its parent with one straight segment, and draws no tee", () => {
    const { recorder } = draw(clockScene());

    const lines = branchLines(recorder.lines);
    expect(lines).toHaveLength(tree.nodeCount - 1);
    for (let node = 1; node < tree.nodeCount; node++) {
      const segment = lines.find((line) => line.style === `b${node}`)!;
      const [x0, y0] = at(tree.parent[node]);
      const [x1, y1] = at(node);
      expect([segment.x0, segment.y0, segment.x1, segment.y1].map((value) => Math.round(value * 1000))).toEqual(
        [x0, y0, x1, y1].map((value) => Math.round(value * 1000)),
      );
    }
    expect(recorder.arcs.filter((arc) => arc.kind === "stroke" && /^b/.test(arc.style))).toHaveLength(0);
  });

  it("draws no date confidence bar and no branch label", () => {
    const { recorder } = draw(clockScene({ showConfidence: true, branchLabels: [[1, "A"]] }));

    expect(recorder.lines.filter((line) => line.alpha < 1)).toHaveLength(0);
    expect(recorder.texts.map((text) => text.text)).not.toContain("A");
  });

  it("re-draws the hovered branch as the same straight segment", () => {
    const { recorder } = draw(clockScene({ hoverBranch: 3 }));

    const [x0, y0] = at(1);
    const [x1, y1] = at(3);
    const over = recorder.lines.filter(
      (line) =>
        Math.abs(line.x0 - x0) < 1e-6 &&
        Math.abs(line.y0 - y0) < 1e-6 &&
        Math.abs(line.x1 - x1) < 1e-6 &&
        Math.abs(line.y1 - y1) < 1e-6,
    );
    expect(over).toHaveLength(2);
  });

  it("draws only the tips when branches are hidden", () => {
    const { recorder, stats } = draw(clockScene({ clock: clock({ showBranches: false }), hoverBranch: 3 }));

    expect(branchLines(recorder.lines)).toHaveLength(0);
    expect(recorder.lines).toHaveLength(0);
    expect(stats.branchesDrawn).toBe(0);
    expect(stats.tipsDrawn).toBe(tree.tipCount);
  });

  it("draws the regression line 6 px wide across the canvas, over the tips, then its label", () => {
    // div = 0,002 × (ngày − 2000): qua (2000; 0) ở pixel (0; 100) và (2020; 0,04) ở pixel (100; 0).
    const regression = { slope: 0.002, intercept: -4 };
    const { recorder } = draw(clockScene({ clock: clock({ regression, label: "rate", labelY: 30 }) }));

    const line = recorder.lines.find((one) => one.width === 6)!;
    expect(line.style).toBe(THEME.guideText);
    expect(line.x0).toBe(0);
    expect(line.x1).toBe(101);
    expect(line.y0).toBeCloseTo(100);
    expect(line.y1).toBeCloseTo(-1);
    const label = recorder.texts.find((text) => text.text === "rate")!;
    // Góc trên bên trái của vùng vẽ, cạnh dải nhãn trục dọc: chỗ đường hồi quy (đi lên về bên phải) ít khi đi qua.
    expect(label.align).toBe("left");
    expect([label.x, label.y]).toEqual([LEFT_BAND + 16, 30]);
    // Đường hồi quy vẽ sau mọi tip.
    const lastTip = recorder.order.lastIndexOf("fill");
    const regressionAt = recorder.order.indexOf("line", lastTip);
    expect(regressionAt).toBeGreaterThan(lastTip);
  });

  it("shrinks the label to fit a narrow canvas, down to 12 px", () => {
    const regression = { slope: 0.002, intercept: -4 };
    // Chữ của Recorder rộng 0,6 × cỡ chữ mỗi ký tự: 30 ký tự ở 20 px là 360 px, quá chỗ trống 300 − 52 − 32 = 216 px.
    const label = "x".repeat(30);
    const { recorder } = draw(clockScene({ width: 300, clock: clock({ regression, label }) }));

    expect(recorder.texts.find((text) => text.text === label)!.font).toMatch(/^400 12px /);
    const wide = draw(clockScene({ width: 1000, clock: clock({ regression, label }) })).recorder;
    expect(wide.texts.find((text) => text.text === label)!.font).toMatch(/^400 20px /);
  });

  it("draws neither line nor label without a regression", () => {
    const { recorder } = draw(clockScene({ clock: clock({ regression: null, label: "rate" }) }));

    expect(recorder.lines.filter((line) => line.width === 6)).toHaveLength(0);
    expect(recorder.texts.map((text) => text.text)).not.toContain("rate");
  });

  it("draws the two-axis grid: minor marks 1 px, major marks 2 px, labels in the bottom and left bands", () => {
    const guides = {
      kind: "grid" as const,
      positions: [70, 90],
      labels: ["2005", "2015"],
      minor: [80],
      rows: [30, 60],
      rowLabels: ["0.030", "0.010"],
    };
    const { recorder } = draw(clockScene({ guides, width: 200, height: 200 }));

    const minor = recorder.lines.filter((line) => line.style === THEME.minorGuide);
    expect(minor.map((line) => [line.x0, line.y0, line.x1, line.y1, line.width])).toEqual([
      [80, 0, 80, 200 - AXIS_BAND, 1],
    ]);
    const major = recorder.lines.filter((line) => line.style === THEME.guide);
    expect(major.map((line) => [line.x0, line.y0, line.x1, line.y1, line.width])).toEqual([
      [70, 0, 70, 200 - AXIS_BAND, 2],
      [90, 0, 90, 200 - AXIS_BAND, 2],
      [LEFT_BAND, 30, 200, 30, 2],
      [LEFT_BAND, 60, 200, 60, 2],
    ]);
    expect(recorder.rects).toContainEqual({
      x: 0,
      y: 0,
      width: LEFT_BAND,
      height: 200 - AXIS_BAND,
      style: THEME.background,
    });
    const text = (value: string) => recorder.texts.find((one) => one.text === value);
    expect(text("2005")).toMatchObject({ x: 70, y: 200 - 8, align: "center" });
    expect(text("0.030")).toMatchObject({ x: LEFT_BAND - 6, y: 30, align: "right" });
    // Hai dải vẽ sau cùng: sau mọi tip.
    expect(recorder.order.lastIndexOf("rect")).toBeGreaterThan(recorder.order.lastIndexOf("fill"));
  });
});
