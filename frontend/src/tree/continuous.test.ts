import { describe, expect, it } from "vitest";

import { colorize } from "./colors";
import { ColumnFormatError, parseColumn, type ColumnFile } from "./columns";
import {
  codeOfValue,
  columnText,
  continuousLegend,
  legendIndex,
  numberRangeLabel,
  numericColumn,
  valueLabel,
} from "./continuous";
import { smallTree } from "./fixtures";
import { AUSPICE_COLORS } from "./palette";
import { parseTree } from "./parse";
import { TEMPORAL_STEPS } from "./temporal";

const tree = parseTree(smallTree());

/** Cột số như backend publish (`columnar.py`): một số cho mỗi node (hay mỗi tip), `null` khi thiếu. */
function file(numbers: (number | null)[], scope: "node" | "tip" = "node"): ColumnFile {
  return { key: "QC_overall_score", scope, type: "continuous", numbers } as ColumnFile;
}

/** Màu theo `scaleLinear` của d3 với miền dài hơn bảng màu: đoạn cuối được kéo dài (ngoại suy), mỗi kênh kẹp 0–255. */
function d3Color(from: string, to: string, t: number): string {
  const channel = (color: string, i: number) => parseInt(color.slice(1 + 2 * i, 3 + 2 * i), 16);
  const mixed = [0, 1, 2].map((i) =>
    Math.max(0, Math.min(255, Math.round(channel(from, i) + (channel(to, i) - channel(from, i)) * t))),
  );
  return `#${mixed.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

describe("continuousLegend, như createContinuousScale của Auspice", () => {
  it("mốc là 10 điểm chia đều từ nhỏ nhất tới lớn nhất, làm tròn 2 chữ số khi khoảng giá trị lớn hơn 5", () => {
    const { legend, digits } = continuousLegend([3, 0, 10, 7, NaN]);

    expect(digits).toBe(2);
    expect(legend.map((entry) => entry.value)).toEqual([0, 1.11, 2.22, 3.33, 4.44, 5.55, 6.66, 7.77, 8.88, 10]);
  });

  it("làm tròn 3 chữ số khi khoảng giá trị không quá 5, và bỏ mốc trùng nhau sau khi làm tròn", () => {
    expect(continuousLegend([0, 1]).digits).toBe(3);
    expect(continuousLegend([0, 1]).legend.map((entry) => entry.value)).toEqual([
      0, 0.111, 0.222, 0.333, 0.444, 0.555, 0.666, 0.777, 0.888, 1,
    ]);
    // Khoảng 0,002: mười mốc chỉ còn ba giá trị khác nhau ở 3 chữ số.
    expect(continuousLegend([0, 0.002]).legend.map((entry) => entry.value)).toEqual([0, 0.001, 0.002]);
  });

  it("legend theo khoảng: biên là trung điểm giữa hai mốc kề nhau, hai đầu mở (createLegendBounds)", () => {
    const { legend } = continuousLegend([0, 10]);

    expect([legend[0].from, legend[0].to]).toEqual([-Infinity, 0.555]);
    expect(legend[1].from).toBe(0.555);
    expect(legend[1].to).toBeCloseTo(1.665, 10);
    expect(legend[9].to).toBe(Infinity);
  });

  it("số nằm đúng trên biên thuộc dòng dưới, như khoảng (a, b] của Auspice", () => {
    const { legend } = continuousLegend([0, 10]);

    expect(legendIndex(legend, 0.555)).toBe(0);
    expect(legendIndex(legend, 0.556)).toBe(1);
    expect(legendIndex(legend, -5)).toBe(0);
    expect(legendIndex(legend, 99)).toBe(9);
    expect(legendIndex(legend, NaN)).toBe(-1);
  });

  it("một giá trị duy nhất: một dòng, mở cả hai đầu; không có số nào: không có dòng", () => {
    expect(continuousLegend([4, 4]).legend).toEqual([
      { value: 4, color: AUSPICE_COLORS[9][0], from: -Infinity, to: Infinity },
    ]);
    expect(continuousLegend([NaN]).legend).toEqual([]);
  });

  it("màu là colors[9] trên 9 mốc đầu, đoạn cuối kéo dài tới giá trị lớn nhất như scaleLinear của d3", () => {
    const { legend } = continuousLegend([0, 1]);
    const palette = AUSPICE_COLORS[9];

    expect(legend.slice(0, 9).map((entry) => entry.color)).toEqual(palette);
    const t = (1 - 0.777) / (0.888 - 0.777);
    expect(legend[9].color).toBe(d3Color(palette[7], palette[8], t));
  });
});

describe("numericColumn: cột số là cột có khoảng", () => {
  // Node: root, A, a1, a2, B, b1, b2, b3; tip: a1, a2, b1, b2, b3.
  const numbers = [0, 2, 1, 10, 5, null, 9, 4];

  it("mỗi tip mang dòng legend chứa số của nó; số thiếu là -1 và được đếm là thiếu", () => {
    const column = numericColumn(file(numbers), tree);
    const legend = column.numeric!.legend;

    expect(column.values).toEqual(legend.map((entry) => String(entry.value)));
    const bucket = (value: number) => legend.findIndex((entry) => value <= entry.to);
    expect(Array.from(column.tipCodes)).toEqual([bucket(1), bucket(10), -1, bucket(9), bucket(4)]);
    expect(Array.from(column.nodeCodes!)).toEqual(numbers.map((value) => (value === null ? -1 : bucket(value))));
    expect(column.missing).toBe(1);
    expect(column.counts.reduce((sum, count) => sum + count, 0)).toBe(4);
    expect(Array.from(column.numeric!.numbers).slice(0, 5)).toEqual([0, 2, 1, 10, 5]);
    expect(Number.isNaN(column.numeric!.numbers[5])).toBe(true);
  });

  it("nhãn là khoảng theo cách ghi của Auspice, không phụ thuộc ngôn ngữ", () => {
    const column = numericColumn(file(numbers), tree);

    expect(column.labels[0]).toBe("(-∞, 0.56]");
    expect(column.labels[1]).toBe("(0.56, 1.67]");
    expect(column.labels[column.labels.length - 1]).toBe("(9.44, ∞)");
  });

  it("parseColumn nhận cột số theo tip, cùng thứ tự tip", () => {
    const column = parseColumn(file([1, 10, null, 9, 4], "tip"), tree);

    expect(column.nodeCodes).toBeNull();
    expect(column.numeric!.numbers).toHaveLength(tree.tipCount);
    expect(column.tipCodes[2]).toBe(-1);
  });

  it("từ chối số sai kiểu hay sai độ dài", () => {
    expect(() => numericColumn(file([1, 2, 3]), tree)).toThrow(ColumnFormatError);
    expect(() => numericColumn(file(["1", 2, 3, 4, 5, 6, 7, 8] as never), tree)).toThrow(ColumnFormatError);
    expect(() => numericColumn(file([1, 2, 3, 4, 5, 6, 7, Infinity]), tree)).toThrow(ColumnFormatError);
  });
});

describe("màu của cột số", () => {
  it("nội suy liên tục theo số thật: nhỏ nhất ở mức đầu, lớn nhất ở mức cuối, thiếu là -1", () => {
    const column = numericColumn(file([0, 2, 1, 10, 5, null, 9, 4]), tree);
    const coloring = colorize(column);

    expect(coloring.nodeSlots![0]).toBe(0);
    expect(coloring.nodeSlots![3]).toBe(TEMPORAL_STEPS - 1);
    expect(coloring.nodeSlots![5]).toBe(-1);
    // b2 (9) đậm hơn b3 (4): mức theo số, không theo dòng legend.
    expect(coloring.nodeSlots![6]).toBe(Math.round(0.9 * (TEMPORAL_STEPS - 1)));
    expect(Array.from(coloring.tipSlots)).toEqual([2, 3, 5, 6, 7].map((node) => coloring.nodeSlots![node]));
  });

  it("dòng legend mang đúng màu của mốc, theo thứ tự mốc", () => {
    const column = numericColumn(file([0, 2, 1, 10, 5, null, 9, 4]), tree);
    const coloring = colorize(column);
    const legend = column.numeric!.legend;

    expect(coloring.order).toEqual(legend.map((_, code) => code));
    expect(legend.map((_, code) => coloring.colors[coloring.slotOfValue[code]])).toEqual(
      legend.map((entry) => entry.color),
    );
    expect("legend" in coloring && coloring.legend).toBe(legend);
  });
});

describe("chữ của cột số", () => {
  const column = numericColumn(file([0, 2, 1, 10, 5, null, 9, 4]), tree);

  it("legend ghi khoảng, số định dạng theo ngôn ngữ", () => {
    const { legend, digits } = column.numeric!;
    expect(numberRangeLabel("vi", legend, digits, 0)).toBe("≤ 0,56");
    expect(numberRangeLabel("en", legend, digits, 1)).toBe("0.56 – 1.67");
    expect(numberRangeLabel("vi", legend, digits, legend.length - 1)).toBe("> 9,44");
    const one = continuousLegend([4]);
    expect(numberRangeLabel("vi", one.legend, one.digits, 0)).toBe("4");
  });

  it("bảng rê chuột và bảng chi tiết hiện số thật của node, không hiện khoảng", () => {
    expect(columnText(column, 6, 3)).toBe("9");
    expect(columnText(column, 5, 2)).toBeNull();
    const tips = numericColumn(file([1.25, 10, null, 9, 4], "tip"), tree);
    expect(columnText(tips, 2, 0)).toBe("1.25");
    expect(columnText(tips, 1, -1)).toBeNull(); // node trong của cột theo tip
  });
});

describe("giá trị dạng chữ của cột số", () => {
  const column = numericColumn(file([0, 2, 1, 10, 5, null, 9, 4]), tree);

  it("thuộc tính của tip tạm vào dòng legend chứa số đó; chữ không phải số thì không vào dòng nào", () => {
    expect(codeOfValue(column, "9.9")).toBe(column.values.length - 1);
    expect(codeOfValue(column, "0")).toBe(0);
    expect(codeOfValue(column, "")).toBe(-1);
    expect(codeOfValue(column, "không rõ")).toBe(-1);
    const plain = parseColumn({ key: "country", scope: "tip", values: ["A", "B"], codes: [0, 1, 0, 1, 0] }, tree);
    expect(codeOfValue(plain, "B")).toBe(1);
  });

  it("tên hiển thị: khoảng theo ngôn ngữ với cột số, nhãn với cột khác", () => {
    expect(valueLabel("vi", column, 1)).toBe("0,56 – 1,67");
    const plain = parseColumn({ key: "country", scope: "tip", values: ["A"], codes: [0, 0, 0, 0, 0] }, tree);
    expect(valueLabel("vi", plain, 0)).toBe("A");
  });
});
