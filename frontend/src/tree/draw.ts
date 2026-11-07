import type { Guides } from "./axis";
import type { Positions } from "./layout";
import { emphasized, type Paint } from "./paint";
import type { Tree } from "./parse";
import type { View } from "./view";

/**
 * Vẽ cây lên Canvas 2D, như Auspice vẽ lên SVG (`specs/SPEC-viewer-hien-thi-auspice.md`): ba lớp theo thứ tự đoạn nối
 * dọc của node trong, thân nhánh, tip (các nhóm `branchTee`, `branchStem`, `tips` của `renderers.ts`).
 *
 * Auspice tạo vài phần tử SVG cho mỗi node. Ở đây trong mỗi lớp các nét được gom theo (màu, độ dày) để mỗi nhóm là một
 * lần `stroke`, và trong một màu, nét nào chỉ đi lại trên pixel mà một nét cùng màu, dày bằng hoặc hơn, đã đi qua thì
 * không được vẽ. Số lệnh vẽ của một khung hình vì thế bị chặn bởi số pixel của canvas, không tăng mãi theo số tip.
 * Khác Auspice: trong cùng một lớp, hai nét khác màu chồng lên nhau thì thứ tự là thứ tự nhóm, không phải thứ tự node.
 */

export interface Theme {
  /** Chữ của nhãn tip. */
  highlight: string;
  background: string;
  /** Đường lưới của trục (`majorGridStroke`) và chữ ghi mốc (`tickLabelFill`, cũng là màu của đường hồi quy). */
  guide: string;
  guideText: string;
  /** Mốc phụ của lưới ở bố cục clock (`minorGridStroke`). */
  minorGuide: string;
  /** Chữ của nhãn nhánh (`branchLabelFill`). */
  branchLabel: string;
  font: string;
}

export interface Scene {
  tree: Tree;
  positions: Positions;
  view: View;
  /** Kích thước canvas theo pixel CSS. */
  width: number;
  height: number;
  tipVisible: Uint8Array;
  nodeVisible: Uint8Array;
  /** Mã của cột đang tô ở từng tip, chỉ để tìm tip khớp dòng legend đang được rê chuột; `null` khi không tô màu. */
  tipCodes: Int32Array | null;
  /** Màu của từng nhánh và từng tip (`paintTree`). */
  paint: Paint;
  theme: Theme;
  hoverTip: number;
  /** Node có nhánh đang được rê chuột, -1 là không có. */
  hoverBranch: number;
  guides: Guides | null;
  /** Vẽ thanh khoảng tin cậy của ngày ở node (chỉ trục thời gian, bố cục chữ nhật). */
  showConfidence: boolean;
  /** Nhãn nhánh của loại đang chọn (`[node, nhãn]`); `null` là tắt nhãn nhánh. */
  branchLabels: readonly (readonly [number, string])[] | null;
  branchLabelKind: "clade" | "aa";
  /** "Show all labels" của Auspice (Phase 48): mọi node đang hiện có nhãn đều hiện nhãn, kể cả nhãn đè nhau. */
  showAllBranchLabels: boolean;
  /** Nhãn của từng tip (theo thứ tự tip, `null` là không nhãn); `null` là tắt nhãn tip. */
  tipLabels: readonly (string | null)[] | null;
  /** Mã đang được rê chuột trong legend: các tip mang mã đó được vẽ to (`tipRadiusOnLegendMatch`). */
  emphasisCode: number | null;
  /**
   * Tip của địa bàn đang được rê chuột trên bản đồ (1 là có), cũng được vẽ to như `updateTipRadii({ geoFilter })` của
   * Auspice (Phase 47); `null` khi không rê địa bàn nào.
   */
  emphasisTips: Uint8Array | null;
  /** Phần riêng của bố cục clock; `null` ở hai bố cục kia (và ở clock thì như hiện nhánh, không hồi quy). */
  clock: ClockScene | null;
}

/** Bố cục clock (`specs/SPEC-viewer-clock.md`). */
export interface ClockScene {
  /** `branches=hide` của Auspice: chỉ vẽ tip. */
  showBranches: boolean;
  /** Đường hồi quy theo đơn vị của dữ liệu (ngày thành độ phân kỳ); `null` là không vẽ. */
  regression: { slope: number; intercept: number } | null;
  /** Nhãn tốc độ ước lượng, và đường chân chữ của nó (pixel). */
  label: string;
  labelY: number;
}

export interface DrawStats {
  tipsVisible: number;
  /** Số tip được thể hiện trên canvas: mỗi ô pixel có tip được tính một lần. */
  tipsDrawn: number;
  /** Số đoạn nhánh thật sự được đưa vào path (thân nhánh và đoạn nối), sau khi bỏ những đoạn trùng pixel. */
  branchesDrawn: number;
  /** Thời gian vẽ nhánh và vẽ tip của khung hình này (mili giây). */
  branchMilliseconds: number;
  tipMilliseconds: number;
  /** Số tip được vẽ to vì legend hay bản đồ đang được rê chuột (trong khung nhìn). */
  tipsEmphasized: number;
  /** Số nhãn nhánh được vẽ. */
  branchLabelsDrawn: number;
}

/** Phần của Canvas 2D mà việc vẽ cây dùng tới; test thay nó bằng một bản ghi lại các lệnh vẽ. */
export type Surface = Pick<
  CanvasRenderingContext2D,
  | "beginPath"
  | "moveTo"
  | "lineTo"
  | "arc"
  | "stroke"
  | "fill"
  | "fillRect"
  | "fillText"
  | "measureText"
  | "fillStyle"
  | "strokeStyle"
  | "lineWidth"
  | "globalAlpha"
  | "lineCap"
  | "font"
  | "textAlign"
  | "textBaseline"
>;

/** Cách gom nét của một khung hình; chỉ đổi khi màu hay bộ lọc đổi, nên được giữ lại giữa các khung hình. */
interface Groups {
  paint: Paint | null;
  tipVisible: Uint8Array | null;
  tree: Tree | null;
  /** Các node theo thứ tự vẽ: theo màu, trong một màu nét dày trước. */
  nodes: Int32Array;
  /** Nhóm thứ r gồm `nodes[runStart[r]]` tới trước `nodes[runStart[r + 1]]`, cùng màu `runColor[r]`, dày `runWidth[r]`. */
  runStart: Int32Array;
  runColor: string[];
  runWidth: Float32Array;
  /** 1 khi nhóm bắt đầu một màu mới: bảng pixel đã phủ được xoá. */
  runFresh: Uint8Array;
  runCount: number;
  /** Màu của tip: mã màu của từng tip, rồi viền và lõi của từng mã. */
  tipSlot: Int32Array;
  tipStroke: string[];
  tipFill: string[];
}

/** Bộ đệm dùng lại giữa các khung hình, để mỗi lần vẽ không cấp phát mảng mới. */
export interface Scratch {
  /** Với mỗi ô của lưới tip: 0 là trống, còn lại là mã màu của tip chiếm ô đó, cộng 1. */
  cells: Int32Array;
  /** Danh sách đang gom (tip) và thứ tự của nó sau khi xếp theo màu. */
  items: Int32Array;
  sorted: Int32Array;
  bucket: Int32Array;
  /** Với mỗi node trong: khoảng (theo chiều xếp tip) mà các con của nó trải ra. */
  low: Float32Array;
  high: Float32Array;
  /** Mỗi hàng pixel một dãy bit, mỗi bit một pixel đã có thân nhánh đi qua trong lượt vẽ hiện tại. */
  rowBits: Uint32Array;
  /** Lượt vẽ gần nhất đã dùng tới hàng này; khác lượt hiện tại nghĩa là dãy bit của hàng còn là của lượt cũ. */
  rowPass: Int32Array;
  /** Như trên, cho từng cột pixel và các đoạn nối dọc. */
  columnBits: Uint32Array;
  columnPass: Int32Array;
  pass: number;
  /** Số tip đang hiện dưới mỗi node, độ dày nhánh (làm tròn tới 1 / WIDTH_STEPS pixel). */
  visibleBelow: Int32Array;
  widths: Float32Array;
  groups: Groups;
}

