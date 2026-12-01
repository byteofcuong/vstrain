import { formatNumber, type Lang } from "../i18n";
import type { Coloring } from "./colors";
import { ColumnFormatError, type Column, type ColumnFile, type TreeShape } from "./columns";
import { AUSPICE_COLORS } from "./palette";
import { TEMPORAL_STEPS, type LegendRange } from "./temporal";

/**
 * Cột số (`continuous`) như `createContinuousScale` của Auspice (`src/util/colorScale.ts`): 10 mốc chia đều từ giá trị
 * nhỏ nhất tới lớn nhất (`genericDomain`), màu `colors[9]` theo `scaleLinear` của d3; mốc legend làm tròn 2 chữ số khi
 * khoảng giá trị lớn hơn 5, còn không thì 3, bỏ mốc trùng; mỗi dòng legend là một khoảng (`createLegendBounds`).
 *
 * Viewer coi mỗi dòng legend là một giá trị của cột: tip mang chỉ số dòng chứa số của nó. Nhờ vậy lọc theo giá trị,
 * legend bấm để lọc, `f_<cột>` trên URL, panel tần suất và bản đồ dùng chung đường của cột phân loại. Màu thì nội suy
 * theo số thật, `TEMPORAL_STEPS` mức như thang ngày.
 */

/** `genericDomain` của Auspice (`src/util/globals.js`). */
const GENERIC_DOMAIN = [0, 0.111, 0.222, 0.333, 0.444, 0.555, 0.666, 0.777, 0.888, 1.0];
const RANGE = AUSPICE_COLORS[9];

/** Thang của một cột số: số thật theo node (cột theo node) hay theo tip, legend, số chữ số thập phân của mốc. */
export interface NumericScale {
  numbers: Float64Array;
  /** Số của từng tip, theo thứ tự tip (cột theo tip: chính `numbers`). */
  tipNumbers: Float64Array;
  legend: LegendRange[];
  digits: number;
}

export interface ContinuousColoring extends Coloring {
  legend: LegendRange[];
}

function channel(color: string, index: number): number {
  return parseInt(color.slice(1 + 2 * index, 3 + 2 * index), 16);
}

