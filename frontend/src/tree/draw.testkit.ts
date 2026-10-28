/** Đồ dùng chung cho các test của bộ vẽ: một "canvas" ghi lại lệnh vẽ, và cách dựng một cảnh để vẽ. */
import { createScratch, drawTree, type Scene, type Surface, type Theme } from "./draw";
import { nodeMask } from "./filter";
import { computePositions, type Layout } from "./layout";
import { paintTree, type Paint } from "./paint";
import type { Tree } from "./parse";

export const THEME: Theme = {
  highlight: "highlight",
  background: "background",
  guide: "guide",
  guideText: "guide-text",
  minorGuide: "minor-guide",
  branchLabel: "branch-label",
  font: "12px sans-serif",
};

/** Màu giả, mỗi node và mỗi tip một tên riêng (`b<node>`, `s<tip>`, `f<tip>`), để test biết nét nào của ai. */
export function namedPaint(tree: Tree): Paint {
  return {
    branch: Array.from({ length: tree.nodeCount }, (_, node) => `b${node}`),
    tipStroke: Array.from({ length: tree.tipCount }, (_, tip) => `s${tip}`),
    tipFill: Array.from({ length: tree.tipCount }, (_, tip) => `f${tip}`),
  };
}

export interface Line {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  style: string;
  /** Độ dày, độ mờ và kiểu đầu nét lúc `stroke`. */
  width: number;
  alpha: number;
  cap: CanvasLineCap;
}

export interface Text {
  text: string;
  x: number;
  y: number;
  font: string;
  align: CanvasTextAlign;
}

export interface Arc {
  /** Tâm của cung. */
  x: number;
  y: number;
  radius: number;
  from: number;
  to: number;
  style: string;
  width: number;
  /** Cung được vẽ nét (nhánh) hay được tô (tip). */
  kind: "stroke" | "fill";
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
  style: string;
}

/** Thay cho Canvas: ghi lại các đoạn thẳng, cung và hình chữ nhật được vẽ, kèm màu lúc `stroke` hoặc `fill`. */
export class Recorder implements Surface {
  fillStyle: string | CanvasGradient | CanvasPattern = "";
  strokeStyle: string | CanvasGradient | CanvasPattern = "";
  lineWidth = 1;
  globalAlpha = 1;
  lineCap: CanvasLineCap = "butt";
  font = "";
  textAlign: CanvasTextAlign = "start";
  textBaseline: CanvasTextBaseline = "alphabetic";

  lines: Line[] = [];
  arcs: Arc[] = [];
  rects: Rect[] = [];
  texts: Text[] = [];
  /** Thứ tự mọi thứ được vẽ: `line`, `fill`, `stroke` (cung), `rect`, `text`, mỗi phần tử một mục. */
  order: string[] = [];
  private pendingLines: Omit<Line, "style" | "width" | "alpha" | "cap">[] = [];
  private pendingArcs: Omit<Arc, "style" | "kind" | "width">[] = [];
  private at: [number, number] = [0, 0];

  beginPath(): void {
    this.pendingLines = [];
    this.pendingArcs = [];
  }
  moveTo(x: number, y: number): void {
    this.at = [x, y];
  }
  lineTo(x: number, y: number): void {
    this.pendingLines.push({ x0: this.at[0], y0: this.at[1], x1: x, y1: y });
    this.at = [x, y];
  }
  arc(x: number, y: number, radius: number, from: number, to: number): void {
    this.pendingArcs.push({ x, y, radius, from, to });
  }
  stroke(): void {
    const style = String(this.strokeStyle);
    const width = this.lineWidth;
    const alpha = this.globalAlpha;
    const cap = this.lineCap;
    this.lines.push(...this.pendingLines.map((line) => ({ ...line, style, width, alpha, cap })));
    this.arcs.push(...this.pendingArcs.map((arc) => ({ ...arc, style, width, kind: "stroke" as const })));
    this.order.push(...this.pendingLines.map(() => "line"), ...this.pendingArcs.map(() => "stroke"));
  }
  fill(): void {
    const style = String(this.fillStyle);
    this.arcs.push(...this.pendingArcs.map((arc) => ({ ...arc, style, width: 0, kind: "fill" as const })));
    this.order.push(...this.pendingArcs.map(() => "fill"));
  }
  fillRect(x: number, y: number, width: number, height: number): void {
    this.rects.push({ x, y, width, height, style: String(this.fillStyle) });
    this.order.push("rect");
  }
  fillText(text: string, x: number, y: number): void {
    this.texts.push({ text, x, y, font: this.font, align: this.textAlign });
    this.order.push("text");
  }
  measureText(text: string): TextMetrics {
    return { width: textWidth(text, this.font) } as TextMetrics;
  }
}

/** Độ rộng chữ mà `Recorder` báo: 0,6 × cỡ chữ mỗi ký tự, để test tính trước được hộp của nhãn. */
export function textWidth(text: string, font: string): number {
  const size = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 10);
  return text.length * size * 0.6;
}

/** Một cảnh trong đó cây phủ đúng hình vuông [0, size] × [0, size], mọi tip đều hiện, không tô màu. */
export function scene(tree: Tree, layout: Layout, size: number, overrides: Partial<Scene> = {}): Scene {
  const tipVisible = overrides.tipVisible ?? new Uint8Array(tree.tipCount).fill(1);
  return {
    tree,
    positions: computePositions(tree, layout, "time"),
    view: { scaleX: size, scaleY: size, offsetX: 0, offsetY: 0 },
    // Canvas rộng hơn một pixel để mép cuối của cây nằm trong.
    width: size + 1,
    height: size + 1,
    tipVisible,
    nodeVisible: nodeMask(tree, tipVisible),
    tipCodes: null,
    paint: paintTree(tree, null, null),
    theme: THEME,
    hoverTip: -1,
    hoverBranch: -1,
    guides: null,
    showConfidence: false,
    branchLabels: null,
    branchLabelKind: "clade",
    showAllBranchLabels: false,
    tipLabels: null,
    emphasisCode: null,
    emphasisTips: null,
    clock: null,
    ...overrides,
  };
}

export function draw(sceneToDraw: Scene): { recorder: Recorder; stats: ReturnType<typeof drawTree> } {
  const recorder = new Recorder();
  const stats = drawTree(recorder, sceneToDraw, createScratch());
  return { recorder, stats };
}
