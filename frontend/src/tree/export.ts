import type { EntropyMode, GeneEntropy } from "./entropy";
import { commonAncestor } from "./clade";
import type { Column } from "./columns";
import { isoDate } from "./dates";
import type { Tree } from "./parse";

/**
 * Dữ liệu tải về của phần đang lọc (`specs/SPEC-viewer-chia-se.md`), theo các hàm của Auspice trong
 * `auspice/src/components/download/helperFunctions.js`: `treeToNewick`, `treeToNexus`, `strainTSV`, `authorTSV`,
 * `acknowledgmentsTSV`. "Phần đang lọc" là các tip mà bộ lọc giữ lại (`tipVisible`).
 */

/** Các trường của `tips.json` mà các bảng cần. */
export interface TipText {
  displayName: string[];
  accession: (string | null)[];
  authors: (string | null)[];
  institution: (string | null)[];
  url: (string | null)[];
}

export interface Table {
  header: string[];
  rows: string[][];
}

const SAFE_NAME = /^[A-Za-z0-9_./|+-]+$/;

/** Tên tip trong Newick: tên có khoảng trắng hay ký tự của cú pháp Newick thì đặt trong nháy đơn. */
export function newickName(name: string): string {
  return SAFE_NAME.test(name) ? name : `'${name.replaceAll("'", "''")}'`;
}

/** Năm (độ dài theo thời gian, ngày): năm chữ số thập phân, khoảng năm phút. */
const years = (value: number) => String(Number(value.toFixed(5)));
/** Độ phân kỳ: sáu chữ số có nghĩa (`div` là float32, in thẳng ra sẽ thấy nhiễu của nó). */
const substitutions = (value: number) => String(Number(value.toPrecision(6)));

/** Các con của mỗi node có tip đang hiện bên dưới, và gốc của phần đang lọc. */
function visibleSubtree(tree: Tree, tipVisible: Uint8Array): { root: number; children: number[][] } | null {
  const root = commonAncestor(tree, tipVisible);
  if (root < 0) return null;
  const below = new Uint8Array(tree.nodeCount);
  for (let k = 0; k < tree.tipCount; k++) if (tipVisible[k]) below[tree.tipNode[k]] = 1;
  // Thứ tự duyệt trước: cha đứng trước con, nên đi ngược là đi từ lá lên.
  for (let i = tree.nodeCount - 1; i > 0; i--) if (below[i]) below[tree.parent[i]] = 1;
  const children: number[][] = Array.from({ length: tree.nodeCount }, () => []);
  for (let i = 1; i < tree.nodeCount; i++) if (below[i]) children[tree.parent[i]].push(i);
  return { root, children };
}

/**
 * Cây con của phần đang lọc dạng Newick, không đệ quy (cây có thể sâu hàng trăm tầng). `annotate` thêm chú thích
 * sau tên của mỗi node (Nexus). `null` khi không tip nào đang hiện.
 */
export function toNewick(
  tree: Tree,
  tipVisible: Uint8Array,
  names: readonly string[],
  measure: "time" | "div",
  annotate: (node: number) => string = () => "",
): string | null {
  const subtree = visibleSubtree(tree, tipVisible);
  if (!subtree) return null;
  const { root, children } = subtree;
  const value = measure === "time" ? tree.numDate : tree.div;
  const format = measure === "time" ? years : substitutions;
  const length = (node: number) => {
    const delta = node === root ? 0 : value[node] - value[tree.parent[node]];
    return Number.isNaN(delta) ? "" : `:${format(delta)}`;
  };

  const text = new Array<string>(tree.nodeCount);
  // Ngăn xếp (node, đã thăm các con chưa): node trong được viết sau khi mọi con đã viết xong.
  const stack: [number, boolean][] = [[root, false]];
  while (stack.length > 0) {
    const [node, expanded] = stack.pop()!;
    const tip = tree.tipOfNode[node];
    if (tip >= 0) {
      text[node] = `${newickName(names[tip])}${annotate(node)}${length(node)}`;
    } else if (!expanded) {
      stack.push([node, true]);
      for (const child of children[node]) stack.push([child, false]);
    } else {
      text[node] = `(${children[node].map((child) => text[child]).join(",")})${annotate(node)}${length(node)}`;
    }
  }
  return `${text[root]};`;
}

