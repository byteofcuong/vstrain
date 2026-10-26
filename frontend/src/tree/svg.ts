import type { Surface } from "./draw";

/**
 * Xuất hình cây ra SVG (`specs/SPEC-viewer-chia-se.md`): bộ vẽ của cây (`drawTree`) vẽ lên `SvgSurface` thay cho
 * canvas, nên file xuất ra khớp hình trên màn hình; `composeSvg` thêm tiêu đề, legend và dòng ghi nguồn.
 */

const FULL_TURN = 2 * Math.PI;

const num = (value: number) => String(Number(value.toFixed(2)));

export function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

const ANCHOR: Partial<Record<CanvasTextAlign, string>> = { right: "end", end: "end", center: "middle" };
const BASELINE: Partial<Record<CanvasTextBaseline, string>> = {
  middle: "middle",
  top: "hanging",
  hanging: "hanging",
  bottom: "text-after-edge",
};

/** Bề mặt vẽ ghi ra các phần tử SVG; mỗi lần `stroke`/`fill` là một `<path>` với kiểu vẽ lúc đó. */
export class SvgSurface implements Surface {
  fillStyle: string | CanvasGradient | CanvasPattern = "#000000";
  strokeStyle: string | CanvasGradient | CanvasPattern = "#000000";
  lineWidth = 1;
  globalAlpha = 1;
  lineCap: CanvasLineCap = "butt";
  font = "10px sans-serif";
  textAlign: CanvasTextAlign = "start";
  textBaseline: CanvasTextBaseline = "alphabetic";

  private parts: string[] = [];
  private path = "";
  private at: [number, number] | null = null;

  beginPath(): void {
    this.path = "";
    this.at = null;
  }

  moveTo(x: number, y: number): void {
    this.path += `M${num(x)} ${num(y)}`;
    this.at = [x, y];
  }

  lineTo(x: number, y: number): void {
    this.path += `L${num(x)} ${num(y)}`;
    this.at = [x, y];
  }

  /** Cung theo chiều kim đồng hồ từ `from` tới `to`, như `arc` của canvas (không có `anticlockwise`). */
  arc(x: number, y: number, radius: number, from: number, to: number): void {
    const point = (angle: number): [number, number] => [x + radius * Math.cos(angle), y + radius * Math.sin(angle)];
    const [startX, startY] = point(from);
    // Canvas nối điểm hiện tại tới đầu cung; chưa có điểm nào thì đầu cung là điểm bắt đầu.
    if (!this.at) this.path += `M${num(startX)} ${num(startY)}`;
    else if (num(this.at[0]) !== num(startX) || num(this.at[1]) !== num(startY)) {
      this.path += `L${num(startX)} ${num(startY)}`;
    }
    const r = num(radius);
    if (to - from >= FULL_TURN - 1e-9) {
      // Cung SVG không vẽ được khi điểm đầu trùng điểm cuối: vòng tròn đủ là hai nửa.
      const [midX, midY] = point(from + Math.PI);
      this.path += `A${r} ${r} 0 1 1 ${num(midX)} ${num(midY)}A${r} ${r} 0 1 1 ${num(startX)} ${num(startY)}Z`;
      this.at = [startX, startY];
      return;
    }
    const [endX, endY] = point(to);
    this.path += `A${r} ${r} 0 ${to - from > Math.PI ? 1 : 0} 1 ${num(endX)} ${num(endY)}`;
    this.at = [endX, endY];
  }

  private opacity(): string {
    return this.globalAlpha === 1 ? "" : ` opacity="${num(this.globalAlpha)}"`;
  }

  stroke(): void {
    if (!this.path) return;
    this.parts.push(
      `<path d="${this.path}" fill="none" stroke="${String(this.strokeStyle)}" stroke-width="${num(this.lineWidth)}"` +
        ` stroke-linecap="${this.lineCap}"${this.opacity()}/>`,
    );
  }

