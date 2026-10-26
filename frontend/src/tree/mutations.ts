/**
 * Đột biến trên cây (`mutations.json` của bản publish), phân loại như Auspice.
 *
 * Auspice phân loại đột biến của một nhánh trong `categoriseMutations` và thay đổi từ gốc tới một tip trong
 * `categoriseSeqChanges` (`auspice/src/util/treeMiscHelpers.js`); hai hàm dưới đây theo đúng các quy tắc đó, chỉ
 * khác ở chỗ đi từ node lên gốc bằng mảng `parent` thay vì đệ quy trên object.
 */

/** `mutations.json`: đột biến của từng node có đột biến, theo gen, nguyên chuỗi của workflow (ví dụ "A123G"). */
export interface MutationFile {
  genes: string[];
  nodes: [number, Record<string, string[]>][];
  rootSequence: Record<string, string>;
}

export interface Mutations {
  genes: string[];
  /** Đột biến của node i theo gen; `undefined` khi node không có đột biến. */
  byNode: (Record<string, string[]> | undefined)[];
  /** Số lần mỗi đột biến (`gen:A123G`) xuất hiện trên cây, để nhận ra homoplasy. */
  observed: Map<string, number>;
  rootSequence: Record<string, string>;
}

/** Đột biến của một nhánh. Năm loại đầu loại trừ nhau; `reversionsToRoot` chồng lên chúng. `ns` chỉ có ở nt. */
export interface BranchCategories {
  unique: string[];
  homoplasies: string[];
  gaps: string[];
  ns: string[];
  undeletions: string[];
  reversionsToRoot: string[];
}

/** Thay đổi từ gốc tới một node, mỗi vị trí một mục `trước<vị trí>sau`. */
export interface ChangeCategories {
  changes: string[];
  gaps: string[];
  ns: string[];
  reversionsToRoot: string[];
}

export class MutationFormatError extends Error {}

const MUTATION = /^(.)(\d+)(.)$/;

function fail(message: string): never {
  throw new MutationFormatError(`Invalid mutation file: ${message}`);
}

export function parseMutations(file: MutationFile, nodeCount: number): Mutations {
  if (!Array.isArray(file?.genes) || !Array.isArray(file.nodes)) fail("genes and nodes must be lists");
  const genes = new Set(file.genes);
  const byNode: (Record<string, string[]> | undefined)[] = new Array(nodeCount);
  const observed = new Map<string, number>();
  for (const entry of file.nodes) {
    if (!Array.isArray(entry) || entry.length !== 2) fail("each node entry must be a [node, mutations] pair");
    const [node, mutations] = entry;
    if (!Number.isInteger(node) || node < 0 || node >= nodeCount) fail(`node ${String(node)} is not in the tree`);
    if (typeof mutations !== "object" || mutations === null) fail(`node ${node} has no mutation table`);
    for (const [gene, list] of Object.entries(mutations)) {
      if (!genes.has(gene)) fail(`gene ${gene.slice(0, 40)} is not listed`);
      if (!Array.isArray(list)) fail(`mutations of ${gene.slice(0, 40)} must be a list`);
      for (const mutation of list) {
        if (!MUTATION.test(mutation)) fail(`${String(mutation).slice(0, 40)} is not a mutation`);
        const key = `${gene}:${mutation}`;
        observed.set(key, (observed.get(key) ?? 0) + 1);
      }
    }
    byNode[node] = mutations;
  }
  return { genes: file.genes, byNode, observed, rootSequence: file.rootSequence ?? {} };
}

/**
 * Trạng thái (trước, sau) ở mỗi vị trí đã đổi trên đường từ gốc tới `node`, tính cả `node`: "trước" là trạng thái
 * ở gốc, "sau" là trạng thái ở `node` (như `getSeqChanges` của Auspice).
 */
function seqChanges(
  mutations: Mutations,
  parent: Int32Array,
  node: number,
): Map<string, Map<number, [string, string]>> {
  const changes = new Map<string, Map<number, [string, string]>>();
  for (let at = node; at >= 0; at = parent[at]) {
    const here = mutations.byNode[at];
    if (!here) continue;
    for (const [gene, list] of Object.entries(here)) {
      let positions = changes.get(gene);
      if (!positions) changes.set(gene, (positions = new Map()));
      for (const mutation of list) {
        const [, from, position, to] = MUTATION.exec(mutation)!;
        const seen = positions.get(Number(position));
        // Đi ngược lên gốc: bước gặp sau nằm gần gốc hơn, nên chỉ thay trạng thái "trước".
        if (seen) seen[0] = from;
        else positions.set(Number(position), [from, to]);
      }
    }
  }
  return changes;
}

