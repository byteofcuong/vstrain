import type { Tree } from "./parse";

/** `col.<key>.json` như backend publish: cột mã hoá từ điển. */
export interface ColumnFile {
  key: string;
  scope: "tip" | "node";
  /** `categorical`, `ordinal`, `boolean`; thiếu thì coi là `categorical`. */
  type?: string;
  values: string[];
  labels?: string[];
  codes: number[];
  /** Màu của workflow theo giá trị (thứ tự khoá là thứ tự của scale). */
  colors?: Record<string, string>;
  /** Trait suy luận (cột theo node): xác suất của giá trị được gán ở mỗi node, `null` khi không có. */
  confidence?: (number | null)[];
}

/** Một thuộc tính của tip: mỗi tip một mã, mã là chỉ số trong `values`, -1 là không có giá trị. */
export interface Column {
  key: string;
  type: string;
  /** Màu của workflow theo giá trị, theo thứ tự của scale; `null` khi cột không có scale. */
  colors: Record<string, string> | null;
  values: string[];
  /** Tên để hiển thị của từng giá trị (ví dụ tên tỉnh cho mã đơn vị). */
  labels: string[];
  /** Mã của từng tip, theo thứ tự tip. */
  tipCodes: Int32Array;
  /** Mã của từng node, chỉ có ở cột được suy diễn cho cả node trong (genotype). */
  nodeCodes: Int32Array | null;
  /** Số tip mang từng giá trị. */
  counts: Int32Array;
  missing: number;
  /** Độ tin cậy theo node (NaN khi không có); `null` với cột không phải trait suy luận. */
  confidence: Float32Array | null;
}

export class ColumnFormatError extends Error {}

/** Phần của cây mà việc đọc một cột cần tới. */
export type TreeShape = Pick<Tree, "nodeCount" | "tipCount" | "tipNode">;

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

function readColors(file: ColumnFile): Record<string, string> | null {
  if (file.colors === undefined) return null;
  if (typeof file.colors !== "object" || file.colors === null || Array.isArray(file.colors)) {
    throw new ColumnFormatError(`Column ${file.key} has colours that are not a table`);
  }
  const colors: Record<string, string> = {};
  for (const [value, color] of Object.entries(file.colors)) {
    if (typeof color !== "string" || !HEX_COLOR.test(color)) {
      throw new ColumnFormatError(`Column ${file.key} has a colour that is not #rrggbb`);
    }
    colors[value] = color.toLowerCase();
  }
  return colors;
}

export function parseColumn(file: ColumnFile, tree: TreeShape): Column {
  const expected = file.scope === "node" ? tree.nodeCount : tree.tipCount;
  if (!Array.isArray(file.codes) || file.codes.length !== expected) {
    throw new ColumnFormatError(`Column ${file.key} must have ${expected} codes`);
  }
  const valueCount = file.values.length;
  const codes = Int32Array.from(file.codes);
  for (let i = 0; i < codes.length; i++) {
    if (!(codes[i] >= -1 && codes[i] < valueCount)) {
      throw new ColumnFormatError(`Column ${file.key} has a code outside its ${valueCount} values`);
    }
  }

  let tipCodes = codes;
  let nodeCodes: Int32Array | null = null;
  if (file.scope === "node") {
    nodeCodes = codes;
    tipCodes = new Int32Array(tree.tipCount);
    for (let k = 0; k < tree.tipCount; k++) tipCodes[k] = codes[tree.tipNode[k]];
  }

  let confidence: Float32Array | null = null;
  if (file.confidence !== undefined) {
    if (!Array.isArray(file.confidence) || file.confidence.length !== codes.length) {
      throw new ColumnFormatError(`Column ${file.key} must have ${codes.length} confidence values`);
    }
    confidence = new Float32Array(codes.length);
    for (let i = 0; i < codes.length; i++) {
      const value = file.confidence[i];
      if (value === null) confidence[i] = NaN;
      else if (typeof value === "number" && value >= 0 && value <= 1) confidence[i] = value;
      else throw new ColumnFormatError(`Column ${file.key} has a confidence outside 0–1`);
    }
  }

  const counts = new Int32Array(valueCount);
  let missing = 0;
  for (let k = 0; k < tipCodes.length; k++) {
    if (tipCodes[k] < 0) missing++;
    else counts[tipCodes[k]]++;
  }
  return {
    key: file.key,
    type: file.type ?? "categorical",
    colors: readColors(file),
    values: file.values,
    labels: file.labels ?? file.values,
    tipCodes,
    nodeCodes,
    counts,
    missing,
    confidence,
  };
}

/**
 * Cột từ điển theo tip, dựng từ một chuỗi cho mỗi tip (ví dụ tác giả trong `tips.json`); chuỗi rỗng hay `null` là
 * thiếu. Giá trị xếp theo chữ cái, như cột của bản publish.
 */
export function columnFromValues(key: string, texts: readonly (string | null)[]): Column {
  const values = [...new Set(texts.filter((text): text is string => !!text))].sort();
  const index = new Map(values.map((value, code) => [value, code]));
  const tipCodes = Int32Array.from(texts, (text) => (text ? index.get(text)! : -1));
  const counts = new Int32Array(values.length);
  let missing = 0;
  for (const code of tipCodes) {
    if (code < 0) missing++;
    else counts[code]++;
  }
  return {
    key,
    type: "categorical",
    colors: null,
    values,
    labels: values,
    tipCodes,
    nodeCodes: null,
    counts,
    missing,
    confidence: null,
  };
}
