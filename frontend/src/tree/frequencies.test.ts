import { describe, expect, it } from "vitest";

import { FrequencyFormatError, frequencyMatrix, parseFrequencies, stackRows } from "./frequencies";

/** Năm tip, ba pivot. */
const file = {
  pivots: [2018, 2019, 2020],
  tips: [
    [0.1, 0.2, 0.0],
    [0.3, 0.0, 0.1],
    [0.0, 0.2, 0.3],
    [0.1, 0.1, 0.1],
    [0.5, 0.5, 0.5],
  ],
};

describe("frequencyMatrix, như computeMatrixFromRawData của Auspice", () => {
  const frequencies = parseFrequencies(file, 5);
  // Mã màu của tip: 0, 1, 0, -1 (thiếu), 1.
  const slots = Int32Array.from([0, 1, 0, -1, 1]);

  it("cộng tần suất của các tip được tính theo giá trị, rồi chuẩn hoá để tổng ở mỗi pivot là 1", () => {
    const included = Uint8Array.from([1, 1, 1, 1, 0]);
    const matrix = frequencyMatrix(frequencies, slots, included, [1, 0]);

    // Tổng mỗi pivot (tip 0–3): 0,5; 0,5; 0,5.
    expect(matrix.categories).toEqual([1, 0, -1]);
    const rounded = matrix.values.map((row) => Array.from(row, (value) => Math.round(value * 1000) / 1000));
    expect(rounded).toEqual([
      [0.6, 0, 0.2], // mã 1: tip 1
      [0.2, 0.8, 0.6], // mã 0: tip 0 và 2
      [0.2, 0.2, 0.2], // thiếu: tip 3
    ]);
    for (let pivot = 0; pivot < 3; pivot++) {
      expect(matrix.values.reduce((sum, row) => sum + row[pivot], 0)).toBeCloseTo(1, 12);
    }
  });

  it("bỏ dòng 'thiếu' khi nó bằng 0, và pivot có tổng gần 0 thì mọi giá trị là 0", () => {
    const matrix = frequencyMatrix(frequencies, slots, Uint8Array.from([1, 0, 0, 0, 0]), [0, 1]);

    expect(matrix.categories).toEqual([0, 1]);
    expect(Array.from(matrix.values[0])).toEqual([1, 1, 0]);
    expect(Array.from(matrix.values[1])).toEqual([0, 0, 0]);
  });

  it("pivot có tổng không quá 1e-7 (chưa tới 0) thì mọi giá trị là 0, không chia", () => {
    const tiny = parseFrequencies(
      {
        pivots: [2018, 2019],
        tips: [
          [5e-8, 0.4],
          [0, 0.6],
          [0, 0],
          [0, 0],
          [0, 0],
        ],
      },
      5,
    );
    const matrix = frequencyMatrix(tiny, slots, Uint8Array.from([1, 1, 0, 0, 0]), [0, 1]);

    expect(matrix.values.map((row) => Array.from(row))).toEqual([
      [0, 0.4],
      [0, 0.6],
    ]);
  });

  it("không tip nào được tính: mọi giá trị là 0", () => {
    const matrix = frequencyMatrix(frequencies, slots, new Uint8Array(5), [0, 1]);
    expect(matrix.values.every((row) => row.every((value) => value === 0))).toBe(true);
  });
});

describe("parseFrequencies", () => {
  it.each([
    ["số tip sai", { pivots: [2018], tips: [[0.1]] }],
    ["một tip thiếu giá trị", { pivots: [2018, 2019], tips: [[0.1, 0.2], [0.1], [0, 0], [0, 0], [0, 0]] }],
    ["giá trị không phải số", { pivots: [2018], tips: [["x"], [0], [0], [0], [0]] }],
    ["pivot không tăng dần", { pivots: [2019, 2018], tips: Array(5).fill([0, 0]) }],
  ])("từ chối file hỏng: %s", (_, broken) => {
    expect(() => parseFrequencies(broken as never, 5)).toThrow(FrequencyFormatError);
  });
});

describe("stackRows", () => {
  it("dòng đầu nằm dưới cùng; mỗi dòng bắt đầu ở nơi dòng trước kết thúc", () => {
    const matrix = {
      categories: [0, 1],
      values: [Float64Array.from([0.25, 1]), Float64Array.from([0.75, 0])],
    };

    const rows = stackRows(matrix);

    expect(rows.map((row) => [Array.from(row.lower), Array.from(row.upper)])).toEqual([
      [
        [0, 0],
        [0.25, 1],
      ],
      [
        [0.25, 1],
        [1, 1],
      ],
    ]);
  });
});
