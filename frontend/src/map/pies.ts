/**
 * Biểu đồ tròn của bản đồ, theo màu đang tô (Phase 47, `specs/SPEC-viewer-ban-do-tron.md`), như bản đồ của Auspice
 * 3.0: lát theo thứ tự legend cộng một lát xám cho tip không có giá trị (`createOrUpdateArcs`), hình tròn màu trung
 * bình khi cách tô là liên tục (`getAverageColorFromNodes`), bán kính theo `demeCountMultiplier`.
 */
import { UNKNOWN_COLOR } from "../tree/colors";

/** Hai hằng của `util/globals.js` trong Auspice. */
const DEME_COUNT_MULTIPLIER = 150;
const DEME_COUNT_MINIMUM = 500;
const FULL_TURN = 2 * Math.PI;

export interface PieInput {
  areaCount: number;
  /** Địa bàn của từng tip (chỉ số), -1 là không đặt được. */
  areaOfTip: Int32Array;
  visible: Uint8Array;
  /** Mã giá trị của từng tip theo cách tô đang dùng, -1 là không có giá trị. */
  codes: Int32Array;
  /** Thứ tự các mã trong legend. */
  order: readonly number[];
  color(code: number): string;
  /** Tip tạm đang hiện trên cây: địa bàn, có đang hiện không, mã giá trị; `null` khi không có. */
  extra: { areaOf: Int32Array; visible: Uint8Array; codes: Int32Array } | null;
  /** Cách tô liên tục (ngày): màu của từng tip và từng tip tạm; `null` là biểu đồ tròn. */
  continuous: { tipColor(tip: number): string; extraColor(index: number): string } | null;
}

export interface Slice {
  code: number;
  count: number;
  color: string;
  /** Góc đầu và góc cuối (radian), từ đỉnh, theo chiều kim đồng hồ. */
  start: number;
  end: number;
}

export interface Pie {
  /** Số mẫu đang hiện của địa bàn, gồm tip tạm. */
  count: number;
  slices: Slice[];
  /** Màu trung bình khi cách tô là liên tục; `null` là biểu đồ tròn. */
  mean: string | null;
}

function channel(color: string, index: number): number {
  return parseInt(color.slice(1 + 2 * index, 3 + 2 * index), 16);
}

/** Trung bình từng kênh đỏ, lục, lam, làm tròn như `rgb().toString()` của d3. */
export function meanColor(colors: readonly string[]): string {
  const sums = [0, 0, 0];
  for (const color of colors) for (let c = 0; c < 3; c++) sums[c] += channel(color, c);
  return `#${sums
    .map((sum) =>
      Math.round(sum / colors.length)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** Một biểu đồ cho mỗi địa bàn có mẫu đang hiện; `null` cho địa bàn không có. */
export function makePies(input: PieInput): (Pie | null)[] {
  const { areaCount, areaOfTip, visible, codes, order, color, extra, continuous } = input;
  const counts = Array.from({ length: areaCount }, () => new Map<number, number>());
  const colors: string[][] = Array.from({ length: areaCount }, () => []);
  const add = (area: number, code: number, tipColor: () => string) => {
    if (area < 0 || area >= areaCount) return;
    counts[area].set(code, (counts[area].get(code) ?? 0) + 1);
    if (continuous) colors[area].push(tipColor());
  };
  for (let tip = 0; tip < areaOfTip.length; tip++) {
    if (visible[tip]) add(areaOfTip[tip], codes[tip], () => continuous!.tipColor(tip));
  }
  if (extra) {
    for (let i = 0; i < extra.areaOf.length; i++) {
      if (extra.visible[i]) add(extra.areaOf[i], extra.codes[i], () => continuous!.extraColor(i));
    }
  }
  return counts.map((byCode, area) => {
    let count = 0;
    for (const n of byCode.values()) count += n;
    if (count === 0) return null;
    if (continuous) return { count, slices: [], mean: meanColor(colors[area]) };
    const slices: Slice[] = [];
    let at = 0;
    for (const code of [...order, -1]) {
      const n = byCode.get(code);
      if (!n) continue;
      const end = at + (n / count) * FULL_TURN;
      slices.push({ code, count: n, color: code < 0 ? UNKNOWN_COLOR : color(code), start: at, end });
      at = end;
    }
    return { count, slices, mean: null };
  });
}

/** Bán kính (pixel trên màn hình) của biểu đồ có `count` mẫu, như `mapHelpers.js` của Auspice. */
export function pieRadius(count: number, visibleTips: number, nodeCount: number): number {
  const multiplier =
    DEME_COUNT_MULTIPLIER / Math.sqrt(Math.max(Math.sqrt(visibleTips * nodeCount), DEME_COUNT_MINIMUM));
  return Math.sqrt(count) * multiplier;
}

const round = (value: number) => Number(value.toFixed(2));

/** Thuộc tính `d` của một lát từ tâm, góc tính từ đỉnh theo chiều kim đồng hồ (như `arc()` của d3). */
export function slicePath(cx: number, cy: number, r: number, start: number, end: number): string {
  const point = (angle: number) => `${round(cx + r * Math.sin(angle))},${round(cy - r * Math.cos(angle))}`;
  const large = end - start > Math.PI ? 1 : 0;
  return `M${round(cx)},${round(cy)}L${point(start)}A${round(r)},${round(r)} 0 ${large} 1 ${point(end)}Z`;
}
