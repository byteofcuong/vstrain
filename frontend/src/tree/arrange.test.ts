import { describe, expect, it } from "vitest";

import { arrangeRows, explodeTree, focusSpacing } from "./arrange";
import { subtreeEnd } from "./clade";
import { randomTree, smallTree } from "./fixtures";
import { computePositions } from "./layout";
import { parseTree } from "./parse";

// Cây nhỏ: 0 gốc, 1 A (a1 = 2, a2 = 3), 4 B (b1 = 5, b2 = 6, b3 = 7). Mã của một cột theo node: X = 0, Y = 1.
const tree = parseTree(smallTree());
const codes = Int32Array.from([0, 0, 0, 1, 1, 1, 0, 1]);

describe("explodeTree, as explodeTree in Auspice actions/tree.ts (Phase 49, X2)", () => {
  it("cuts every node whose value differs from its parent's and orders the subtrees by the legend", () => {
    const explosion = explodeTree(tree, codes, [1, 0])!;

    // a2 (Y dưới A là X), B (Y dưới gốc X), b2 (X dưới B là Y) bị cắt.
    expect(Array.from(explosion.owner)).toEqual([0, 0, 0, 3, 4, 4, 6, 4]);
    // Legend: Y trước X. Cùng giá trị thì giữ thứ tự trong cây.
    expect(Array.from(explosion.roots)).toEqual([3, 4, 0, 6]);
  });

  it("puts subtrees whose value is missing or not in the legend after the others", () => {
    const withMissing = Int32Array.from([0, 0, 0, -1, 1, 1, 0, 1]);

    expect(Array.from(explodeTree(tree, withMissing, [0, 1])!.roots)).toEqual([0, 6, 4, 3]);
    expect(Array.from(explodeTree(tree, codes, [0])!.roots)).toEqual([0, 6, 3, 4]);
  });

  it("returns null when no node differs from its parent", () => {
    expect(explodeTree(tree, new Int32Array(8), [0])).toBeNull();
  });
});

describe("arrangeRows, as setDisplayOrder in Auspice phyloTree/helpers.ts", () => {
  it("gives the usual order without focus or explosion", () => {
    expect(Array.from(arrangeRows(tree, null, null))).toEqual(Array.from(tree.order));
  });

  it("stacks the subtrees of an exploded tree one after another, a node between its children in its subtree", () => {
    const rows = arrangeRows(tree, explodeTree(tree, codes, [1, 0]), null);

    // a2 | b1, b3 (B ở giữa) | a1 (A và gốc cùng hàng với nó) | b2. Ít hơn 10 tip: không có khoảng trống.
    expect(Array.from(rows)).toEqual([3, 3, 3, 0, 1.5, 1, 4, 2]);
  });

  it("leaves a gap of one twentieth of the tips between subtrees from 10 tips up", () => {
    const big = parseTree(randomTree(40, 3));
    // Cắt ở con đầu tiên của gốc: hai cây con.
    const first = big.parent.indexOf(0);
    const cut = new Int32Array(big.nodeCount);
    for (let i = first; i <= subtreeEnd(big.parent)[first]; i++) cut[i] = 1;
    const explosion = explodeTree(big, cut, [1, 0])!;
    const rows = arrangeRows(big, explosion, null);
    const tipRows = Array.from(big.tipNode, (node) => rows[node]).sort((a, b) => a - b);
    const steps = tipRows.slice(1).map((row, k) => row - tipRows[k]);

    // 39 bước: 38 bước 1 hàng, một bước 1 + 40/20 hàng giữa hai cây con.
    expect(steps.filter((step) => step === 1)).toHaveLength(38);
    expect(steps.filter((step) => step === 3)).toHaveLength(1);
  });

  it("gives a node whose children were all cut no row of its own", () => {
    // A (X) có a1 thành Y và a2 thành Y: A còn trong cây của gốc nhưng không còn con nào ở đó.
    const allCut = Int32Array.from([0, 0, 1, 1, 0, 0, 0, 0]);
    const rows = arrangeRows(tree, explodeTree(tree, allCut, [0, 1]), null);

    // Cây của gốc: A, rồi b1, b2, b3. A đứng ở hàng của tip trước nó (chưa có: hàng 0), không đẩy b1 xuống.
    // Gốc nằm giữa A (hàng 0) và B (hàng 1).
    expect(Array.from(rows)).toEqual([0.5, 0, 3, 4, 1, 0, 1, 2]);
  });
});

