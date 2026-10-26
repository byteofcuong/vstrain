import type { Column } from "./columns";
import type { Mutations } from "./mutations";
import type { Tree } from "./parse";

/**
 * Tô màu theo kiểu gen tại một vị trí (`specs/SPEC-viewer-du-nhap-dot-bien.md`, D2), như Auspice: khoá màu
 * `gt-<gen>_<vị trí>` (`encodeColorByGenotype` trong `auspice/src/util/getGenotype.js`), chỉ một vị trí. Kiểu gen
 * dựng thành một `Column` theo node, nên legend, bộ lọc và URL dùng đúng đường của mọi cột khác.
 */

const KEY = /^gt-(.+)_([0-9]{1,6})$/;
const MUTATION = /^(.)(\d+)(.)$/;

export function genotypeKey(gene: string, position: number): string {
  return `gt-${gene}_${position}`;
}

/** Gen và vị trí (đếm từ 1) của một khoá màu kiểu gen; `null` khi khoá không phải dạng đó. */
export function parseGenotypeKey(key: string): { gene: string; position: number } | null {
  const match = KEY.exec(key);
  if (!match) return null;
  const position = Number(match[2]);
  return position > 0 ? { gene: match[1], position } : null;
}

/**
 * Cột kiểu gen tại `position` của `gene`: trạng thái của mỗi node là trạng thái sau đột biến cuối cùng ở vị trí đó
 * trên đường từ gốc, gốc lấy từ chuỗi gốc. Giá trị là các allele, nhiều tip nhất trước. `null` khi cây không có gen
 * đó hoặc vị trí nằm ngoài gen.
 */
export function genotypeColumn(tree: Tree, mutations: Mutations, gene: string, position: number): Column | null {
  const root = mutations.rootSequence[gene];
  if (!mutations.genes.includes(gene) || root === undefined || position < 1 || position > root.length) return null;

  const states: string[] = new Array(tree.nodeCount);
  for (let node = 0; node < tree.nodeCount; node++) {
    // Cây theo thứ tự duyệt trước: cha đã có trạng thái trước con.
    let state = node === 0 || tree.parent[node] < 0 ? root[position - 1] : states[tree.parent[node]];
    for (const mutation of mutations.byNode[node]?.[gene] ?? []) {
      const match = MUTATION.exec(mutation);
      if (match && Number(match[2]) === position) state = match[3];
    }
    states[node] = state;
  }

  const tipCount = new Map<string, number>();
  for (let tip = 0; tip < tree.tipCount; tip++) {
    const state = states[tree.tipNode[tip]];
    tipCount.set(state, (tipCount.get(state) ?? 0) + 1);
  }
  const values = [...new Set(states)].sort(
    (a, b) => (tipCount.get(b) ?? 0) - (tipCount.get(a) ?? 0) || (a < b ? -1 : a > b ? 1 : 0),
  );
  const code = new Map(values.map((value, index) => [value, index]));
  const nodeCodes = Int32Array.from(states, (state) => code.get(state)!);
  const tipCodes = Int32Array.from(tree.tipNode, (node) => nodeCodes[node]);
  const counts = new Int32Array(values.length);
  for (const value of tipCodes) counts[value]++;
  return {
    key: genotypeKey(gene, position),
    type: "categorical",
    colors: null,
    values,
    labels: values,
    tipCodes,
    nodeCodes,
    counts,
    missing: 0,
    confidence: null,
    entropy: null,
    alternatives: null,
  };
}
