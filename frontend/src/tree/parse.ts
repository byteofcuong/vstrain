/**
 * Cây của một build, dưới dạng typed array.
 *
 * Auspice giữ cây là một đồ thị object trong Redux; mỗi thao tác (lọc, đổi màu) duyệt qua hàng chục nghìn
 * object và tạo object mới. Ở đây cây là vài mảng số song song theo thứ tự duyệt trước (cha luôn đứng trước
 * con), nằm ngoài React: một vòng lặp trên mảng là đủ cho mọi phép tính, và mảng chuyển được giữa Web Worker
 * và main thread mà không sao chép.
 */

/** `tree.json` như backend publish (định dạng 2; hai trường cuối là tuỳ chọn để test viết cây ngắn gọn). */
export interface TreeFile {
  nodeCount: number;
  tipCount: number;
  name: string[];
  parent: number[];
  div: (number | null)[];
  numDate: (number | null)[];
  numDateLower: (number | null)[];
  numDateUpper: (number | null)[];
  tipNode: number[];
  /** Số tip dưới mỗi node; được đối chiếu với cây, không tin nguyên. */
  descendants?: number[];
  branchLabels?: Partial<BranchLabels>;
}

/** Nhãn nhánh theo loại: danh sách cặp `[node, nhãn]` (chỉ node có nhãn). */
export interface BranchLabels {
  clade: [number, string][];
  aa: [number, string][];
}

export interface Tree {
  nodeCount: number;
  tipCount: number;
  /** Mã nội bộ của mẫu ở từng tip (ví dụ "S0000123"). Tên của node trong không được giữ: giao diện không dùng. */
  tipNames: string[];
  /** Chỉ số node cha; gốc là -1. */
  parent: Int32Array;
  /** Độ phân kỳ so với gốc; NaN khi không có. */
  div: Float32Array;
  /** Ngày dạng số thập phân (2019.5); NaN khi không có. */
  numDate: Float64Array;
  numDateLower: Float64Array;
  numDateUpper: Float64Array;
  /** Tip thứ k là node `tipNode[k]`. */
  tipNode: Int32Array;
  /** Node i là tip thứ `tipOfNode[i]`, hoặc -1 nếu là node trong. */
  tipOfNode: Int32Array;
  /** Vị trí dọc của node: tip thứ k ở k; node trong ở giữa con đầu và con cuối. */
  order: Float32Array;
  /** Số tip dưới mỗi node trong toàn cây (tip: 1). */
  descendants: Int32Array;
  branchLabels: BranchLabels;
}

export class TreeFormatError extends Error {}

function fail(message: string): never {
  throw new TreeFormatError(`Invalid tree file: ${message}`);
}

function numbers(values: (number | null)[]): Float64Array {
  const out = new Float64Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    out[i] = typeof value === "number" ? value : NaN;
  }
  return out;
}

/** Vị trí dọc: mỗi tip một hàng theo thứ tự trong cây, node trong nằm giữa các con của nó. */
export function verticalOrder(parent: Int32Array, tipOfNode: Int32Array): Float32Array {
  const count = parent.length;
  const order = new Float32Array(count);
  const low = new Float32Array(count).fill(Infinity);
  const high = new Float32Array(count).fill(-Infinity);
  // Cha đứng trước con, nên duyệt ngược là gặp mọi con trước khi gặp cha.
  for (let i = count - 1; i >= 0; i--) {
    order[i] = tipOfNode[i] >= 0 ? tipOfNode[i] : (low[i] + high[i]) / 2;
    const up = parent[i];
    if (up >= 0) {
      if (order[i] < low[up]) low[up] = order[i];
      if (order[i] > high[up]) high[up] = order[i];
    }
  }
  return order;
}

/** Số tip dưới mỗi node: cha đứng trước con, nên duyệt ngược là cộng xong mọi con trước khi tới cha. */
export function countDescendants(parent: Int32Array, tipOfNode: Int32Array): Int32Array {
  const count = new Int32Array(parent.length);
  for (let i = parent.length - 1; i >= 0; i--) {
    if (tipOfNode[i] >= 0) count[i] = 1;
    if (parent[i] >= 0) count[parent[i]] += count[i];
  }
  return count;
}

function readLabels(list: unknown, nodeCount: number, kind: string): [number, string][] {
  if (list === undefined) return [];
  if (!Array.isArray(list)) fail(`branchLabels.${kind} must be a list`);
  for (const entry of list) {
    if (!Array.isArray(entry) || entry.length !== 2) fail(`branchLabels.${kind} must hold [node, label] pairs`);
    const [node, label] = entry as unknown[];
    if (!Number.isInteger(node) || (node as number) < 0 || (node as number) >= nodeCount) {
      fail(`branchLabels.${kind} names a node outside the tree`);
    }
    if (typeof label !== "string") fail(`branchLabels.${kind} labels must be text`);
  }
  return list as [number, string][];
}

/** Kiểm tra và chuyển `tree.json` thành typed array. Ném `TreeFormatError` khi file không đúng dạng. */
export function parseTree(file: TreeFile): Tree {
  const { nodeCount, tipCount } = file;
  if (!Number.isInteger(nodeCount) || nodeCount < 1) fail("nodeCount must be a positive integer");
  for (const key of ["name", "parent", "div", "numDate", "numDateLower", "numDateUpper"] as const) {
    if (!Array.isArray(file[key]) || file[key].length !== nodeCount) fail(`${key} must have ${nodeCount} entries`);
  }
  if (!Array.isArray(file.tipNode) || file.tipNode.length !== tipCount) fail(`tipNode must have ${tipCount} entries`);

  const parent = Int32Array.from(file.parent);
  if (parent[0] !== -1) fail("the first node must be the root");
  const childCount = new Int32Array(nodeCount);
  for (let i = 1; i < nodeCount; i++) {
    const up = parent[i];
    if (!(up >= 0 && up < i)) fail(`node ${i} must come after its parent`);
    childCount[up]++;
  }

  const tipNode = Int32Array.from(file.tipNode);
  const tipOfNode = new Int32Array(nodeCount).fill(-1);
  for (let k = 0; k < tipCount; k++) {
    const node = tipNode[k];
    if (!(node >= 0 && node < nodeCount) || childCount[node] !== 0) fail(`tip ${k} does not point to a leaf`);
    if (tipOfNode[node] !== -1) fail(`node ${node} is listed as a tip twice`);
    if (k > 0 && node <= tipNode[k - 1]) fail("tips must be listed in tree order");
    tipOfNode[node] = k;
  }
  for (let i = 0; i < nodeCount; i++) {
    if (childCount[i] === 0 && tipOfNode[i] === -1) fail(`leaf ${i} is missing from tipNode`);
  }

  const descendants = countDescendants(parent, tipOfNode);
  if (file.descendants !== undefined) {
    const published = file.descendants;
    if (!Array.isArray(published) || published.length !== nodeCount || published.some((n, i) => n !== descendants[i])) {
      fail("descendants does not match the tree");
    }
  }
  const labels = file.branchLabels ?? {};

  return {
    nodeCount,
    tipCount,
    tipNames: Array.from(tipNode, (node) => file.name[node]),
    parent,
    div: Float32Array.from(numbers(file.div)),
    numDate: numbers(file.numDate),
    numDateLower: numbers(file.numDateLower),
    numDateUpper: numbers(file.numDateUpper),
    tipNode,
    tipOfNode,
    order: verticalOrder(parent, tipOfNode),
    descendants,
    branchLabels: { clade: readLabels(labels.clade, nodeCount, "clade"), aa: readLabels(labels.aa, nodeCount, "aa") },
  };
}
