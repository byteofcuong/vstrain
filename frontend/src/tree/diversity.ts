/**
 * Đa dạng theo vị trí tính lại trên các tip đang hiện (`specs/SPEC-viewer-panel-auspice.md`, E1), như Auspice
 * (`calcEntropyInView` trong `auspice/src/util/entropy.js`): số sự kiện đột biến và entropy Shannon (log tự nhiên).
 *
 * Thuật toán là của `columnar.entropy_table` ở backend, nên khi mọi tip đang hiện, kết quả trùng `entropy.json`: trạng
 * thái của một tip là trạng thái sau đột biến hợp lệ gần nhất trên đường từ gốc; tip không có đột biến nào ở vị trí
 * đó mang trạng thái tổ tiên (trạng thái trước của đột biến hợp lệ đầu tiên theo thứ tự duyệt trước). Số tip mang
 * trạng thái của một node là số tip đang hiện dưới node trừ số tip đang hiện dưới các node con cháu gần nhất có đột
 * biến ở cùng vị trí. Độ phức tạp theo số node cộng số đột biến. Chạy trong worker tải dữ liệu.
 */
import type { GeneEntropy } from "./entropy";
import type { Mutations } from "./mutations";

const MUTATION = /^(.)(\d+)(.)$/;
/** Trạng thái chưa biết: đột biến từ hay tới chúng không được tính (`_UNKNOWN_NUC`, `_UNKNOWN_AA` của backend). */
const UNKNOWN_NUC = "N-";
const UNKNOWN_AA = "X";

interface GeneEvents {
  /** Các vị trí có đột biến hợp lệ, tăng dần. */
  positions: Int32Array;
  /** Đột biến của vị trí thứ i nằm ở `[start[i], start[i + 1])` của ba mảng dưới, theo thứ tự duyệt trước. */
  start: Int32Array;
  nodes: Int32Array;
  before: string[];
  after: string[];
}

export interface PreparedDiversity {
  parent: Int32Array;
  tipNode: Int32Array;
  /** Node cuối cùng của cây con của mỗi node, theo thứ tự duyệt trước. */
  subtreeEnd: Int32Array;
  genes: Map<string, GeneEvents>;
}

/** Gom đột biến hợp lệ theo gen và vị trí, một lần cho mỗi bản publish. */
export function prepareDiversity(mutations: Mutations, parent: Int32Array, tipNode: Int32Array): PreparedDiversity {
  const nodeCount = parent.length;
  const subtreeEnd = Int32Array.from({ length: nodeCount }, (_, node) => node);
  for (let node = nodeCount - 1; node > 0; node--) {
    if (subtreeEnd[node] > subtreeEnd[parent[node]]) subtreeEnd[parent[node]] = subtreeEnd[node];
  }
  const genes = new Map<string, GeneEvents>();
  for (const gene of mutations.genes) {
    const unknown = gene === "nuc" ? UNKNOWN_NUC : UNKNOWN_AA;
    const byPosition = new Map<number, { node: number; before: string; after: string }[]>();
    for (let node = 0; node < nodeCount; node++) {
      for (const mutation of mutations.byNode[node]?.[gene] ?? []) {
        const match = MUTATION.exec(mutation);
        if (!match || unknown.includes(match[1]) || unknown.includes(match[3])) continue;
        const position = Number(match[2]);
        const list = byPosition.get(position) ?? [];
        list.push({ node, before: match[1], after: match[3] });
        byPosition.set(position, list);
      }
    }
    const positions = Int32Array.from([...byPosition.keys()].sort((a, b) => a - b));
    const start = new Int32Array(positions.length + 1);
    const nodes: number[] = [];
    const before: string[] = [];
    const after: string[] = [];
    positions.forEach((position, index) => {
      start[index] = nodes.length;
      for (const event of byPosition.get(position)!) {
        nodes.push(event.node);
        before.push(event.before);
        after.push(event.after);
      }
    });
    start[positions.length] = nodes.length;
    genes.set(gene, { positions, start, nodes: Int32Array.from(nodes), before, after });
  }
  return { parent, tipNode, subtreeEnd, genes };
}

/**
 * Entropy và số sự kiện của `gene` trên các tip có `tipVisible[tip]` khác 0. Chỉ có vị trí còn ít nhất một sự kiện
 * trên nhánh có tip đang hiện; `null` khi cây không có gen đó.
 */
export function computeDiversity(
  prepared: PreparedDiversity,
  gene: string,
  tipVisible: Uint8Array,
): GeneEntropy | null {
  const events = prepared.genes.get(gene);
  if (!events) return null;
  const { parent, tipNode, subtreeEnd } = prepared;
  const below = new Int32Array(parent.length);
  tipNode.forEach((node, tip) => {
    if (tipVisible[tip]) below[node] = 1;
  });
  for (let node = parent.length - 1; node > 0; node--) below[parent[node]] += below[node];
  const total = below[0];

  const positions: number[] = [];
  const entropy: number[] = [];
  const counts: number[] = [];
  for (let index = 0; index < events.positions.length; index++) {
    const from = events.start[index];
    const to = events.start[index + 1];
    let shown = 0;
    for (let event = from; event < to; event++) if (below[events.nodes[event]] > 0) shown++;
    if (shown === 0 || total === 0) continue;

    // Một nhánh có thể mang hai đột biến ở cùng vị trí: trạng thái của nhánh là đột biến sau cùng.
    const stateOf = new Map<number, string>();
    for (let event = from; event < to; event++) stateOf.set(events.nodes[event], events.after[event]);
    const carriers = [...stateOf.keys()].sort((a, b) => a - b);
    const own = new Map(carriers.map((node) => [node, below[node]]));
    let outside = total;
    const open: number[] = [];
    for (const node of carriers) {
      while (open.length > 0 && subtreeEnd[open[open.length - 1]] < node) open.pop();
      if (open.length > 0) own.set(open[open.length - 1], own.get(open[open.length - 1])! - below[node]);
      else outside -= below[node];
      open.push(node);
    }
    const byState = new Map<string, number>();
    for (const node of carriers)
      byState.set(stateOf.get(node)!, (byState.get(stateOf.get(node)!) ?? 0) + own.get(node)!);
    const ancestral = events.before[from];
    byState.set(ancestral, (byState.get(ancestral) ?? 0) + outside);
    let value = 0;
    for (const count of byState.values()) if (count > 0) value -= (count / total) * Math.log(count / total);

    positions.push(events.positions[index]);
    entropy.push(value);
    counts.push(shown);
  }
  return {
    positions: Int32Array.from(positions),
    entropy: Float32Array.from(entropy),
    events: Int32Array.from(counts),
  };
}
