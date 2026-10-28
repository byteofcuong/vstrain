import type { Positions } from "./layout";
import type { Tree } from "./parse";

/**
 * Lưới đều trên hệ toạ độ cây, mỗi ô giữ danh sách tip nằm trong nó.
 *
 * Tìm tip dưới con trỏ chỉ xem vài ô quanh con trỏ thay vì duyệt cả cây. Lưới nằm trong hệ toạ độ cây nên
 * không phải dựng lại khi phóng to hay kéo; chỉ dựng lại khi đổi bố cục hoặc đổi trục.
 */
export interface TipGrid {
  size: number;
  /** Tip của ô c là `items[start[c] .. start[c + 1])`. */
  start: Int32Array;
  items: Int32Array;
}

function cell(value: number, size: number): number {
  const index = Math.floor(value * size);
  return index < 0 ? 0 : index >= size ? size - 1 : index;
}

export function gridSize(tipCount: number): number {
  // Khoảng một tip mỗi ô nếu tip rải đều; trên thực tế tip dồn về phía ngày gần đây nên ô đông hơn thế.
  return Math.min(512, Math.max(8, Math.ceil(Math.sqrt(tipCount))));
}

export function buildTipGrid(tree: Tree, positions: Positions, size = gridSize(tree.tipCount)): TipGrid {
  const { tipCount, tipNode } = tree;
  const { x, y } = positions;
  const cellOfTip = new Int32Array(tipCount);
  const start = new Int32Array(size * size + 1);
  for (let k = 0; k < tipCount; k++) {
    const node = tipNode[k];
    const index = cell(y[node], size) * size + cell(x[node], size);
    cellOfTip[k] = index;
    start[index + 1]++;
  }
  for (let c = 0; c < size * size; c++) start[c + 1] += start[c];
  const next = start.slice(0, size * size);
  const items = new Int32Array(tipCount);
  for (let k = 0; k < tipCount; k++) items[next[cellOfTip[k]]++] = k;
  return { size, start, items };
}

/**
 * Tip gần điểm (x, y) nhất trong bán kính cho trước, hoặc -1. Bán kính cho riêng từng chiều (đơn vị của hệ
 * toạ độ cây) vì một pixel ứng với hai khoảng khác nhau theo chiều ngang và chiều dọc.
 * `visible` (theo tip) giới hạn việc tìm ở những tip đang hiện.
 */
export function nearestTip(
  grid: TipGrid,
  tree: Tree,
  positions: Positions,
  x: number,
  y: number,
  radiusX: number,
  radiusY: number,
  visible?: Uint8Array,
): number {
  const { size, start, items } = grid;
  const { tipNode } = tree;
  const column0 = cell(x - radiusX, size);
  const column1 = cell(x + radiusX, size);
  const row0 = cell(y - radiusY, size);
  const row1 = cell(y + radiusY, size);
  let best = -1;
  let bestDistance = 1; // khoảng cách đã chia cho bán kính; 1 là mép của vùng tìm
  for (let row = row0; row <= row1; row++) {
    for (let column = column0; column <= column1; column++) {
      const index = row * size + column;
      for (let at = start[index]; at < start[index + 1]; at++) {
        const tip = items[at];
        if (visible && !visible[tip]) continue;
        const node = tipNode[tip];
        const dx = (positions.x[node] - x) / radiusX;
        const dy = (positions.y[node] - y) / radiusY;
        const distance = dx * dx + dy * dy;
        if (distance <= bestDistance) {
          bestDistance = distance;
          best = tip;
        }
      }
    }
  }
  return best;
}

/**
 * Lưới như `TipGrid`, cho nhánh: mỗi đoạn (thân của node `i`, và ở bố cục chữ nhật cả đoạn nối dọc của node trong `p`,
 * ghi ở chỉ số `nodeCount + p`) được ghi vào mọi ô mà hộp bao của nó chạm tới. Đầu mút của từng đoạn được giữ lại để
 * khỏi tính lại khi tìm; chỉ số dưới `nodeCount` là thân nhánh. Ở bố cục toả tròn đoạn nối là cung, không được ghi; ở
 * bố cục clock không có đoạn nối, thân là đoạn chéo từ cha tới node.
 */
export interface BranchGrid {
  size: number;
  start: Int32Array;
  items: Int32Array;
  x0: Float32Array;
  y0: Float32Array;
  x1: Float32Array;
  y1: Float32Array;
}