export function createScratch(): Scratch {
  return {
    cells: new Int32Array(0),
    items: new Int32Array(0),
    sorted: new Int32Array(0),
    bucket: new Int32Array(0),
    low: new Float32Array(0),
    high: new Float32Array(0),
    rowBits: new Uint32Array(0),
    rowPass: new Int32Array(0),
    columnBits: new Uint32Array(0),
    columnPass: new Int32Array(0),
    pass: 0,
    visibleBelow: new Int32Array(0),
    widths: new Float32Array(0),
    groups: {
      paint: null,
      tipVisible: null,
      tree: null,
      nodes: new Int32Array(0),
      runStart: new Int32Array(1),
      runColor: [],
      runWidth: new Float32Array(0),
      runFresh: new Uint8Array(0),
      runCount: 0,
      tipSlot: new Int32Array(0),
      tipStroke: [],
      tipFill: [],
    },
  };
}

const FULL_TURN = 2 * Math.PI;
const QUARTER_TURN = Math.PI / 2;
/** Đoạn ngắn hơn mức này (pixel) thì không nhìn thấy được và được bỏ qua. */
const TINY = 0.25;
/** Nét nằm ngoài khung nhìn quá mức này (pixel) thì không hiện ra, kể cả khi tính bề dày (tối đa 10 px) của nét. */
const OUTSIDE = 6;
/** Chiều cao dải ghi nhãn trục ở đáy canvas (bố cục chữ nhật và clock). */
export const AXIS_BAND = 24;
/** Độ rộng dải ghi nhãn trục dọc ở mép trái canvas (bố cục clock). */
export const LEFT_BAND = 52;
/** Đường hồi quy (`regressionWidth`) và cỡ chữ của nhãn tốc độ (`tickLabelSize + 8`). */
const REGRESSION_WIDTH = 6;
const REGRESSION_FONT = 20;
/** Nhãn tốc độ thu nhỏ tới cỡ này khi canvas hẹp; cách dải nhãn trục dọc và mép phải chừng này pixel. */
const REGRESSION_FONT_MIN = 12;
const REGRESSION_INSET = 16;
/** Bán kính tip (`tipRadius` của Auspice). Không đổi theo mức phóng: cây dày tip thì tip chồng lên nhau, như Auspice. */
export const TIP_RADIUS = 4;
/** Tip khớp dòng legend đang được rê chuột (`tipRadiusOnLegendMatch`). */
export const TIP_RADIUS_EMPHASIS = 7;
/** Tip đang được rê chuột: bán kính cộng 4 (`onTipHover`). */
export const TIP_RADIUS_HOVER = TIP_RADIUS + 4;
/** Độ dày của nhánh không dẫn tới tip nào đang hiện. */
const MUTED_WIDTH = 0.5;
/** Độ dày được làm tròn tới 1 / WIDTH_STEPS pixel để gom lệnh vẽ; độ dày lớn nhất là 10 px. */
const WIDTH_STEPS = 4;
const WIDTH_BUCKETS = 10 * WIDTH_STEPS + 1;
/** Độ mờ của thanh CI (`drawSingleCI`). */
const CONFIDENCE_ALPHA = 0.5;
/** Nhãn nhánh hiện khi nhánh có hơn tỉ lệ này của số tip đang hiện trong khung nhìn (Auspice: 0,03). */
const BRANCH_LABEL_SHARE = 0.03;
/** Khoảng cách nhỏ nhất giữa hai nhãn nhánh, và giữa nhãn với mép trái của canvas. */
const BRANCH_LABEL_GAP = 2;
/** Nhãn tip hiện khi số tip đang hiện trong khung nhìn ít hơn mức này (Auspice: `tipLabelBreakL1`). */
const TIP_LABEL_LIMIT = 75;

/**
 * Số tip đang hiện dưới mỗi node. Cha đứng trước con, nên duyệt ngược là cộng xong các con trước khi tới cha. Cây đã
 * tách (`owner`): gốc của một cây con không cộng vào cha cũ, như Auspice tính lại số tip sau khi tách.
 */
function countVisibleBelow(tree: Tree, tipVisible: Uint8Array, out: Int32Array, owner: Int32Array | null): Int32Array {
  const { parent, tipOfNode, nodeCount } = tree;
  out.fill(0, 0, nodeCount);
  for (let i = nodeCount - 1; i >= 0; i--) {
    const tip = tipOfNode[i];
    if (tip >= 0 && tipVisible[tip]) out[i] += 1;
    if (parent[i] >= 0 && !(owner && owner[i] === i)) out[parent[i]] += out[i];
  }
  return out;
}

/**
 * Độ dày nhánh như `calcBranchThickness` của Auspice: `1 + 9 × sqrt((n + 5) / (N + 5))` pixel, `n` là số tip đang
 * hiện dưới node, `N` là số tip đang hiện của cả cây; nhánh không dẫn tới tip nào đang hiện dày 0,5 px.
 */
export function branchWidths(
  tree: Tree,
  tipVisible: Uint8Array,
  out: Float32Array = new Float32Array(tree.nodeCount),
  below: Int32Array = new Int32Array(tree.nodeCount),
  owner: Int32Array | null = null,
): Float32Array {
  countVisibleBelow(tree, tipVisible, below, owner);
  let total = below[0];
  if (owner) {
    total = 0;
    for (let k = 0; k < tree.tipCount; k++) total += tipVisible[k];
  }
  for (let i = 0; i < tree.nodeCount; i++) {
    out[i] = below[i] > 0 ? 1 + 9 * Math.sqrt((below[i] + 5) / (total + 5)) : MUTED_WIDTH;
  }
  return out;
}

/** Độ dày của thanh CI theo độ dày nhánh (`calcConfidenceWidth` của Auspice). */
function confidenceWidth(width: number): number {
  return width === 1 ? 0 : width > 6 ? width + 6 : width * 2;
}

/**
 * Với mỗi node trong, tìm khoảng mà mọi con của nó trải ra theo chiều xếp tip (toạ độ y trong bố cục chữ nhật, góc
 * trong bố cục toả tròn), như `displayOrderRange` của Auspice. Đoạn nối của node đó phủ đúng khoảng này.
 */
function childExtents(scene: Scene, scratch: Scratch): void {
  const { tree, positions } = scene;
  const { parent, nodeCount } = tree;
  const across = positions.angle ?? positions.y;
  if (scratch.low.length < nodeCount) {
    scratch.low = new Float32Array(nodeCount);
    scratch.high = new Float32Array(nodeCount);
  }
  const { low, high } = scratch;
  const { owner } = positions;
  low.fill(Infinity, 0, nodeCount);
  high.fill(-Infinity, 0, nodeCount);
  for (let i = 1; i < nodeCount; i++) {
    // Gốc của một cây con (cây đã tách) không nối dọc về cha cũ.
    if (owner && owner[i] === i) continue;
    const up = parent[i];
    const at = across[i];
    if (at < low[up]) low[up] = at;
    if (at > high[up]) high[up] = at;
  }
}

function clampIndex(value: number, count: number): number {
  const index = Math.floor(value);
  return index < 0 ? 0 : index >= count ? count - 1 : index;
}

