import type { TipInfo } from "../data/load";
import type { MessageKey } from "../i18n";
import { confidenceList, type Column } from "./columns";
import { isoDate } from "./dates";
import { parseGenotypeKey } from "./genotype";
import { branchMutations, changesFromRoot, summarizeBranch, summarizeChanges, type Mutations } from "./mutations";
import type { Tree } from "./parse";

/**
 * Nội dung của bảng khi rê chuột vào tip hay nhánh, như `HoverInfoPanel` của Auspice
 * (`auspice/src/components/tree/infoPanels/hover.js`; `specs/SPEC-viewer-hien-thi-auspice.md`). Hàm thuần: dựng các
 * dòng, việc vẽ ở `HoverPanel`.
 */

export type Translate = (key: MessageKey, values?: Record<string, string | number>) => string;

/** Một dòng `InfoLine`: tên đậm, giá trị nhạt; giá trị là danh sách thì mỗi phần tử một dòng. */
export interface InfoLine {
  name: string;
  value: string | readonly string[] | null;
  /** Cách dòng sau xa hơn (dòng số con cháu). */
  padBelow?: boolean;
}

export interface HoverInfo {
  /** Tiêu đề (tên tip); nhánh không có tiêu đề. */
  heading: string | null;
  lines: InfoLine[];
  /** Dòng ghi chú nghiêng ở cuối. */
  comments: string[];
}

export interface HoverContext {
  tree: Tree;
  tips: TipInfo | null;
  /** `null` khi đột biến chưa tải xong (hay tải hỏng, theo `mutationsFailed`). */
  mutations: Mutations | null;
  mutationsFailed: boolean;
  /** Khoá của cách tô đang chọn (`num_date`, `gt-<gen>_<vị trí>`, hay khoá cột) và cột của nó. */
  colorKey: string | null;
  colorColumn: Column | null;
  colorTitle: string | null;
  t: Translate;
}

/** `formatDivergence` của Auspice (`phyloTree/helpers.ts`). */
export function formatDivergence(divergence: number): string {
  if (divergence > 1) return String(Math.round((divergence + Number.EPSILON) * 1000) / 1000);
  if (divergence > 0.01) return String(Math.round((divergence + Number.EPSILON) * 10000) / 10000);
  return divergence.toExponential(3);
}

function tipName(context: HoverContext, tip: number): string {
  return context.tips?.displayName[tip] ?? context.tree.tipNames[tip] ?? "";
}

/** Dòng chờ (hoặc báo lỗi) khi đột biến chưa có. */
function waitingForMutations(context: HoverContext): InfoLine {
  return { name: context.t(context.mutationsFailed ? "mutationsFailed" : "loadingMutations"), value: null };
}

/** `BranchLength`: độ phân kỳ (khi khác 0), ngày hay ngày suy luận kèm khoảng tin cậy, ngày đã khai. */
function branchLength(context: HoverContext, node: number, tip: number): InfoLine[] {
  const { tree, t } = context;
  const lines: InfoLine[] = [];
  const divergence = tree.div[node];
  if (divergence) lines.push({ name: t("hoverDivergence"), value: formatDivergence(divergence) });
  const date = tree.numDate[node];
  if (Number.isNaN(date)) return lines;
  const lower = tree.numDateLower[node];
  const upper = tree.numDateUpper[node];
  const hasRange = !Number.isNaN(lower) && !Number.isNaN(upper);
  // Node trong luôn là suy luận; tip là suy luận khi khoảng tin cậy có độ rộng (`dateInfo` của Auspice).
  const inferred = tip < 0 || (hasRange && lower !== upper);
  lines.push({ name: t(inferred ? "hoverInferredDate" : "hoverDate"), value: isoDate(date) });
  if (inferred && hasRange) {
    lines.push({ name: t("hoverDateCi"), value: `(${isoDate(lower)}, ${isoDate(upper)})` });
  }
  const provided = tip >= 0 && inferred ? context.tips?.collectionDate[tip] : null;
  if (provided) lines.push({ name: t("hoverProvidedDate"), value: provided });
  return lines;
}

/** `ColorBy`: giá trị của cách tô ở node, kèm các giá trị có xác suất cao nhất với trait suy luận. */
function colorBy(context: HoverContext, node: number, tip: number): InfoLine[] {
  const { colorKey, colorColumn, colorTitle, t } = context;
  // Tô theo ngày: ngày đã có ở `BranchLength`.
  if (!colorKey || colorKey === "num_date" || !colorColumn) return [];
  const code = colorColumn.nodeCodes ? colorColumn.nodeCodes[node] : tip >= 0 ? colorColumn.tipCodes[tip] : -1;
  const label = code >= 0 ? colorColumn.labels[code] : null;
  const genotype = parseGenotypeKey(colorKey);
  if (genotype) {
    const name =
      genotype.gene === "nuc"
        ? t("hoverGenotypeNt", { position: genotype.positions.join(", ") })
        : t("hoverGenotypeAa", { gene: genotype.gene, position: genotype.positions.join(", ") });
    return [{ name, value: label }];
  }
  const title = colorTitle ?? colorColumn.key;
  if (colorColumn.confidence) {
    const listed = confidenceList(colorColumn, node, tip >= 0);
    if (listed) {
      return [
        {
          name: t("hoverTraitConfidence", { title }),
          value: listed.map(([value, probability]) => `${value} (${(100 * probability).toFixed(0)}%)`),
        },
      ];
    }
  }
  return label === null ? [] : [{ name: t("hoverTrait", { title }), value: label }];
}

