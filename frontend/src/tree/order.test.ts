import { describe, expect, it } from "vitest";

import { orderByKey } from "./draw";

/** Thứ tự mà `prepareGroups` dùng trước Phase 33: `sort` theo khoá, cùng khoá thì theo chỉ số node. */
function reference(keys: Int32Array): number[] {
  return Array.from({ length: keys.length }, (_, i) => i).sort((a, b) => keys[a] - keys[b] || a - b);
}

/** Khoá giả ngẫu nhiên trong [0, keyCount), lặp lại được theo `seed`. */
function randomKeys(count: number, keyCount: number, seed: number): Int32Array {
  let state = seed >>> 0;
  return Int32Array.from({ length: count }, () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state % keyCount;
  });
}

describe("orderByKey", () => {
  // Khoá của bộ vẽ là mã màu × 41 mức độ dày: vài màu đến vài trăm màu.
  it.each([
    [1, 1, 1],
    [50, 1, 2],
    [2000, 41, 3],
    [5000, 41 * 12, 4],
    [70_000, 41 * 300, 5],
    [300, 10_000, 6],
  ])("orders %i nodes over %i keys like the comparison sort it replaces (seed %i)", (count, keyCount, seed) => {
    const keys = randomKeys(count, keyCount, seed);

    expect(Array.from(orderByKey(keys, keyCount))).toEqual(reference(keys));
  });

  it("keeps node order within a key", () => {
    const keys = Int32Array.of(2, 0, 2, 1, 0, 2);

    expect(Array.from(orderByKey(keys, 3))).toEqual([1, 4, 3, 0, 2, 5]);
  });

  it("returns an empty order when there are no nodes", () => {
    expect(orderByKey(new Int32Array(0), 41)).toHaveLength(0);
  });
});
