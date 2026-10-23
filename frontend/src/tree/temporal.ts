import type { Coloring } from "./colors";
import { AUSPICE_COLORS } from "./palette";
import type { Tree } from "./parse";

/**
 * Tô theo ngày của node (`num_date`), như `createTemporalScale` của Auspice (`src/util/colorScale.ts`): mốc là ngày
 * của gốc và 10 điểm chia đều trên danh sách ngày của tip đã sắp, màu `colors[số mốc]`, nội suy tuyến tính giữa các
 * mốc; legend là các mốc trừ gốc, mỗi dòng một khoảng (`createLegendBounds`).
 *
 * Bộ vẽ gom lệnh theo mã màu, nên thang liên tục được chia thành `TEMPORAL_STEPS` mức đều nhau từ mốc đầu tới mốc
 * cuối; mỗi node mang mức gần ngày của nó nhất. Lệch màu giữa hai mức kề nhau không thấy được bằng mắt.
 */
export const TEMPORAL_STEPS = 128;
/** Khoá của cách tô theo ngày (tên tham số `c=num_date` của Auspice). */
export const NUM_DATE = "num_date";

export interface LegendRange {
  /** Mốc của dòng legend, màu của mốc, và khoảng ngày mà dòng đó đại diện (hai đầu mở ở dòng đầu và dòng cuối). */
  value: number;
  color: string;
  from: number;
  to: number;
}

export interface TemporalColoring extends Coloring {
  legend: LegendRange[];
}

function channel(color: string, index: number): number {
  return parseInt(color.slice(1 + 2 * index, 3 + 2 * index), 16);
}

function mix(from: string, to: string, t: number): string {
  const mixed = [0, 1, 2].map((c) => Math.round(channel(from, c) + (channel(to, c) - channel(from, c)) * t));
  return `#${mixed.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

/** Màu của một ngày trên thang tuyến tính từng đoạn; ngoài hai đầu thì lấy màu của đầu gần nhất. */
function scale(domain: number[], range: readonly string[], value: number): string {
  if (value <= domain[0]) return range[0];
  for (let i = 1; i < domain.length; i++) {
    if (value <= domain[i]) return mix(range[i - 1], range[i], (value - domain[i - 1]) / (domain[i] - domain[i - 1]));
  }
  return range[range.length - 1];
}

/**
 * Dòng legend của ngày mỗi tip, như `assignCategory` của Auspice với thang liên tục: ngày thuộc dòng có
 * `from < ngày ≤ to`; tip không có ngày là -1. Các dòng nối tiếp nhau và dòng đầu mở ở dưới, nên dòng đầu tiên có
 * `ngày ≤ to` là dòng đó.
 */
export function legendCodes(tree: Tree, legend: readonly LegendRange[]): Int32Array {
  return Int32Array.from(tree.tipNode, (node) => legend.findIndex((range) => tree.numDate[node] <= range.to));
}

export function temporalColoring(tree: Tree): TemporalColoring {
  const { numDate, tipNode, nodeCount } = tree;
  const dates = Array.from(tipNode, (node) => numDate[node])
    .filter((date) => !Number.isNaN(date))
    .sort((a, b) => a - b);
  const root = numDate[0];
  const steps = 10;
  const spaceBetween = Math.trunc(dates.length / (steps - 1));
  const marks = [root];
  for (let i = 0; i < steps - 1; i++) marks.push(dates[spaceBetween * i]);
  marks.push(dates[dates.length - 1]);
  const domain = [...new Set(marks.filter((mark) => mark !== undefined && !Number.isNaN(mark)))];
  const range = AUSPICE_COLORS[Math.min(domain.length, AUSPICE_COLORS.length - 1)];

  const legendValues = domain.slice(1);
  const middle = (a: number, b: number) => a + 0.5 * (b - a);
  const legend = legendValues.map((value, i) => ({
    value,
    color: scale(domain, range, value),
    from: i === 0 ? -Infinity : middle(legendValues[i - 1], value),
    to: i === legendValues.length - 1 ? Infinity : middle(value, legendValues[i + 1]),
  }));

  const low = domain[0];
  const high = domain[domain.length - 1];
  const span = high - low || 1;
  const colors = Array.from({ length: TEMPORAL_STEPS }, (_, step) =>
    scale(domain, range, low + (step / (TEMPORAL_STEPS - 1)) * span),
  );
  const nodeSlots = new Int32Array(nodeCount);
  for (let i = 0; i < nodeCount; i++) {
    const date = numDate[i];
    nodeSlots[i] = Number.isNaN(date)
      ? -1
      : Math.min(TEMPORAL_STEPS - 1, Math.max(0, Math.round(((date - low) / span) * (TEMPORAL_STEPS - 1))));
  }
  const tipSlots = Int32Array.from(tipNode, (node) => nodeSlots[node]);
  return {
    key: NUM_DATE,
    colors,
    slotOfValue: Int32Array.from({ length: TEMPORAL_STEPS }, (_, step) => step),
    tipSlots,
    nodeSlots,
    order: [],
    legend,
  };
}
