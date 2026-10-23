import { describe, expect, it } from "vitest";

import { cladeBox, commonAncestor, subtreeEnd } from "./clade";
import { randomTree, smallTree } from "./fixtures";
import { computePositions } from "./layout";
import { parseTree } from "./parse";
import type { Box } from "./view";

// 0 gốc → 1 A (2 a1, 3 a2), 4 B (5 b1, 6 b2, 7 b3); tip theo thứ tự a1, a2, b1, b2, b3.
const tree = parseTree(smallTree());
const rect = computePositions(tree, "rect", "time");
/** Toạ độ là Float32Array: làm tròn trước khi so với số viết tay. */
const rounded = (box: Box) =>
  Object.fromEntries(Object.entries(box).map(([key, value]: [string, number]) => [key, Math.round(value * 1e6) / 1e6]));

describe("subtreeEnd", () => {
  it("gives the last node of every subtree in tree order", () => {
    expect(Array.from(subtreeEnd(tree.parent))).toEqual([7, 3, 2, 3, 7, 5, 6, 7]);
  });
});

describe("cladeBox", () => {
  it("spans the tips of the clade vertically and runs from the parent to the farthest node", () => {
    // B: tip b1, b2, b3 ở hàng 2–4 (y 0,5–1); cha là gốc (x = 0); b2 xa nhất (2018, x = 0,9).
    expect(rounded(cladeBox(tree, rect, 4))).toEqual({ x0: 0, x1: 0.9, y0: 0.5, y1: 1 });
  });

  it("covers the whole tree for the root", () => {
    expect(rounded(cladeBox(tree, rect, 0))).toEqual({ x0: 0, x1: 1, y0: 0, y1: 1 });
  });

  it("covers every node of the clade in the radial layout", () => {
    const radial = computePositions(tree, "radial", "time");
    const box = cladeBox(tree, radial, 1);
    for (const node of [1, 2, 3]) {
      expect(radial.x[node]).toBeGreaterThanOrEqual(box.x0);
      expect(radial.x[node]).toBeLessThanOrEqual(box.x1);
      expect(radial.y[node]).toBeGreaterThanOrEqual(box.y0);
      expect(radial.y[node]).toBeLessThanOrEqual(box.y1);
    }
  });
});

describe("commonAncestor", () => {
  it("is the deepest node above every visible tip", () => {
    expect(commonAncestor(tree, Uint8Array.from([1, 1, 0, 0, 0]))).toBe(1); // a1, a2 → A
    expect(commonAncestor(tree, Uint8Array.from([0, 0, 0, 1, 1]))).toBe(4); // b2, b3 → B
    expect(commonAncestor(tree, Uint8Array.from([0, 1, 1, 0, 0]))).toBe(0); // a2, b1 → gốc
  });

  it("is the tip itself when only one tip is visible, and -1 when none is", () => {
    expect(commonAncestor(tree, Uint8Array.from([0, 0, 1, 0, 0]))).toBe(5);
    expect(commonAncestor(tree, new Uint8Array(5))).toBe(-1);
  });

  it("agrees with walking up from every visible tip on a large random tree", () => {
    const big = parseTree(randomTree(2000, 11));
    const visible = new Uint8Array(big.tipCount);
    for (const tip of [17, 400, 401, 1200]) visible[tip] = 1;

    const ancestorsOf = (node: number) => {
      const path = new Set<number>();
      for (let at = node; at >= 0; at = big.parent[at]) path.add(at);
      return path;
    };
    const shared = [17, 400, 401, 1200]
      .map((tip) => ancestorsOf(big.tipNode[tip]))
      .reduce((a, b) => new Set([...a].filter((node) => b.has(node))));

    expect(commonAncestor(big, visible)).toBe(Math.max(...shared));
  });
});
