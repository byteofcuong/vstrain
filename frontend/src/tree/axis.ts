import { isoDate, niceTicks } from "./dates";
import type { Positions } from "./layout";
import { timeTicks } from "./timeTicks";
import type { Padding, View } from "./view";

/**
 * Đường dóng của trục: đường dọc (bố cục chữ nhật), vòng tròn đồng tâm (bố cục toả tròn), hoặc lưới hai trục (bố cục
 * clock: mốc ngày chính `positions` có nhãn và mốc phụ `minor` theo chiều ngang, mốc độ phân kỳ `rows` theo chiều dọc).
 * Mọi toạ độ là pixel của canvas.
 */
export type Guides =
  | { kind: "lines"; positions: number[]; labels: string[] }
  | { kind: "rings"; radii: number[]; labels: string[] }
  | { kind: "grid"; positions: number[]; labels: string[]; minor: number[]; rows: number[]; rowLabels: string[] };

function label(value: number, step: number, axis: Positions["axis"]): string {
  if (axis === "time") {
    // Mốc cách nhau từ một năm trở lên thì chỉ cần năm; phóng to hơn nữa thì ghi cả ngày.
    return step >= 1 ? String(Math.round(value)) : isoDate(value);
  }
  return String(Number(value.toPrecision(2)));
}

/**
 * Mốc của một trục số như `computeNumericGridPoints` của Auspice với một mốc phụ (tức không có mốc phụ), chỉ giữ các
 * mốc trong [from, to]: bước `10^⌊log10(khoảng)⌋`, chia 5 khi khoảng ngắn hơn hai bước, chia 2 khi ngắn hơn năm bước.
 */
export function numericGrid(from: number, to: number): { value: number; label: string }[] {
  const range = to - from;
  if (!(range > 0)) return [];
  let step = 10 ** Math.floor(Math.log10(range));
  if (range / step < 2) step /= 5;
  else if (range / step < 5) step /= 2;
  const digits = Math.max(0, -Math.floor(Math.log10(step)));
  // Nới một phần triệu bước ở hai đầu: độ phân kỳ lưu dạng Float32 (0,04 thành 0,0399999991).
  const slack = step * 1e-6;
  const marks: { value: number; label: string }[] = [];
  for (let n = Math.floor(from / step); n * step <= to + slack; n++) {
    const value = n * step;
    if (value >= from - slack) marks.push({ value, label: value.toFixed(digits) });
  }
  return marks;
}

/** Lưới hai trục của bố cục clock cho khung nhìn hiện tại: ngày theo `timeTicks`, độ phân kỳ theo `numericGrid`. */
function clockGrid(positions: Positions, view: View, width: number, height: number, padding: Padding): Guides {
  const { min, max, yMin, yMax } = positions;
  const span = max - min || 1;
  const ySpan = yMax - yMin || 1;
  const left = padding.left;
  const right = width - padding.right;
  const top = padding.top;
  const bottom = height - padding.bottom;
  const toX = (value: number) => view.offsetX + ((value - min) / span) * view.scaleX;
  const toY = (value: number) => view.offsetY + (1 - (value - yMin) / ySpan) * view.scaleY;
  const inRow = (px: number) => px >= left - 1 && px <= right + 1;

  const from = Math.max(min, min + ((left - view.offsetX) / view.scaleX) * span);
  const to = Math.min(max, min + ((right - view.offsetX) / view.scaleX) * span);
  const ticks = timeTicks(from, to, right - left);
  const major = ticks.major.map(({ value, label }) => ({ at: toX(value), label })).filter(({ at }) => inRow(at));

  // Trục dọc đảo chiều: mép trên của vùng vẽ là độ phân kỳ lớn nhất đang thấy.
  const high = Math.min(yMax, yMax - ((top - view.offsetY) / view.scaleY) * ySpan);
  const low = Math.max(yMin, yMax - ((bottom - view.offsetY) / view.scaleY) * ySpan);
  const rows = numericGrid(low, high);
  return {
    kind: "grid",
    positions: major.map(({ at }) => at),
    labels: major.map(({ label }) => label),
    minor: ticks.minor.map(toX).filter(inRow),
    rows: rows.map(({ value }) => toY(value)),
    rowLabels: rows.map(({ label }) => label),
  };
}

/**
 * Các mốc của trục cho khung nhìn hiện tại. Khoảng cách giữa hai mốc khoảng `spacing` pixel. `height` chỉ cần cho bố
 * cục clock (trục dọc).
 */
export function computeGuides(
  positions: Positions,
  view: View,
  width: number,
  padding: Padding,
  height = 0,
  spacing = 96,
): Guides {
  const { min, max, axis } = positions;
  const span = max - min || 1;
  if (positions.layout === "clock") return clockGrid(positions, view, width, height, padding);

  if (positions.layout === "radial") {
    const radius = 0.5 * view.scaleX;
    const ticks = niceTicks(min, max, Math.max(2, Math.floor(radius / 56)));
    const step = ticks.length > 1 ? ticks[1] - ticks[0] : span;
    return {
      kind: "rings",
      radii: ticks.map((tick) => ((tick - min) / span) * radius),
      labels: ticks.map((tick) => label(tick, step, axis)),
    };
  }

  const left = padding.left;
  const right = width - padding.right;
  const from = Math.max(min, min + ((left - view.offsetX) / view.scaleX) * span);
  const to = Math.min(max, min + ((right - view.offsetX) / view.scaleX) * span);
  const ticks = niceTicks(from, to, Math.max(2, Math.floor((right - left) / spacing)));
  const step = ticks.length > 1 ? ticks[1] - ticks[0] : span;
  return {
    kind: "lines",
    positions: ticks.map((tick) => view.offsetX + ((tick - min) / span) * view.scaleX),
    labels: ticks.map((tick) => label(tick, step, axis)),
  };
}

/** Bề rộng ước lượng của một ký tự ở cỡ chữ 11 px của nhãn trục. */
const AXIS_CHAR_WIDTH = 6.5;

/**
 * Cách neo nhãn của một mốc trục ngang trong khung rộng `width` (Phase 73): căn giữa như thường; nhãn mà nửa bề rộng
 * vượt mép trái hay mép phải thì neo về phía trong (`start`, `end`), để chữ không bị cắt.
 */
export function labelAnchor(x: number, text: string, width: number): "start" | "middle" | "end" {
  const half = (text.length * AXIS_CHAR_WIDTH) / 2;
  if (x + half > width) return "end";
  if (x - half < 0) return "start";
  return "middle";
}