/** Bảng của một tip (`selectedNode.isBranch === false`). */
export function tipInfo(context: HoverContext, tip: number): HoverInfo {
  const { tree, mutations, t } = context;
  const node = tree.tipNode[tip];
  const lines: InfoLine[] = [];
  if (mutations) {
    // `TipMutations`: tổng số thay đổi so với gốc; như Auspice, số N không được ghi.
    const { nt, aa } = summarizeChanges(changesFromRoot(mutations, tree.parent, node));
    const summary = (part: { changes: number; reversions: number; gaps: number }) =>
      t("hoverCount", { count: part.changes }) +
      (part.reversions ? t("hoverReversionsSuffix", { count: part.reversions }) : "") +
      (part.gaps ? t("hoverGapsSuffix", { count: part.gaps }) : "");
    lines.push({ name: t("hoverNtChanges"), value: summary(nt) }, { name: t("hoverAaChanges"), value: summary(aa) });
  } else {
    lines.push(waitingForMutations(context));
  }
  lines.push(...branchLength(context, node, tip), ...colorBy(context, node, tip));
  const authors = context.tips?.authors[tip];
  if (authors) lines.push({ name: t("hoverAuthor"), value: authors });
  return { heading: tipName(context, tip), lines, comments: [t("hoverTipComment")] };
}

/** `BranchMutations`: đột biến trên nhánh, theo loại (nt) và theo gen (aa). */
function branchMutationLines(context: HoverContext, node: number): InfoLine[] {
  const { tree, mutations, t } = context;
  if (!mutations) return [waitingForMutations(context)];
  const categorised = branchMutations(mutations, tree.parent, node);
  const summary = summarizeBranch(categorised, mutations.genes);
  const listed = (part: { shown: string[]; more: number }) =>
    part.shown.join(", ") + (part.more > 0 ? ` ${t("moreCount", { count: part.more })}` : "");
  const lines: InfoLine[] = [];
  if (categorised.nuc) {
    if (summary.unique.shown.length > 0) lines.push({ name: t("hoverUnique"), value: listed(summary.unique) });
    if (summary.homoplasies.shown.length > 0) {
      lines.push({ name: t("hoverHomoplasies"), value: listed(summary.homoplasies) });
    }
    if (summary.reversions > 0) {
      lines.push({ name: t("hoverReversions"), value: t("hoverCount", { count: summary.reversions }) });
    }
    for (const [key, regions] of [
      ["hoverGaps", summary.gaps],
      ["hoverUndeletions", summary.undeletions],
      ["hoverNs", summary.ns],
    ] as const) {
      if (regions.bases > 0) lines.push({ name: t(key), value: t("hoverRegions", { ...regions }) });
    }
  } else {
    lines.push({ name: t("hoverNoNt"), value: null });
  }
  if (summary.aa.length > 0) {
    const value = summary.aa.map((gene) => `${gene.gene}:  ${listed(gene)}`);
    if (summary.aaTruncated) value.push(t("hoverAaTruncated"));
    lines.push({ name: t("hoverAa"), value });
  } else if (categorised.nuc) {
    lines.push({ name: t("hoverNoAa"), value: null });
  }
  return lines;
}

/**
 * Bảng của một nhánh. `inViewRoot`: nhánh là gốc của clade đang phóng tới, nên bấm vào nó là lùi ra (ghi chú khác).
 */
export function branchInfo(context: HoverContext, node: number, inViewRoot: boolean): HoverInfo {
  const { tree, t } = context;
  const tip = tree.tipOfNode[node];
  const descendants: InfoLine =
    tip >= 0
      ? {
          name: tipName(context, tip) ? t("hoverLeadingTo", { name: tipName(context, tip) }) : t("hoverTerminalBranch"),
          value: null,
          padBelow: true,
        }
      : { name: t("hoverDescendants"), value: t("hoverCount", { count: tree.descendants[node] }), padBelow: true };
  return {
    heading: null,
    lines: [
      descendants,
      ...branchMutationLines(context, node),
      ...branchLength(context, node, -1),
      ...colorBy(context, node, -1),
    ],
    comments: [t(inViewRoot ? "hoverZoomOut" : "hoverZoomIn"), t("hoverMoreInfo")],
  };
}

/** Vị trí và độ rộng của bảng (`Container` của `hover.js`), theo điểm của node trong khung cây rộng × cao. */
export interface HoverPlacement {
  width: number;
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
}

export function hoverPlacement(x: number, y: number, width: number, height: number): HoverPlacement {
  const panel = width < 420 ? 200 : width < 460 ? 220 : width < 500 ? 240 : width < 540 ? 260 : 280;
  const placement: HoverPlacement = { width: panel };
  if (x < width * 0.5) placement.left = x + 10;
  else placement.right = width - x + 10;
  if (y < height * 0.55) placement.top = y + 40;
  else placement.bottom = height - y + 10;
  return placement;
}
