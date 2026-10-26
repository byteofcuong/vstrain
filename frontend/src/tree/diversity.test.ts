import { describe, expect, it } from "vitest";

import { computeDiversity, prepareDiversity } from "./diversity";
import { randomTree, smallTree } from "./fixtures";
import { parseMutations, type MutationFile } from "./mutations";
import { parseTree } from "./parse";

// Cây nhỏ: 0 gốc; 1 A (con: 2 a1, 3 a2); 4 B (con: 5 b1, 6 b2, 7 b3). Năm tip: 2, 3, 5, 6, 7.
const tree = parseTree(smallTree());
const file: MutationFile = {
  genes: ["nuc", "E"],
  nodes: [
    [1, { nuc: ["A10G"], E: ["K5R"] }],
    [2, { nuc: ["G10T"] }],
    [4, { nuc: ["C30T"] }],
    [5, { nuc: ["A10C"], E: ["K5X"] }],
    [6, { nuc: ["A20N"] }],
    [7, { nuc: ["T30C"] }],
  ],
  rootSequence: { nuc: "A".repeat(40), E: "K".repeat(10) },
};
const prepared = prepareDiversity(parseMutations(file, tree.nodeCount), tree.parent, tree.tipNode);
const every = new Uint8Array(tree.tipCount).fill(1);
const shannon = (counts: number[]) => {
  const total = counts.reduce((sum, count) => sum + count, 0);
  return -counts.reduce((sum, count) => sum + (count / total) * Math.log(count / total), 0);
};

function rows(gene: string, visible: Uint8Array) {
  const result = computeDiversity(prepared, gene, visible)!;
  return Array.from(result.positions, (position, index) => [position, result.entropy[index], result.events[index]]);
}

describe("computeDiversity, như entropy và số sự kiện của Auspice", () => {
  it("tính trên mọi tip như entropy_table của backend: bỏ đột biến tới N, tính đột biến trở lại", () => {
    const found = rows("nuc", every);

    expect(found.map(([position, , events]) => [position, events])).toEqual([
      [10, 3],
      [30, 2],
    ]);
    // Vị trí 10: A (b2, b3), G (a2), T (a1), C (b1). Vị trí 30: C (a1, a2, b3), T (b1, b2).
    expect(found[0][1]).toBeCloseTo(shannon([2, 1, 1, 1]), 6);
    expect(found[1][1]).toBeCloseTo(shannon([3, 2]), 6);
  });

  it("chỉ tính tip đang hiện: vị trí không còn sự kiện nào bị bỏ, entropy theo các tip còn lại", () => {
    const onlyB2B3 = Uint8Array.from([0, 0, 0, 1, 1]);

    const found = rows("nuc", onlyB2B3);

    expect(found.map(([position, , events]) => [position, events])).toEqual([[30, 2]]);
    expect(found[0][1]).toBeCloseTo(Math.log(2), 6);
  });

  it("bỏ đột biến amino acid tới X, và không tip nào hiện thì không có thanh nào", () => {
    const found = rows("E", every);

    expect(found.map(([position, , events]) => [position, events])).toEqual([[5, 1]]);
    expect(found[0][1]).toBeCloseTo(shannon([2, 3]), 6);
    expect(rows("E", new Uint8Array(tree.tipCount))).toEqual([]);
    expect(computeDiversity(prepared, "NS1", every)).toBeNull();
  });

  it("trùng cách tính ngây thơ (trạng thái của từng tip đi từ gốc) trên cây ngẫu nhiên với bộ lọc ngẫu nhiên", () => {
    const big = parseTree(randomTree(400, 7));
    let state = 99;
    const random = () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
    const letters = "ACGTN";
    const nodes: [number, Record<string, string[]>][] = [];
    for (let node = 1; node < big.nodeCount; node++) {
      if (random() > 0.15) continue;
      const position = 1 + Math.floor(random() * 6);
      const before = letters[Math.floor(random() * 5)];
      const after = letters[Math.floor(random() * 5)];
      nodes.push([node, { nuc: [`${before}${position}${after}`] }]);
    }
    const muts = parseMutations({ genes: ["nuc"], nodes, rootSequence: { nuc: "A".repeat(10) } }, big.nodeCount);
    const ready = prepareDiversity(muts, big.parent, big.tipNode);
    const visible = Uint8Array.from({ length: big.tipCount }, () => (random() < 0.6 ? 1 : 0));

    const result = computeDiversity(ready, "nuc", visible)!;

    // Cách ngây thơ: trạng thái tổ tiên là trạng thái trước của đột biến hợp lệ đầu tiên; mỗi tip đi từ gốc xuống.
    const valid = (mutation: string) => !"N-".includes(mutation[0]) && !"N-".includes(mutation.at(-1)!);
    const visibleBelow = new Int32Array(big.nodeCount);
    big.tipNode.forEach((node, tip) => (visibleBelow[node] = visible[tip]));
    for (let node = big.nodeCount - 1; node > 0; node--) visibleBelow[big.parent[node]] += visibleBelow[node];
    for (let position = 1; position <= 6; position++) {
      const events = nodes.flatMap(([node, table]) =>
        table.nuc.filter((m) => valid(m) && Number(m.slice(1, -1)) === position).map((m) => ({ node, m })),
      );
      const shown = events.filter(({ node }) => visibleBelow[node] > 0).length;
      const index = Array.from(result.positions).indexOf(position);
      if (shown === 0) {
        expect(index, `position ${position}`).toBe(-1);
        continue;
      }
      const counts = new Map<string, number>();
      big.tipNode.forEach((tipNode, tip) => {
        if (!visible[tip]) return;
        const path: number[] = [];
        for (let node = tipNode; node >= 0; node = big.parent[node]) path.unshift(node);
        let at = events[0].m[0];
        for (const node of path) for (const one of events) if (one.node === node) at = one.m.at(-1)!;
        counts.set(at, (counts.get(at) ?? 0) + 1);
      });
      expect(result.events[index], `events at ${position}`).toBe(shown);
      expect(result.entropy[index], `entropy at ${position}`).toBeCloseTo(shannon([...counts.values()]), 5);
    }
  });
});
