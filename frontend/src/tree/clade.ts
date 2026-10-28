import type { Axis, Positions } from "./layout";
import type { Mutations } from "./mutations";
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
 * của clade cùng cha của nó. `only` (Focus on selected, Phase 49): chỉ bao các node đang hiện, như `getFocusedNodes`
 * của Auspice. Clade không có node nào hiện thì hộp không dùng được (ở bố cục chữ nhật `y0` là `Infinity`).
 */
export function cladeBox(
  tree: Tree,
  positions: Positions,
  node: number,
  end = subtreeEnd(tree.parent),
  only: Uint8Array | null = null,
): Box {
  const { x, y } = positions;
  const up = tree.parent[node];
  let x0 = up >= 0 ? x[up] : x[node];
  let x1 = x0;
  let y0 = Infinity;
  let y1 = -Infinity;
  // Bố cục toả tròn và clock: cha không nằm cùng hàng với clade, nên hộp phải chứa cả nó để thấy nhánh vào clade.
  if (positions.layout !== "rect" && up >= 0) {
    y0 = y1 = y[up];
  }
  // Cây đã tách: chỉ các node cùng cây con với clade (những cây con khác nằm ở chỗ khác trên trục dọc). Gốc chứa mọi
  // cây con.
  const owner = node > 0 ? positions.owner : null;
  const home = owner ? owner[node] : 0;
  for (let i = node; i <= end[node]; i++) {
    if ((owner && owner[i] !== home) || (only && !only[i])) continue;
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

/** Đột biến nt thật (không phải gap, N hay undeletion) trên nhánh của `node`. */
function hasNucleotideMutation(mutations: Mutations, node: number): boolean {
  return (mutations.byNode[node]?.nuc ?? []).some(
    (mutation) => !mutation.startsWith("-") && !mutation.endsWith("-") && !mutation.endsWith("N"),
  );
}

/**
 * Clade cha để lùi ra khi bấm vào nhánh gốc của khung đang xem, như `getParentBeyondPolytomy` của Auspice: đi lên qua
 * các node gần như trùng chỗ (đa phân, nhánh rất ngắn). Trục phân kỳ, cây có đột biến nt: lên tới nhánh đầu tiên có
 * đột biến nt rồi lấy cha của nó. Còn lại: đi lên cho tới node cách node đang xét hơn 1/50 khoảng ngày (hay độ phân
 * kỳ lớn nhất) của cây.
 */
export function parentBeyondPolytomy(tree: Tree, axis: Axis, node: number, mutations: Mutations | null): number {
  const { parent } = tree;
  if (node <= 0) return 0;
  if (axis === "div" && mutations && [...mutations.observed.keys()].some((key) => key.startsWith("nuc:"))) {
    let current = node;
    while (current > 0) {
      if (hasNucleotideMutation(mutations, current)) return parent[current];
      current = parent[current];
    }
    return 0;
  }
  const values = axis === "time" ? tree.numDate : tree.div;
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    if (Number.isNaN(value)) continue;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  // Auspice: khoảng ngày của cây (`dateRange`), hay từ gốc tới độ phân kỳ lớn nhất.
  const tolerance = (axis === "time" ? max - min : max - values[0]) / 50;
  let potential = parent[node];
  while (values[node] - tolerance < values[potential]) {
    if (potential === 0) break;
    potential = parent[potential];
  }
  return potential;
}