describe("focusSpacing and focused rows (Phase 49, X1)", () => {
  it("follows the proportions of Auspice: 0.8 of the height, bounded by n / 5 and n / N", () => {
    const ten = focusSpacing(10, 100)!;
    expect(ten.focused).toBeCloseTo(8);
    expect(ten.unfocused).toBeCloseTo((0.2 * 100) / 90);
    // Ít tip hiện: không quá n / 5.
    const two = focusSpacing(2, 100)!;
    expect(two.focused).toBeCloseTo((0.4 * 100) / 2);
    expect(two.unfocused).toBeCloseTo((0.6 * 100) / 98);
    // Phần lớn tip hiện: không dưới n / N.
    const most = focusSpacing(90, 100)!;
    expect(most.focused).toBeCloseTo(1);
    expect(most.unfocused).toBeCloseTo(1);
  });

  it("has nothing to focus on when no tip or every tip is visible", () => {
    expect(focusSpacing(0, 100)).toBeNull();
    expect(focusSpacing(100, 100)).toBeNull();
  });

  it("spaces a visible tip, and the tip after one, by the focused step; other tips by the unfocused step", () => {
    const big = parseTree(randomTree(100, 5));
    const visible = new Uint8Array(100);
    for (let k = 20; k < 30; k++) visible[k] = 1;
    const rows = arrangeRows(big, null, visible);
    const step = (k: number) => rows[big.tipNode[k]] - rows[big.tipNode[k - 1]];
    const { focused, unfocused } = focusSpacing(10, 100)!;

    expect(step(5)).toBeCloseTo(unfocused);
    expect(step(20)).toBeCloseTo(focused);
    expect(step(29)).toBeCloseTo(focused);
    expect(step(30)).toBeCloseTo(focused); // tip ngay sau một tip đang hiện
    expect(step(31)).toBeCloseTo(unfocused);
  });

  it("uses the visible tips to size the gap between subtrees when focusing", () => {
    const big = parseTree(randomTree(40, 3));
    const first = big.parent.indexOf(0);
    const cut = new Int32Array(big.nodeCount);
    for (let i = first; i <= subtreeEnd(big.parent)[first]; i++) cut[i] = 1;
    const visible = new Uint8Array(40).fill(1);
    visible[0] = 0;
    const rows = arrangeRows(big, explodeTree(big, cut, [1, 0]), visible);
    const tipRows = Array.from(big.tipNode, (node) => rows[node]).sort((a, b) => a - b);
    const steps = tipRows.slice(1).map((row, k) => row - tipRows[k]);
    const { focused } = focusSpacing(39, 40)!;

    expect(Math.max(...steps)).toBeCloseTo(focused + 39 / 20);
  });
});

describe("computePositions with arranged rows", () => {
  it("maps the rows onto [0, 1] in the rectangular layout", () => {
    const explosion = explodeTree(tree, codes, [1, 0]);
    const positions = computePositions(tree, "rect", "time", null, null, {
      order: arrangeRows(tree, explosion, null),
      owner: explosion!.owner,
    });

    expect(positions.y[3]).toBe(0); // a2, cây con đầu tiên
    expect(positions.y[6]).toBe(1); // b2, cây con cuối cùng
    expect(positions.y[4]).toBeCloseTo(1.5 / 4);
    expect(positions.owner).toBe(explosion!.owner);
  });

  it("keeps the usual angles in the radial layout when the rows are the usual ones", () => {
    const usual = computePositions(tree, "radial", "time");
    const arranged = computePositions(tree, "radial", "time", null, null, { order: tree.order, owner: null });

    expect(Array.from(arranged.angle!)).toEqual(Array.from(usual.angle!));
    expect(usual.owner).toBeNull();
  });
});
