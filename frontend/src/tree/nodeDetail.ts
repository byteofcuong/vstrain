import type { SampleDetail } from "../api";
import type { TipInfo } from "../data/load";
import type { Column } from "./columns";
import { columnText } from "./continuous";
import { isoDate } from "./dates";
import type { Translate } from "./hoverInfo";
import { branchMutations, changesFromRoot, type Mutations } from "./mutations";
import type { Tree } from "./parse";

/**
 * Nội dung bảng chi tiết khi bấm vào tip, hay shift + bấm vào nhánh, như `NodeClickedPanel` và `MutationTable` của
 * Auspice (`auspice/src/components/tree/infoPanels/click.js`, `MutationTable.js`;
 * `specs/SPEC-viewer-hien-thi-auspice.md`). Hàm thuần: dựng các dòng, việc vẽ ở `NodeDetail`.
 */

/** Một trait của build (cột của manifest); `column` là `null` khi cột chưa tải. */
export interface Trait {
  key: string;
  title: string;
  column: Column | null;
}

export interface DetailContext {
  tree: Tree;
  tips: TipInfo | null;
  traits: Trait[];
  mutations: Mutations | null;
  t: Translate;
}

/** Một dòng `th`/`td`; `href` khi giá trị là liên kết ra ngoài. */
export interface DetailRow {
  name: string;
  value: string;
  href?: string;
}

/** Thuộc tính không liệt kê như trait (`getTraitsToDisplay` của Auspice), và cột chỉ phục vụ việc lọc của webapp. */
const NOT_TRAITS = new Set([
  "author",
  "authors",
  "div",
  "num_date",
  "gisaid_epi_isl",
  "genbank_accession",
  "accession",
  "url",
]);

function tipName(context: DetailContext, tip: number): string {
  return context.tips?.displayName[tip] ?? context.tree.tipNames[tip] ?? "";
}

/** `SampleDate`: ngày lấy mẫu (tip), ngày suy luận (node trong), kèm khoảng tin cậy và ngày đã khai khi suy luận. */
function sampleDate(context: DetailContext, node: number): DetailRow[] {
  const { tree, t } = context;
  const date = tree.numDate[node];
  if (Number.isNaN(date)) return [];
  const tip = tree.tipOfNode[node];
  const lower = tree.numDateLower[node];
  const upper = tree.numDateUpper[node];
  const hasRange = !Number.isNaN(lower) && !Number.isNaN(upper);
  const inferred = tip < 0 || (hasRange && lower !== upper);
  const rows: DetailRow[] = [
    {
      name: t(tip < 0 ? "detailInferredDate" : inferred ? "detailInferredCollectionDate" : "detailCollectionDate"),
      value: isoDate(date),
    },
  ];
  if (inferred && hasRange) rows.push({ name: t("detailDateCi"), value: `(${isoDate(lower)}, ${isoDate(upper)})` });
  const provided = tip >= 0 && inferred ? context.tips?.collectionDate[tip] : null;
  if (provided) rows.push({ name: t("detailProvidedDate"), value: provided });
  return rows;
}

/** `Trait`: giá trị ở node, kèm phần trăm khi được suy luận (trừ tip chắc chắn từ 0,99). */
function traitRows(context: DetailContext, node: number): DetailRow[] {
  const tip = context.tree.tipOfNode[node];
  const rows: DetailRow[] = [];
  for (const { key, title, column } of context.traits) {
    if (!column || NOT_TRAITS.has(key)) continue;
    // Cột số: số thật của node, không phải khoảng của legend (Phase 73).
    const text = columnText(column, node, tip);
    if (text === null) continue;
    let value = text;
    const confidence = column.confidence?.[node] ?? NaN;
    if (!Number.isNaN(confidence) && (tip < 0 || confidence < 0.99)) {
      value = `${value} (${(100 * confidence).toFixed(0)}%)`;
    }
    rows.push({ name: title, value });
  }
  return rows;
}

/**
 * Tiêu đề và bảng thông tin. `isTip`: bấm vào tip (hình tròn), không phải vào nhánh dẫn tới nó; khi đó có thêm tác giả
 * và mã accession.
 */
export function detailRows(
  context: DetailContext,
  node: number,
  isTip: boolean,
): { heading: string; rows: DetailRow[] } {
  const { tree, tips, t } = context;
  const tip = tree.tipOfNode[node];
  const heading = isTip
    ? tipName(context, tip)
    : tip >= 0
      ? t("hoverLeadingTo", { name: tipName(context, tip) })
      : t("detailInternalBranch");
  const rows: DetailRow[] = [];
  if (tip < 0) rows.push({ name: t("detailTerminalTips"), value: t("hoverCount", { count: tree.descendants[node] }) });
  rows.push(...sampleDate(context, node));
  const authors = isTip ? tips?.authors[tip] : null;
  if (authors) rows.push({ name: t("detailAuthors"), value: authors });
  const institution = isTip ? tips?.institution[tip] : null;
  if (institution) rows.push({ name: t("institution"), value: institution });
  rows.push(...traitRows(context, node));
  const accession = isTip ? tips?.accession[tip] : null;
  if (accession) {
    const url = tips?.url[tip];
    // Chỉ liên kết ra GenBank; giá trị khác là dữ liệu nhập vào, không phải thứ để tin.
    rows.push(
      url && url.startsWith("https://www.ncbi.nlm.nih.gov/")
        ? { name: t("detailAccession"), value: accession, href: url }
        : { name: t("detailAccession"), value: accession },
    );
  }
  return { heading, rows };
}

