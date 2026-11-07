import { columnFromValues, type Column } from "../tree/columns";
import { parseGenotypeKey } from "../tree/genotype";

/**
 * File metadata người xem kéo thả vào trang (Phase 49, `specs/SPEC-viewer-auspice-lon.md`), như
 * `handleCsvLikeDroppedFile` của Auspice (`actions/filesDropped/parseCsv.ts`). File chỉ được đọc trong trình duyệt.
 */

export interface DroppedColumn {
  key: string;
  column: Column;
}

export interface DroppedMetadata {
  fileName: string;
  /** Các cột mới, theo thứ tự trong file; cột cuối mang tên file (các mẫu có trong file). */
  columns: DroppedColumn[];
  matchedRows: number;
  unmatchedRows: number;
  /** Tối đa `MAX_UNMATCHED` tên ở cột đầu không khớp mẫu nào. */
  unmatched: string[];
  /** Các cột bị bỏ qua (cột Auspice bỏ qua, và toạ độ). */
  ignored: string[];
}

export type DropErrorCode = "type" | "tooLarge" | "empty" | "noColumns" | "noMatch";

export class DropError extends Error {
  constructor(readonly code: DropErrorCode) {
    super(`Dropped file rejected: ${code}`);
  }
}

/** Cột mà Auspice bỏ qua (`processHeader`). */
const IGNORED = new Set([
  "name",
  "div",
  "vaccine",
  "labels",
  "hidden",
  "mutations",
  "url",
  "authors",
  "accession",
  "traits",
  "children",
  "num_date",
  "year",
  "month",
  "date",
]);
/** Auspice dựng một vị trí từ toạ độ; bản đồ của viewer theo tỉnh, nên toạ độ bị bỏ qua và được báo. */
const COORDINATES = new Set(["__latitude", "__longitude", "latitude", "longitude"]);
/** Cột phụ theo kiểu microreact mà Auspice bỏ qua không báo (`<tên>__colour` thì được dùng làm màu). */
const HELPER_SUFFIXES = new Set(["shape", "colour", "color"]);
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
export const MAX_UNMATCHED = 10;
export const MAX_DROP_BYTES = 20 * 1024 * 1024;
const BYTE_ORDER_MARK = 0xfeff;

/** File có phải CSV hay TSV không, theo đuôi hay kiểu MIME (như `fileTypeIsCSVLike`, trừ Excel). */
export function acceptsFile(name: string, type: string): boolean {
  return /\.(csv|tsv|txt)$/i.test(name) || type === "text/csv" || type === "text/tab-separated-values";
}

/**
 * Tip theo tên ở cột đầu: tên hiển thị, rồi accession, rồi mã nội bộ. Một tên có thể chỉ nhiều tip (tên hiển thị
 * trùng nhau); loại tên trước được ưu tiên khi cùng một chuỗi khớp hai loại.
 */
export function tipLookup(
  internal: readonly string[],
  displayName: readonly (string | null)[] | null,
  accession: readonly (string | null)[] | null,
): Map<string, number[]> {
  const lookup = new Map<string, number[]>();
  for (const names of [displayName, accession, internal]) {
    if (!names) continue;
    const kind = new Map<string, number[]>();
    names.forEach((name, tip) => {
      if (!name) return;
      const tips = kind.get(name);
      if (tips) tips.push(tip);
      else kind.set(name, [tip]);
    });
    for (const [name, tips] of kind) if (!lookup.has(name)) lookup.set(name, tips);
  }
  return lookup;
}

/**
 * Các dòng của một file CSV hay TSV (RFC 4180: ô trong nháy kép chứa được dấu phân cách, xuống dòng và nháy kép
 * nhân đôi). Bỏ BOM, `\r`, dòng trống và dòng bắt đầu bằng `#` (`comments: "#"` của Auspice).
 */
export function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let comment = false;
  let i = text.charCodeAt(0) === BYTE_ORDER_MARK ? 1 : 0;
  const endRow = () => {
    row.push(cell);
    if (!comment && !(row.length === 1 && row[0] === "")) rows.push(row);
    row = [];
    cell = "";
    comment = false;
  };
  for (; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"' && cell === "") {
      quoted = true;
    } else if (char === "#" && cell === "" && row.length === 0) {
      comment = true;
      cell += char;
    } else if (char === delimiter) {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      endRow();
    } else if (char !== "\r") {
      cell += char;
    }
  }
  if (cell !== "" || row.length > 0) endRow();
  return rows;
}

function expandHex(hex: string): [number, number, number] {
  const digits =
    hex.length === 4 ? [...hex.slice(1)].map((digit) => digit + digit) : [1, 3, 5].map((at) => hex.slice(at, at + 2));
  return digits.map((pair) => parseInt(pair, 16)) as [number, number, number];
}

