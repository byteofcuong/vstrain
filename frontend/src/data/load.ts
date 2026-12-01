import { parseColumn, type Column, type ColumnFile, type TreeShape } from "../tree/columns";
import { parseEntropy, type Entropy, type EntropyFile } from "../tree/entropy";
import { parseFrequencies, type Frequencies, type FrequencyFile } from "../tree/frequencies";
import { parseMutations, type MutationFile, type Mutations } from "../tree/mutations";
import { parseTree, type Tree, type TreeFile } from "../tree/parse";

/** `manifest.json` của một bản publish (định dạng 2, `specs/SPEC-publish-v2.md`). */
export interface Manifest {
  format: number;
  dataset: { slug: string; title: string; pathogen: string; serotype: string; gene: string };
  build: { id: number; createdAt: string };
  counts: { nodes: number; tips: number };
  /**
   * `meta`, `mutations`, `entropy`, `frequencies` dành cho các chức năng của Phase 28, 29; `frequencies` vắng khi
   * build không có tần suất. `auspice` là cây gốc của workflow, để tải về; viewer không đọc nó.
   */
  files: {
    tree: FileEntry;
    tips: FileEntry;
    meta: FileEntry;
    mutations: FileEntry;
    entropy: FileEntry;
    frequencies?: FileEntry;
    auspice: FileEntry;
  };
  columns: ColumnInfo[];
  /** Coloring của workflow có kiểu lạ, không được publish. */
  skippedColorings: string[];
  contentHash: string;
}

export interface FileEntry {
  path: string;
  bytes: number;
  sha256: string;
}

export interface ColumnInfo {
  key: string;
  scope: "tip" | "node";
  /** `categorical`, `ordinal`, `boolean` (mã hoá từ điển) hoặc `continuous`, `temporal` (mảng số). */
  type: string;
  /**
   * `workflow`: coloring của Nextstrain; `webapp`: tỉnh, vùng Việt Nam, nhóm mẫu, lấy từ database lúc publish; `drop`:
   * cột từ file người xem thả vào trang (Phase 49), không có trong bản publish.
   */
  source: "workflow" | "webapp" | "drop";
  title: { vi: string; en: string };
  /** Số giá trị khác nhau; `null` với cột số. */
  valueCount: number | null;
  /** Trait suy luận: có độ tin cậy và entropy theo node. */
  hasConfidence: boolean;
  file: FileEntry;
}

/** `tips.json`: thông tin để hiển thị của từng tip, theo thứ tự tip. */
export interface TipInfo {
  displayName: string[];
  accession: (string | null)[];
  collectionDate: (string | null)[];
  /** Ghi công của bản ghi GenBank; `null` với mẫu nộp. */
  authors: (string | null)[];
  institution: (string | null)[];
  url: (string | null)[];
}

export const SUPPORTED_FORMAT = 2;
/** Cột mà viewer vẽ được: mã hoá từ điển, và cột số `continuous` (Phase 73). Workflow hiện chưa publish cột `temporal`
 * nào ngoài ngày của node (`num_date`, có sẵn trong cây), nên viewer chưa đọc kiểu đó. */
const DRAWN_TYPES = new Set(["categorical", "ordinal", "boolean", "continuous"]);
const TIP_FIELDS = ["displayName", "accession", "collectionDate", "authors", "institution", "url"] as const;

export class DatasetLoadError extends Error {}

export type FetchJson = (url: string) => Promise<unknown>;

/** Tên file trong manifest chỉ được là tên file trần: không đường dẫn, không URL sang nơi khác. */
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function fileUrl(manifestUrl: string, path: string): string {
  if (!FILE_NAME.test(path)) throw new DatasetLoadError(`Unexpected file name in manifest: ${path.slice(0, 80)}`);
  return manifestUrl.slice(0, manifestUrl.lastIndexOf("/") + 1) + path;
}

export async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) throw new DatasetLoadError(`${url}: HTTP ${response.status}`);
  return response.json();
}

export async function loadManifest(get: FetchJson, manifestUrl: string): Promise<Manifest> {
  const manifest = (await get(manifestUrl)) as Manifest;
  if (manifest?.format !== SUPPORTED_FORMAT) {
    throw new DatasetLoadError(`Unsupported dataset format: ${String(manifest?.format)}`);
  }
  return { ...manifest, columns: manifest.columns.filter((column) => DRAWN_TYPES.has(column.type)) };
}

/** Dựng cây từ nội dung `tree.json` và đối chiếu với số node, số tip ghi trong manifest. */
export function buildTree(file: unknown, manifest: Manifest): Tree {
  const tree = parseTree(file as TreeFile);
  if (tree.nodeCount !== manifest.counts.nodes || tree.tipCount !== manifest.counts.tips) {
    throw new DatasetLoadError("Tree file does not match the counts in the manifest");
  }
  return tree;
}

export async function loadTips(get: FetchJson, manifestUrl: string, manifest: Manifest): Promise<TipInfo> {
  const tips = (await get(fileUrl(manifestUrl, manifest.files.tips.path))) as TipInfo;
  for (const key of TIP_FIELDS) {
    if (!Array.isArray(tips[key]) || tips[key].length !== manifest.counts.tips) {
      throw new DatasetLoadError(`Tip file: ${key} must have ${manifest.counts.tips} entries`);
    }
  }
  return tips;
}

export async function loadColumn(
  get: FetchJson,
  manifestUrl: string,
  manifest: Manifest,
  tree: TreeShape,
  key: string,
): Promise<Column> {
  const info = manifest.columns.find((column) => column.key === key);
  if (!info) throw new DatasetLoadError(`No column named ${key.slice(0, 80)}`);
  const file = (await get(fileUrl(manifestUrl, info.file.path))) as ColumnFile;
  return parseColumn({ ...file, key: info.key, scope: info.scope }, tree);
}

