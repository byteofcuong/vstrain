import { describe, expect, it } from "vitest";

import { keepBranchLabels, type LabelBox } from "./labels";

const box = (left: number, top: number): LabelBox => ({ left, top, right: left + 40, bottom: top + 14 });

describe("keepBranchLabels (Phase 61, C7, V6)", () => {
  // Hai nhãn đầu chồng nhau; nhãn thứ ba nằm riêng.
  const boxes = [box(100, 100), box(110, 105), box(400, 300)];

  it("bỏ nhãn đè lên nhãn đã giữ, giữ thứ tự đã xếp", () => {
    const counter = { comparisons: 0 };
    expect(keepBranchLabels(boxes, false, counter)).toEqual([true, false, true]);
    expect(counter.comparisons).toBeGreaterThan(0);
  });

  it('"Hiện mọi nhãn" giữ hết và không so chồng lần nào', () => {
    const counter = { comparisons: 0 };
    expect(keepBranchLabels(boxes, true, counter)).toEqual([true, true, true]);
    expect(counter.comparisons).toBe(0);
  });

  it("nghìn nhãn chồng nhau khi hiện mọi nhãn: vẫn không so lần nào", () => {
    const many = Array.from({ length: 1000 }, (_, k) => box(k % 7, k % 11));
    const counter = { comparisons: 0 };
    expect(keepBranchLabels(many, true, counter).every(Boolean)).toBe(true);
    expect(counter.comparisons).toBe(0);
  });
});
