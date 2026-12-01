import type { Column } from "./columns";
import { codeOfValue } from "./continuous";
import { dayRange, decimalYear } from "./dates";
import { MISSING, type Filters } from "./filter";
import type { Axis, Layout, Positions } from "./layout";
import type { Tree } from "./parse";
import type { View } from "./view";

/**
 * Tip tạm: mẫu vừa nộp, được Nextclade gắn vào cây của build hiện hành trong lúc chờ lần build có nó.
 *
 * Tip tạm không nằm trong các mảng của cây. Mỗi tip chỉ biết nó tách ra từ cành nào và ở đoạn nào của cành đó;
 * vị trí để vẽ được tính từ vị trí của các node có sẵn, nên thêm hay bớt tip tạm không tính lại bố cục của cây.
 */

/** Một tip tạm như `GET /api/datasets/<slug>/placements` trả về. */
export interface ProvisionalTip {
  internalId: string;
  displayName: string;
  collectionDate: string | null;
  dateMin: string | null;
  dateMax: string | null;
  unitCode: string | null;
  regionCode: string | null;
  host: string | null;
  /**
   * Giá trị mẫu sẽ mang trong các cột của build khi đã là tip chính thức, theo tên cột của manifest; `null` là thiếu.
   * Cột không có khoá ở đây là cột mà hệ thống không biết giá trị (`app/submissions/attributes.py`).
   */
  attributes: Record<string, string | null>;
  /** Node gần nhất phía trên mẫu mà cây có (chỉ số trong các mảng của cây). */
  parentIndex: number;
  /** Node mà cành dẫn tới nó bị chẻ ra để gắn mẫu; `null` khi mẫu treo thẳng vào `parentIndex`. */
  branchIndex: number | null;
  attachDiv: number;
  div: number;
  privateMutations: number;
  clade: string | null;
  /** QC của Nextclade (`good`, `mediocre`, `bad`); `null` khi gắn trước khi có QC (Phase 55). */
  qcStatus: string | null;
  /** Số thay thế ước lượng từ điểm gắn tới mẫu. */
  branchSubstitutions: number;
  /** "Vị trí không chắc": cành gắn từ ngưỡng của cây, hay QC không tốt (backend tính). */
  uncertain: boolean;
  /** Sai khi mẫu chưa công bố: chỉ người nộp và admin nhận được nó (Phase 38). */
  published: boolean;
}

export interface Provisional {
  tips: ProvisionalTip[];
  /** Node mà tip được vẽ cạnh: node bị chẻ cành nếu có, không thì node phía trên. */
  anchor: Int32Array;
  /** Điểm tip tách khỏi cành dẫn tới `anchor`: 0 ở node cha của `anchor`, 1 ở chính `anchor`. */
  fraction: Float32Array;
  div: Float32Array;
  /** Ngày lấy mẫu do người nộp khai, dạng năm thập phân (giữa khoảng ngày); NaN khi không có. */
  date: Float64Array;
  /** 1 khi mẫu đã công bố, 0 khi chưa. */
  published: Uint8Array;
}

function midDate(tip: ProvisionalTip): number {
  const first = tip.dateMin === null ? null : decimalYear(tip.dateMin);
  const last = tip.dateMax === null ? null : decimalYear(tip.dateMax);
  if (first === null || last === null) return NaN;
  return (first + last) / 2;
}

function isNode(tree: Tree, index: number | null): index is number {
  return typeof index === "number" && Number.isInteger(index) && index >= 0 && index < tree.nodeCount;
}