/** Màu trung bình của các mã hex hợp lệ (như `_averageColor`); `null` khi không có mã nào hợp lệ. */
function averageColor(hexes: readonly string[]): string | null {
  const valid = hexes.filter((hex) => HEX.test(hex)).map(expandHex);
  if (valid.length === 0) return null;
  const mean = [0, 1, 2].map((channel) => Math.round(valid.reduce((sum, rgb) => sum + rgb[channel], 0) / valid.length));
  return `#${mean.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

interface Field {
  key: string;
  index: number;
  colourIndex: number;
}

/**
 * Đọc một file đã thả vào. Cột đầu là tên mẫu; mỗi cột còn lại thành một cột từ điển theo tip. `reserved` là khoá
 * đã có trên trang (cột của bản publish): cột trùng khoá mang thêm tên file. Ném `DropError` khi file không dùng được.
 */
export function readDroppedMetadata(
  file: { name: string; text: string },
  lookup: ReadonlyMap<string, readonly number[]>,
  tipCount: number,
  reserved: ReadonlySet<string>,
  presentLabel = `Mẫu có trong ${file.name}`,
): DroppedMetadata {
  const lower = file.name.toLowerCase();
  const firstLine = file.text.split("\n", 1)[0];
  const delimiter = lower.endsWith(".tsv")
    ? "\t"
    : lower.endsWith(".csv")
      ? ","
      : firstLine.includes("\t")
        ? "\t"
        : ",";
  const rows = parseDelimited(file.text, delimiter);
  if (rows.length < 2) throw new DropError("empty");
  const header = rows[0].map((name) => name.trim());

  const used = new Set<string>();
  const keyFor = (name: string) => {
    const key =
      reserved.has(name) || used.has(name) || parseGenotypeKey(name) !== null ? `${name} (${file.name})` : name;
    used.add(key);
    return key;
  };
  const ignored: string[] = [];
  const fields: Field[] = [];
  header.forEach((name, index) => {
    if (index === 0 || name === "") return;
    if (IGNORED.has(name) || COORDINATES.has(name)) {
      ignored.push(name);
      return;
    }
    let attribute = name;
    if (name.includes("__")) {
      const [prefix, suffix] = name.split("__");
      if (HELPER_SUFFIXES.has(suffix)) return;
      if (suffix === "autocolour") attribute = prefix;
    }
    const colourIndex = [`${attribute}__colour`, `${attribute}__color`]
      .map((colour) => header.indexOf(colour))
      .find((at) => at >= 0);
    fields.push({ key: attribute, index, colourIndex: colourIndex ?? -1 });
  });
  if (fields.length === 0) throw new DropError("noColumns");

  const values = fields.map(() => new Array<string | null>(tipCount).fill(null));
  const colours = fields.map(() => new Map<string, string[]>());
  const present = new Array<string | null>(tipCount).fill(null);
  let matchedRows = 0;
  let unmatchedRows = 0;
  const unmatched: string[] = [];
  for (const row of rows.slice(1)) {
    const name = (row[0] ?? "").trim();
    const tips = lookup.get(name);
    if (!tips) {
      unmatchedRows++;
      if (unmatched.length < MAX_UNMATCHED) unmatched.push(name);
      continue;
    }
    matchedRows++;
    fields.forEach((field, f) => {
      const value = (row[field.index] ?? "").trim();
      // Ô trống bị bỏ qua (giá trị "0", "false" thì vẫn là giá trị).
      if (value === "") return;
      for (const tip of tips) {
        values[f][tip] = value;
        present[tip] = presentLabel;
      }
      const colour = field.colourIndex >= 0 ? (row[field.colourIndex] ?? "").trim() : "";
      if (colour) {
        const seen = colours[f].get(value);
        if (seen) seen.push(colour);
        else colours[f].set(value, [colour]);
      }
    });
  }
  if (matchedRows === 0) throw new DropError("noMatch");

  const columns: DroppedColumn[] = [];
  fields.forEach((field, f) => {
    // Cột không có giá trị nào cho mẫu trên cây thì bỏ, như Auspice.
    if (!values[f].some((value) => value !== null)) return;
    const key = keyFor(field.key);
    const column = columnFromValues(key, values[f]);
    // `Object.fromEntries`: giá trị `__proto__` của file là một khoá như mọi khoá (C6).
    const scale = Object.fromEntries(
      [...colours[f]].flatMap(([value, hexes]): [string, string][] => {
        const colour = averageColor(hexes);
        return colour ? [[value, colour]] : [];
      }),
    );
    columns.push({ key, column: Object.keys(scale).length > 0 ? { ...column, colors: scale } : column });
  });
  if (columns.length === 0) throw new DropError("noColumns");
  const presentKey = keyFor(file.name);
  columns.push({ key: presentKey, column: columnFromValues(presentKey, present) });
  return { fileName: file.name, columns, matchedRows, unmatchedRows, unmatched, ignored };
}