export function branchMutations(
  mutations: Mutations,
  parent: Int32Array,
  node: number,
): Record<string, BranchCategories> {
  const here = mutations.byNode[node];
  if (!here) return {};
  const toRoot = seqChanges(mutations, parent, node);
  const result: Record<string, BranchCategories> = {};
  for (const [gene, list] of Object.entries(here)) {
    const categories: BranchCategories = {
      unique: [],
      homoplasies: [],
      gaps: [],
      ns: [],
      undeletions: [],
      reversionsToRoot: [],
    };
    const nucleotide = gene === "nuc";
    for (const mutation of list) {
      const [, from, position, to] = MUTATION.exec(mutation)!;
      if (from === "-") categories.undeletions.push(mutation);
      else if (to === "-") categories.gaps.push(mutation);
      else if (nucleotide && to === "N") categories.ns.push(mutation);
      else if ((mutations.observed.get(`${gene}:${mutation}`) ?? 0) > 1) categories.homoplasies.push(mutation);
      else categories.unique.push(mutation);
      const path = toRoot.get(gene)?.get(Number(position));
      if (from !== "-" && to !== "-" && to !== "N" && path && path[0] === path[1]) {
        categories.reversionsToRoot.push(mutation);
      }
    }
    result[gene] = categories;
  }
  return result;
}

export function changesFromRoot(
  mutations: Mutations,
  parent: Int32Array,
  node: number,
): Record<string, ChangeCategories> {
  const result: Record<string, ChangeCategories> = {};
  for (const [gene, positions] of seqChanges(mutations, parent, node)) {
    const categories: ChangeCategories = { changes: [], gaps: [], ns: [], reversionsToRoot: [] };
    const nucleotide = gene === "nuc";
    for (const position of [...positions.keys()].sort((a, b) => a - b)) {
      const [from, to] = positions.get(position)!;
      const change = `${from}${position}${to}`;
      if (to === "-") categories.gaps.push(change);
      else if (nucleotide && to === "N") categories.ns.push(change);
      else if (from === to) categories.reversionsToRoot.push(change);
      else categories.changes.push(change);
    }
    result[gene] = categories;
  }
  return result;
}

/** Một danh sách đã cắt: phần hiện ra và số còn lại. */
export interface Shown {
  shown: string[];
  more: number;
}

/** Gap, N, undeletion: số vùng liền nhau và số base (`parseIntervalsOfNsOrGaps` của Auspice). */
export interface Regions {
  regions: number;
  bases: number;
}

export interface BranchSummary {
  unique: Shown;
  homoplasies: Shown;
  reversions: number;
  gaps: Regions;
  ns: Regions;
  undeletions: Regions;
  aa: ({ gene: string } & Shown)[];
  /** Có hơn `SHOWN_GENES` gen mang đột biến aa: danh sách bị cắt ("protein mutations truncated"). */
  aaTruncated: boolean;
}

/** Như `BranchMutations` của Auspice: 5 đột biến nt mỗi loại, 7 gen, 3 đột biến aa mỗi gen. */
const SHOWN_NT = 5;
const SHOWN_GENES = 7;
const SHOWN_AA = 3;

function cut(list: string[], limit: number): Shown {
  return { shown: list.slice(0, limit), more: Math.max(0, list.length - limit) };
}

function regions(list: string[]): Regions {
  const positions = list.map((mutation) => Number(MUTATION.exec(mutation)![2])).sort((a, b) => a - b);
  let count = 0;
  for (let k = 0; k < positions.length; k++) if (k === 0 || positions[k] !== positions[k - 1] + 1) count++;
  return { regions: count, bases: positions.length };
}

/** Tóm tắt đột biến của một nhánh để hiện trong tooltip; gen theo thứ tự `genes` của file. */
export function summarizeBranch(categorised: Record<string, BranchCategories>, genes: string[]): BranchSummary {
  const nuc = categorised.nuc;
  const aa: ({ gene: string } & Shown)[] = [];
  let aaTruncated = false;
  for (const gene of genes) {
    if (gene === "nuc" || !categorised[gene]) continue;
    const { unique, homoplasies, gaps, undeletions } = categorised[gene];
    const list = [...unique, ...homoplasies, ...gaps, ...undeletions].filter((mutation) => !mutation.endsWith("X"));
    if (list.length === 0) continue;
    if (aa.length >= SHOWN_GENES) aaTruncated = true;
    else aa.push({ gene, ...cut(sortByPosition(list), SHOWN_AA) });
  }
  return {
    unique: cut(nuc?.unique ?? [], SHOWN_NT),
    homoplasies: cut(nuc?.homoplasies ?? [], SHOWN_NT),
    reversions: nuc?.reversionsToRoot.length ?? 0,
    gaps: regions(nuc?.gaps ?? []),
    ns: regions(nuc?.ns ?? []),
    undeletions: regions(nuc?.undeletions ?? []),
    aa,
    aaTruncated,
  };
}

function sortByPosition(list: string[]): string[] {
  return [...list].sort((a, b) => Number(MUTATION.exec(a)![2]) - Number(MUTATION.exec(b)![2]));
}

/** Số thay đổi so với gốc của một tip, riêng nt và aa (`TipMutations` của Auspice). */
export function summarizeChanges(changes: Record<string, ChangeCategories>): {
  nt: { changes: number; reversions: number; gaps: number; ns: number };
  aa: { changes: number; reversions: number; gaps: number };
} {
  const nt = { changes: 0, reversions: 0, gaps: 0, ns: 0 };
  const aa = { changes: 0, reversions: 0, gaps: 0 };
  for (const [gene, categories] of Object.entries(changes)) {
    const target = gene === "nuc" ? nt : aa;
    target.changes += categories.changes.length;
    target.reversions += categories.reversionsToRoot.length;
    target.gaps += categories.gaps.length;
    if (gene === "nuc") nt.ns += categories.ns.length;
  }
  return { nt, aa };
}