/**
 * Đánh dấu các bit từ `first` tới `last` (tính cả hai đầu) của dãy bit bắt đầu ở từ `base`. Trả `true` nếu có ít
 * nhất một bit trước đó chưa được đánh dấu, tức đoạn này phủ thêm pixel mới và cần được vẽ.
 */
export function claimBits(bits: Uint32Array, base: number, first: number, last: number): boolean {
  const firstWord = first >> 5;
  const lastWord = last >> 5;
  let fresh = false;
  for (let word = firstWord; word <= lastWord; word++) {
    // Mặt nạ là số nguyên 32 bit có dấu (-1 là cả 32 bit), cắt bớt ở từ đầu và từ cuối của đoạn.
    let mask = -1;
    if (word === firstWord) mask &= -1 << (first & 31);
    if (word === lastWord) mask &= -1 >>> (31 - (last & 31));
    const current = bits[base + word] | 0;
    if ((current & mask) !== mask) {
      fresh = true;
      bits[base + word] = current | mask;
    }
  }
  return fresh;
}

/** Chuẩn bị các dãy bit cho một lượt vẽ nhánh mới trên canvas `columns` × `rows` pixel; trả về số của lượt. */
function beginCoverage(scratch: Scratch, rows: number, columns: number, fresh: boolean): number {
  const rowWords = (columns + 31) >> 5;
  const columnWords = (rows + 31) >> 5;
  if (scratch.rowBits.length < rows * rowWords) scratch.rowBits = new Uint32Array(rows * rowWords);
  if (scratch.rowPass.length < rows) scratch.rowPass = new Int32Array(rows);
  if (scratch.columnBits.length < columns * columnWords) scratch.columnBits = new Uint32Array(columns * columnWords);
  if (scratch.columnPass.length < columns) scratch.columnPass = new Int32Array(columns);
  // Không xoá cả bảng ở mỗi lượt (mỗi màu nhánh là một lượt): hàng nào được dùng tới mới xoá, khi số lượt ghi
  // ở hàng đó khác lượt hiện tại. `fresh = false` tiếp tục lượt trước (các độ dày của cùng một màu).
  if (fresh) scratch.pass += 1;
  return scratch.pass;
}

/** Phần của mặt phẳng cực (quanh tâm cây) mà khung nhìn chạm tới. */
export interface Sector {
  /** Khoảng cách nhỏ nhất và lớn nhất từ tâm tới một điểm của khung nhìn (pixel). */
  nearest: number;
  farthest: number;
  /** Góc bắt đầu và độ mở (radian) của hình quạt chứa khung nhìn; độ mở 2π khi tâm nằm trong khung nhìn. */
  from: number;
  sweep: number;
}

/** Hình quạt nhỏ nhất quanh tâm (centerX, centerY) chứa khung nhìn [0, width] × [0, height]. */
export function visibleSector(centerX: number, centerY: number, width: number, height: number): Sector {
  const farthest = Math.max(
    Math.hypot(centerX, centerY),
    Math.hypot(width - centerX, centerY),
    Math.hypot(centerX, height - centerY),
    Math.hypot(width - centerX, height - centerY),
  );
  const outsideX = centerX < 0 ? -centerX : centerX > width ? centerX - width : 0;
  const outsideY = centerY < 0 ? -centerY : centerY > height ? centerY - height : 0;
  if (outsideX === 0 && outsideY === 0) return { nearest: 0, farthest, from: 0, sweep: FULL_TURN };

  // Tâm nằm ngoài: khung nhìn chắn một góc nhỏ hơn nửa vòng, giữa hai góc xa nhau nhất trong bốn góc của nó,
  // tính lệch so với hướng từ tâm tới giữa khung nhìn.
  const toward = Math.atan2(height / 2 - centerY, width / 2 - centerX);
  let least = Infinity;
  let most = -Infinity;
  for (const cornerX of [0, width]) {
    for (const cornerY of [0, height]) {
      let offset = Math.atan2(cornerY - centerY, cornerX - centerX) - toward;
      if (offset > Math.PI) offset -= FULL_TURN;
      else if (offset < -Math.PI) offset += FULL_TURN;
      if (offset < least) least = offset;
      if (offset > most) most = offset;
    }
  }
  return { nearest: Math.hypot(outsideX, outsideY), farthest, from: toward + least, sweep: most - least };
}

/** Đưa hiệu của hai góc về khoảng [0, 2π). */
function turnFrom(angle: number, from: number): number {
  const offset = angle - from;
  return offset - Math.floor(offset / FULL_TURN) * FULL_TURN;
}

/**
 * Chỉ số node xếp theo khoá tăng dần, cùng khoá thì theo chỉ số node: đúng thứ tự của `sort` theo (khoá, chỉ số).
 * Khoá là số nguyên nhỏ trong [0, keyCount) (mã màu × mức độ dày), nên dùng sắp xếp đếm: hai vòng lặp thay cho một
 * phép so sánh gọi qua hàm cho mỗi cặp, chỗ tốn nhất của việc gom nét ở cây hàng chục nghìn node.
 */
export function orderByKey(keys: Int32Array, keyCount: number): Int32Array {
  const count = keys.length;
  const next = new Int32Array(keyCount + 1);
  for (let i = 0; i < count; i++) next[keys[i] + 1]++;
  for (let key = 1; key <= keyCount; key++) next[key] += next[key - 1];
  // Sau vòng trên, `next[k]` là vị trí đầu tiên của khoá k; duyệt node theo thứ tự nên cùng khoá giữ thứ tự node.
  const order = new Int32Array(count);
  for (let i = 0; i < count; i++) order[next[keys[i]]++] = i;
  return order;
}

/**
 * Gom nét cho một màu và một bộ lọc: xếp node theo (màu, độ dày giảm dần), và mã màu cho tip. Chỉ làm lại khi màu, bộ
 * lọc hay cây đổi.
 */
function prepareGroups(scene: Scene, scratch: Scratch): Groups {
  const { tree, paint, tipVisible } = scene;
  const groups = scratch.groups;
  if (groups.paint === paint && groups.tipVisible === tipVisible && groups.tree === tree) return groups;
  const { nodeCount, tipCount } = tree;
  const { widths } = scratch;

  const slotOf = new Map<string, number>();
  const colorOfSlot: string[] = [];
  const keys = new Int32Array(nodeCount);
  for (let i = 0; i < nodeCount; i++) {
    const color = paint.branch[i];
    let slot = slotOf.get(color);
    if (slot === undefined) {
      slot = colorOfSlot.length;
      slotOf.set(color, slot);
      colorOfSlot.push(color);
    }
    // Trong một màu, nét dày trước: nét mảnh hơn nằm trọn trên pixel đã phủ thì được bỏ.
    keys[i] = slot * WIDTH_BUCKETS + (WIDTH_BUCKETS - 1 - Math.round(widths[i] * WIDTH_STEPS));
  }
  const nodes = orderByKey(keys, colorOfSlot.length * WIDTH_BUCKETS);

  const runStart: number[] = [];
  const runColor: string[] = [];
  const runWidth: number[] = [];
  const runFresh: number[] = [];
  for (let k = 0; k < nodeCount; k++) {
    const key = keys[nodes[k]];
    if (k > 0 && key === keys[nodes[k - 1]]) continue;
    const slot = Math.floor(key / WIDTH_BUCKETS);
    runStart.push(k);
    runColor.push(colorOfSlot[slot]);
    runWidth.push((WIDTH_BUCKETS - 1 - (key - slot * WIDTH_BUCKETS)) / WIDTH_STEPS);
    runFresh.push(k === 0 || Math.floor(keys[nodes[k - 1]] / WIDTH_BUCKETS) !== slot ? 1 : 0);
  }
  runStart.push(nodeCount);

  const tipSlotOf = new Map<string, number>();
  const tipStroke: string[] = [];
  const tipFill: string[] = [];
  const tipSlot = new Int32Array(tipCount);
  for (let k = 0; k < tipCount; k++) {
    const stroke = paint.tipStroke[k];
    let slot = tipSlotOf.get(stroke);
    if (slot === undefined) {
      slot = tipStroke.length;
      tipSlotOf.set(stroke, slot);
      tipStroke.push(stroke);
      tipFill.push(paint.tipFill[k]);
    }
    tipSlot[k] = slot;
  }

  Object.assign(groups, {
    paint,
    tipVisible,
    tree,
    nodes,
    runStart: Int32Array.from(runStart),
    runColor,
    runWidth: Float32Array.from(runWidth),
    runFresh: Uint8Array.from(runFresh),
    runCount: runColor.length,
    tipSlot,
    tipStroke,
    tipFill,
  });
  return groups;
}

