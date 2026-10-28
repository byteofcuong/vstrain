import type { Column } from "./columns";
import type { Mutations } from "./mutations";
import type { Tree } from "./parse";

/**
 * Tô màu theo kiểu gen tại một hay nhiều vị trí của một gen (`specs/SPEC-viewer-du-nhap-dot-bien.md`, D2; nhiều vị
 * trí từ Phase 39), như Auspice: khoá màu `gt-<gen>_<vị trí,…>` (`encodeColorByGenotype` trong
 * `auspice/src/util/getGenotype.js`). Kiểu gen dựng thành một `Column` theo node, nên legend, bộ lọc và URL dùng đúng
 * đường của mọi cột khác.
 */

const KEY = /^gt-(.+)_([0-9]{1,6}(?:,[0-9]{1,6})*)$/;
const MUTATION = /^(.)(\d+)(.)$/;
/** Ghép trạng thái của các vị trí, như `setGenotype.js` của Auspice. */
const JOIN = " / ";

function sorted(positions: readonly number[]): number[] {
  return [...new Set(positions)].sort((a, b) => a - b);
}

/** Khoá màu của kiểu gen; các vị trí được sắp tăng dần và bỏ trùng. */
export function genotypeKey(gene: string, positions: number | readonly number[]): string {
  return `gt-${gene}_${sorted(typeof positions === "number" ? [positions] : positions).join(",")}`;
}

/** Gen và các vị trí (đếm từ 1, tăng dần) của một khoá màu kiểu gen; `null` khi khoá không phải dạng đó. */
export function parseGenotypeKey(key: string): { gene: string; positions: number[] } | null {
  const match = KEY.exec(key);
  if (!match) return null;
  const positions = match[2].split(",").map(Number);
  return positions.every((position) => position > 0) ? { gene: match[1], positions: sorted(positions) } : null;
}

/**
 * Các vị trí gõ ở mục "Kiểu gen…" của ô tô màu (Phase 48): số nguyên dương cách nhau bằng dấu phẩy, như
 * `decodePositions` của Auspice, mỗi số không quá `length` khi biết độ dài của gen. Khác Auspice (bỏ lặng lẽ số sai):
 * có một số sai thì `null`, để ô báo lỗi thay vì tô theo một phần của thứ người dùng gõ.
 */
export function parsePositions(text: string, length: number | null): number[] | null {
  const parts = text.split(",").map((part) => part.trim());
  if (!parts.every((part) => /^[0-9]{1,6}$/.test(part))) return null;
  const positions = parts.map(Number);
  if (!positions.every((position) => position >= 1 && (length === null || position <= length))) return null;
  return sorted(positions);
}

/**
 * Shift + bấm một vị trí (`encodeColorByGenotypeCumulative` của Auspice): đang tô theo kiểu gen của cùng gen thì thêm
 * vị trí, hay bỏ nó nếu đã có (trừ khi nó là vị trí duy nhất); khác gen hay không tô theo kiểu gen thì thay hẳn.
 */
export function toggleGenotypePosition(currentKey: string | null, gene: string, position: number): string {
  const current = currentKey ? parseGenotypeKey(currentKey) : null;
  if (!current || current.gene !== gene) return genotypeKey(gene, position);
  if (current.positions.includes(position)) {
    if (current.positions.length === 1) return currentKey!;
    return genotypeKey(
      gene,
      current.positions.filter((one) => one !== position),
    );
  }
  return genotypeKey(gene, [...current.positions, position]);
}

/**
 * Cột kiểu gen tại các vị trí `positions` của `gene`: trạng thái của mỗi node ở mỗi vị trí là trạng thái sau đột biến
 * cuối cùng ở vị trí đó trên đường từ gốc, gốc lấy từ chuỗi gốc; nhiều vị trí thì ghép bằng " / ". Giá trị là các
 * kiểu gen, nhiều tip nhất trước. `null` khi cây không có gen đó hoặc có vị trí nằm ngoài gen.
 */
export function genotypeColumn(
  tree: Tree,
  mutations: Mutations,
  gene: string,
  positions: number | readonly number[],
): Column | null {
  const wanted = sorted(typeof positions === "number" ? [positions] : positions);
  const root = mutations.rootSequence[gene];
  if (!mutations.genes.includes(gene) || root === undefined || wanted.length === 0) return null;
  if (wanted.some((position) => position < 1 || position > root.length)) return null;
  const slot = new Map(wanted.map((position, index) => [position, index]));

  const states: string[][] = new Array(tree.nodeCount);
  for (let node = 0; node < tree.nodeCount; node++) {
    // Cây theo thứ tự duyệt trước: cha đã có trạng thái trước con.
    const state =
      node === 0 || tree.parent[node] < 0
        ? wanted.map((position) => root[position - 1])
        : [...states[tree.parent[node]]];
    for (const mutation of mutations.byNode[node]?.[gene] ?? []) {
      const match = MUTATION.exec(mutation);
      const index = match ? slot.get(Number(match[2])) : undefined;
      if (match && index !== undefined) state[index] = match[3];
    }
    states[node] = state;
  }
  const joined = states.map((state) => state.join(JOIN));

  const tipCount = new Map<string, number>();
  for (let tip = 0; tip < tree.tipCount; tip++) {
    const state = joined[tree.tipNode[tip]];
    tipCount.set(state, (tipCount.get(state) ?? 0) + 1);
  }
  const values = [...new Set(joined)].sort(
    (a, b) => (tipCount.get(b) ?? 0) - (tipCount.get(a) ?? 0) || (a < b ? -1 : a > b ? 1 : 0),
  );
  const code = new Map(values.map((value, index) => [value, index]));
  const nodeCodes = Int32Array.from(joined, (state) => code.get(state)!);
  const tipCodes = Int32Array.from(tree.tipNode, (node) => nodeCodes[node]);
  const counts = new Int32Array(values.length);
  for (const value of tipCodes) counts[value]++;
  return {
    key: genotypeKey(gene, wanted),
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
