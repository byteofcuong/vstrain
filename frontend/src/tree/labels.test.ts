import { describe, expect, it } from "vitest";

import { placeTipLabels } from "./labels";

/** Nhãn tip (Phase 73, review lần ba #12): không đè nhau, không tràn khỏi canvas. */
describe("placeTipLabels", () => {
  const label = (px: number, py: number, width = 40) => ({ px, py, width });

  it("nhãn đặt bên phải tip, cách 8 px, giữa theo chiều dọc", () => {
    const [box] = placeTipLabels([label(100, 50)], 12, 400).boxes;
    expect(box).toEqual({ left: 108, top: 44, right: 148, bottom: 56 });
  });

  it("nhãn tràn mép phải thì sang bên trái tip, vẫn cách 8 px", () => {
    const { boxes, kept } = placeTipLabels([label(380, 50)], 12, 400);
    expect(boxes[0]).toEqual({ left: 332, top: 44, right: 372, bottom: 56 });
    expect(kept).toEqual([true]);
  });

  it("nhãn rộng hơn cả hai bên thì nằm sát mép phải, không ra ngoài canvas", () => {
    const [box] = placeTipLabels([label(30, 50, 380)], 12, 400).boxes;
    expect(box.right).toBeLessThanOrEqual(400);
    expect(box.left).toBeGreaterThanOrEqual(0);
  });

  it("nhãn đè lên nhãn đã giữ thì bỏ, theo thứ tự trong cây; nhãn cách đủ xa thì giữ", () => {
    const { kept } = placeTipLabels([label(100, 50), label(100, 55), label(100, 70)], 12, 400);
    expect(kept).toEqual([true, false, true]);
  });

  it("mọi nhãn được giữ nằm trọn trong bề ngang của canvas", () => {
    const entries = Array.from({ length: 50 }, (_, i) => label((i * 37) % 400, i * 14, 20 + (i % 7) * 15));
    const { boxes, kept } = placeTipLabels(entries, 12, 400);
    boxes.forEach((box, i) => {
      if (!kept[i]) return;
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(400);
    });
  });
});
