/**
 * Vùng chọn kéo được của dải điều hướng (panel đa dạng, Phase 39), như `d3.brushX` mà panel entropy của Auspice
 * dùng: kéo chỗ trống để chọn vùng mới, kéo một đầu để đổi đầu đó, kéo bên trong để dời cả vùng. Toạ độ là vị trí
 * trên gen (đếm từ 1); kết quả luôn nằm trong `[1, length]` và rộng ít nhất một vị trí.
 */

export type BrushDrag =
  | { kind: "new"; anchor: number }
  | { kind: "start"; other: number }
  | { kind: "end"; other: number }
  | { kind: "move"; grab: number; range: [number, number] };

/** Bắt đầu kéo ở `at`; `reach` là khoảng (theo vị trí) mà một lần bấm gần đầu vùng được coi là bấm vào đầu đó. */
export function brushStart(range: [number, number] | null, at: number, reach: number): BrushDrag {
  if (range) {
    const [from, to] = range;
    if (Math.abs(at - from) <= reach) return { kind: "start", other: to };
    if (Math.abs(at - to) <= reach) return { kind: "end", other: from };
    if (at > from && at < to) return { kind: "move", grab: at, range };
  }
  return { kind: "new", anchor: at };
}

/** Vùng chọn khi con trỏ ở `at` trong lúc kéo. */
export function brushMove(drag: BrushDrag, at: number, length: number): [number, number] {
  const clamp = (value: number) => Math.min(length, Math.max(1, Math.round(value)));
  const span = (a: number, b: number): [number, number] => {
    const low = clamp(Math.min(a, b));
    const high = clamp(Math.max(a, b));
    return high > low ? [low, high] : low < length ? [low, low + 1] : [low - 1, low];
  };
  switch (drag.kind) {
    case "new":
      return span(drag.anchor, at);
    case "start":
    case "end":
      return span(drag.other, at);
    case "move": {
      const width = drag.range[1] - drag.range[0];
      const from = Math.min(length - width, Math.max(1, Math.round(drag.range[0] + at - drag.grab)));
      return [from, from + width];
    }
  }
}
