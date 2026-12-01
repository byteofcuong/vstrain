import { describe, expect, it } from "vitest";

import { computeGuides, labelAnchor } from "./axis";
import { smallTree } from "./fixtures";
import { computePositions } from "./layout";
import { parseTree } from "./parse";
import { fitView, zoomAt } from "./view";

const tree = parseTree(smallTree());
const PADDING = { top: 10, right: 20, bottom: 30, left: 40 };

describe("computeGuides", () => {
  it("puts year marks at the pixel where that year falls", () => {
    // Cây từ năm 2000 tới 2020, vẽ từ pixel 40 tới pixel 1020: mỗi năm 49 pixel.
    const positions = computePositions(tree, "rect", "time");
    const view = fitView(1040, 540, PADDING, "rect");

    const guides = computeGuides(positions, view, 1040, PADDING);

    expect(guides.kind).toBe("lines");
    expect(guides.labels).toEqual([
      "2000",
      "2002",
      "2004",
      "2006",
      "2008",
      "2010",
      "2012",
      "2014",
      "2016",
      "2018",
      "2020",
    ]);
    if (guides.kind === "lines") {
      expect(guides.positions[0]).toBeCloseTo(40);
      expect(guides.positions[5]).toBeCloseTo(40 + 10 * 49);
      expect(guides.positions[10]).toBeCloseTo(1020);
    }
  });

  it("only marks the part of the axis that is in view, with full dates when zoomed below a year", () => {
    const positions = computePositions(tree, "rect", "time");
    const fit = fitView(1040, 540, PADDING, "rect");
    const view = zoomAt(fit, 530, 270, 40, 1); // phóng 40 lần quanh giữa trục: khoảng nửa năm quanh 2010

    const guides = computeGuides(positions, view, 1040, PADDING);

    expect(guides.labels.length).toBeGreaterThan(1);
    for (const label of guides.labels) expect(label).toMatch(/^(2009|2010)-\d{2}-\d{2}$/);
    if (guides.kind === "lines") {
      for (const position of guides.positions) {
        expect(position).toBeGreaterThanOrEqual(40);
        expect(position).toBeLessThanOrEqual(1020);
      }
    }
  });

  it("labels the divergence axis with short numbers", () => {
    const positions = computePositions(tree, "rect", "div");
    const view = fitView(1040, 540, PADDING, "rect");

    expect(computeGuides(positions, view, 1040, PADDING).labels).toEqual([
      "0",
      "0.005",
      "0.01",
      "0.015",
      "0.02",
      "0.025",
      "0.03",
      "0.035",
      "0.04",
    ]);
  });

  it("draws rings at the radius of each mark in the radial layout", () => {
    const positions = computePositions(tree, "radial", "time");
    const view = fitView(1040, 540, PADDING, "radial"); // đường kính 500 pixel, bán kính 250

    const guides = computeGuides(positions, view, 1040, PADDING);

    expect(guides).toEqual({
      kind: "rings",
      radii: [0, 62.5, 125, 187.5, 250],
      labels: ["2000", "2005", "2010", "2015", "2020"],
    });
  });
});

describe("computeGuides, clock layout (Phase 41)", () => {
  // Canvas 1040 × 540, vùng vẽ từ pixel 40 tới 1020 (2000–2020) và từ pixel 10 (độ phân kỳ 0,04) tới 510 (0).
  const positions = computePositions(tree, "clock", "time");
  const view = fitView(1040, 540, PADDING, "clock");

  it("marks dates along x as Auspice does, with minor marks between", () => {
    const guides = computeGuides(positions, view, 1040, PADDING, 540);

    expect(guides.kind).toBe("grid");
    if (guides.kind !== "grid") return;
    // Mỗi hai năm một mốc chính (130 px trở lên), mốc phụ ở năm lẻ.
    expect(guides.labels).toEqual([
      "2000",
      "2002",
      "2004",
      "2006",
      "2008",
      "2010",
      "2012",
      "2014",
      "2016",
      "2018",
      "2020",
    ]);
    expect(guides.positions[5]).toBeCloseTo(40 + 10 * 49);
    expect(guides.minor[0]).toBeCloseTo(40 + 49);
  });

  it("marks divergence along y with Auspice's numeric steps, higher divergence higher up", () => {
    const guides = computeGuides(positions, view, 1040, PADDING, 540);

    if (guides.kind !== "grid") throw new Error("expected a grid");
    // Khoảng 0,04: bước 0,01 chia đôi vì khoảng nhỏ hơn năm bước; ba chữ số thập phân.
    expect(guides.rowLabels).toEqual(["0.000", "0.005", "0.010", "0.015", "0.020", "0.025", "0.030", "0.035", "0.040"]);
    expect(guides.rows[0]).toBeCloseTo(510);
    expect(guides.rows[4]).toBeCloseTo(260);
    expect(guides.rows[8]).toBeCloseTo(10);
  });

  it("only marks the divergence that is in view when zoomed", () => {
    const zoomed = zoomAt(view, 530, 260, 4, 4); // khoảng 0,015–0,025 nằm trong khung

    const guides = computeGuides(positions, zoomed, 1040, PADDING, 540);

    if (guides.kind !== "grid") throw new Error("expected a grid");
    // Mốc ở đúng mép vùng vẽ có thể lệch một phần nhỏ của pixel (dấu phẩy động).
    for (const row of guides.rows) {
      expect(row).toBeGreaterThanOrEqual(9.5);
      expect(row).toBeLessThanOrEqual(510.5);
    }
    expect(guides.rowLabels).toContain("0.020");
    expect(guides.rowLabels).not.toContain("0.040");
  });
});

describe("labelAnchor (Phase 73: nhãn trục của panel đa dạng không bị cắt ở mép)", () => {
  it("nhãn giữa trục căn giữa; nhãn mà nửa bề rộng vượt mép thì neo về phía trong", () => {
    // Chữ 11 px: mỗi ký tự khoảng 6,5 px, "10.000" rộng khoảng 39 px.
    expect(labelAnchor(200, "10.000", 400)).toBe("middle");
    expect(labelAnchor(388, "10.000", 400)).toBe("end");
    expect(labelAnchor(10, "1", 400)).toBe("middle");
    expect(labelAnchor(10, "1.000", 400)).toBe("start");
  });
});
