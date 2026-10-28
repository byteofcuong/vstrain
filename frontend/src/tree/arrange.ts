import type { Tree } from "./parse";

/**
 * Thứ tự dọc của cây khi "Focus on selected" hay "Explode tree by" đang bật (Phase 49,
 * `specs/SPEC-viewer-auspice-lon.md`), như `setDisplayOrder` (`phyloTree/helpers.ts`) và `explodeTree`
 * (`actions/tree.ts`) của Auspice. Chỉ số node không đổi: cây đã tách vẫn là cây cũ, cộng một mảng cho biết mỗi
 * node thuộc cây con nào.
 */

/** Cây đã tách theo một cột. */
export interface Explosion {
  /** Gốc của cây con chứa từng node: 0 với cây con của gốc, chính node đó với node bị cắt khỏi cha. */
  owner: Int32Array;
  /** Gốc của các cây con, theo thứ tự hiện từ trên xuống. */
  roots: Int32Array;
}

/**
 * Cắt mọi node có giá trị khác cha (thiếu giá trị cũng là một giá trị, như `getTraitFromNode` trả `undefined`). Cây
 * con xếp theo `legendOrder` (danh sách mã), mã thiếu hay không có trong legend xếp sau; cùng chỗ thì giữ thứ tự
 * trong cây. `null` khi không node nào bị cắt.
 */
export function explodeTree(tree: Tree, nodeCodes: Int32Array, legendOrder: readonly number[]): Explosion | null {
  const { parent, nodeCount } = tree;
  const owner = new Int32Array(nodeCount);
  const cut: number[] = [0];
  for (let i = 1; i < nodeCount; i++) {
    if (nodeCodes[i] !== nodeCodes[parent[i]]) {
      owner[i] = i;
      cut.push(i);
    } else {
      owner[i] = owner[parent[i]];
    }
  }
  if (cut.length === 1) return null;
  const rank = new Map(legendOrder.map((code, index) => [code, index]));
  const rankOf = (node: number) => rank.get(nodeCodes[node]) ?? legendOrder.length;
  // `sort` giữ thứ tự của các phần tử bằng nhau, và `cut` đang theo thứ tự trong cây.
  cut.sort((a, b) => rankOf(a) - rankOf(b));
  return { owner, roots: Int32Array.from(cut) };
}

/**
 * Khoảng cách giữa hai tip liền nhau khi focus (`setDisplayOrder`): tip đang hiện chiếm tỉ lệ `p` của chiều dọc, `p`
 * là 0,8 nhưng không quá `visible / 5` và không dưới `visible / total`. `null` khi không có gì để tập trung vào
 * (không tip nào hiện, hay mọi tip đều hiện).
 */
export function focusSpacing(visible: number, total: number): { focused: number; unfocused: number } | null {
  if (visible <= 0 || visible >= total) return null;
  const share = Math.max(Math.min(0.8, visible / 5), visible / total);
  return { focused: (share * total) / visible, unfocused: ((1 - share) * total) / (total - visible) };
}

/** Khoảng trống giữa hai cây con, tính bằng số hàng (`_getSpaceBetweenSubtrees`). */
function subtreeGap(subtrees: number, tips: number): number {
  if (subtrees === 1 || tips < 10 || subtrees * 2 > tips) return 0;
  return tips / 20;
}

/**
 * Hàng của từng node. Tip xếp theo thứ tự trong cây, từng cây con một; node trong nằm giữa con đầu và con cuối của nó
 * trong cùng cây con (như `verticalOrder`). Node trong mà mọi con đều bị cắt không chiếm hàng: nó đứng ở hàng của tip
 * vừa xếp trước nó (Auspice cho nó số tip 0). `focus` là các tip đang hiện; `null` là không focus.
 */
export function arrangeRows(tree: Tree, explosion: Explosion | null, focus: Uint8Array | null): Float32Array {
  const { parent, tipOfNode, nodeCount, tipCount } = tree;
  const owner = explosion?.owner ?? null;
  const roots = explosion?.roots ?? Int32Array.of(0);

  let visible = tipCount;
  if (focus) {
    visible = 0;
    for (let k = 0; k < tipCount; k++) visible += focus[k];
  }
  const spacing = focus ? focusSpacing(visible, tipCount) : null;

  // Node của từng cây con, theo thứ tự trong cây (đếm rồi xếp, như counting sort).
  const slot = new Int32Array(nodeCount).fill(-1);
  roots.forEach((root, index) => {
    slot[root] = index;
  });
  const start = new Int32Array(roots.length + 1);
  for (let i = 0; i < nodeCount; i++) start[slot[owner ? owner[i] : 0] + 1]++;
  for (let s = 0; s < roots.length; s++) start[s + 1] += start[s];
  const filled = start.slice(0, roots.length);
  const nodes = new Int32Array(nodeCount);
  for (let i = 0; i < nodeCount; i++) nodes[filled[slot[owner ? owner[i] : 0]]++] = i;

  // Node có ít nhất một con trong cùng cây con.
  const inner = new Uint8Array(nodeCount);
  for (let i = 1; i < nodeCount; i++) if (!owner || owner[i] !== i) inner[parent[i]] = 1;

  const hasTip = (from: number, to: number): boolean => {
    for (let k = from; k < to; k++) if (tipOfNode[nodes[k]] >= 0) return true;
    return false;
  };
  let subtrees = 0;
  for (let s = 0; s < roots.length; s++) if (hasTip(start[s], start[s + 1])) subtrees++;
  const gap = subtreeGap(subtrees, focus ? visible : tipCount);

  const order = new Float32Array(nodeCount);
  let row = 0;
  let placed = false;
  let previousVisible = false;
  for (let s = 0; s < roots.length; s++) {
    if (placed && hasTip(start[s], start[s + 1])) row += gap;
    for (let k = start[s]; k < start[s + 1]; k++) {
      const i = nodes[k];
      if (inner[i]) continue;
      const tip = tipOfNode[i];
      if (tip >= 0) {
        const shown = focus ? focus[tip] === 1 : false;
        if (placed) row += spacing ? (shown || previousVisible ? spacing.focused : spacing.unfocused) : 1;
        placed = true;
        previousVisible = shown;
      }
      order[i] = row;
    }
  }

  // Node trong: giữa con đầu và con cuối trong cùng cây con. Duyệt ngược: mọi con được xét trước cha.
  const low = new Float32Array(nodeCount).fill(Infinity);
  const high = new Float32Array(nodeCount).fill(-Infinity);
  for (let i = nodeCount - 1; i >= 0; i--) {
    if (inner[i]) order[i] = (low[i] + high[i]) / 2;
    if (i === 0 || (owner && owner[i] === i)) continue;
    const up = parent[i];
    if (order[i] < low[up]) low[up] = order[i];
    if (order[i] > high[up]) high[up] = order[i];
  }
  return order;
}
