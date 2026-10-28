import { describe, expect, it } from "vitest";

import { arrangeRows, explodeTree } from "./arrange";
import { randomTree, smallTree } from "./fixtures";
import { buildBranchGrid, gridSize, nearestBranch } from "./grid";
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

  it("finds the inner node whose connector is under the point (Auspice hovers `branch T` too)", () => {
    // Đoạn nối của gốc ở x = 0, từ A (y = 0,125) tới B (y = 0,75); của A ở x = 0,5, từ a1 (0) tới a2 (0,25).
    expect(nearestBranch(grid, 0.005, 0.4, 0.02, 0.02, everything)).toBe(0);
    expect(nearestBranch(grid, 0.5, 0.06, 0.02, 0.02, everything)).toBe(1);
    expect(nearestBranch(grid, 0.25, 0.9, 0.02, 0.02, everything)).toBe(4);
    const hidden = Uint8Array.from(everything);
    hidden[1] = 0;
    expect(nearestBranch(grid, 0.5, 0.06, 0.02, 0.02, hidden)).toBe(-1);
  });

  it("skips the stems of nodes that are not shown", () => {
    const hidden = Uint8Array.from(everything);
    hidden[1] = 0;
    expect(nearestBranch(grid, 0.25, 0.13, 0.02, 0.02, hidden)).toBe(-1);
  });

  it("agrees with a search over every stem and connector on a large random tree", () => {
    const big = parseTree(randomTree(3000, 9));
    const positions = computePositions(big, "rect", "time");
    const bigGrid = buildBranchGrid(big, positions);
    const shown = new Uint8Array(big.nodeCount).fill(1);
    // Khoảng cột mà các con của mỗi node trong trải ra: đoạn nối của node đó.
    const low = new Float64Array(big.nodeCount).fill(Infinity);
    const high = new Float64Array(big.nodeCount).fill(-Infinity);
    for (let i = 1; i < big.nodeCount; i++) {
      low[big.parent[i]] = Math.min(low[big.parent[i]], positions.y[i]);
      high[big.parent[i]] = Math.max(high[big.parent[i]], positions.y[i]);
    }
    let state = 7;
    const random = () => {
      // xorshift32, như `randomTree`: cùng dãy số ở mọi máy.
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return (state >>> 0) / 4294967296;
    };
    /** Khoảng cách (đã chia cho bán kính) từ điểm tới nhánh gần nhất của node: thân hoặc đoạn nối. */
    const distanceOf = (i: number, x: number, y: number) => {
      let distance = Infinity;
      if (i > 0) {
        const x0 = Math.min(positions.x[big.parent[i]], positions.x[i]);
        const x1 = Math.max(positions.x[big.parent[i]], positions.x[i]);
        const dx = (x < x0 ? x0 - x : x > x1 ? x - x1 : 0) / 0.01;
        const dy = (positions.y[i] - y) / 0.002;
        distance = dx * dx + dy * dy;
      }
      if (low[i] <= high[i]) {
        const dx = (positions.x[i] - x) / 0.01;
        const dy = (y < low[i] ? low[i] - y : y > high[i] ? y - high[i] : 0) / 0.002;
        distance = Math.min(distance, dx * dx + dy * dy);
      }
      return distance;
    };
    let onConnector = 0;
    for (let n = 0; n < 300; n++) {
      const x = random();
      const y = random();
      const found = nearestBranch(bigGrid, x, y, 0.01, 0.002, shown);
      let best = -1;
      let bestDistance = 1;
      for (let i = 0; i < big.nodeCount; i++) {
        const distance = distanceOf(i, x, y);
        if (distance <= bestDistance) {
          bestDistance = distance;
          best = i;
        }
      }
      expect(found === -1 ? -1 : 1, `point ${n}`).toBe(best === -1 ? -1 : 1);
      if (best !== -1) {
        // Hai nhánh cách đều điểm thì cái nào cũng đúng; khoảng cách phải bằng nhau.
        expect(distanceOf(found, x, y)).toBeCloseTo(distanceOf(best, x, y), 6);
        if (big.tipOfNode[best] < 0 && best > 0) onConnector++;
      }
    }
    // Phép thử có chạm tới nhánh của node trong (thân hoặc đoạn nối của chúng).
    expect(onConnector).toBeGreaterThan(0);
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

describe("nearestBranch, clock layout (Phase 41)", () => {
  // Cây nhỏ ở bố cục clock: A ở (0,5; 0,75), a2 ở (1; 0). Thân của a2 là đoạn chéo giữa hai điểm đó.
  const clock = computePositions(tree, "clock", "time");
  const grid = buildBranchGrid(tree, clock);

  it("finds the slanted branch from the parent to the node", () => {
    expect(nearestBranch(grid, 0.75, 0.375, 0.02, 0.02, everything)).toBe(3);
  });

  it("has no tee: nothing where the rectangular layout puts one", () => {
    expect(Number.isNaN(grid.x0[tree.nodeCount + 1])).toBe(true);
    expect(nearestBranch(grid, 0.5, 0.01, 0.02, 0.02, everything)).toBe(-1);
  });
});

describe("buildBranchGrid, slanted branches (Phase 42)", () => {
  const big = parseTree(randomTree(3000, 9));
  const clock = computePositions(big, "clock", "time");
  const bigGrid = buildBranchGrid(big, clock);
  const size = gridSize(big.tipCount);
  const cellOf = (value: number) => Math.min(size - 1, Math.max(0, Math.floor(value * size)));

  it("records each branch only in the cells it crosses, not in its whole bounding box", () => {
    // Một đoạn thẳng đi qua nhiều nhất (số cột + số hàng − 1) ô; hộp bao thì là (số cột × số hàng).
    let crossed = 0;
    for (let i = 1; i < big.nodeCount; i++) {
      const columns = Math.abs(cellOf(clock.x[i]) - cellOf(clock.x[big.parent[i]])) + 1;
      const rows = Math.abs(cellOf(clock.y[i]) - cellOf(clock.y[big.parent[i]])) + 1;
      crossed += columns + rows - 1;
    }
    expect(bigGrid.items.length).toBeLessThanOrEqual(crossed);
  });

  it("still agrees with a search over every branch", () => {
    const shown = new Uint8Array(big.nodeCount).fill(1);
    let state = 11;
    const random = () => {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return (state >>> 0) / 4294967296;
    };
    const [rx, ry] = [0.01, 0.01];
    /** Khoảng cách (đã chia cho bán kính) từ điểm tới đoạn cha → node. */
    const distanceOf = (i: number, x: number, y: number) => {
      const ax = (clock.x[big.parent[i]] - x) / rx;
      const ay = (clock.y[big.parent[i]] - y) / ry;
      const dx = (clock.x[i] - x) / rx - ax;
      const dy = (clock.y[i] - y) / ry - ay;
      const length = dx * dx + dy * dy;
      const t = length > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / length)) : 0;
      return (ax + t * dx) ** 2 + (ay + t * dy) ** 2;
    };
    let hits = 0;
    for (let n = 0; n < 400; n++) {
      const x = random();
      const y = random();
      const found = nearestBranch(bigGrid, x, y, rx, ry, shown);
      let best = -1;
      let bestDistance = 1;
      for (let i = 1; i < big.nodeCount; i++) {
        const distance = distanceOf(i, x, y);
        if (distance <= bestDistance) {
          bestDistance = distance;
          best = i;
        }
      }
      expect(found === -1, `point ${n}`).toBe(best === -1);
      if (best !== -1) {
        expect(distanceOf(found, x, y)).toBeCloseTo(distanceOf(best, x, y), 6);
        hits++;
      }
    }
    expect(hits).toBeGreaterThan(50);
  });
});