/** Gắn các tip tạm vào cây. Tip trỏ tới node mà cây không có (API và cây lệch bản) bị bỏ, không vẽ sai chỗ. */
export function attachProvisional(tree: Tree, tips: readonly ProvisionalTip[]): Provisional {
  const kept = tips.filter(
    (tip) =>
      isNode(tree, tip.parentIndex) &&
      // Node bị chẻ cành phải là con trực tiếp của node phía trên; không phải thì hai chỉ số không cùng một cây.
      (tip.branchIndex === null || (isNode(tree, tip.branchIndex) && tree.parent[tip.branchIndex] === tip.parentIndex)),
  );
  const anchor = new Int32Array(kept.length);
  const fraction = new Float32Array(kept.length);
  const div = new Float32Array(kept.length);
  const date = new Float64Array(kept.length);
  const published = new Uint8Array(kept.length);
  kept.forEach((tip, i) => {
    anchor[i] = tip.branchIndex ?? tip.parentIndex;
    // Câu trả lời công khai không có mẫu chưa công bố; thiếu trường (API cũ) là đã công bố.
    published[i] = tip.published === false ? 0 : 1;
    div[i] = tip.div;
    date[i] = midDate(tip);
    if (tip.branchIndex === null) {
      fraction[i] = 1;
      return;
    }
    const from = tree.div[tip.parentIndex];
    const length = tree.div[tip.branchIndex] - from;
    const along = length > 0 ? (tip.attachDiv - from) / length : 1;
    fraction[i] = Number.isFinite(along) ? Math.min(1, Math.max(0, along)) : 1;
  });
  return { tips: kept, anchor, fraction, div, date, published };
}

/** Khoảng giá trị của các tip tạm trên một trục, để trục của cây chừa chỗ cho chúng; `null` khi không có giá trị nào. */
export function provisionalExtent(provisional: Provisional | null, axis: Axis): [number, number] | null {
  if (provisional === null) return null;
  const values = axis === "time" ? provisional.date : provisional.div;
  let min = Infinity;
  let max = -Infinity;
  // Tip không có giá trị trên trục (NaN) không qua được phép so sánh nào, nên tự bị bỏ qua.
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return min <= max ? [min, max] : null;
}

/** Mã của một giá trị không có trong cột của build: không khớp giá trị nào được chọn (kể cả "thiếu"). */
const NO_MATCH = -2;

/** Các bộ lọc theo cột đang có giá trị được chọn. */
const activeFilters = (filters: Filters) => [...filters.values].filter(([, codes]) => codes.length > 0);

/**
 * Các cột đang lọc mà tip tạm không biết giá trị: ở các cột đó tip tạm bị ẩn. Mọi tip tạm có cùng tập cột (API
 * dựng chúng theo cùng một cách), nên xét một cột cho một tip là đủ, nhưng xét hết thì không phụ thuộc điều đó.
 */
export function unknownFilterColumns(provisional: Provisional, filters: Filters): string[] {
  return activeFilters(filters)
    .map(([key]) => key)
    .filter((key) => provisional.tips.some((tip) => !Object.hasOwn(tip.attributes, key)));
}

/**
 * Tip tạm nào qua bộ lọc, theo đúng cách tip của build qua bộ lọc (`tipMask`), để tip tạm lọc như nó sẽ lọc khi đã
 * là tip chính thức:
 * - bộ lọc ngày xét ngày lấy mẫu người nộp khai;
 * - bộ lọc theo một cột mà tip biết giá trị (`attributes`): như ở `tipMask`, `null` là mã "thiếu", giá trị không có
 *   trong cột của build thì không khớp giá trị nào; cột chưa tải thì chưa lọc, như với tip của build;
 * - bộ lọc theo một cột mà tip không biết giá trị: tip không hiện, thay vì hiện một mẫu mà ta không biết có khớp không;
 * - `inArea` (bộ lọc địa bàn, tính từ mã tỉnh, mã vùng của tip): 1 là nằm trong địa bàn đã chọn; `null` khi không lọc.
 */
export function provisionalMask(
  provisional: Provisional,
  filters: Filters,
  columns: ReadonlyMap<string, Column>,
  inArea: Uint8Array | null,
): Uint8Array {
  const mask = new Uint8Array(provisional.tips.length);
  const [from, before] = dayRange(filters.dateFrom, filters.dateTo);
  const dated = filters.dateFrom !== null || filters.dateTo !== null;
  const active = activeFilters(filters).flatMap(([key, codes]) => {
    const column = columns.get(key);
    return column ? [{ key, column, allowed: new Set(codes) }] : [];
  });
  for (let i = 0; i < mask.length; i++) {
    const date = provisional.date[i];
    if (dated && !(date >= from && date < before)) continue;
    if (inArea && !inArea[i]) continue;
    const { attributes } = provisional.tips[i];
    const passes = active.every(({ key, column, allowed }) => {
      if (!Object.hasOwn(attributes, key)) return false;
      const value = attributes[key];
      if (value === null) return allowed.has(MISSING);
      // -1 là không thấy (hay số ngoài mọi dòng của cột số), trùng mã "thiếu": giá trị lạ phải thành mã không khớp gì.
      const code = codeOfValue(column, value);
      return allowed.has(code < 0 ? NO_MATCH : code);
    });
    mask[i] = passes ? 1 : 0;
  }
  return mask;
}