/**
 * Đưa vào path đoạn nối của các node trong `nodes[start]` tới `nodes[end - 1]`: một đoạn dọc ở vị trí của node, phủ
 * mọi con (bố cục chữ nhật), hoặc một cung ở bán kính của node (toả tròn). Phải gọi `childExtents` trước đó.
 * `fresh = false`: đoạn nào chỉ phủ lại pixel mà lượt trước của cùng màu đã phủ thì bỏ.
 */
function traceTees(
  ctx: Surface,
  scene: Scene,
  scratch: Scratch,
  nodes: Int32Array,
  start: number,
  end: number,
  fresh: boolean,
): number {
  const { positions, view, width, height } = scene;
  const { x, along, angle } = positions;
  const { scaleX, scaleY, offsetX, offsetY } = view;
  const { low, high } = scratch;
  let count = 0;
  ctx.beginPath();

  if (angle === null) {
    const rows = Math.max(1, Math.ceil(height));
    const columns = Math.max(1, Math.ceil(width));
    const columnWords = (rows + 31) >> 5;
    const pass = beginCoverage(scratch, rows, columns, fresh);
    const { columnBits, columnPass } = scratch;
    for (let k = start; k < end; k++) {
      const p = nodes[k];
      if (!(low[p] <= high[p])) continue;
      const px = offsetX + x[p] * scaleX;
      if (px < -OUTSIDE || px > width + OUTSIDE) continue;
      const from = offsetY + low[p] * scaleY;
      const to = offsetY + high[p] * scaleY;
      if (to < -OUTSIDE || from > height + OUTSIDE || to - from < TINY) continue;
      const column = clampIndex(px, columns);
      const base = column * columnWords;
      if (columnPass[column] !== pass) {
        columnBits.fill(0, base, base + columnWords);
        columnPass[column] = pass;
      }
      if (!claimBits(columnBits, base, clampIndex(from, rows), clampIndex(to, rows))) continue;
      ctx.moveTo(px, from);
      ctx.lineTo(px, to);
      count++;
    }
    return count;
  }

  const centerX = offsetX + 0.5 * scaleX;
  const centerY = offsetY + 0.5 * scaleY;
  const unit = 0.5 * scaleX;
  const radial = radialFrame(scene, scratch, fresh);
  const { nearest, farthest, sectorFrom, sweep, perRay, rays, rings, pass, clipped } = radial;
  const ringWords = (rays + 31) >> 5;
  const { columnBits: ringBits, columnPass: ringPass } = scratch;
  for (let k = start; k < end; k++) {
    const p = nodes[k];
    if (!(low[p] <= high[p])) continue;
    const radius = along[p] * unit;
    if (radius < nearest - 1 || radius > farthest + 1) continue;
    const from = low[p];
    const to = high[p];
    const span = to - from;
    if (span * radius < TINY) continue;
    // Phần của cung nằm trong hình quạt: bắt đầu ở trong, hoặc bắt đầu ở ngoài rồi vòng qua mốc 0 để vào.
    const turn = turnFrom(from, sectorFrom);
    let first: number;
    let last: number;
    if (turn <= sweep) {
      first = turn;
      last = turn + span < sweep ? turn + span : sweep;
    } else if (turn + span >= FULL_TURN) {
      first = 0;
      last = turn + span - FULL_TURN < sweep ? turn + span - FULL_TURN : sweep;
    } else {
      continue;
    }
    // Cung vừa bắt đầu trong hình quạt vừa vòng lại vào nó lần nữa (cung gần trọn vòng, hình quạt hẹp) chiếm
    // hai đoạn tia rời nhau; trường hợp hiếm này luôn được vẽ, không ghi vào bảng.
    const twice = turn <= sweep && sweep < FULL_TURN && turn + span >= FULL_TURN;
    if (!twice) {
      const ring = clampIndex(radius - nearest, rings);
      const base = ring * ringWords;
      if (ringPass[ring] !== pass) {
        ringBits.fill(0, base, base + ringWords);
        ringPass[ring] = pass;
      }
      if (!claimBits(ringBits, base, clampIndex(first / perRay, rays), clampIndex(last / perRay, rays))) continue;
    }
    const fromX = centerX + radius * Math.cos(from);
    const fromY = centerY + radius * Math.sin(from);
    if (clipped) {
      // Hộp bao của cung: hai đầu mút, cùng điểm thấp nhất, trái nhất, cao nhất của vòng tròn nếu cung đi qua
      // (góc π/2, π, 3π/2; cung không đi qua góc 0 vì góc của mọi node nằm trong [0, 2π)).
      const toX = centerX + radius * Math.cos(to);
      const toY = centerY + radius * Math.sin(to);
      const minX = from <= Math.PI && to >= Math.PI ? centerX - radius : fromX < toX ? fromX : toX;
      const maxX = fromX > toX ? fromX : toX;
      const maxY = from <= QUARTER_TURN && to >= QUARTER_TURN ? centerY + radius : fromY > toY ? fromY : toY;
      const minY = from <= 3 * QUARTER_TURN && to >= 3 * QUARTER_TURN ? centerY - radius : fromY < toY ? fromY : toY;
      if (maxX < -OUTSIDE || minX > width + OUTSIDE || maxY < -OUTSIDE || minY > height + OUTSIDE) continue;
    }
    ctx.moveTo(fromX, fromY);
    ctx.arc(centerX, centerY, radius, from, to);
    count++;
  }
  return count;
}

interface RadialFrame {
  nearest: number;
  farthest: number;
  sectorFrom: number;
  sweep: number;
  perRay: number;
  rays: number;
  rings: number;
  pass: number;
  clipped: boolean;
}

/**
 * Lưới ô cực của bố cục toả tròn: chỉ phần của cây nằm trong hình quạt chứa khung nhìn mới cần xét. Trong hình quạt
 * đó, mỗi "tia" rộng một pixel ở chỗ xa tâm nhất mà một nhánh có thể hiện ra (mép xa của khung nhìn, hoặc vòng ngoài
 * cùng của cây nếu nó gần hơn), mỗi "vòng" dày một pixel. Một thân nhánh chiếm vài vòng trên một tia, một đoạn nối
 * chiếm vài tia trên một vòng; như ở bố cục chữ nhật, đoạn nào không phủ thêm ô nào thì bỏ.
 */