describe("buildBranchGrid, stems of the radial layout (Phase 42)", () => {
  it("finds stems that run in every direction, as a search over every stem does", () => {
    // Toả tròn: thân ở nửa trái đi từ phải sang trái, ở nửa trên đi từ dưới lên.
    const big = parseTree(randomTree(3000, 5));
    const radial = computePositions(big, "radial", "time");
    const grid = buildBranchGrid(big, radial);
    const shown = new Uint8Array(big.nodeCount).fill(1);
    let state = 13;
    const random = () => {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return (state >>> 0) / 4294967296;
    };
    const r = 0.004;
    const distanceOf = (i: number, x: number, y: number) => {
      const ax = (grid.x0[i] - x) / r;
      const ay = (grid.y0[i] - y) / r;
      const dx = (grid.x1[i] - x) / r - ax;
      const dy = (grid.y1[i] - y) / r - ay;
      const length = dx * dx + dy * dy;
      const t = length > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / length)) : 0;
      return (ax + t * dx) ** 2 + (ay + t * dy) ** 2;
    };
    const quadrants = new Set<string>();
    for (let n = 0; n < 400; n++) {
      // Điểm gần một thân nhánh ngẫu nhiên, để phép thử chạm tới thân ở mọi hướng.
      const node = 1 + Math.floor(random() * (big.nodeCount - 1));
      const t = random();
      const x = grid.x0[node] + t * (grid.x1[node] - grid.x0[node]) + (random() - 0.5) * r;
      const y = grid.y0[node] + t * (grid.y1[node] - grid.y0[node]) + (random() - 0.5) * r;
      const found = nearestBranch(grid, x, y, r, r, shown);
      let best = -1;
      let bestDistance = 1;
      for (let i = 1; i < big.nodeCount; i++) {
        const distance = distanceOf(i, x, y);
        if (distance <= bestDistance) {
          bestDistance = distance;
          best = i;
        }
      }
      expect(found === -1, `point ${n}`).toBe(best === -1);
      if (best !== -1) {
        expect(distanceOf(found, x, y)).toBeCloseTo(distanceOf(best, x, y), 6);
        quadrants.add(`${grid.x1[best] < grid.x0[best]}-${grid.y1[best] < grid.y0[best]}`);
      }
    }
    expect(quadrants.size).toBe(4);
  });
});

describe("nearestBranch, exploded tree (Phase 49, X2)", () => {
  it("has no connector between a subtree root and its old parent", () => {
    const explosion = explodeTree(tree, Int32Array.from([0, 0, 0, 1, 1, 1, 0, 1]), [1, 0])!;
    const positions = computePositions(tree, "rect", "time", null, null, {
      order: arrangeRows(tree, explosion, null),
      owner: explosion.owner,
    });
    const grid = buildBranchGrid(tree, positions);

    // Gốc ở x = 0, y = 0,75 (cùng hàng với a1); B ở y = 0,375. Cây chưa tách thì đoạn nối của gốc nằm ở đây.
    expect(nearestBranch(grid, 0.005, 0.55, 0.01, 0.01, everything)).toBe(-1);
    // Đoạn nối của B (x = 0,25, từ b1 ở 0,25 tới b3 ở 0,5) vẫn còn.
    expect(nearestBranch(grid, 0.25, 0.45, 0.01, 0.01, everything)).toBe(4);
  });
});