/** Nội suy rgb của d3 (`interpolateRgb`): `t` ngoài 0–1 thì kéo dài, mỗi kênh làm tròn và kẹp 0–255. */
function mix(from: string, to: string, t: number): string {
  const mixed = [0, 1, 2].map((c) =>
    Math.max(0, Math.min(255, Math.round(channel(from, c) + (channel(to, c) - channel(from, c)) * t))),
  );
  return `#${mixed.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * `scaleLinear().domain(domain).range(range)` của d3: miền dài hơn bảng màu thì chỉ dùng `range.length` điểm đầu, và
 * giá trị ngoài miền kéo dài đoạn đầu hay đoạn cuối.
 */
function linear(domain: readonly number[], range: readonly string[], value: number): string {
  const last = Math.min(domain.length, range.length) - 1;
  let segment = 0;
  // `bisectRight(domain, value, 1, last) - 1`.
  while (segment + 1 < last && domain[segment + 1] <= value) segment++;
  const from = domain[segment];
  const to = domain[segment + 1];
  return mix(range[segment], range[segment + 1], to === from ? 0 : (value - from) / (to - from));
}

function extent(numbers: ArrayLike<number>): [number, number] | null {
  let low = Infinity;
  let high = -Infinity;
  for (let i = 0; i < numbers.length; i++) {
    const value = numbers[i];
    if (Number.isNaN(value)) continue;
    if (value < low) low = value;
    if (value > high) high = value;
  }
  return low <= high ? [low, high] : null;
}

/** Legend của một dãy số (bỏ NaN) và số chữ số thập phân của các mốc. */
export function continuousLegend(numbers: ArrayLike<number>): { legend: LegendRange[]; digits: number } {
  const range = extent(numbers);
  if (range === null) return { legend: [], digits: 3 };
  const [low, high] = range;
  const spread = high - low;
  const digits = spread > 5 ? 2 : 3;
  const domain = GENERIC_DOMAIN.map((d) => low + d * spread);
  const values = [
    ...new Set(GENERIC_DOMAIN.map((d) => parseFloat((low + d * spread).toFixed(digits)) || 0)), // -0 thành 0
  ];
  const color = (value: number) => (spread === 0 ? RANGE[0] : linear(domain, RANGE, value));
  const middle = (a: number, b: number) => a + 0.5 * (b - a);
  const legend = values.map((value, i) => ({
    value,
    color: color(value),
    from: i === 0 ? -Infinity : middle(values[i - 1], value),
    to: i === values.length - 1 ? Infinity : middle(value, values[i + 1]),
  }));
  return { legend, digits };
}

/** Dòng legend chứa một số (`from < số ≤ to`), -1 khi thiếu số. */
export function legendIndex(legend: readonly LegendRange[], value: number): number {
  return Number.isNaN(value) ? -1 : legend.findIndex((entry) => value <= entry.to);
}

function rounded(value: number, digits: number): number {
  return parseFloat(value.toFixed(digits));
}

/** Nhãn khoảng theo cách ghi của Auspice (`(a, b]`), không phụ thuộc ngôn ngữ: cho bộ lọc, tìm kiếm, tần suất. */
function intervalText(entry: LegendRange, digits: number): string {
  const from = entry.from === -Infinity ? "-∞" : String(rounded(entry.from, digits));
  return entry.to === Infinity ? `(${from}, ∞)` : `(${from}, ${rounded(entry.to, digits)}]`;
}

/** Nhãn của một dòng legend của cột số: "≤ …" ở dòng đầu, "> …" ở dòng cuối, "… – …" ở giữa. */
export function numberRangeLabel(lang: Lang, legend: readonly LegendRange[], digits: number, index: number): string {
  const entry = legend[index];
  const format = (value: number) => formatNumber(lang, rounded(value, digits));
  if (legend.length === 1) return format(entry.value);
  if (index === 0) return `≤ ${format(entry.to)}`;
  if (index === legend.length - 1) return `> ${format(entry.from)}`;
  return `${format(entry.from)} – ${format(entry.to)}`;
}

export function numericColumn(file: ColumnFile, tree: TreeShape): Column {
  const expected = file.scope === "node" ? tree.nodeCount : tree.tipCount;
  const raw = file.numbers;
  if (!Array.isArray(raw) || raw.length !== expected) {
    throw new ColumnFormatError(`Column ${file.key} must have ${expected} numbers`);
  }
  const numbers = Float64Array.from(raw, (value) => {
    if (value === null) return NaN;
    if (typeof value === "number" && Number.isFinite(value)) return value;
    throw new ColumnFormatError(`Column ${file.key} has a value that is not a number`);
  });
  const { legend, digits } = continuousLegend(numbers);
  const codes = Int32Array.from(numbers, (value) => legendIndex(legend, value));

  let tipCodes = codes;
  let tipNumbers = numbers;
  let nodeCodes: Int32Array | null = null;
  if (file.scope === "node") {
    nodeCodes = codes;
    tipCodes = Int32Array.from(tree.tipNode, (node) => codes[node]);
    tipNumbers = Float64Array.from(tree.tipNode, (node) => numbers[node]);
  }
  const counts = new Int32Array(legend.length);
  let missing = 0;
  for (const code of tipCodes) {
    if (code < 0) missing++;
    else counts[code]++;
  }
  return {
    key: file.key,
    type: file.type ?? "continuous",
    colors: null,
    values: legend.map((entry) => String(entry.value)),
    labels: legend.map((entry) => intervalText(entry, digits)),
    tipCodes,
    nodeCodes,
    counts,
    missing,
    confidence: null,
    entropy: null,
    alternatives: null,
    numeric: { numbers, tipNumbers, legend, digits },
  };
}

/**
 * Màu của cột số: `TEMPORAL_STEPS` mức đều nhau từ số nhỏ nhất tới lớn nhất, mỗi node (cột theo tip: mỗi tip) mang mức
 * gần số của nó nhất; sau các mức là màu đúng của từng mốc legend, để legend, tần suất và bản đồ dùng đúng màu đó.
 */
export function continuousColoring(column: Column): ContinuousColoring {
  const { numbers, tipNumbers, legend } = column.numeric!;
  const range = extent(numbers);
  const [low, high] = range ?? [0, 0];
  const span = high - low;
  const domain = GENERIC_DOMAIN.map((d) => low + d * span);
  const steps = Array.from({ length: TEMPORAL_STEPS }, (_, step) =>
    span === 0 ? RANGE[0] : linear(domain, RANGE, low + (step / (TEMPORAL_STEPS - 1)) * span),
  );
  const slot = (value: number) =>
    Number.isNaN(value)
      ? -1
      : span === 0
        ? 0
        : Math.min(TEMPORAL_STEPS - 1, Math.max(0, Math.round(((value - low) / span) * (TEMPORAL_STEPS - 1))));
  const slots = Int32Array.from(numbers, slot);
  const tipSlots = column.nodeCodes ? Int32Array.from(tipNumbers, slot) : slots;
  return {
    key: column.key,
    colors: [...steps, ...legend.map((entry) => entry.color)],
    slotOfValue: Int32Array.from(legend, (_, code) => TEMPORAL_STEPS + code),
    tipSlots,
    nodeSlots: column.nodeCodes ? slots : null,
    order: legend.map((_, code) => code),
    legend,
  };
}

/** Chữ của cột ở một node cho bảng rê chuột và bảng chi tiết: số thật với cột số, nhãn của giá trị với cột khác. */
export function columnText(column: Column, node: number, tip: number): string | null {
  if (column.numeric) {
    const index = column.nodeCodes ? node : tip;
    const value = index >= 0 ? column.numeric.numbers[index] : NaN;
    return Number.isNaN(value) ? null : String(value);
  }
  const code = column.nodeCodes ? column.nodeCodes[node] : tip >= 0 ? column.tipCodes[tip] : -1;
  return code >= 0 ? column.labels[code] : null;
}

/** Tên hiển thị của một giá trị (mã) của cột: khoảng định dạng theo ngôn ngữ với cột số, nhãn với cột khác. */
export function valueLabel(lang: Lang, column: Column, code: number): string {
  return column.numeric
    ? numberRangeLabel(lang, column.numeric.legend, column.numeric.digits, code)
    : column.labels[code];
}

/** Mã của một giá trị dạng chữ (thuộc tính của tip tạm) trong cột: dòng legend chứa số đó với cột số; -1 khi không có. */
export function codeOfValue(column: Column, value: string): number {
  if (column.numeric) return legendIndex(column.numeric.legend, value.trim() === "" ? NaN : Number(value));
  return column.values.indexOf(value);
}