/** Vị trí của từng tip tạm trong hệ toạ độ cây, và điểm nó tách khỏi cành. */
export interface ProvisionalPositions {
  layout: Layout;
  x: Float32Array;
  y: Float32Array;
  fromX: Float32Array;
  fromY: Float32Array;
  /** Như `Provisional.published`: tip chưa công bố được vẽ viền đứt. */
  published: Uint8Array;
}

const FULL_TURN = 2 * Math.PI;

export function placeProvisional(tree: Tree, positions: Positions, provisional: Provisional): ProvisionalPositions {
  const count = provisional.tips.length;
  const x = new Float32Array(count);
  const y = new Float32Array(count);
  const fromX = new Float32Array(count);
  const fromY = new Float32Array(count);
  const span = positions.max - positions.min || 1;
  const values = positions.axis === "time" ? provisional.date : provisional.div;

  // Các tip cùng treo cạnh một node chia nhau khoảng trống giữa hàng của node đó và hàng kế tiếp.
  const sharing = new Map<number, number>();
  for (const node of provisional.anchor) sharing.set(node, (sharing.get(node) ?? 0) + 1);
  const taken = new Map<number, number>();

  for (let i = 0; i < count; i++) {
    const node = provisional.anchor[i];
    const up = tree.parent[node] >= 0 ? tree.parent[node] : node;
    const fraction = provisional.fraction[i];
    const fromAlong = positions.along[up] + (positions.along[node] - positions.along[up]) * fraction;
    const value = values[i];
    // Không có giá trị trên trục này (mẫu không khai ngày): đứng ngay tại điểm tách.
    const along = Number.isNaN(value) ? fromAlong : (value - positions.min) / span;
    const turn = (taken.get(node) ?? 0) + 1;
    taken.set(node, turn);
    const shift = turn / (sharing.get(node)! + 1);

    if (positions.layout === "clock") {
      // Ngày theo trục ngang, độ phân kỳ theo trục dọc (cao ở trên); điểm tách nằm trên đoạn chéo từ cha tới node.
      const ySpan = positions.yMax - positions.yMin || 1;
      fromX[i] = fromAlong;
      fromY[i] = positions.y[up] + (positions.y[node] - positions.y[up]) * fraction;
      x[i] = along;
      y[i] = 1 - (provisional.div[i] - positions.yMin) / ySpan;
    } else if (positions.angle === null) {
      const row = 1 / Math.max(1, tree.tipCount - 1);
      fromX[i] = fromAlong;
      fromY[i] = positions.y[node];
      x[i] = along;
      y[i] = positions.y[node] + shift * row;
    } else {
      const fromAngle = positions.angle[node];
      const angle = fromAngle + (shift * FULL_TURN) / Math.max(1, tree.tipCount);
      fromX[i] = 0.5 + 0.5 * fromAlong * Math.cos(fromAngle);
      fromY[i] = 0.5 + 0.5 * fromAlong * Math.sin(fromAngle);
      x[i] = 0.5 + 0.5 * along * Math.cos(angle);
      y[i] = 0.5 + 0.5 * along * Math.sin(angle);
    }
  }
  return { layout: positions.layout, x, y, fromX, fromY, published: provisional.published };
}

/** Nửa đường chéo (pixel) của hình thoi đánh dấu một tip tạm. Cố định, để tip tạm vẫn thấy được khi cây thu nhỏ. */
export const MARKER = 5;
/** Nét đứt của viền hình thoi khi mẫu chưa công bố. */
export const UNPUBLISHED_DASH = [2, 2];

export interface ProvisionalLayer {
  positions: ProvisionalPositions;
  visible: Uint8Array;
  hover: number;
  selected: number;
}