function radialFrame(scene: Scene, scratch: Scratch, fresh: boolean): RadialFrame {
  const { view, width, height } = scene;
  const centerX = view.offsetX + 0.5 * view.scaleX;
  const centerY = view.offsetY + 0.5 * view.scaleY;
  const unit = 0.5 * view.scaleX;
  const { nearest, farthest, from: sectorFrom, sweep } = visibleSector(centerX, centerY, width, height);
  const perRay = 1 / Math.max(1, Math.min(farthest, unit));
  const rays = Math.ceil(sweep / perRay) + 1;
  const rings = Math.ceil(farthest - nearest) + 1;
  const pass = beginCoverage(scratch, rays, rings, fresh);
  // Hình quạt rộng hơn khung nhìn (nó là cả vòng tròn khi tâm cây nằm trong khung nhìn). Khi cây không nằm trọn
  // trong khung nhìn, từng nét còn được so với bốn cạnh của khung nhìn, nới ra `OUTSIDE` pixel.
  const clipped = centerX - unit < 0 || centerX + unit > width || centerY - unit < 0 || centerY + unit > height;
  return { nearest, farthest, sectorFrom, sweep, perRay, rays, rings, pass, clipped };
}

/**
 * Đưa vào path thân nhánh của các node `nodes[start]` tới `nodes[end - 1]`: từ vị trí của cha, lùi thêm nửa phần
 * chênh độ dày giữa cha và node (để thân bắt đầu ở mép đoạn nối của cha, như `stem_offset` của Auspice), tới vị trí
 * của node.
 */
function traceStems(
  ctx: Surface,
  scene: Scene,
  scratch: Scratch,
  nodes: Int32Array,
  start: number,
  end: number,
  fresh: boolean,
): number {
  const { tree, positions, view, width, height } = scene;
  const { parent } = tree;
  const { x, y, along, angle } = positions;
  const { scaleX, scaleY, offsetX, offsetY } = view;
  const { widths } = scratch;
  let count = 0;
  ctx.beginPath();

  if (angle === null) {
    const rows = Math.max(1, Math.ceil(height));
    const columns = Math.max(1, Math.ceil(width));
    const rowWords = (columns + 31) >> 5;
    const pass = beginCoverage(scratch, rows, columns, fresh);
    const { rowBits, rowPass } = scratch;
    for (let k = start; k < end; k++) {
      const i = nodes[k];
      // Gốc không có thân nhánh.
      if (i === 0) continue;
      const py = offsetY + y[i] * scaleY;
      if (py < -OUTSIDE || py > height + OUTSIDE) continue;
      const x0 = offsetX + x[parent[i]] * scaleX - 0.5 * (widths[parent[i]] - widths[i]);
      const x1 = offsetX + x[i] * scaleX;
      const from = x0 < x1 ? x0 : x1;
      const to = x0 < x1 ? x1 : x0;
      if (to < -OUTSIDE || from > width + OUTSIDE || to - from < TINY) continue;
      const row = clampIndex(py, rows);
      const base = row * rowWords;
      if (rowPass[row] !== pass) {
        rowBits.fill(0, base, base + rowWords);
        rowPass[row] = pass;
      }
      if (!claimBits(rowBits, base, clampIndex(from, columns), clampIndex(to, columns))) continue;
      ctx.moveTo(x0, py);
      ctx.lineTo(x1, py);
      count++;
    }
    return count;
  }

  const centerX = offsetX + 0.5 * scaleX;
  const centerY = offsetY + 0.5 * scaleY;
  const unit = 0.5 * scaleX;
  const { nearest, farthest, sectorFrom, sweep, perRay, rays, rings, pass, clipped } = radialFrame(
    scene,
    scratch,
    fresh,
  );
  const rayWords = (rings + 31) >> 5;
  const { rowBits: rayBits, rowPass: rayPass } = scratch;
  for (let k = start; k < end; k++) {
    const i = nodes[k];
    if (i === 0) continue;
    const turn = turnFrom(angle[i], sectorFrom);
    if (turn > sweep) continue;
    const inner = along[parent[i]] * unit - 0.5 * (widths[parent[i]] - widths[i]);
    const outer = along[i] * unit;
    const near = inner < outer ? inner : outer;
    const far = inner < outer ? outer : inner;
    if (far < nearest || near > farthest || far - near < TINY) continue;
    const x1 = offsetX + x[i] * scaleX;
    const y1 = offsetY + y[i] * scaleY;
    // Điểm đầu nằm trên cùng tia với node, ở bán kính `inner`; không cần tính sin, cos.
    const ratio = along[i] > 0 ? inner / (along[i] * unit) : 0;
    const x0 = centerX + (x1 - centerX) * ratio;
    const y0 = centerY + (y1 - centerY) * ratio;
    // Hai đầu cùng nằm ngoài một cạnh của khung nhìn thì cả đoạn thẳng nằm ngoài.
    if (
      clipped &&
      ((x0 < -OUTSIDE && x1 < -OUTSIDE) ||
        (x0 > width + OUTSIDE && x1 > width + OUTSIDE) ||
        (y0 < -OUTSIDE && y1 < -OUTSIDE) ||
        (y0 > height + OUTSIDE && y1 > height + OUTSIDE))
    ) {
      continue;
    }
    const ray = clampIndex(turn / perRay, rays);
    const base = ray * rayWords;
    if (rayPass[ray] !== pass) {
      rayBits.fill(0, base, base + rayWords);
      rayPass[ray] = pass;
    }
    if (!claimBits(rayBits, base, clampIndex(near - nearest, rings), clampIndex(far - nearest, rings))) continue;
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    count++;
  }
  return count;
}

/**
 * Đưa vào path nhánh của bố cục clock cho các node `nodes[start]` tới `nodes[end - 1]`: một đoạn thẳng từ điểm của cha
 * tới điểm của node (`d.branch` của Auspice cho clock). Khác hai bố cục kia, đoạn chéo không được gom theo pixel.
 */
function traceLines(ctx: Surface, scene: Scene, nodes: Int32Array, start: number, end: number): number {
  const { tree, positions, view, width, height } = scene;
  const { parent } = tree;
  const { x, y } = positions;
  const { scaleX, scaleY, offsetX, offsetY } = view;
  let count = 0;
  ctx.beginPath();
  for (let k = start; k < end; k++) {
    const i = nodes[k];
    if (i === 0) continue;
    const x0 = offsetX + x[parent[i]] * scaleX;
    const y0 = offsetY + y[parent[i]] * scaleY;
    const x1 = offsetX + x[i] * scaleX;
    const y1 = offsetY + y[i] * scaleY;
    // Hai đầu cùng nằm ngoài một cạnh của khung nhìn thì cả đoạn nằm ngoài.
    if (
      (x0 < -OUTSIDE && x1 < -OUTSIDE) ||
      (x0 > width + OUTSIDE && x1 > width + OUTSIDE) ||
      (y0 < -OUTSIDE && y1 < -OUTSIDE) ||
      (y0 > height + OUTSIDE && y1 > height + OUTSIDE)
    ) {
      continue;
    }
    if (Math.abs(x1 - x0) + Math.abs(y1 - y0) < TINY) continue;
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    count++;
  }
  return count;
}

/** Đưa vào path thanh CI của các node `nodes[start]` tới `nodes[end - 1]`; trả về số thanh. */
function traceConfidence(ctx: Surface, scene: Scene, nodes: Int32Array, start: number, end: number): number {
  const { tree, positions, view, width, height } = scene;
  const span = positions.max - positions.min;
  if (!(span > 0)) return 0;
  const toX = (value: number) => view.offsetX + ((value - positions.min) / span) * view.scaleX;
  let count = 0;
  ctx.beginPath();
  for (let k = start; k < end; k++) {
    const i = nodes[k];
    const lower = tree.numDateLower[i];
    const upper = tree.numDateUpper[i];
    if (!(upper > lower)) continue;
    const py = view.offsetY + positions.y[i] * view.scaleY;
    const x0 = toX(lower);
    const x1 = toX(upper);
    if (py < -OUTSIDE || py > height + OUTSIDE || x1 < 0 || x0 > width || x1 - x0 < TINY) continue;
    ctx.moveTo(x0, py);
    ctx.lineTo(x1, py);
    count++;
  }
  return count;
}

