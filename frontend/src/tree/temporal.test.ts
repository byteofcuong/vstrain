import { describe, expect, it } from "vitest";

import { randomTree, smallTree } from "./fixtures";
import { AUSPICE_COLORS } from "./palette";
import { parseTree } from "./parse";
import { legendCodes, temporalColoring, TEMPORAL_STEPS } from "./temporal";

describe("temporalColoring, như createTemporalScale của Auspice", () => {
  it("mốc là ngày của gốc và 10 điểm chia đều trên ngày của tip; legend là các mốc trừ gốc", () => {
    // 20 tip có ngày 2000, 2001, …, 2019 (thứ tự trong cây bị xáo); gốc 1990.
    const file = randomTree(20, 3);
    const tips = file.tipNode;
    tips.forEach((node, k) => {
      file.numDate[node] = 2000 + ((k * 7) % 20);
    });
    file.numDate[0] = 1990;
    const coloring = temporalColoring(parseTree(file));

    // spaceBetween = trunc(20 / 9) = 2: các tip thứ 0, 2, …, 16 theo ngày, rồi tip cuối.
    expect(coloring.legend.map((entry) => entry.value)).toEqual([
      2000, 2002, 2004, 2006, 2008, 2010, 2012, 2014, 2016, 2019,
    ]);
    // 11 mốc nên bảng 11 màu; mốc đầu tiên của legend (2000) mang màu thứ hai của bảng.
    expect(coloring.legend[0].color).toBe(AUSPICE_COLORS[11][1]);
    expect(coloring.legend[9].color).toBe(AUSPICE_COLORS[11][10]);
  });

  it("legend theo khoảng: biên là trung điểm giữa hai mốc kề nhau, hai đầu mở", () => {
    const file = randomTree(20, 3);
    file.tipNode.forEach((node, k) => {
      file.numDate[node] = 2000 + k;
    });
    file.numDate[0] = 1990;
    const { legend } = temporalColoring(parseTree(file));

    expect(legend[0].from).toBe(-Infinity);
    expect(legend[0].to).toBe(2001);
    expect([legend[1].from, legend[1].to]).toEqual([2001, 2003]);
    expect(legend[legend.length - 1].to).toBe(Infinity);
  });

  it("mỗi node mang màu của ngày của nó, nội suy giữa hai mốc; node không có ngày là -1", () => {
    const tree = parseTree(smallTree());
    const coloring = temporalColoring(tree);

    expect(coloring.colors).toHaveLength(TEMPORAL_STEPS);
    expect(coloring.nodeSlots![7]).toBe(-1); // b3 không có ngày
    // Gốc (ngày nhỏ nhất) ở mức đầu, a2 (2020, lớn nhất) ở mức cuối.
    expect(coloring.nodeSlots![0]).toBe(0);
    expect(coloring.nodeSlots![3]).toBe(TEMPORAL_STEPS - 1);
    expect(coloring.colors[0]).toBe(AUSPICE_COLORS[coloring.legend.length + 1][0]);
    expect(Array.from(coloring.tipSlots)).toEqual([2, 3, 5, 6, 7].map((node) => coloring.nodeSlots![node]));
  });
});

describe("legendCodes, như assignCategory của Auspice với thang liên tục", () => {
  it("mỗi tip vào khoảng (from, to] của legend chứa ngày của nó, khoảng đầu tính cả biên dưới; không ngày là -1", () => {
    const tree = parseTree(smallTree());
    const legend = [
      { value: 2016, color: "#000000", from: -Infinity, to: 2017 },
      { value: 2018, color: "#111111", from: 2017, to: 2019 },
      { value: 2020, color: "#222222", from: 2019, to: Infinity },
    ];
    const dates = Array.from(tree.tipNode, (node) => tree.numDate[node]);

    const codes = legendCodes(tree, legend);

    expect(Array.from(codes)).toEqual(
      dates.map((date) => (Number.isNaN(date) ? -1 : date <= 2017 ? 0 : date <= 2019 ? 1 : 2)),
    );
    expect(Array.from(codes)).toContain(-1);
  });

  it("ngày đúng bằng biên giữa hai khoảng thuộc khoảng dưới", () => {
    const file = smallTree();
    file.numDate[file.tipNode[0]] = 2017;
    const legend = [
      { value: 2016, color: "#000000", from: -Infinity, to: 2017 },
      { value: 2018, color: "#111111", from: 2017, to: Infinity },
    ];
    expect(legendCodes(parseTree(file), legend)[0]).toBe(0);
  });
});