/**
 * Giá trị trong chú thích Nexus: bỏ ký tự của cú pháp chú thích và chữ ngoài Latin, như `t()` của Auspice (dải
 * U+0250–U+E007). Khác Auspice (P67): giữ dấu tổ hợp (U+0300–U+036F) và chữ Latin mở rộng bổ sung (U+1E00–U+1EFF),
 * nơi có chữ Việt dựng sẵn, để tên tỉnh không mất chữ. Viết bằng escape: dải cũ của Auspice có ký tự riêng vô hình.
 */
function annotationText(value: string | number): string {
  return String(value)
    .replace(/[[\]{}=,]/g, "")
    .replace(/[\u0250-\u02ff\u0370-\u1dff\u1f00-\ue007]/g, "");
}

/**
 * Nexus của phần đang lọc: cây thời gian, mỗi node mang `[&num_date=…,num_date_CI={…},<cột>=<giá trị>,div=…]`.
 * Node trong không có tên (viewer không giữ tên node trong).
 */
export function toNexus(
  tree: Tree,
  tipVisible: Uint8Array,
  names: readonly string[],
  columns: readonly Column[],
): string | null {
  const annotate = (node: number) => {
    const parts: string[] = [];
    const date = tree.numDate[node];
    if (!Number.isNaN(date)) {
      parts.push(`num_date=${years(date)}`);
      const [lower, upper] = [tree.numDateLower[node], tree.numDateUpper[node]];
      if (!Number.isNaN(lower) && !Number.isNaN(upper)) parts.push(`num_date_CI={${years(lower)},${years(upper)}}`);
    }
    const tip = tree.tipOfNode[node];
    for (const column of columns) {
      const code = column.nodeCodes ? column.nodeCodes[node] : tip >= 0 ? column.tipCodes[tip] : -1;
      if (code >= 0) parts.push(`${annotationText(column.key)}=${annotationText(column.values[code])}`);
    }
    if (!Number.isNaN(tree.div[node])) parts.push(`div=${substitutions(tree.div[node])}`);
    return parts.length > 0 ? `[&${parts.join(",")}]` : "";
  };
  const newick = toNewick(tree, tipVisible, names, "time", annotate);
  return newick === null ? null : ["#nexus", "begin trees;", `  tree one = ${newick}`, "end;"].join("\n");
}

/** Ký tự mà bảng tính coi là mở đầu một công thức, cả dạng full-width (OWASP "CSV injection"). */
const FORMULA_START = /^[=+\-@\uff1d\uff0b\uff0d\uff20]/;
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/**
 * Ô mà bảng tính không chạy như công thức (Phase 59, C5): thêm `'` ở đầu nếu ô (bỏ khoảng trắng đầu) mở đầu bằng
 * `=`, `+`, `-`, `@` hay dạng full-width của chúng, hoặc ô mở đầu bằng tab, CR; trừ khi cả ô là một số. Cùng luật với
 * `app/submissions/export.py` của server.
 */
export function spreadsheetSafe(value: string): string {
  if (value === "" || NUMBER.test(value)) return value;
  return FORMULA_START.test(value.replace(/^ +/, "")) || /^[\t\r]/.test(value) ? `'${value}` : value;
}

