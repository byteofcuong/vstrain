import { describe, expect, it } from "vitest";

import { smallTree } from "./fixtures";
import { genotypeColumn, genotypeKey, parseGenotypeKey, parsePositions, toggleGenotypePosition } from "./genotype";
import { parseMutations, type MutationFile } from "./mutations";
import { parseTree } from "./parse";

const tree = parseTree(smallTree());

// Cây nhỏ: gốc 0 → A(1) → a1(2), a2(3); gốc → B(4) → b1(5), b2(6), b3(7). Tip theo thứ tự: a1, a2, b1, b2, b3.
function mutations(nodes: MutationFile["nodes"]) {
  return parseMutations({ genes: ["nuc", "E"], nodes, rootSequence: { nuc: "ACGTACGT", E: "MKVL" } }, tree.nodeCount);
}

describe("genotype colour keys", () => {
  it("are written and read as Auspice writes them, with one position or several (Phase 39)", () => {
    expect(genotypeKey("E", 123)).toBe("gt-E_123");
    expect(genotypeKey("E", [456, 123, 456])).toBe("gt-E_123,456");
    expect(parseGenotypeKey("gt-E_123")).toEqual({ gene: "E", positions: [123] });
    expect(parseGenotypeKey("gt-ORF1a_5")).toEqual({ gene: "ORF1a", positions: [5] });
    expect(parseGenotypeKey("gt-nuc_1")).toEqual({ gene: "nuc", positions: [1] });
    expect(parseGenotypeKey("gt-E_14,12")).toEqual({ gene: "E", positions: [12, 14] });
    for (const bad of [
      "country",
      "gt-E",
      "gt-E_",
      "gt-E_0",
      "gt-E_12,,14",
      "gt-E_0,3",
      "gt-_5",
      "gt-E_1x",
      "gt-E_99999999",
    ]) {
      expect(parseGenotypeKey(bad), bad).toBeNull();
    }
  });

  it("add or remove a position with shift + click, only within the same gene (encodeColorByGenotypeCumulative)", () => {
    expect(toggleGenotypePosition("country", "E", 5)).toBe("gt-E_5");
    expect(toggleGenotypePosition("gt-E_9", "E", 5)).toBe("gt-E_5,9");
    expect(toggleGenotypePosition("gt-E_5,9", "E", 9)).toBe("gt-E_5");
    // Vị trí duy nhất: bấm lại không bỏ nó.
    expect(toggleGenotypePosition("gt-E_5", "E", 5)).toBe("gt-E_5");
    // Gen khác: thay hẳn.
    expect(toggleGenotypePosition("gt-E_5,9", "nuc", 120)).toBe("gt-nuc_120");
  });
});

describe("genotypeColumn", () => {
  it("gives every node the state after the last mutation at that position on its path from the root", () => {
    const column = genotypeColumn(
      tree,
      mutations([
        [1, { E: ["K2R"] }],
        [3, { E: ["R2K"] }],
        [4, { E: ["K2T"], nuc: ["A1G"] }],
      ]),
      "E",
      2,
    )!;

    expect(column.key).toBe("gt-E_2");
    // Allele nhiều tip nhất trước; bằng nhau thì theo chữ cái.
    expect(column.values).toEqual(["T", "K", "R"]);
    expect(Array.from(column.nodeCodes!)).toEqual([1, 2, 2, 1, 0, 0, 0, 0]);
    expect(Array.from(column.tipCodes)).toEqual([2, 1, 0, 0, 0]);
    expect(Array.from(column.counts)).toEqual([3, 1, 1]);
    expect(column.missing).toBe(0);
  });

  it("takes the later of two mutations at the same position on one branch, and reads nucleotides from the root", () => {
    const column = genotypeColumn(tree, mutations([[5, { nuc: ["A1G", "G1T"] }]]), "nuc", 1)!;

    expect(column.values).toEqual(["A", "T"]);
    expect(Array.from(column.tipCodes)).toEqual([0, 0, 1, 0, 0]);
  });

  it("is not made for a gene the tree does not have or a position outside the gene", () => {
    const loaded = mutations([]);

    expect(genotypeColumn(tree, loaded, "NS1", 2)).toBeNull();
    expect(genotypeColumn(tree, loaded, "E", 5)).toBeNull();
    expect(genotypeColumn(tree, loaded, "nuc", 9)).toBeNull();
  });
});

describe("genotypeColumn with several positions (Phase 39)", () => {
  it("joins the states at each position with ' / ', as Auspice does", () => {
    const column = genotypeColumn(
      tree,
      mutations([
        [1, { E: ["K2R"] }],
        [4, { E: ["V3A"] }],
      ]),
      "E",
      [3, 2],
    )!;

    expect(column.key).toBe("gt-E_2,3");
    expect(Array.from(column.tipCodes, (code) => column.values[code])).toEqual([
      "R / V",
      "R / V",
      "K / A",
      "K / A",
      "K / A",
    ]);
  });
});

describe("parsePositions: the positions typed under the genotype colouring (Phase 48, N2)", () => {
  it("reads one position or several separated by commas, as decodePositions of Auspice", () => {
    expect(parsePositions("160", 495)).toEqual([160]);
    expect(parsePositions(" 161, 160 ,160", 495)).toEqual([160, 161]);
  });

  it("refuses the whole input when one position is not a whole number within the gene", () => {
    for (const text of ["", "0", "-3", "abc", "1.5", "160,", "496", "12a"])
      expect(parsePositions(text, 495), text).toBeNull();
  });

  it("takes any positive position when the length of the gene is not known", () => {
    expect(parsePositions("9000", null)).toEqual([9000]);
  });
});