function drawBranches(ctx: Surface, scene: Scene, scratch: Scratch, groups: Groups): number {
  const { nodes, runStart, runColor, runWidth, runFresh, runCount } = groups;
  let count = 0;
  if (scene.positions.layout === "clock") {
    if (scene.clock?.showBranches === false) return 0;
    ctx.lineCap = "round";
    for (let r = 0; r < runCount; r++) {
      const traced = traceLines(ctx, scene, nodes, runStart[r], runStart[r + 1]);
      if (traced === 0) continue;
      count += traced;
      ctx.strokeStyle = runColor[r];
      ctx.lineWidth = runWidth[r];
      ctx.stroke();
    }
    return count;
  }
  childExtents(scene, scratch);
  // Lớp 1: đoạn nối, đầu bằng (mặc định của SVG). Lớp 2: thân nhánh, đầu tròn, đè lên đoạn nối.
  for (const [trace, cap] of [
    [traceTees, "butt"],
    [traceStems, "round"],
  ] as const) {
    ctx.lineCap = cap;
    for (let r = 0; r < runCount; r++) {
      const traced = trace(ctx, scene, scratch, nodes, runStart[r], runStart[r + 1], runFresh[r] === 1);
      if (traced === 0) continue;
      count += traced;
      ctx.strokeStyle = runColor[r];
      ctx.lineWidth = runWidth[r];
      ctx.stroke();
    }
  }
  return count;
}

/** Nhánh đang được rê chuột: đoạn nối và thân của node đó vẽ lại bằng màu nhấn (`branchStrokeForHover`). */
function drawHoveredBranch(ctx: Surface, scene: Scene, scratch: Scratch): void {
  const node = scene.hoverBranch;
  if (node < 0 || node >= scene.tree.nodeCount) return;
  const only = Int32Array.of(node);
  ctx.strokeStyle = emphasized(scene.paint.branch[node]);
  ctx.lineWidth = scratch.widths[node];
  if (scene.positions.layout === "clock") {
    if (scene.clock?.showBranches === false) return;
    ctx.lineCap = "round";
    if (traceLines(ctx, scene, only, 0, 1) > 0) ctx.stroke();
    return;
  }
  for (const [trace, cap] of [
    [traceTees, "butt"],
    [traceStems, "round"],
  ] as const) {
    ctx.lineCap = cap;
    if (trace(ctx, scene, scratch, only, 0, 1, true) > 0) ctx.stroke();
  }
}

