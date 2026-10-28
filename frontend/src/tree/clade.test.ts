import { describe, expect, it } from "vitest";

import { arrangeRows, explodeTree } from "./arrange";
import { cladeBox, commonAncestor, parentBeyondPolytomy, subtreeEnd } from "./clade";
import { randomTree, smallTree } from "./fixtures";
import { computePositions } from "./layout";
import { parseMutations } from "./mutations";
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

  it("covers only the visible nodes when asked, for Focus on selected (Phase 49, X1)", () => {
    // Chỉ b1 hiện: gốc, B và b1 hiện. Hộp của gốc: từ gốc tới b1 (2012, x = 0,6), từ gốc (y 0,4375) tới B (0,75).
    const only = Uint8Array.from([1, 0, 0, 0, 1, 1, 0, 0]);
    expect(rounded(cladeBox(tree, rect, 0, undefined, only))).toEqual({ x0: 0, x1: 0.6, y0: 0.4375, y1: 0.75 });
    // Clade không có node nào hiện: không có hộp.
    expect(cladeBox(tree, rect, 1, undefined, only).y0).toBe(Infinity);
  });

  it("covers only the clade's own subtree in an exploded tree (Phase 49, X2)", () => {
    // b2 bị cắt khỏi B và nằm ở cây con riêng (hàng cuối); B còn b1 (y 0,25) và b3 (y 0,5).
    const explosion = explodeTree(tree, Int32Array.from([0, 0, 0, 1, 1, 1, 0, 1]), [1, 0])!;
    const exploded = computePositions(tree, "rect", "time", null, null, {
      order: arrangeRows(tree, explosion, null),
      owner: explosion.owner,
    });

    expect(rounded(cladeBox(tree, exploded, 4))).toEqual({ x0: 0, x1: 0.6, y0: 0.25, y1: 0.5 });
    // Gốc: mọi cây con, cả khi chỉ bao node đang hiện (Focus on selected trên cây đã tách).
    expect(rounded(cladeBox(tree, exploded, 0))).toEqual({ x0: 0, x1: 1, y0: 0, y1: 1 });
    expect(rounded(cladeBox(tree, exploded, 0, undefined, new Uint8Array(8).fill(1)))).toEqual({
      x0: 0,
      x1: 1,
      y0: 0,
      y1: 1,
    });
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

describe("parentBeyondPolytomy (`getParentBeyondPolytomy` của Auspice)", () => {
  // Gốc (2000, div 0) → P (2010, div 0,01) → Q (2010,2, div 0,0101) → hai tip (2020, div 0,05); P còn một tip
  // (2020). Khoảng ngày của cây là 20 năm: dung sai 20 / 50 = 0,4 năm.
  const numDate = [2000, 2010, 2010.2, 2020, 2020, 2020];
  const ladder = parseTree({
    nodeCount: 6,
    tipCount: 3,
    name: ["root", "P", "Q", "q1", "q2", "p1"],
    parent: [-1, 0, 1, 2, 2, 1],
    div: [0, 0.01, 0.0101, 0.05, 0.05, 0.05],
    numDate,
    numDateLower: numDate,
    numDateUpper: numDate,
    tipNode: [3, 4, 5],
  });
  const mutationsOn = (nodes: [number, Record<string, string[]>][]) =>
    parseMutations({ genes: ["nuc"], nodes, rootSequence: { nuc: "ACGTACGTACGT" } }, ladder.nodeCount);

  it("trục thời gian: đi lên cho tới node cách node đang xét hơn 1/50 khoảng ngày của cây", () => {
    // Q cách P 0,2 năm (trong dung sai): bỏ qua P, lùi ra gốc. P cách gốc 10 năm: lùi ra gốc.
    expect(parentBeyondPolytomy(ladder, "time", 2, null)).toBe(0);
    expect(parentBeyondPolytomy(ladder, "time", 1, null)).toBe(0);
    // Dung sai là 1/50 khoảng ngày (20 năm → 0,4 năm): p1 (2020) cách P (2019,5) 0,5 năm nên dừng ở P. Dung sai lớn
    // hơn (1/10 → 2 năm) sẽ đi tiếp lên gốc.
    const near = parseTree({
      nodeCount: 4,
      tipCount: 2,
      name: ["root", "P", "p1", "r1"],
      parent: [-1, 0, 1, 0],
      div: [0, 0.01, 0.02, 0.02],
      numDate: [2000, 2019.5, 2020, 2020],
      numDateLower: [2000, 2019.5, 2020, 2020],
      numDateUpper: [2000, 2019.5, 2020, 2020],
      tipNode: [2, 3],
    });
    expect(parentBeyondPolytomy(near, "time", 2, null)).toBe(1);
    // Ở cây nhỏ, A (2010) cách gốc (2000) xa: lùi đúng một bậc.
    expect(parentBeyondPolytomy(tree, "time", 1, null)).toBe(0);
    expect(parentBeyondPolytomy(tree, "time", 4, null)).toBe(0);
  });

  it("trục phân kỳ có đột biến nt: lên tới nhánh đầu tiên có đột biến nt (không tính gap, N, undeletion)", () => {
    // P có đột biến, Q chỉ có gap: từ Q lên P (không đột biến thật) rồi lấy cha của P.
    const withMutation = mutationsOn([
      [1, { nuc: ["A1G"] }],
      [2, { nuc: ["C2-"] }],
    ]);
    expect(parentBeyondPolytomy(ladder, "div", 2, withMutation)).toBe(0);
    // Q có đột biến thật: cha của Q.
    const onQ = mutationsOn([[2, { nuc: ["C2T"] }]]);
    expect(parentBeyondPolytomy(ladder, "div", 2, onQ)).toBe(1);
  });

  it("trục phân kỳ chưa có đột biến: dung sai 1/50 độ phân kỳ lớn nhất", () => {
    // Độ phân kỳ lớn nhất 0,05: dung sai 0,001. Q (0,0101) cách P (0,01) 0,0001: bỏ qua P.
    expect(parentBeyondPolytomy(ladder, "div", 2, null)).toBe(0);
    expect(parentBeyondPolytomy(ladder, "div", 5, null)).toBe(1);
  });

  it("gốc thì vẫn là gốc", () => {
    expect(parentBeyondPolytomy(ladder, "time", 0, null)).toBe(0);
    expect(parentBeyondPolytomy(ladder, "div", 0, mutationsOn([]))).toBe(0);
  });
});

describe("cladeBox, clock layout (Phase 41)", () => {
  it("reaches up to the parent, so the branch into the clade stays in view", () => {
    // a1 ở (0,75; 0,5), cha A ở (0,5; 0,75).
    const clock = computePositions(tree, "clock", "time");

    expect(rounded(cladeBox(tree, clock, 2))).toEqual({ x0: 0.5, x1: 0.75, y0: 0.5, y1: 0.75 });
  });
});