function cell(raw: string): string {
  const value = spreadsheetSafe(raw);
  return /[\t\n\r"]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

/**
 * Bảng TSV như `Papa.unparse` với dấu tab: ô có tab, xuống dòng hay nháy kép thì đặt trong nháy kép; ô có thể bị bảng
 * tính chạy như công thức thì bị vô hiệu (`spreadsheetSafe`).
 */
export function tsv(header: readonly string[], rows: readonly (readonly string[])[]): string {
  return [header, ...rows].map((row) => row.map(cell).join("\t")).join("\n") + "\n";
}

function visibleTips(tipVisible: Uint8Array): number[] {
  const tips: number[] = [];
  tipVisible.forEach((visible, tip) => visible && tips.push(tip));
  return tips;
}

/** Ngày của tip như `strainTSV`: ngày trên cây, kèm khoảng tin cậy khi hai đầu khác nhau. */
function tipDate(tree: Tree, node: number): string {
  const date = tree.numDate[node];
  if (Number.isNaN(date)) return "";
  const [lower, upper] = [tree.numDateLower[node], tree.numDateUpper[node]];
  const spread = !Number.isNaN(lower) && !Number.isNaN(upper) && lower !== upper;
  return spread ? `${isoDate(date)} (${isoDate(lower)} - ${isoDate(upper)})` : isoDate(date);
}

/** Metadata của các tip đang hiện, như `strainTSV`: `strain`, `date`, các cột, `author`, `accession`, đường dẫn. */
export function metadataTable(tree: Tree, tips: TipText, columns: readonly Column[], tipVisible: Uint8Array): Table {
  return {
    header: ["strain", "date", ...columns.map((column) => column.key), "author", "accession", "accession__url"],
    rows: visibleTips(tipVisible).map((tip) => [
      tips.displayName[tip],
      tipDate(tree, tree.tipNode[tip]),
      ...columns.map((column) => (column.tipCodes[tip] >= 0 ? column.values[column.tipCodes[tip]] : "")),
      tips.authors[tip] ?? "",
      tips.accession[tip] ?? "",
      tips.url[tip] ?? "",
    ]),
  };
}

/** Các nhóm tác giả của các tip đang hiện, như `authorTSV` (bản ghi GenBank không có tiêu đề hay tạp chí). */
export function authorTable(tips: TipText, tipVisible: Uint8Array): Table {
  const strains = new Map<string, string[]>();
  for (const tip of visibleTips(tipVisible)) {
    const authors = tips.authors[tip];
    if (!authors) continue;
    const list = strains.get(authors) ?? [];
    list.push(tips.displayName[tip]);
    strains.set(authors, list);
  }
  return {
    header: ["Author", "n (strains)", "strains"],
    rows: [...strains].map(([authors, list]) => [authors, String(list.length), list.join(",")]),
  };
}

/** Ghi công của các tip đang hiện, như `acknowledgmentsTSV`. */
export function acknowledgementTable(tips: TipText, tipVisible: Uint8Array): Table {
  return {
    header: ["strain", "genbank_accession", "author", "institution"],
    rows: visibleTips(tipVisible).map((tip) => [
      tips.displayName[tip],
      tips.accession[tip] ?? "",
      tips.authors[tip] ?? "",
      tips.institution[tip] ?? "",
    ]),
  };
}

/**
 * "Genetic diversity data (TSV)" như `entropyTSV` của Auspice (Phase 48): mỗi thanh của panel đa dạng một dòng; cả
 * genome thì `base`, một gen thì `gene`, `position`; rồi `entropy` (ba chữ số thập phân, `toFixed(3)` như Auspice) hay
 * `events`.
 */
export function diversityTable(gene: string, data: GeneEntropy, mode: EntropyMode): Table {
  const value = (index: number) => (mode === "entropy" ? data.entropy[index].toFixed(3) : String(data.events[index]));
  const genome = gene === "nuc";
  return {
    header: genome ? ["base", mode] : ["gene", "position", mode],
    rows: Array.from(data.positions, (position, index) =>
      genome ? [String(position), value(index)] : [gene, String(position), value(index)],
    ),
  };
}