/**
 * Các dòng chỉ webapp có (Auspice không có), lấy từ `GET /api/samples/{id}`. `unitLabel`: tên đơn vị hành chính, chỉ
 * khi build không có cột `unit` (có thì nó đã là một trait).
 */
export function sampleRows(sample: SampleDetail, unitLabel: string | null, t: Translate): DetailRow[] {
  const rows: DetailRow[] = [];
  if (unitLabel) rows.push({ name: t("adminUnit"), value: unitLabel });
  const place = [sample.location, sample.division].filter(Boolean).join(", ");
  if (place) rows.push({ name: t("place"), value: place });
  if (sample.sequenceLength !== null) {
    rows.push({ name: t("sequenceLength"), value: t("nucleotides", { count: sample.sequenceLength }) });
  }
  rows.push({ name: t("source"), value: sample.source }, { name: t("internalId"), value: sample.internalId });
  return rows;
}

/** Một mục của danh sách đột biến: đột biến đơn (bấm được, có gen và vị trí) hay một vùng gap/N. */
export interface MutationItem {
  text: string;
  gene?: string;
  position?: number;
}

export interface MutationLine {
  title: string;
  items: MutationItem[];
}

export interface MutationGene {
  gene: string;
  label: string;
  lines: MutationLine[];
}

export interface MutationTableData {
  heading: string;
  genes: MutationGene[];
  /** Mọi đột biến dạng `gen⇥loại⇥danh sách`, mỗi dòng một loại của một gen (`mutationsToTsv`). */
  tsv: string;
  copyLabel: string;
}

/** Các loại theo thứ tự của `mutCategoryLookup`. */
const CATEGORIES = [
  ["unique", "categoryUnique"],
  ["changes", "categoryChanges"],
  ["homoplasies", "categoryHomoplasies"],
  ["reversionsToRoot", "categoryReversions"],
  ["undeletions", "categoryUndeletions"],
  ["gaps", "categoryGaps"],
  ["ns", "categoryNs"],
] as const;
const AS_INTERVALS = new Set(["gaps", "ns", "undeletions"]);
const MUTATION = /^(.)(\d+)(.)$/;
const positionOf = (mutation: string) => Number(MUTATION.exec(mutation)![2]);
const byPosition = (list: readonly string[]) => [...list].sort((a, b) => positionOf(a) - positionOf(b));

/** Các vùng liền nhau (`parseIntervalsOfNsOrGaps`). */
function intervals(list: readonly string[]): { start: number; end: number; count: number }[] {
  const runs: { start: number; end: number; count: number }[] = [];
  for (const position of byPosition(list).map(positionOf)) {
    const last = runs[runs.length - 1];
    if (last && position === last.end + 1) {
      last.end = position;
      last.count++;
    } else {
      runs.push({ start: position, end: position, count: 1 });
    }
  }
  return runs;
}

/**
 * Bảng đột biến: thay đổi từ gốc tới tip (`isTip`), hay đột biến trên nhánh. `null` khi đột biến chưa tải. Gen theo
 * thứ tự của file đột biến (nt trước).
 */
export function mutationTable(context: DetailContext, node: number, isTip: boolean): MutationTableData | null {
  const { tree, mutations, t } = context;
  if (!mutations) return null;
  const categorised: Record<string, Partial<Record<(typeof CATEGORIES)[number][0], string[]>>> = isTip
    ? changesFromRoot(mutations, tree.parent, node)
    : branchMutations(mutations, tree.parent, node);
  const genes: MutationGene[] = [];
  const tsv: string[] = [];
  const order = [...mutations.genes, ...Object.keys(categorised).filter((gene) => !mutations.genes.includes(gene))];
  for (const gene of order) {
    const categories = categorised[gene];
    if (!categories) continue;
    const nucleotide = gene === "nuc";
    const lines: MutationLine[] = [];
    for (const [key, label] of CATEGORIES) {
      const list = categories[key];
      if (!list || list.length === 0) continue;
      const name = t(label);
      tsv.push(`${gene}\t${key}\t${byPosition(list).join(", ")}`);
      if (AS_INTERVALS.has(key)) {
        const runs = intervals(list);
        lines.push({
          title: t(nucleotide ? "mutationRegionsNt" : "mutationRegionsAa", {
            name,
            regions: runs.length,
            count: list.length,
          }),
          items: runs.map((run) => ({
            text:
              run.count === 1
                ? String(run.start)
                : t(nucleotide ? "intervalNt" : "intervalAa", {
                    start: String(run.start),
                    end: String(run.end),
                    count: run.count,
                  }),
          })),
        });
      } else {
        lines.push({
          title: t("mutationCount", { name, count: list.length }),
          items: byPosition(list).map((mutation) => ({ text: mutation, gene, position: positionOf(mutation) })),
        });
      }
    }
    if (lines.length > 0) genes.push({ gene, label: nucleotide ? "Nt" : gene, lines });
  }
  const heading =
    genes.length === 0
      ? t(isTip ? "detailNoTipChanges" : "detailNoBranchMutations")
      : t(isTip ? "detailTipChanges" : "detailBranchMutations");
  return { heading, genes, tsv: tsv.join("\n"), copyLabel: t(isTip ? "detailCopyChanges" : "detailCopyMutations") };
}
