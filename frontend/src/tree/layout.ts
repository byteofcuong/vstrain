import type { Tree } from "./parse";

export type Layout = "rect" | "radial" | "clock";
export type Axis = "time" | "div";

/**
 * Vị trí của mọi node trong "hệ toạ độ cây": hình vuông [0, 1] × [0, 1], không phụ thuộc kích thước màn hình.
 * Phóng to, thu nhỏ và kéo chỉ đổi phép biến đổi sang pixel (`View`), không tính lại mảng này.
 */
export interface Positions {
  layout: Layout;
  axis: Axis;
  x: Float32Array;
  y: Float32Array;
  /** Vị trí của node dọc theo trục (0 ở giá trị nhỏ nhất, 1 ở giá trị lớn nhất). */
  along: Float32Array;
  /** Góc của node (radian) trong bố cục toả tròn; `null` với bố cục chữ nhật. */
  angle: Float32Array | null;
  /** Khoảng giá trị của trục: năm thập phân với trục thời gian, số thay thế mỗi vị trí với trục phân kỳ. */
  min: number;
  max: number;
  /** Khoảng độ phân kỳ của trục dọc ở bố cục clock; ở hai bố cục kia bằng `min`, `max`. */
  yMin: number;
  yMax: number;
  /** Cây đã tách (`tree/arrange.ts`): gốc của cây con chứa từng node; `null` khi cây không bị tách. */
  owner: Int32Array | null;
}

/** Thứ tự dọc thay cho `tree.order` (Focus on selected, Explode tree by; Phase 49). */
export interface Arrangement {
  order: Float32Array;
  owner: Int32Array | null;
}

const FULL_TURN = 2 * Math.PI;

export function axisValues(tree: Tree, axis: Axis): Float64Array | Float32Array {
  return axis === "time" ? tree.numDate : tree.div;
}

/** Khoảng giá trị của một mảng (bỏ NaN), nới để chứa `extent`; [0, 1] khi không có giá trị nào. */
function valueRange(
  values: ArrayLike<number>,
  count: number,
  extent: readonly [number, number] | null,
): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < count; i++) {
    const value = values[i];
    if (value < min) min = value;
    if (value > max) max = value;
  }
  if (extent !== null) {
    min = Math.min(min, extent[0]);
    max = Math.max(max, extent[1]);
  }
  return min <= max ? [min, max] : [0, 1];
}

/**
 * `extent` nới khoảng giá trị của trục để chứa cả những điểm nằm ngoài cây (tip tạm): một mẫu vừa nộp thường mới
 * hơn mọi tip của build, và phải có chỗ trên trục thay vì rơi ra ngoài mép. `yExtent` làm việc đó cho trục độ phân
 * kỳ của bố cục clock.
 *
 * Bố cục clock (như Auspice) luôn đặt ngày theo trục ngang, bỏ qua `axis`, và độ phân kỳ theo trục dọc, cao ở trên.
 */
export function computePositions(
  tree: Tree,
  layout: Layout,
  chosenAxis: Axis,
  extent: readonly [number, number] | null = null,
  yExtent: readonly [number, number] | null = null,
  arrangement: Arrangement | null = null,
): Positions {
  const { nodeCount, tipCount, parent } = tree;
  const order = arrangement?.order ?? tree.order;
  const owner = arrangement?.owner ?? null;
  // Hàng đầu và hàng cuối; thứ tự thường là 0 tới tipCount − 1.
  const [first, last] = arrangement ? valueRange(order, nodeCount, null) : [0, tipCount - 1];
  const rowSpan = last - first;
  const axis = layout === "clock" ? "time" : chosenAxis;
  const values = axisValues(tree, axis);
  const [min, max] = valueRange(values, nodeCount, extent);
  const span = max - min || 1;

  const along = new Float32Array(nodeCount);
  for (let i = 0; i < nodeCount; i++) {
    const value = values[i];
    // Node không có giá trị đứng cùng chỗ với cha của nó (cha luôn được tính trước).
    along[i] = Number.isNaN(value) ? (parent[i] >= 0 ? along[parent[i]] : 0) : (value - min) / span;
  }

  const x = new Float32Array(nodeCount);
  const y = new Float32Array(nodeCount);
  if (layout === "rect") {
    for (let i = 0; i < nodeCount; i++) {
      x[i] = along[i];
      y[i] = rowSpan > 0 ? (order[i] - first) / rowSpan : 0.5;
    }
    return { layout, axis, x, y, along, angle: null, min, max, yMin: min, yMax: max, owner };
  }

  if (layout === "clock") {
    const [yMin, yMax] = valueRange(tree.div, nodeCount, yExtent);
    const ySpan = yMax - yMin || 1;
    for (let i = 0; i < nodeCount; i++) {
      x[i] = along[i];
      const div = tree.div[i];
      y[i] = Number.isNaN(div) ? (parent[i] >= 0 ? y[parent[i]] : 1) : 1 - (div - yMin) / ySpan;
    }
    return { layout, axis, x, y, along, angle: null, min, max, yMin, yMax, owner };
  }

  const angle = new Float32Array(nodeCount);
  // Cả vòng là các hàng cộng một bước trung bình, để tip cuối không trùng tip đầu: thứ tự thường cho `order / tipCount`.
  const turn = tipCount > 1 && rowSpan > 0 ? rowSpan + rowSpan / (tipCount - 1) : Math.max(1, tipCount);
  for (let i = 0; i < nodeCount; i++) {
    const theta = ((order[i] - first) / turn) * FULL_TURN;
    angle[i] = theta;
    x[i] = 0.5 + 0.5 * along[i] * Math.cos(theta);
    y[i] = 0.5 + 0.5 * along[i] * Math.sin(theta);
  }
  return { layout, axis, x, y, along, angle, min, max, yMin: min, yMax: max, owner };
}