export function buildBranchGrid(tree: Tree, positions: Positions, size = gridSize(tree.tipCount)): BranchGrid {
  const { nodeCount, parent } = tree;
  const { x, y, along, angle } = positions;
  const segments = 2 * nodeCount;
  const x0 = new Float32Array(segments).fill(NaN);
  const y0 = new Float32Array(segments).fill(NaN);
  const x1 = new Float32Array(segments).fill(NaN);
  const y1 = new Float32Array(segments).fill(NaN);
  for (let i = 1; i < nodeCount; i++) {
    x1[i] = x[i];
    y1[i] = y[i];
    if (positions.layout === "clock") {
      x0[i] = x[parent[i]];
      y0[i] = y[parent[i]];
    } else if (angle === null) {
      x0[i] = x[parent[i]];
      y0[i] = y[i];
      // Gốc của một cây con (cây đã tách) không có đoạn nối về cha cũ.
      if (positions.owner && positions.owner[i] === i) continue;
      // Đoạn nối của cha: một đoạn dọc ở x của cha, phủ mọi con.
      const tee = nodeCount + parent[i];
      x0[tee] = x1[tee] = x[parent[i]];
      y0[tee] = Number.isNaN(y0[tee]) ? y[i] : Math.min(y0[tee], y[i]);
      y1[tee] = Number.isNaN(y1[tee]) ? y[i] : Math.max(y1[tee], y[i]);
    } else {
      // Bố cục toả tròn: thân nằm trên tia của node, bắt đầu ở bán kính của cha.
      const ratio = along[i] > 0 ? along[parent[i]] / along[i] : 0;
      x0[i] = 0.5 + (x[i] - 0.5) * ratio;
      y0[i] = 0.5 + (y[i] - 0.5) * ratio;
    }
  }
  // Hai lượt: đếm số đoạn của mỗi ô, rồi ghi. Đoạn không có (gốc, tip, cung) mang NaN và được bỏ qua.
  const start = new Int32Array(size * size + 1);
  // Đoạn được ghi vào đúng các ô nó đi qua. Đoạn ngang hay dọc (bố cục chữ nhật) chiếm đúng hộp bao của nó. Đoạn chéo
  // (bố cục clock, thân nhánh của bố cục toả tròn) thì đi theo từng cột mà đoạn chạm tới, trong mỗi cột ghi các hàng
  // nằm giữa độ cao của đoạn ở hai mép cột: ghi cả hộp bao thì một nhánh dài của clock chiếm hàng nghìn ô (cây 100
  // nghìn tip: 14,7 triệu mục thay vì 3,2 triệu).
  const visit = (s: number, record: (index: number) => void) => {
    if (Number.isNaN(x0[s])) return;
    const forward = x0[s] <= x1[s];
    const ax = forward ? x0[s] : x1[s];
    const ay = forward ? y0[s] : y1[s];
    const bx = forward ? x1[s] : x0[s];
    const by = forward ? y1[s] : y0[s];
    const column0 = cell(ax, size);
    const column1 = cell(bx, size);
    if (ax === bx || ay === by) {
      const row1 = cell(Math.max(ay, by), size);
      for (let row = cell(Math.min(ay, by), size); row <= row1; row++) {
        for (let column = column0; column <= column1; column++) record(row * size + column);
      }
      return;
    }
    const slope = (by - ay) / (bx - ax);
    for (let column = column0; column <= column1; column++) {
      const fromY = column === column0 ? ay : ay + (column / size - ax) * slope;
      const toY = column === column1 ? by : ay + ((column + 1) / size - ax) * slope;
      const row1 = cell(Math.max(fromY, toY), size);
      for (let row = cell(Math.min(fromY, toY), size); row <= row1; row++) record(row * size + column);
    }
  };
  for (let s = 1; s < segments; s++) visit(s, (index) => start[index + 1]++);
  for (let c = 0; c < size * size; c++) start[c + 1] += start[c];
  const next = start.slice(0, size * size);
  const items = new Int32Array(start[size * size]);
  for (let s = 1; s < segments; s++) visit(s, (index) => (items[next[index]++] = s));
  return { size, start, items, x0, y0, x1, y1 };
}

/**
 * Node có nhánh (thân, hoặc đoạn nối của node trong) gần điểm (x, y) nhất trong bán kính cho trước (từng chiều, đơn vị
 * của hệ toạ độ cây), hoặc -1. Chỉ xét node có `visible[node]` bằng 1 (nhánh mờ không bấm được, như Auspice).
 */
export function nearestBranch(
  grid: BranchGrid,
  x: number,
  y: number,
  radiusX: number,
  radiusY: number,
  visible: Uint8Array,
): number {
  const { size, start, items, x0, y0, x1, y1 } = grid;
  const nodeCount = x0.length / 2;
  const column0 = cell(x - radiusX, size);
  const column1 = cell(x + radiusX, size);
  const row0 = cell(y - radiusY, size);
  const row1 = cell(y + radiusY, size);
  let best = -1;
  let bestDistance = 1; // khoảng cách đã chia cho bán kính; 1 là mép của vùng tìm
  for (let row = row0; row <= row1; row++) {
    for (let column = column0; column <= column1; column++) {
      const index = row * size + column;
      for (let at = start[index]; at < start[index + 1]; at++) {
        const segment = items[at];
        const node = segment < nodeCount ? segment : segment - nodeCount;
        if (!visible[node]) continue;
        // Khoảng cách từ điểm tới đoạn thẳng, trong hệ toạ độ đã chia cho bán kính của từng chiều.
        const ax = (x0[segment] - x) / radiusX;
        const ay = (y0[segment] - y) / radiusY;
        const bx = (x1[segment] - x) / radiusX;
        const by = (y1[segment] - y) / radiusY;
        const dx = bx - ax;
        const dy = by - ay;
        const length = dx * dx + dy * dy;
        const along = length > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / length)) : 0;
        const px = ax + along * dx;
        const py = ay + along * dy;
        const distance = px * px + py * py;
        if (distance <= bestDistance) {
          bestDistance = distance;
          best = node;
        }
      }
    }
  }
  return best;
}
