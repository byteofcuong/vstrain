import { UNKNOWN_COLOR, type Coloring } from "./colors";
import type { Column } from "./columns";
import type { Tree } from "./parse";

/**
 * Màu của nhánh và tip như Auspice (`specs/SPEC-viewer-hien-thi-auspice.md`): `calculateStrokeColors`,
 * `getBrighterColor`, `getEmphasizedColor` trong `auspice/src/util/colorHelpers.js`. Các phép màu chép công thức của
 * d3-color và d3-interpolate (bản Auspice dùng), kể cả cách làm tròn khi ghi ra `rgb(r, g, b)`, để ra đúng từng giá trị.
 */

/** Màu xám mà nhánh được pha về (`branchInterpolateColour`), và tỉ lệ pha khi không xét entropy. */
const BRANCH_GREY = "#BBB";
const BRANCH_MIX = 0.6;
/** Nhánh và tip khi không tô màu (`branchStroke`, `tipStroke`, `tipFill` trong `defaultParams.ts`). */
export const PLAIN_BRANCH = "#AAA";
const PLAIN_TIP_FILL = "#CCC";
/** `brighter` của d3 với k = 0,65 (`colorK`): mỗi kênh nhân (1 / 0,7)^k. */
const BRIGHTER = Math.pow(1 / 0.7, 0.65);

type Rgb = [number, number, number];

function parse(color: string): Rgb {
  if (color.startsWith("rgb(")) {
    const [r, g, b] = color.slice(4, -1).split(",").map(Number);
    return [r, g, b];
  }
  const hex = color.slice(1);
  if (hex.length === 3) return [0, 1, 2].map((i) => parseInt(hex[i] + hex[i], 16)) as Rgb;
  return [0, 1, 2].map((i) => parseInt(hex.slice(2 * i, 2 * i + 2), 16)) as Rgb;
}

/** `rgb.toString()` của d3: làm tròn, kẹp vào 0–255. */
function format([r, g, b]: Rgb): string {
  const channel = (value: number) => Math.max(0, Math.min(255, Math.round(value) || 0));
  return `rgb(${channel(r)}, ${channel(g)}, ${channel(b)})`;
}

