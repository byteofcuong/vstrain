/**
 * Đặt nhãn trên canvas của cây: nhãn nhánh (Phase 31) và nhãn tip (Phase 73). Nhãn đè lên một nhãn đã giữ thì bỏ; nhãn
 * tip không ra ngoài canvas (`specs/SPEC-viewer-tinh-hinh.md`, mục Phase 73, C4).
 */

/** Hộp chữ của một nhãn, tính bằng pixel của canvas. */
export interface LabelBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Khoảng cách nhỏ nhất giữa hai nhãn, và giữa nhãn với mép canvas. */
export const LABEL_GAP = 2;
/** Chữ của nhãn tip cách tip 8 px (`updateTipLabels` của Auspice). */
const TIP_LABEL_OFFSET = 8;

/**
 * Nhãn nào được vẽ, theo thứ tự đã xếp: nhãn đè lên một nhãn đã giữ thì bỏ. "Hiện mọi nhãn" giữ hết và không so lần
 * nào (C7: trước Phase 61 vòng so O(L²) vẫn chạy rồi bị bỏ qua). `counter` chỉ để test đếm số phép so.
 */
export function keepBranchLabels(
  boxes: readonly LabelBox[],
  showAll: boolean,
  counter?: { comparisons: number },
): boolean[] {
  if (showAll) return boxes.map(() => true);
  const kept: LabelBox[] = [];
  return boxes.map((box) => {
    for (const other of kept) {
      if (counter) counter.comparisons += 1;
      if (
        box.left < other.right + LABEL_GAP &&
        other.left < box.right + LABEL_GAP &&
        box.top < other.bottom + LABEL_GAP &&
        other.top < box.bottom + LABEL_GAP
      )
        return false;
    }
    kept.push(box);
    return true;
  });
}

/**
 * Hộp của từng nhãn tip và nhãn nào được vẽ. Nhãn nằm bên phải tip như Auspice; tràn mép phải thì sang bên trái tip;
 * rộng hơn cả hai bên thì nằm sát mép phải. Nhãn đè lên nhãn đã giữ (theo thứ tự trong cây) thì bỏ.
 */
export function placeTipLabels(
  labels: readonly { px: number; py: number; width: number }[],
  size: number,
  canvasWidth: number,
): { boxes: LabelBox[]; kept: boolean[] } {
  const boxes = labels.map(({ px, py, width }): LabelBox => {
    const limit = canvasWidth - LABEL_GAP;
    let left = px + TIP_LABEL_OFFSET;
    if (left + width > limit) {
      left = px - TIP_LABEL_OFFSET - width;
      if (left < 0) left = Math.max(0, limit - width);
    }
    return { left, top: py - size / 2, right: left + width, bottom: py + size / 2 };
  });
  return { boxes, kept: keepBranchLabels(boxes, false) };
}
