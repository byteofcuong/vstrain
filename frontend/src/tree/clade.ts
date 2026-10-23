import type { Positions } from "./layout";
import type { Tree } from "./parse";
import type { Box } from "./view";

/** Node cuối cùng của cây con của mỗi node: cây con của node i là các node i … `end[i]` (thứ tự duyệt trước). */
export function subtreeEnd(parent: Int32Array): Int32Array {
  const end = Int32Array.from(parent, (_, i) => i);
  // Duyệt ngược: mọi con cháu được xét trước tổ tiên của nó.
  for (let i = parent.length - 1; i > 0; i--) {
    if (end[i] > end[parent[i]]) end[parent[i]] = end[i];
  }
  return end;
}

/**
 * Hộp bao (hệ toạ độ cây) để phóng vào clade của `node`. Bố cục chữ nhật: theo chiều dọc phủ các tip của clade,
 * theo chiều ngang từ vị trí của cha (để thấy cả nhánh vừa bấm) tới node xa nhất. Bố cục toả tròn: phủ mọi node
 * của clade cùng cha của nó.
 */
export function cladeBox(tree: Tree, positions: Positions, node: number, end = subtreeEnd(tree.parent)): Box {
  const { x, y } = positions;
  const up = tree.parent[node];
  let x0 = up >= 0 ? x[up] : x[node];
  let x1 = x0;
  let y0 = Infinity;
  let y1 = -Infinity;
  if (positions.angle !== null && up >= 0) {
    y0 = y1 = y[up];
  }
  for (let i = node; i <= end[node]; i++) {
    if (x[i] < x0) x0 = x[i];
    if (x[i] > x1) x1 = x[i];
    if (y[i] < y0) y0 = y[i];
    if (y[i] > y1) y1 = y[i];
  }
  return { x0, x1, y0, y1 };
}

/** Node sâu nhất nằm trên mọi tip đang hiện (tổ tiên chung gần nhất); -1 khi không tip nào hiện. */
export function commonAncestor(tree: Tree, tipVisible: Uint8Array): number {
  const { parent, tipOfNode, nodeCount } = tree;
  const below = new Int32Array(nodeCount);
  for (let i = nodeCount - 1; i >= 0; i--) {
    if (tipOfNode[i] >= 0 && tipVisible[tipOfNode[i]]) below[i] += 1;
    if (parent[i] >= 0) below[parent[i]] += below[i];
  }
  const total = below[0];
  if (total === 0) return -1;
  // Các node chứa đủ mọi tip đang hiện nằm trên một đường từ gốc xuống; node sau cùng theo thứ tự duyệt trước là
  // node sâu nhất.
  let deepest = 0;
  for (let i = 0; i < nodeCount; i++) if (below[i] === total) deepest = i;
  return deepest;
}