/** `rgb(interpolateRgb(from, to)(t)).toString()`. */
function mix(from: string, to: string, t: number): string {
  const a = parse(from);
  const b = parse(to);
  return format([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
}

/** `scalePow().exponent(0.6).domain([0, 2]).clamp(true)`, chưa đổi sang khoảng đích. */
function entropyShare(entropy: number): number {
  return Math.min(1, Math.pow(Math.max(0, entropy) / 2, 0.6));
}

/** Màu nhánh từ màu của node; `entropy` là NaN khi cột đang tô không có độ tin cậy. Entropy 0 coi như không có. */
export function branchColor(color: string, entropy: number): string {
  if (!entropy) return mix(color, BRANCH_GREY, BRANCH_MIX);
  return mix(color, BRANCH_GREY, 0.4 + 0.6 * entropyShare(entropy));
}

/** Màu viền của tip; với entropy thì pha về xám theo `tipOpacityFunction` (0 tới 0,9). */
export function tipColor(color: string, entropy: number): string {
  if (!entropy) return format(parse(color));
  return mix(color, BRANCH_GREY, 0.9 * entropyShare(entropy));
}

/** Lõi của tip: `rgb(color).brighter(0.65)`. */
export function brighter(color: string): string {
  const [r, g, b] = parse(color);
  return format([r * BRIGHTER, g * BRIGHTER, b * BRIGHTER]);
}

/** Màu nhấn khi rê chuột vào nhánh: qua HSL, độ bão hoà × 1,8, độ sáng ÷ 1,2 (`getEmphasizedColor`). */
export function emphasized(color: string): string {
  const [r, g, b] = parse(color).map((value) => value / 255);
  const min = Math.min(r, g, b);
  const max = Math.max(r, g, b);
  let h = NaN;
  let s = max - min;
  const l = (max + min) / 2;
  if (s) {
    if (r === max) h = (g - b) / s + (g < b ? 6 : 0);
    else if (g === max) h = (b - r) / s + 2;
    else h = (r - g) / s + 4;
    s /= l < 0.5 ? max + min : 2 - max - min;
    h *= 60;
  } else {
    s = l > 0 && l < 1 ? 0 : h;
  }
  s *= 1.8;
  const light = l / 1.2;
  const hue = (h % 360) + (h < 0 ? 360 : 0);
  const saturation = Number.isNaN(hue) || Number.isNaN(s) ? 0 : s;
  const m2 = light + (light < 0.5 ? light : 1 - light) * saturation;
  const m1 = 2 * light - m2;
  const toChannel = (angle: number) =>
    (angle < 60
      ? m1 + ((m2 - m1) * angle) / 60
      : angle < 180
        ? m2
        : angle < 240
          ? m1 + ((m2 - m1) * (240 - angle)) / 60
          : m1) * 255;
  return format([
    toChannel(hue >= 240 ? hue - 240 : hue + 120),
    toChannel(hue),
    toChannel(hue < 120 ? hue + 240 : hue - 120),
  ]);
}

/** Màu của từng nhánh (theo node) và từng tip (theo thứ tự tip). */
export interface Paint {
  branch: string[];
  tipStroke: string[];
  tipFill: string[];
}

/**
 * Màu của cả cây cho một cách tô. Cột chỉ có ở tip: nhánh trong không có giá trị (màu thiếu), như
 * `getTipColorAttribute` của Auspice. Cột có độ tin cậy (`colorByConfidence` của Auspice bật cho cột đó) pha màu theo
 * entropy của từng node.
 */
export function paintTree(
  tree: Pick<Tree, "nodeCount" | "tipCount" | "tipNode" | "tipOfNode">,
  coloring: Coloring | null,
  column: Pick<Column, "confidence" | "entropy"> | null,
): Paint {
  const { nodeCount, tipCount, tipNode, tipOfNode } = tree;
  if (!coloring) {
    return {
      branch: new Array<string>(nodeCount).fill(PLAIN_BRANCH),
      tipStroke: new Array<string>(tipCount).fill(PLAIN_BRANCH),
      tipFill: new Array<string>(tipCount).fill(PLAIN_TIP_FILL),
    };
  }
  const entropy = column?.confidence && column.entropy ? column.entropy : null;
  const colorOf = (slot: number) =>
    slot >= 0 && slot < coloring.colors.length ? coloring.colors[slot] : UNKNOWN_COLOR;
  const slotOfNode = (node: number) =>
    coloring.nodeSlots ? coloring.nodeSlots[node] : tipOfNode[node] >= 0 ? coloring.tipSlots[tipOfNode[node]] : -1;
  // Màu nhánh chỉ có vài giá trị (một mỗi màu) khi không pha theo entropy: tính một lần cho mỗi màu.
  const plainBranch = new Map<string, string>();
  const branch = new Array<string>(nodeCount);
  for (let i = 0; i < nodeCount; i++) {
    const color = colorOf(slotOfNode(i));
    if (entropy) {
      branch[i] = branchColor(color, entropy[i]);
    } else {
      let cached = plainBranch.get(color);
      if (cached === undefined) plainBranch.set(color, (cached = branchColor(color, NaN)));
      branch[i] = cached;
    }
  }
  const tipStroke = new Array<string>(tipCount);
  const tipFill = new Array<string>(tipCount);
  const fills = new Map<string, string>();
  for (let k = 0; k < tipCount; k++) {
    const color = colorOf(coloring.tipSlots[k]);
    const stroke = tipColor(color, entropy ? entropy[tipNode[k]] : NaN);
    let fill = fills.get(stroke);
    if (fill === undefined) fills.set(stroke, (fill = brighter(stroke)));
    tipStroke[k] = stroke;
    tipFill[k] = fill;
  }
  return { branch, tipStroke, tipFill };
}
