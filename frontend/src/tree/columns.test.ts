import { describe, expect, it } from "vitest";

import { ColumnFormatError, columnFromValues, parseColumn } from "./columns";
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
