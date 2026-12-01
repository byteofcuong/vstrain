import type { Column } from "./columns";
import { continuousColoring } from "./continuous";
import { AUSPICE_COLORS } from "./palette";

/**
 * Màu của các giá trị của một cột, như `calcColorScale` của Auspice (`src/util/colorScale.ts`):
 * - cột có scale của workflow (`colors`): đúng màu đó, thứ tự của scale; giá trị ngoài scale xếp sau theo thứ tự
 *   xuất hiện trong cây, mang dải xám (`createNonContinuousScaleFromProvidedScaleMap`);
 * - cột boolean: hai màu (`booleanColorScale`);
 * - cột khác: bảng `colors[n]` của Auspice, thứ tự như `sortedDomain` (genotype theo chữ, còn lại theo số node mang
 *   giá trị, nhiều trước).
 * Mỗi giá trị một màu: không gộp "Khác". Màu gắn với giá trị, tính một lần trên toàn bộ dataset, không đổi khi lọc.
 */

/** Màu của giá trị thiếu (`unknownColor` của Auspice). */
export const UNKNOWN_COLOR = "#adb1b3";
/** Hai đầu của dải xám cho giá trị ngoài scale. */
const EXTRA_FROM = "#bdc3c6";
const EXTRA_TO = "#868992";
const TRUE_COLOR = "#4c90c0";
const FALSE_COLOR = "#cbb742";
const TRUE_VALUES = new Set(["true", "1", "yes"]);

export interface Coloring {
  key: string;
  /** Màu của từng mã vẽ. */
  colors: string[];
  /** Mã vẽ của từng giá trị trong cột (chỉ số vào `colors`). */
  slotOfValue: Int32Array;
  /** Mã vẽ của từng tip; -1 là tip không có giá trị. */
  tipSlots: Int32Array;
  /** Mã vẽ của từng node, với cột có giá trị cho cả node trong; `null` với cột chỉ có ở tip. */
  nodeSlots: Int32Array | null;
  /** Các giá trị theo thứ tự hiện trong chú giải. */
  order: number[];
}

function channel(color: string, index: number): number {
  return parseInt(color.slice(1 + 2 * index, 3 + 2 * index), 16);
}

/** `n` màu từ `from` tới gần `to` (bước `1 / n`, như `scaleLinear().domain([0, n])` của `createListOfColors`). */
function ramp(n: number, from: string, to: string): string[] {
  return Array.from({ length: n }, (_, i) => {
    const t = i / n;
    const mixed = [0, 1, 2].map((c) => Math.round(channel(from, c) + (channel(to, c) - channel(from, c)) * t));
    return `#${mixed.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
  });
}

/** Mã của cột ở từng node theo thứ tự duyệt trước (cột theo tip: các tip theo thứ tự trong cây). */
function codesInTreeOrder(column: Column): Int32Array {
  return column.nodeCodes ?? column.tipCodes;
}

function legendOrder(column: Column): number[] {
  const valueCount = column.values.length;
  const all = Array.from({ length: valueCount }, (_, code) => code);
  const codes = codesInTreeOrder(column);

  if (column.colors) {
    const index = new Map(column.values.map((value, code) => [value, code]));
    const inScale = Object.keys(column.colors)
      .map((value) => index.get(value))
      .filter((code): code is number => code !== undefined);
    const known = new Set(inScale);
    const extras: number[] = [];
    const seen = new Set<number>();
    for (const code of codes) {
      if (code >= 0 && !known.has(code) && !seen.has(code)) {
        seen.add(code);
        extras.push(code);
      }
    }
    // Giá trị của cột không xuất hiện ở node nào (không có trong dữ liệu publish) vẫn có chỗ, ở cuối.
    return [...inScale, ...extras, ...all.filter((code) => !known.has(code) && !seen.has(code))];
  }
  if (column.key === "clade") {
    return all.sort((a, b) => (column.values[a] < column.values[b] ? -1 : column.values[a] > column.values[b] ? 1 : 0));
  }
  const counts = new Int32Array(valueCount);
  for (const code of codes) if (code >= 0) counts[code]++;
  return all.sort(
    (a, b) =>
      counts[b] - counts[a] || (column.values[a] < column.values[b] ? -1 : column.values[a] > column.values[b] ? 1 : 0),
  );
}

export function colorize(column: Column): Coloring {
  if (column.numeric) return continuousColoring(column);
  const valueCount = column.values.length;
  const order = legendOrder(column);
  const colors = new Array<string>(valueCount);

  if (column.type === "boolean") {
    column.values.forEach((value, code) => {
      colors[code] = TRUE_VALUES.has(value.toLowerCase()) ? TRUE_COLOR : FALSE_COLOR;
    });
  } else if (column.colors) {
    const scale = column.colors;
    // `Object.hasOwn`, không `in`: giá trị `constructor` không có trong scale dù object nào cũng có nó (C6).
    const extras = order.filter((code) => !Object.hasOwn(scale, column.values[code]));
    const greys = ramp(extras.length, EXTRA_FROM, EXTRA_TO);
    extras.forEach((code, rank) => {
      colors[code] = greys[rank];
    });
    column.values.forEach((value, code) => {
      if (Object.hasOwn(scale, value)) colors[code] = scale[value];
    });
  } else {
    const palette =
      valueCount < AUSPICE_COLORS.length ? AUSPICE_COLORS[valueCount] : AUSPICE_COLORS[AUSPICE_COLORS.length - 1];
    order.forEach((code, rank) => {
      colors[code] = palette[rank % palette.length];
    });
  }

  // Mỗi giá trị là một mã vẽ: mã vẽ trùng mã của cột.
  const slotOfValue = Int32Array.from({ length: valueCount }, (_, code) => code);
  return {
    key: column.key,
    colors,
    slotOfValue,
    tipSlots: Int32Array.from(column.tipCodes),
    nodeSlots: column.nodeCodes ? Int32Array.from(column.nodeCodes) : null,
    order,
  };
}
