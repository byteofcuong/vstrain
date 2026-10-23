import { describe, expect, it } from "vitest";

import { randomTree, smallTree } from "./fixtures";
import { buildBranchGrid, nearestBranch } from "./grid";
import { computePositions } from "./layout";
import { parseTree } from "./parse";

/**
 * Cây nhỏ của `fixtures.ts`, bố cục chữ nhật, trục thời gian 2000–2020: thân của A đi từ x = 0 tới 0,5 ở
 * y = 0,125; thân của a1 từ 0,5 tới 0,75 ở y = 0; thân của B từ 0 tới 0,25 ở y = 0,75.
 */
const tree = parseTree(smallTree());
const rect = computePositions(tree, "rect", "time");
const everything = new Uint8Array(tree.nodeCount).fill(1);

describe("nearestBranch, rectangular layout", () => {
  const grid = buildBranchGrid(tree, rect);

  it("finds the stem under the point", () => {
    expect(nearestBranch(grid, 0.25, 0.13, 0.02, 0.02, everything)).toBe(1); // A
    expect(nearestBranch(grid, 0.6, 0.01, 0.02, 0.02, everything)).toBe(2); // a1
    expect(nearestBranch(grid, 0.1, 0.74, 0.02, 0.02, everything)).toBe(4); // B
  });

  it("finds nothing away from every stem, or past the end of a stem", () => {
    expect(nearestBranch(grid, 0.3, 0.6, 0.02, 0.02, everything)).toBe(-1);
    // Bên phải đầu cuối của thân A (x = 0,5), quá bán kính.
    expect(nearestBranch(grid, 0.56, 0.125, 0.02, 0.02, everything)).toBe(-1);
  });

  it("picks the nearer of two stems within reach", () => {
    // a1 ở y = 0, A ở y = 0,125: điểm ở y = 0,1 gần A hơn.
    expect(nearestBranch(grid, 0.5, 0.1, 0.2, 0.2, everything)).toBe(1);
  });

  it("skips the stems of nodes that are not shown", () => {
    const hidden = Uint8Array.from(everything);
    hidden[1] = 0;
    expect(nearestBranch(grid, 0.25, 0.13, 0.02, 0.02, hidden)).toBe(-1);
  });

  it("agrees with a search over every stem on a large random tree", () => {
    const big = parseTree(randomTree(3000, 9));
    const positions = computePositions(big, "rect", "time");
    const bigGrid = buildBranchGrid(big, positions);
    const shown = new Uint8Array(big.nodeCount).fill(1);
    let state = 7;
    const random = () => {
      // xorshift32, như `randomTree`: cùng dãy số ở mọi máy.
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return (state >>> 0) / 4294967296;
    };
    for (let n = 0; n < 300; n++) {
      const x = random();
      const y = random();
      const found = nearestBranch(bigGrid, x, y, 0.01, 0.002, shown);
      let best = -1;
      let bestDistance = 1;
      for (let i = 1; i < big.nodeCount; i++) {
        const x0 = Math.min(positions.x[big.parent[i]], positions.x[i]);
        const x1 = Math.max(positions.x[big.parent[i]], positions.x[i]);
        const dx = (x < x0 ? x0 - x : x > x1 ? x - x1 : 0) / 0.01;
        const dy = (positions.y[i] - y) / 0.002;
        const distance = dx * dx + dy * dy;
        if (distance <= bestDistance) {
          bestDistance = distance;
          best = i;
        }
      }
      expect(found === -1 ? -1 : 1, `point ${n}`).toBe(best === -1 ? -1 : 1);
      if (best !== -1) {
        // Hai thân cách đều điểm thì cái nào cũng đúng; khoảng cách phải bằng nhau.
        const distanceOf = (i: number) => {
          const x0 = Math.min(positions.x[big.parent[i]], positions.x[i]);
          const x1 = Math.max(positions.x[big.parent[i]], positions.x[i]);
          const dx = (x < x0 ? x0 - x : x > x1 ? x - x1 : 0) / 0.01;
          const dy = (positions.y[i] - y) / 0.002;
          return dx * dx + dy * dy;
        };
        expect(distanceOf(found)).toBeCloseTo(distanceOf(best), 9);
      }
    }
  });
});

describe("nearestBranch, radial layout", () => {
  const radial = computePositions(tree, "radial", "time");
  const grid = buildBranchGrid(tree, radial);

  it("finds a stem that runs along a ray, at a point between its two ends", () => {
    // Thân của a2 nằm trên tia của a2 (góc 2π/5), từ bán kính 0,25 (vòng của A) ra 0,5 (a2); lấy điểm ở giữa.
    const angle = (2 * Math.PI) / 5;
    const r = 0.375;
    const x = 0.5 + r * Math.cos(angle);
    const y = 0.5 + r * Math.sin(angle);

    expect(nearestBranch(grid, x, y, 0.01, 0.01, everything)).toBe(3);
  });
});