/** Phần của Canvas 2D mà việc vẽ tip tạm dùng tới. */
export type MarkerSurface = Pick<
  CanvasRenderingContext2D,
  | "beginPath"
  | "moveTo"
  | "lineTo"
  | "closePath"
  | "stroke"
  | "fill"
  | "setLineDash"
  | "fillStyle"
  | "strokeStyle"
  | "lineWidth"
>;

function diamond(ctx: MarkerSurface, px: number, py: number, half: number): void {
  ctx.beginPath();
  ctx.moveTo(px, py - half);
  ctx.lineTo(px + half, py);
  ctx.lineTo(px, py + half);
  ctx.lineTo(px - half, py);
  ctx.closePath();
}

/**
 * Vẽ các tip tạm đè lên cây đã vẽ: một nét đứt từ điểm tách tới tip, và một hình thoi rỗng. Hình dạng (không phải
 * màu) phân biệt tip tạm với tip của build, nên việc tô màu theo thuộc tính không ảnh hưởng tới nó. Mẫu chưa công bố
 * (chỉ người nộp và admin thấy) có viền hình thoi đứt nét.
 * Tip có tâm nằm dưới `bottom` (dải nhãn trục) không được vẽ. Trả về số tip đã vẽ.
 */
export function drawProvisional(
  ctx: MarkerSurface,
  view: View,
  layer: ProvisionalLayer,
  colors: { ink: string; background: string },
  bottom: number,
): number {
  const { positions, visible } = layer;
  const px = (i: number) => view.offsetX + positions.x[i] * view.scaleX;
  const py = (i: number) => view.offsetY + positions.y[i] * view.scaleY;
  const shown: number[] = [];
  for (let i = 0; i < visible.length; i++) if (visible[i] === 1 && py(i) <= bottom) shown.push(i);
  if (shown.length === 0) return 0;

  ctx.strokeStyle = colors.ink;
  ctx.lineWidth = 1.25;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  for (const i of shown) {
    const fx = view.offsetX + positions.fromX[i] * view.scaleX;
    const fy = view.offsetY + positions.fromY[i] * view.scaleY;
    ctx.moveTo(fx, fy);
    // Bố cục chữ nhật: đi dọc xuống hàng của tip rồi đi ngang, như một cành của cây. Toả tròn: một đoạn thẳng.
    if (positions.layout === "rect") ctx.lineTo(fx, py(i));
    ctx.lineTo(px(i), py(i));
  }
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = colors.background;
  ctx.lineWidth = 1.75;
  let dashed = false;
  for (const i of shown) {
    diamond(ctx, px(i), py(i), MARKER);
    ctx.fill();
    // Đổi nét chỉ khi tip này khác tip trước: cây toàn mẫu đã công bố vẽ đúng như trước Phase 38.
    const unpublished = positions.published[i] === 0;
    if (unpublished !== dashed) ctx.setLineDash(unpublished ? UNPUBLISHED_DASH : []);
    dashed = unpublished;
    ctx.stroke();
  }
  if (dashed) ctx.setLineDash([]);
  for (const [index, half, width] of [
    [layer.selected, MARKER + 5, 2.5],
    [layer.hover === layer.selected ? -1 : layer.hover, MARKER + 4, 1.5],
  ]) {
    if (!shown.includes(index)) continue;
    diamond(ctx, px(index), py(index), half);
    ctx.lineWidth = width;
    ctx.stroke();
  }
  return shown.length;
}

/** Tip tạm đang hiện gần điểm (x, y) của canvas nhất, trong vòng `radius` pixel tính từ mép hình thoi; -1 nếu không có. */
export function provisionalAt(layer: ProvisionalLayer, view: View, x: number, y: number, radius: number): number {
  const { positions, visible } = layer;
  let best = -1;
  let bestDistance = radius + MARKER;
  for (let i = 0; i < visible.length; i++) {
    if (visible[i] !== 1) continue;
    const distance = Math.hypot(
      view.offsetX + positions.x[i] * view.scaleX - x,
      view.offsetY + positions.y[i] * view.scaleY - y,
    );
    if (distance <= bestDistance) {
      best = i;
      bestDistance = distance;
    }
  }
  return best;
}
