import { describe, expect, it } from "vitest";

import { smallTree } from "./fixtures";
import { genotypeColumn, genotypeKey, parseGenotypeKey } from "./genotype";
import { parseMutations, type MutationFile } from "./mutations";
import { parseTree } from "./parse";

const tree = parseTree(smallTree());

// Cây nhỏ: gốc 0 → A(1) → a1(2), a2(3); gốc → B(4) → b1(5), b2(6), b3(7). Tip theo thứ tự: a1, a2, b1, b2, b3.
function mutations(nodes: MutationFile["nodes"]) {
  return parseMutations({ genes: ["nuc", "E"], nodes, rootSequence: { nuc: "ACGTACGT", E: "MKVL" } }, tree.nodeCount);
}

describe("genotype colour keys", () => {
  it("are written and read as Auspice writes them, one position only", () => {
    expect(genotypeKey("E", 123)).toBe("gt-E_123");
    expect(parseGenotypeKey("gt-E_123")).toEqual({ gene: "E", position: 123 });
    expect(parseGenotypeKey("gt-ORF1a_5")).toEqual({ gene: "ORF1a", position: 5 });
    expect(parseGenotypeKey("gt-nuc_1")).toEqual({ gene: "nuc", position: 1 });
    for (const bad of ["country", "gt-E", "gt-E_", "gt-E_0", "gt-E_12,14", "gt-_5", "gt-E_1x", "gt-E_99999999"]) {
      expect(parseGenotypeKey(bad), bad).toBeNull();
    }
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