  fill(): void {
    if (!this.path) return;
    this.parts.push(`<path d="${this.path}" fill="${String(this.fillStyle)}"${this.opacity()}/>`);
  }

  fillRect(x: number, y: number, width: number, height: number): void {
    this.parts.push(
      `<rect x="${num(x)}" y="${num(y)}" width="${num(width)}" height="${num(height)}" fill="${String(this.fillStyle)}"${this.opacity()}/>`,
    );
  }

  fillText(text: string, x: number, y: number): void {
    const anchor = ANCHOR[this.textAlign];
    const baseline = BASELINE[this.textBaseline];
    this.parts.push(
      `<text x="${num(x)}" y="${num(y)}" fill="${String(this.fillStyle)}" style="font: ${escapeXml(this.font)}"` +
        `${anchor ? ` text-anchor="${anchor}"` : ""}${baseline ? ` dominant-baseline="${baseline}"` : ""}${this.opacity()}>` +
        `${escapeXml(text)}</text>`,
    );
  }

  /** Đo bằng canvas của trình duyệt để nhãn tránh nhau như trên màn hình; không có canvas (test) thì ước lượng. */
  measureText(text: string): TextMetrics {
    measuring ??= typeof OffscreenCanvas === "undefined" ? null : new OffscreenCanvas(1, 1).getContext("2d");
    if (measuring) {
      measuring.font = this.font;
      return measuring.measureText(text);
    }
    const size = Number(/(\d+(?:\.\d+)?)px/.exec(this.font)?.[1] ?? 10);
    return { width: text.length * size * 0.6 } as TextMetrics;
  }

  body(): string {
    return this.parts.join("");
  }
}

let measuring: OffscreenCanvasRenderingContext2D | null | undefined;

export interface LegendEntry {
  label: string;
  color: string;
}

export interface Picture {
  title: string;
  subtitle: string;
  credit: string;
  tree: { width: number; height: number; body: string };
  legend: LegendEntry[];
  background: string;
  ink: string;
  font: string;
}

const HEADER = 52;
const FOOTER = 30;
const LEGEND_WIDTH = 240;
const LEGEND_ROW = 18;
/** Legend dài hơn thì cắt, ghi số dòng còn lại. */
const LEGEND_ROWS = 60;

/** File SVG hoàn chỉnh: tiêu đề và phụ đề ở trên, cây bên trái, legend bên phải, dòng ghi nguồn ở dưới. */
export function composeSvg(picture: Picture): string {
  const { tree, legend, ink, font } = picture;
  const shown = legend.slice(0, LEGEND_ROWS);
  const rows = shown.length + (legend.length > shown.length ? 1 : 0);
  const width = tree.width + (rows > 0 ? LEGEND_WIDTH : 0);
  const height = HEADER + Math.max(tree.height, rows * LEGEND_ROW) + FOOTER;
  const text = (x: number, y: number, size: number, weight: number, content: string) =>
    `<text x="${x}" y="${y}" fill="${ink}" style="font: ${weight} ${size}px ${escapeXml(font)}">${escapeXml(content)}</text>`;
  const legendRows = shown.map(
    (entry, index) =>
      `<circle cx="6" cy="${index * LEGEND_ROW + 6}" r="5" fill="${escapeXml(entry.color)}"/>` +
      text(18, index * LEGEND_ROW + 10, 12, 400, entry.label),
  );
  if (legend.length > shown.length) {
    legendRows.push(text(0, shown.length * LEGEND_ROW + 10, 12, 400, `+${legend.length - shown.length}`));
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<rect width="${width}" height="${height}" fill="${picture.background}"/>` +
    text(16, 24, 18, 700, picture.title) +
    text(16, 43, 13, 400, picture.subtitle) +
    `<g transform="translate(0 ${HEADER})">${tree.body}</g>` +
    (rows > 0 ? `<g transform="translate(${tree.width + 8} ${HEADER + 8})">${legendRows.join("")}</g>` : "") +
    text(16, height - 10, 11, 400, picture.credit) +
    "</svg>"
  );
}