/** Thanh CI: của mọi node khi bật, hoặc chỉ của nhánh đang được rê chuột khi tắt (`onBranchHover`). */
function drawConfidence(ctx: Surface, scene: Scene, scratch: Scratch, groups: Groups): void {
  const { positions, showConfidence, hoverBranch } = scene;
  if (positions.layout !== "rect" || positions.axis !== "time") return;
  ctx.lineCap = "butt";
  ctx.globalAlpha = CONFIDENCE_ALPHA;
  if (showConfidence) {
    const { nodes, runStart, runColor, runWidth, runCount } = groups;
    for (let r = 0; r < runCount; r++) {
      const barWidth = confidenceWidth(runWidth[r]);
      if (barWidth === 0) continue;
      if (traceConfidence(ctx, scene, nodes, runStart[r], runStart[r + 1]) === 0) continue;
      ctx.strokeStyle = runColor[r];
      ctx.lineWidth = barWidth;
      ctx.stroke();
    }
  } else if (hoverBranch >= 0 && hoverBranch < scene.tree.nodeCount) {
    const barWidth = confidenceWidth(scratch.widths[hoverBranch]);
    if (barWidth > 0 && traceConfidence(ctx, scene, Int32Array.of(hoverBranch), 0, 1) > 0) {
      ctx.strokeStyle = scene.paint.branch[hoverBranch];
      ctx.lineWidth = barWidth;
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}

/** Xếp `count` mục theo mã màu bằng sắp xếp đếm; `slotOf(n)` là mã màu của mục thứ n. Trả về mảng mốc. */
function sortBySlot(scratch: Scratch, count: number, slots: number, slotOf: (n: number) => number): Int32Array {
  const { sorted, bucket } = scratch;
  bucket.fill(0, 0, slots + 1);
  for (let n = 0; n < count; n++) bucket[slotOf(n) + 1]++;
  for (let slot = 1; slot <= slots; slot++) bucket[slot] += bucket[slot - 1];
  // Sau vòng này `bucket[s]` là vị trí kết thúc của các mục có mã s.
  for (let n = 0; n < count; n++) sorted[bucket[slotOf(n)]++] = n;
  return bucket;
}

interface TipCounts {
  visible: number;
  drawn: number;
  /** Tip nằm trong khung nhìn: mọi tip, và chỉ tip đang hiện. */
  inView: number;
  visibleInView: number;
}

function drawTips(ctx: Surface, scene: Scene, scratch: Scratch, groups: Groups): TipCounts {
  const { tree, positions, view, width, height, tipVisible } = scene;
  const { tipNode, tipCount } = tree;
  const { x, y } = positions;
  const { scaleX, scaleY, offsetX, offsetY } = view;
  const { tipSlot, tipStroke, tipFill } = groups;
  const slots = tipStroke.length;

  // Mỗi ô 2 × 2 pixel nhiều nhất một tip: tip bán kính 4 px lệch nhau dưới 2 px thì gần như trùng nhau, nên cây
  // lớn chỉ vẽ theo số ô của canvas chứ không theo số tip. Tip được vẽ ở đúng vị trí của nó.
  const gridWidth = (Math.ceil(width) >> 1) + 1;
  const gridHeight = (Math.ceil(height) >> 1) + 1;
  if (scratch.cells.length < gridWidth * gridHeight) scratch.cells = new Int32Array(gridWidth * gridHeight);
  else scratch.cells.fill(0, 0, gridWidth * gridHeight);
  if (scratch.items.length < tipCount) {
    scratch.items = new Int32Array(tipCount);
    scratch.sorted = new Int32Array(tipCount);
  }
  if (scratch.bucket.length < slots + 1) scratch.bucket = new Int32Array(slots + 1);
  const { cells, items, sorted } = scratch;

  const counts: TipCounts = { visible: 0, drawn: 0, inView: 0, visibleInView: 0 };
  for (let k = 0; k < tipCount; k++) {
    const shown = tipVisible[k] === 1;
    if (shown) counts.visible++;
    const node = tipNode[k];
    const px = offsetX + x[node] * scaleX;
    const py = offsetY + y[node] * scaleY;
    if (px < 0 || py < 0 || px >= width || py >= height) continue;
    counts.inView++;
    if (!shown) continue;
    counts.visibleInView++;
    const at = (py >> 1) * gridWidth + (px >> 1);
    if (cells[at] !== 0) continue;
    cells[at] = tipSlot[k] + 1;
    items[counts.drawn++] = k;
  }

  // Gom theo màu: mỗi màu tô lõi một lần rồi viền 1 px một lần (`tipStrokeWidth`).
  const ends = sortBySlot(scratch, counts.drawn, slots, (n) => tipSlot[items[n]]);
  ctx.lineWidth = 1;
  let from = 0;
  for (let slot = 0; slot < slots; slot++) {
    const to = ends[slot];
    if (to > from) {
      ctx.beginPath();
      for (let n = from; n < to; n++) {
        const node = tipNode[items[sorted[n]]];
        const px = offsetX + x[node] * scaleX;
        const py = offsetY + y[node] * scaleY;
        ctx.moveTo(px + TIP_RADIUS, py);
        ctx.arc(px, py, TIP_RADIUS, 0, FULL_TURN);
      }
      ctx.fillStyle = tipFill[slot];
      ctx.fill();
      ctx.strokeStyle = tipStroke[slot];
      ctx.stroke();
    }
    from = to;
  }
  return counts;
}

/** Vẽ lại một tip với bán kính khác, cùng lõi và viền. */
function redrawTip(ctx: Surface, scene: Scene, tip: number, radius: number): void {
  const node = scene.tree.tipNode[tip];
  const px = scene.view.offsetX + scene.positions.x[node] * scene.view.scaleX;
  const py = scene.view.offsetY + scene.positions.y[node] * scene.view.scaleY;
  ctx.beginPath();
  ctx.moveTo(px + radius, py);
  ctx.arc(px, py, radius, 0, FULL_TURN);
  ctx.fillStyle = scene.paint.tipFill[tip];
  ctx.fill();
  ctx.strokeStyle = scene.paint.tipStroke[tip];
  ctx.lineWidth = 1;
  ctx.stroke();
}

/**
 * Các tip đang hiện, nằm trong khung nhìn, mang mã đang được rê chuột trong legend hoặc thuộc địa bàn đang được rê
 * trên bản đồ: vẽ lại to hơn. Trả về số tip được vẽ to.
 */
function emphasizeLegendMatch(ctx: Surface, scene: Scene): number {
  const { emphasisCode, emphasisTips, tipCodes, tree, positions, view, tipVisible, width, height } = scene;
  const byCode = emphasisCode !== null && tipCodes !== null;
  if (!byCode && !emphasisTips) return 0;
  let emphasized = 0;
  for (let k = 0; k < tree.tipCount; k++) {
    if (!tipVisible[k]) continue;
    if (!(byCode && tipCodes![k] === emphasisCode) && !emphasisTips?.[k]) continue;
    const node = tree.tipNode[k];
    const px = view.offsetX + positions.x[node] * view.scaleX;
    const py = view.offsetY + positions.y[node] * view.scaleY;
    if (px < -TIP_RADIUS_EMPHASIS || py < -TIP_RADIUS_EMPHASIS || px > width + TIP_RADIUS_EMPHASIS || py > height) {
      continue;
    }
    redrawTip(ctx, scene, k, TIP_RADIUS_EMPHASIS);
    emphasized += 1;
  }
  return emphasized;
}

/** Phần chữ của `theme.font` sau cỡ chữ, để dựng font với cỡ và độ đậm khác. */
function fontFamily(theme: Theme): string {
  return theme.font.replace(/^\s*\d+(\.\d+)?px\s+/, "");
}

/**
 * Nhãn nhánh như `createBranchLabelVisibility` của Auspice; chỉ ở bố cục chữ nhật. Khác Auspice: nhãn đè lên một nhãn
 * đã vẽ thì bị bỏ, nhánh nhiều tip đang hiện được vẽ trước (`specs/SPEC-viewer-cum-dich.md`).
 */
function drawBranchLabels(ctx: Surface, scene: Scene, visibleBelow: Int32Array, visibleInView: number): number {
  const { branchLabels, branchLabelKind, showAllBranchLabels, positions, view, width, height, theme } = scene;
  if (branchLabels === null || positions.layout !== "rect") return 0;
  const aa = branchLabelKind === "aa";
  const size = aa ? 10 : 14;
  ctx.font = `${aa ? 500 : 700} ${size}px ${fontFamily(theme)}`;
  ctx.fillStyle = theme.branchLabel;
  ctx.textAlign = "right";
  ctx.textBaseline = "alphabetic";
  const shown: { node: number; label: string; px: number; py: number }[] = [];
  for (const [node, label] of branchLabels) {
    // Auspice còn luôn hiện nhãn clade ở gốc cây; ở đây gốc luôn qua ngưỡng (nó chứa mọi tip đang hiện), và node bị
    // lọc ra có 0 tip đang hiện nên không bao giờ qua, nên một phép so là đủ.
    if (showAllBranchLabels ? visibleBelow[node] === 0 : !(visibleBelow[node] > BRANCH_LABEL_SHARE * visibleInView))
      continue;
    const px = view.offsetX + positions.x[node] * view.scaleX - 5;
    const py = view.offsetY + positions.y[node] * view.scaleY - 5;
    if (px < 0 || py < 0 || px > width + 5 || py > height) continue;
    shown.push({ node, label, px, py });
  }
  // Bằng số tip thì node gần gốc hơn trước: cha có chỉ số nhỏ hơn con.
  shown.sort((a, b) => visibleBelow[b.node] - visibleBelow[a.node] || a.node - b.node);
  const boxes = shown.map(({ label, px, py }): LabelBox => {
    const textWidth = ctx.measureText(label).width;
    const right = Math.max(px, textWidth + BRANCH_LABEL_GAP);
    return { left: right - textWidth, top: py - size, right, bottom: py };
  });
  const kept = keepBranchLabels(boxes, showAllBranchLabels);
  let drawn = 0;
  shown.forEach(({ label }, k) => {
    if (!kept[k]) return;
    ctx.fillText(label, boxes[k].right, boxes[k].bottom);
    drawn += 1;
  });
  return drawn;
}

/** Hộp chữ của một nhãn nhánh, tính bằng pixel của canvas. */
export interface LabelBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Nhãn nào được vẽ, theo thứ tự đã xếp: nhãn đè lên một nhãn đã giữ thì bỏ. "Hiện mọi nhãn" giữ hết và không so lần
 * nào (C7: trước Phase 61 vòng so O(L²) vẫn chạy rồi bị bỏ qua). `counter` chỉ để test đếm số phép so.
 */
export function keepBranchLabels(
  boxes: readonly LabelBox[],
  showAll: boolean,
  counter?: { comparisons: number },
): boolean[] {
  if (showAll) return boxes.map(() => true);
  const kept: LabelBox[] = [];
  return boxes.map((box) => {
    for (const other of kept) {
      if (counter) counter.comparisons += 1;
      if (
        box.left < other.right + BRANCH_LABEL_GAP &&
        other.left < box.right + BRANCH_LABEL_GAP &&
        box.top < other.bottom + BRANCH_LABEL_GAP &&
        other.top < box.bottom + BRANCH_LABEL_GAP
      )
        return false;
    }
    kept.push(box);
    return true;
  });
}

/** Nhãn tip như `updateTipLabels` của Auspice: chỉ khi khung nhìn có ít tip đang hiện. */
function drawTipLabels(ctx: Surface, scene: Scene, counts: TipCounts): void {
  const { tipLabels, tree, positions, view, tipVisible, width, height, theme } = scene;
  if (tipLabels === null || counts.visibleInView >= TIP_LABEL_LIMIT) return;
  const size = counts.inView < 25 ? 12 : counts.inView < 50 ? 10 : 8;
  ctx.font = `${size}px ${fontFamily(theme)}`;
  ctx.fillStyle = theme.highlight;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  for (let k = 0; k < tree.tipCount; k++) {
    const label = tipLabels[k];
    if (!tipVisible[k] || !label) continue;
    const node = tree.tipNode[k];
    const px = view.offsetX + positions.x[node] * view.scaleX;
    const py = view.offsetY + positions.y[node] * view.scaleY;
    if (px < 0 || py < 0 || px >= width || py >= height) continue;
    ctx.fillText(label, px + 8, py);
  }
}

/** Lưới của trục: đường dày 2 px (`majorGridWidth`); mốc phụ của bố cục clock dày 1 px (`minorGridWidth`). */
function drawGuides(ctx: Surface, scene: Scene): void {
  const { guides, theme, view, width, height } = scene;
  if (guides === null) return;
  if (guides.kind === "grid") {
    ctx.beginPath();
    for (const position of guides.minor) {
      const px = Math.round(position);
      ctx.moveTo(px, 0);
      ctx.lineTo(px, height - AXIS_BAND);
    }
    ctx.strokeStyle = theme.minorGuide;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    for (const position of guides.positions) {
      const px = Math.round(position);
      ctx.moveTo(px, 0);
      ctx.lineTo(px, height - AXIS_BAND);
    }
    for (const row of guides.rows) {
      const py = Math.round(row);
      ctx.moveTo(LEFT_BAND, py);
      ctx.lineTo(width, py);
    }
    ctx.strokeStyle = theme.guide;
    ctx.lineWidth = 2;
    ctx.stroke();
    return;
  }
  ctx.strokeStyle = theme.guide;
  ctx.fillStyle = theme.guideText;
  ctx.lineWidth = 2;
  ctx.font = theme.font;
  ctx.textBaseline = "alphabetic";

  if (guides.kind === "lines") {
    ctx.textAlign = "center";
    ctx.beginPath();
    for (const position of guides.positions) {
      // Đường 2 pixel ở toạ độ nguyên thì phủ đúng hai cột pixel, không nhoè.
      const px = Math.round(position);
      ctx.moveTo(px, 0);
      ctx.lineTo(px, height - AXIS_BAND);
    }
    ctx.stroke();
    return;
  }

  const centerX = view.offsetX + 0.5 * view.scaleX;
  const centerY = view.offsetY + 0.5 * view.scaleY;
  ctx.textAlign = "left";
  guides.radii.forEach((radius, index) => {
    if (radius <= 0) return;
    ctx.beginPath();
    ctx.arc(centerX, centerY, radius, 0, FULL_TURN);
    ctx.stroke();
    ctx.fillText(guides.labels[index], centerX + 4, centerY - radius - 3);
  });
}

/**
 * Dải nhãn trục ở đáy (và ở bố cục clock, dải nhãn trục dọc ở mép trái), vẽ sau cùng để cây đã phóng to không đè lên
 * chữ.
 */
function drawAxisBand(ctx: Surface, scene: Scene): void {
  const { guides, theme, width, height } = scene;
  if (guides === null || guides.kind === "rings") return;
  ctx.fillStyle = theme.background;
  ctx.fillRect(0, height - AXIS_BAND, width, AXIS_BAND);
  if (guides.kind === "grid") ctx.fillRect(0, 0, LEFT_BAND, height - AXIS_BAND);
  ctx.fillStyle = theme.guideText;
  ctx.font = theme.font;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  guides.labels.forEach((text, index) => {
    ctx.fillText(text, guides.positions[index], height - 8);
  });
  if (guides.kind !== "grid") return;
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  guides.rowLabels.forEach((text, index) => {
    const py = guides.rows[index];
    if (py >= 0 && py <= height - AXIS_BAND) ctx.fillText(text, LEFT_BAND - 6, py);
  });
}

/**
 * Đường hồi quy của bố cục clock, ngang hết canvas, đè lên tip, kèm nhãn tốc độ (`drawRegression` của Auspice). Khác
 * Auspice: nhãn ở góc trên bên trái vùng vẽ thay vì giữa (đường đi lên về bên phải nên ít khi đè lên nó), và thu nhỏ
 * cho vừa canvas hẹp.
 */
function drawRegression(ctx: Surface, scene: Scene): void {
  const { clock, positions, view, width, theme } = scene;
  if (positions.layout !== "clock" || !clock?.regression) return;
  const { slope, intercept } = clock.regression;
  const span = positions.max - positions.min || 1;
  const ySpan = positions.yMax - positions.yMin || 1;
  const pyAt = (px: number) => {
    const date = positions.min + ((px - view.offsetX) / view.scaleX) * span;
    const divergence = intercept + slope * date;
    return view.offsetY + (1 - (divergence - positions.yMin) / ySpan) * view.scaleY;
  };
  ctx.beginPath();
  ctx.moveTo(0, pyAt(0));
  ctx.lineTo(width, pyAt(width));
  ctx.strokeStyle = theme.guideText;
  ctx.lineWidth = REGRESSION_WIDTH;
  ctx.lineCap = "butt";
  ctx.stroke();
  const family = fontFamily(theme);
  ctx.font = `400 ${REGRESSION_FONT}px ${family}`;
  const room = width - LEFT_BAND - 2 * REGRESSION_INSET;
  const textWidth = ctx.measureText(clock.label).width;
  if (textWidth > room) {
    const size = Math.max(REGRESSION_FONT_MIN, Math.floor((REGRESSION_FONT * room) / textWidth));
    ctx.font = `400 ${size}px ${family}`;
  }
  ctx.fillStyle = theme.guideText;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(clock.label, LEFT_BAND + REGRESSION_INSET, clock.labelY);
}

/**
 * Vẽ một khung hình. `ctx` đã được đặt tỉ lệ theo devicePixelRatio; mọi toạ độ ở đây là pixel CSS. Thứ tự như
 * `render` của Auspice: lưới, nhánh, tip, nhãn nhánh, thanh CI, đường hồi quy.
 */
export function drawTree(ctx: Surface, scene: Scene, scratch: Scratch): DrawStats {
  const { width, height, theme } = scene;
  ctx.fillStyle = theme.background;
  ctx.fillRect(0, 0, width, height);
  ctx.lineCap = "butt";
  drawGuides(ctx, scene);

  const started = performance.now();
  const { nodeCount } = scene.tree;
  if (scratch.widths.length < nodeCount) {
    scratch.widths = new Float32Array(nodeCount);
    scratch.visibleBelow = new Int32Array(nodeCount);
    scratch.groups.tree = null;
  }
  branchWidths(scene.tree, scene.tipVisible, scratch.widths, scratch.visibleBelow, scene.positions.owner);
  for (let i = 0; i < nodeCount; i++) scratch.widths[i] = Math.round(scratch.widths[i] * WIDTH_STEPS) / WIDTH_STEPS;
  const groups = prepareGroups(scene, scratch);
  const branchesDrawn = drawBranches(ctx, scene, scratch, groups);
  drawHoveredBranch(ctx, scene, scratch);
  const branchesDone = performance.now();
  const tips = drawTips(ctx, scene, scratch, groups);
  const tipsDone = performance.now();

  const tipsEmphasized = emphasizeLegendMatch(ctx, scene);
  if (scene.hoverTip >= 0 && scene.hoverTip < scene.tree.tipCount && scene.tipVisible[scene.hoverTip]) {
    redrawTip(ctx, scene, scene.hoverTip, TIP_RADIUS_HOVER);
  }
  const branchLabelsDrawn = drawBranchLabels(ctx, scene, scratch.visibleBelow, tips.visibleInView);
  drawTipLabels(ctx, scene, tips);
  drawConfidence(ctx, scene, scratch, groups);
  drawRegression(ctx, scene);
  drawAxisBand(ctx, scene);
  return {
    tipsVisible: tips.visible,
    tipsDrawn: tips.drawn,
    branchesDrawn,
    branchMilliseconds: branchesDone - started,
    tipMilliseconds: tipsDone - branchesDone,
    tipsEmphasized,
    branchLabelsDrawn,
  };
}
