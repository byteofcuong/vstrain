import { describe, expect, it } from "vitest";

import { ColumnFormatError, columnFromValues, confidenceList, parseColumn, type ColumnFile } from "./columns";
import { smallTree } from "./fixtures";
import { parseTree } from "./parse";

const tree = parseTree(smallTree());

describe("parseColumn, confidence of inferred traits", () => {
  it("keeps the confidence of each node, with NaN where the file has none", () => {
    const column = parseColumn(
      {
        key: "country",
        scope: "node",
        values: ["Vietnam", "Thailand"],
        codes: [0, 0, 0, 0, 1, 1, 1, 0],
        confidence: [0.6, 0.9, null, null, 0.75, null, null, null],
      },
      tree,
    );

    expect(column.confidence).not.toBeNull();
    expect(column.confidence![1]).toBeCloseTo(0.9);
    expect(column.confidence![2]).toBeNaN();
  });

  it("has no confidence for a column without it", () => {
    const column = parseColumn({ key: "unit", scope: "tip", values: ["A"], codes: [0, 0, 0, 0, 0] }, tree);

    expect(column.confidence).toBeNull();
    expect(column.entropy).toBeNull();
  });

  it("keeps the entropy of each node, with NaN where the file has none; rejects a malformed list", () => {
    const file: ColumnFile = {
      key: "country",
      scope: "node",
      values: ["Vietnam"],
      codes: [0, 0, 0, 0, 0, 0, 0, 0],
      entropy: [1.2, -0, null, 0.3, 0, 0, 0, 2.8],
    };
    const column = parseColumn(file, tree);

    expect(column.entropy![0]).toBeCloseTo(1.2);
    expect(column.entropy![2]).toBeNaN();
    expect(column.entropy![7]).toBeCloseTo(2.8);
    expect(() => parseColumn({ ...file, entropy: [1, 2] }, tree)).toThrow(ColumnFormatError);
    expect(() => parseColumn({ ...file, entropy: ["high", 0, 0, 0, 0, 0, 0, 0] as never }, tree)).toThrow(
      ColumnFormatError,
    );
  });

  it.each([
    ["the wrong length", [0.5, 0.5]],
    ["a value above one", [1.5, null, null, null, null, null, null, null]],
    ["a value that is not a number", ["high", null, null, null, null, null, null, null]],
  ])("rejects a confidence list with %s", (_name, confidence) => {
    expect(() =>
      parseColumn(
        {
          key: "country",
          scope: "node",
          values: ["Vietnam"],
          codes: [0, 0, 0, 0, 0, 0, 0, 0],
          confidence: confidence as (number | null)[],
        },
        tree,
      ),
    ).toThrow(ColumnFormatError);
  });
});

describe("parseColumn, the likeliest values of an inferred trait", () => {
  const file = (alternatives: unknown): ColumnFile => ({
    key: "country",
    scope: "node",
    values: ["Thailand", "Vietnam"],
    labels: ["Thái Lan", "Việt Nam"],
    codes: [1, 1, 1, 1, 0, 0, 0, 1],
    alternatives: alternatives as ColumnFile["alternatives"],
  });
  const listed = [
    [
      ["Vietnam", 0.81],
      ["Laos", 0.12],
    ],
    [["Vietnam", 1]],
    [
      ["Vietnam", 0.995],
      ["Laos", 0.005],
    ],
    null,
    null,
    null,
    null,
    null,
  ];

  it("lists the likeliest values of a node with their labels, as Auspice does on hover", () => {
    const column = parseColumn(file(listed), tree);

    // Giá trị không có trong cột (một nước chỉ là khả năng, không được gán ở đâu) giữ nguyên tên.
    expect(confidenceList(column, 0, false)).toEqual([
      ["Việt Nam", 0.81],
      ["Laos", 0.12],
    ]);
    // Node trong có một giá trị chắc chắn vẫn được liệt kê; tip thì đó là trạng thái đã biết, không liệt kê.
    expect(confidenceList(column, 1, false)).toEqual([["Việt Nam", 1]]);
    expect(confidenceList(column, 1, true)).toBeNull();
    // Tip có hơn một giá trị là trạng thái suy luận, vẫn liệt kê.
    expect(confidenceList(column, 2, true)).toEqual([
      ["Việt Nam", 0.995],
      ["Laos", 0.005],
    ]);
    expect(confidenceList(column, 3, false)).toBeNull();
  });

  it("has no list for a column without one", () => {
    const column = parseColumn({ key: "unit", scope: "tip", values: ["A"], codes: [0, 0, 0, 0, 0] }, tree);

    expect(column.alternatives).toBeNull();
    expect(confidenceList(column, 0, true)).toBeNull();
  });

  it.each([
    ["the wrong length", [null]],
    [
      "more than four values",
      [
        [
          ["a", 0.1],
          ["b", 0.1],
          ["c", 0.1],
          ["d", 0.1],
          ["e", 0.1],
        ],
        null,
        null,
        null,
        null,
        null,
        null,
        null,
      ],
    ],
    ["a probability above one", [[["a", 1.5]], null, null, null, null, null, null, null]],
    ["a value that is not text", [[[3, 0.5]], null, null, null, null, null, null, null]],
    ["an entry that is not a list", ["Vietnam", null, null, null, null, null, null, null]],
  ])("rejects a list of likeliest values with %s", (_name, alternatives) => {
    expect(() => parseColumn(file(alternatives), tree)).toThrow(ColumnFormatError);
  });
});

describe("columnFromValues", () => {
  it("encodes one text per tip as a dictionary column, values in alphabetical order, null as missing", () => {
    const column = columnFromValues("authors", ["Nguyen et al.", null, "Bui et al.", "Nguyen et al.", ""]);

    expect(column.values).toEqual(["Bui et al.", "Nguyen et al."]);
    expect(Array.from(column.tipCodes)).toEqual([1, -1, 0, 1, -1]);
    expect(Array.from(column.counts)).toEqual([1, 2]);
    expect(column.missing).toBe(2);
    expect([column.nodeCodes, column.confidence, column.colors]).toEqual([null, null, null]);
  });
});