/** Đột biến của mọi node (`mutations.json`), tải khi người xem cần tới lần đầu. */
export async function loadMutations(
  get: FetchJson,
  manifestUrl: string,
  manifest: Manifest,
  nodeCount: number,
): Promise<Mutations> {
  const file = (await get(fileUrl(manifestUrl, manifest.files.mutations.path))) as MutationFile;
  return parseMutations(file, nodeCount);
}

/** Tần suất của từng tip (`frequencies.json`), tải khi panel tần suất mở lần đầu; `null` khi build không có. */
export async function loadFrequencies(
  get: FetchJson,
  manifestUrl: string,
  manifest: Manifest,
  tipCount: number,
): Promise<Frequencies | null> {
  const entry = manifest.files.frequencies;
  if (!entry) return null;
  const file = (await get(fileUrl(manifestUrl, entry.path))) as FrequencyFile;
  return parseFrequencies(file, tipCount);
}

/** Đa dạng theo vị trí (`entropy.json`), tải khi panel entropy mở lần đầu. */
export async function loadEntropy(get: FetchJson, manifestUrl: string, manifest: Manifest): Promise<Entropy> {
  const file = (await get(fileUrl(manifestUrl, manifest.files.entropy.path))) as EntropyFile;
  return parseEntropy(file);
}

/** Phần của `meta.json` mà khung trang hiện (byline, footer, banner). */
export interface DatasetMeta {
  /** Ngày workflow dựng `auspice.json` (YYYY-MM-DD). */
  updated: string | null;
  maintainers: Link[];
  dataProvenance: Link[];
  warning: string | null;
  workflowCommit: string | null;
  /** Kho GitHub của workflow (`chủ/tên`); build không dựng bằng workflow nào thì `null`. */
  workflowRepository: string | null;
  /**
   * Chú thích gen của workflow (`genome_annotations`), theo thứ tự của file: `nuc` là cả genome, còn lại là các gen
   * (CDS), toạ độ đếm từ 1. Rỗng khi bản publish không có.
   */
  genomeAnnotations: Record<string, GeneSpan>;
}

export interface GeneSpan {
  start: number;
  end: number;
  strand: "+" | "-";
}

function genomeAnnotations(value: unknown): Record<string, GeneSpan> {
  const spans: Record<string, GeneSpan> = {};
  if (typeof value !== "object" || value === null || Array.isArray(value)) return spans;
  for (const [name, entry] of Object.entries(value as Record<string, unknown>)) {
    const { start, end, strand } = (entry ?? {}) as Record<string, unknown>;
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      (start as number) < 1 ||
      (end as number) < (start as number)
    )
      continue;
    spans[name] = { start: start as number, end: end as number, strand: strand === "-" ? "-" : "+" };
  }
  return spans;
}

export interface Link {
  name: string;
  /** Chỉ địa chỉ http(s); thứ khác thành `null`, không thành liên kết. */
  url: string | null;
}

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null);

function links(value: unknown): Link[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const name = text((item as { name?: unknown })?.name);
    const url = text((item as { url?: unknown })?.url);
    return name ? [{ name, url: url && /^https?:\/\//.test(url) ? url : null }] : [];
  });
}

/** `chủ/tên` của một kho GitHub; thứ khác thành `null`, để không thành một liên kết lạ. */
function repository(value: unknown): string | null {
  const name = text(value);
  return name && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(name) && !name.split("/").includes("..") ? name : null;
}

/** `meta.json` của bản publish: chỉ giữ các trường khung trang cần, đúng kiểu; trường sai kiểu thành rỗng. */
export async function loadMeta(get: FetchJson, manifestUrl: string, manifest: Manifest): Promise<DatasetMeta> {
  const meta = ((await get(fileUrl(manifestUrl, manifest.files.meta.path))) ?? {}) as Record<string, unknown>;
  return {
    updated: text(meta.updated),
    maintainers: links(meta.maintainers),
    dataProvenance: links(meta.dataProvenance),
    warning: text(meta.warning),
    workflowCommit: text((meta.workflow as { commit?: unknown } | undefined)?.commit),
    workflowRepository: repository((meta.workflow as { repository?: unknown } | undefined)?.repository),
    genomeAnnotations: genomeAnnotations(meta.genomeAnnotations),
  };
}

/** Các buffer của một cây, để chuyển giữa worker và main thread mà không sao chép. */
export function treeBuffers(tree: Tree): ArrayBuffer[] {
  return [
    tree.parent,
    tree.div,
    tree.numDate,
    tree.numDateLower,
    tree.numDateUpper,
    tree.tipNode,
    tree.tipOfNode,
    tree.order,
    tree.descendants,
  ].map((array) => array.buffer as ArrayBuffer);
}

export function columnBuffers(column: Column): ArrayBuffer[] {
  // Cột theo tip dùng chung một mảng cho `tipCodes`; cột theo node có thêm `nodeCodes`.
  const arrays = [
    column.tipCodes,
    column.counts,
    ...(column.nodeCodes ? [column.nodeCodes] : []),
    ...(column.confidence ? [column.confidence] : []),
    // Cột số theo tip: `tipNumbers` là chính `numbers`.
    ...(column.numeric ? [column.numeric.numbers] : []),
    ...(column.numeric && column.numeric.tipNumbers !== column.numeric.numbers ? [column.numeric.tipNumbers] : []),
  ];
  return arrays.map((array) => array.buffer as ArrayBuffer);
}
