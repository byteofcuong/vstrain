import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { TipInfo } from "../data/load";
import { useT, useUi } from "../state/store";
import { computeGuides } from "../tree/axis";
import type { Coloring } from "../tree/colors";
import type { Column } from "../tree/columns";
import {
  AXIS_BAND,
  createScratch,
  drawTree,
  LEFT_BAND,
  type ClockScene,
  type DrawStats,
  type Scene,
  type Theme,
} from "../tree/draw";
import { arrangeRows, type Explosion } from "../tree/arrange";
import { cladeBox, commonAncestor, parentBeyondPolytomy, subtreeEnd } from "../tree/clade";
import { SvgSurface } from "../tree/svg";
import { Icon } from "./Icon";
import { InfoTip } from "./InfoTip";
import { HoverPanel } from "./HoverPanel";
import { nodeMask } from "../tree/filter";
import { buildBranchGrid, buildTipGrid, nearestBranch, nearestTip } from "../tree/grid";
import { computePositions, type Positions } from "../tree/layout";
import { paintTree } from "../tree/paint";
import { clockRegression, rateText, type Regression } from "../tree/regression";
import { branchInfo, hoverPlacement, tipInfo, type HoverContext, type HoverInfo } from "../tree/hoverInfo";
import type { Mutations } from "../tree/mutations";
import type { Tree } from "../tree/parse";
import {
  placeProvisional,
  provisionalAt,
  provisionalExtent,
  type Provisional,
  type ProvisionalLayer,
} from "../tree/provisional";
import { acquireRenderer, countsAsDrawn, releaseRenderer, type DrawnReport, type TreeRenderer } from "../tree/renderer";
import {
  clampView,
  fitView,
  fitWithin,
  pan,
  toWorldX,
  toWorldY,
  zoomWithin,
  type Box,
  type Padding,
  type View,
} from "../tree/view";

/** Hình cây đang xem dạng SVG (phần thân, chưa có tiêu đề và legend), cùng font và màu nền của cây. */
export type TreeExport = () => { width: number; height: number; body: string; font: string; background: string } | null;

// Lưới, chữ mốc và nhãn nhánh theo `defaultParams.ts` của Auspice.
const THEME: Theme = {
  highlight: "#17242b",
  background: "#fcfcfb",
  guide: "#ddd",
  guideText: "#333",
  minorGuide: "#eee",
  branchLabel: "#777",
  font: '12px "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif',
};

// Lề trên chừa chỗ cho hàng nút phóng to ở góc trên bên trái, nơi nhánh của gốc cây đi qua. Hàng nút xuống nhiều
// dòng (khung cây hẹp) thì lề trên nới ra tới đáy của nó cộng BAR_GAP: đủ cho nhãn clade (14 px, cao hơn node 5 px).
const RECT_PADDING: Padding = { top: 52, right: 28, bottom: AXIS_BAND + 12, left: 16 };
const RADIAL_PADDING: Padding = { top: 28, right: 28, bottom: 28, left: 28 };
/** Bố cục clock: như bố cục chữ nhật, cộng dải nhãn trục dọc ở mép trái. */
const CLOCK_PADDING: Padding = { ...RECT_PADDING, left: LEFT_BAND + 12 };
/** Đường chân chữ của nhãn tốc độ, tính từ mép trên của vùng vẽ. */
const RATE_LABEL_OFFSET = 30;
const BAR_GAP = 20;
/** Bán kính (pixel) quanh con trỏ trong đó một tip được coi là "dưới con trỏ". */
const HIT_RADIUS = 8;
/** Bán kính (pixel) quanh con trỏ trong đó một thân nhánh được coi là "dưới con trỏ", khi không có tip nào. */
const BRANCH_HIT_RADIUS = 6;
/** Con trỏ đi xa hơn mức này giữa lúc nhấn và lúc thả thì là kéo, không phải bấm. */
const DRAG_THRESHOLD = 4;
const MAX_ZOOM_X = 60;
/** Khi phóng hết cỡ theo chiều dọc, hai tip kề nhau cách nhau chừng này pixel. */
const MAX_TIP_SPACING = 28;

/** Thứ đang dưới con trỏ: một tip của build, một tip tạm, hoặc một nhánh (node); hai cái còn lại là -1. */
interface Hover {
  tip: number;
  provisional: number;
  branch: number;
  x: number;
  y: number;
}

interface Props {
  title: string;
  tree: Tree;
  tips: TipInfo | null;
  /** Mặt nạ tip qua bộ lọc, tính ở trang dataset để cây và chú giải dùng chung một kết quả. */
  tipVisible: Uint8Array;
  /** Cây tách theo một cột ("Explode tree by", Phase 49); `null` là cây nguyên. */
  explosion: Explosion | null;
  visibleCount: number;
  coloring: Coloring | null;
  colorColumn: Column | null;
  colorTitle: string | null;
  /** Các tip tạm của build này; `null` khi không có hoặc chưa tải. */
  provisional: Provisional | null;
  /** Tip tạm nào đang hiện (qua bộ lọc và công tắc ở thanh bên). */
  provisionalVisible: Uint8Array | null;
  /** Tip tạm đang được chọn (chỉ số trong `provisional.tips`), -1 là không chọn. */
  selectedProvisional: number;
  onSelectProvisional(index: number): void;
  /** Nhãn nhánh đang hiện; `null` là tắt. */
  branchLabels: readonly (readonly [number, string])[] | null;
  branchLabelKind: "clade" | "aa";
  /** Nhãn của từng tip; `null` là tắt. */
  tipLabels: readonly (string | null)[] | null;
  showConfidence: boolean;
  /** Đột biến của cây, khi đã tải; `onNeedMutations` yêu cầu tải (lần đầu rê chuột vào cây). */
  mutations: Mutations | null;
  mutationsFailed: boolean;
  onNeedMutations(): void;
  /** Các nút chia sẻ (sao chép liên kết, tải về), đặt ở góc trên bên phải của cây. */
  tools?: React.ReactNode;
  /** Nhận hàm vẽ khung nhìn hiện tại ra SVG (để tải về); `null` khi cây chưa có khung nhìn. */
  exportRef?: React.MutableRefObject<TreeExport | null>;
  /** Shift + bấm vào một nhánh: mở bảng chi tiết của nhánh đó. */
  onBranchDetail(node: number): void;
  /** Bảng chi tiết đang mở, phủ lên khung cây; khi có nó, cây không nhận chuột và không hiện bảng rê chuột. */
  overlay?: React.ReactNode;
}

/** Thứ mà test đầu-cuối và harness đo hiệu năng đọc được từ trang. Chỉ đọc, không đổi được trạng thái. */
export interface DebugHook {
  frames: number;
  stats: DrawStats | null;
  /** Thời gian của lần vẽ gần nhất (mili giây), chỉ tính phần vẽ lên canvas. */
  drawMilliseconds: number;
  /** Thời điểm lần vẽ gần nhất kết thúc, theo `performance.now()`. */
  lastDrawAt: number;
  tipCount: number;
  /** Toạ độ của một tip trên trang (pixel của viewport), hoặc `null` nếu nó nằm ngoài canvas. */
  tipPoint(tip: number): { x: number; y: number } | null;
  tipName(tip: number): string;
  isTipVisible(tip: number): boolean;
  /** Số tip tạm được vẽ ở khung hình gần nhất, và toạ độ trên trang của một tip tạm theo mã nội bộ. */
  provisionalDrawn: number;
  provisionalPoint(internalId: string): { x: number; y: number } | null;
  /** Điểm giữa thân nhánh của một node trên trang, hoặc `null` nếu nằm ngoài canvas. */
  branchPoint(node: number): { x: number; y: number } | null;
  /** Điểm giữa đoạn nối dọc của một node trong (bố cục chữ nhật) trên trang, hoặc `null`. */
  teePoint(node: number): { x: number; y: number } | null;
  /** Node mang một nhãn clade, hoặc -1. */
  cladeNode(label: string): number;
  /** Các tip (chỉ số tip) dưới một node. */
  tipsBelow(node: number): number[];
  /** Bố cục đang vẽ, và đường hồi quy đang vẽ ở bố cục clock (`null` khi không có). */
  readonly layout: Positions["layout"];
  regression(): Regression | null;
  /** Màu (r, g, b) của cây tại một điểm trên trang, ở khung hình gần nhất; canvas có thể đã chuyển sang worker. */
  pixelAt(x: number, y: number): Promise<number[]>;
  /** Nơi vẽ cây: "worker" (`OffscreenCanvas`) hoặc "main". */
  readonly renderer: "worker" | "main" | null;
}

declare global {
  interface Window {
    __vstrain?: DebugHook;
  }
}

export function TreeCanvas({
  title,
  tree,
  tips,
  tipVisible,
  explosion,
  visibleCount,
  coloring,
  colorColumn,
  colorTitle,
  provisional,
  provisionalVisible,
  selectedProvisional,
  onSelectProvisional,
  branchLabels,
  branchLabelKind,
  tipLabels,
  showConfidence,
  mutations,
  mutationsFailed,
  onNeedMutations,
  tools,
  exportRef,
  onBranchDetail,
  overlay,
}: Props) {
  const t = useT();
  const layout = useUi((state) => state.layout);
  const axis = useUi((state) => state.axis);
  const selectTip = useUi((state) => state.selectTip);
  const focus = useUi((state) => state.focus);
  const cladeRequest = useUi((state) => state.cladeRequest);
  const setZoomClade = useUi((state) => state.setZoomClade);
  const legendHover = useUi((state) => state.legendHover);
  const showAllBranchLabels = useUi((state) => state.showAllBranchLabels);
  const mapEmphasis = useUi((state) => state.mapEmphasis);
  const showBranches = useUi((state) => state.showBranches);
  const showRegression = useUi((state) => state.showRegression);
  const focusSelected = useUi((state) => state.focusSelected);

  const frameRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  /** Nơi vẽ: worker trên `OffscreenCanvas`, hoặc main thread khi trình duyệt không cho (`tree/renderer.ts`). */
  const rendererRef = useRef<TreeRenderer | null>(null);
  const viewRef = useRef<View | null>(null);
  const fitRef = useRef<View | null>(null);
  const sizeRef = useRef({ width: 0, height: 0 });
  /** Lề của khung nhìn đang có; lề trên đổi theo hàng nút. */
  const paddingRef = useRef<Padding>(RECT_PADDING);
  /** Cây và bố cục của khung nhìn hiện tại, để biết một lần đổi kích thước có kèm đổi dữ liệu hay không. */
  const shownRef = useRef<{ tree: Tree | null; positions: Positions | null }>({ tree: null, positions: null });
  const hoverRef = useRef(-1);
  const hoverProvisionalRef = useRef(-1);
  const hoverBranchRef = useRef(-1);
  /** Các khung nhìn trước mỗi lần phóng (cùng nhãn clade và gốc của khung nhìn lúc đó), để Esc lùi lại từng bước. */
  const historyRef = useRef<{ view: View; clade: string | null; zoomNode: number }[]>([]);
  /** Node là gốc của clade đang phóng tới (`zoomNode` của Auspice); 0 khi xem cả cây. */
  const zoomNodeRef = useRef(0);
  const provisionalDrawnRef = useRef(0);
  const pendingRef = useRef(0);
  const statsRef = useRef<DrawStats | null>(null);
  const framesRef = useRef(0);
  const drawMsRef = useRef(0);
  const drawnAtRef = useRef(0);
  const dragRef = useRef<{ x: number; y: number; moved: boolean; pointer: number } | null>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  /** Đáy của hàng nút, tính từ mép trên của khung cây. */
  const [barBottom, setBarBottom] = useState(0);

  // Vị trí và lưới tìm tip chỉ phụ thuộc cây, bố cục và trục; phóng to hay lọc không tính lại chúng.
  // Trục chừa chỗ cho mọi tip tạm đã tải, dù đang hiện hay ẩn: bật tắt chúng không làm cây co giãn.
  // Bố cục clock: ngày theo trục ngang, độ phân kỳ theo trục dọc, nên cả hai trục chừa chỗ cho tip tạm.
  const clock = layout === "clock";
  const extent = useMemo(() => provisionalExtent(provisional, clock ? "time" : axis), [provisional, clock, axis]);
  const yExtent = useMemo(() => (clock ? provisionalExtent(provisional, "div") : null), [provisional, clock]);
  // Focus on selected (Phase 49): chỉ bố cục chữ nhật và toả tròn, như Auspice. Bật thì thứ tự dọc tính lại theo bộ
  // lọc; cây đã tách thì thứ tự dọc theo từng cây con.
  const focusOn = focusSelected && layout !== "clock";
  const arrangement = useMemo(
    () =>
      explosion || focusOn
        ? { order: arrangeRows(tree, explosion, focusOn ? tipVisible : null), owner: explosion?.owner ?? null }
        : null,
    [tree, explosion, focusOn, tipVisible],
  );
  const positions = useMemo(
    () => computePositions(tree, layout, axis, extent, yExtent, arrangement),
    [tree, layout, axis, extent, yExtent, arrangement],
  );
  const provisionalPositions = useMemo(
    () => (provisional ? placeProvisional(tree, positions, provisional) : null),
    [tree, positions, provisional],
  );
  const grid = useMemo(() => buildTipGrid(tree, positions), [tree, positions]);
  const branchGrid = useMemo(() => buildBranchGrid(tree, positions), [tree, positions]);
  const ends = useMemo(() => subtreeEnd(tree.parent), [tree]);
  const cladeOf = useMemo(() => new Map(tree.branchLabels.clade), [tree]);
  const nodeVisible = useMemo(() => nodeMask(tree, tipVisible), [tree, tipVisible]);
  /**
   * Khung của Focus on selected cho clade `node`: chỉ các node đang hiện của clade (`mapToScreen` của Auspice);
   * `null` khi không focus hay clade không có node nào hiện.
   */
  const focusBox = useCallback(
    (node: number): Box | null =>
      focusOn && nodeVisible[node] ? cladeBox(tree, positions, node, ends, nodeVisible) : null,
    [focusOn, nodeVisible, tree, positions, ends],
  );
  // Bước đặt lại khung nhìn (dưới) đọc hàm mới nhất mà không chạy lại mỗi khi bộ lọc đổi lúc không focus.
  const focusBoxRef = useRef(focusBox);
  useEffect(() => {
    focusBoxRef.current = focusBox;
  }, [focusBox]);
  const paint = useMemo(() => paintTree(tree, coloring, colorColumn), [tree, coloring, colorColumn]);
  const padding = useMemo(() => {
    const base = layout === "rect" ? RECT_PADDING : layout === "clock" ? CLOCK_PADDING : RADIAL_PADDING;
    return barBottom + BAR_GAP > base.top ? { ...base, top: barBottom + BAR_GAP } : base;
  }, [layout, barBottom]);

  /** Số lần được phóng tối đa theo từng chiều, so với mức vừa khít cả cây. */
  const maxZoom = useCallback((): [number, number] => {
    const fit = fitRef.current;
    if (!fit || layout !== "rect") return [MAX_ZOOM_X, MAX_ZOOM_X];
    return [MAX_ZOOM_X, Math.max(1, (MAX_TIP_SPACING * Math.max(1, tree.tipCount - 1)) / fit.scaleY)];
  }, [layout, tree]);

  // Hồi quy qua gốc trên tip đang hiện, tính lại khi bộ lọc đổi (như Auspice).
  const regression = useMemo(
    () => (clock && showRegression ? clockRegression(tree, tipVisible) : null),
    [clock, showRegression, tree, tipVisible],
  );
  const clockScene = useMemo((): ClockScene | null => {
    if (!clock) return null;
    const rate = regression ? rateText(regression.slope, positions.yMax) : null;
    return {
      showBranches,
      regression,
      label: rate ? t(rate.perSite ? "rateEstimatePerSite" : "rateEstimate", { rate: rate.rate }) : "",
      labelY: padding.top + RATE_LABEL_OFFSET,
    };
  }, [clock, showBranches, regression, positions, padding, t]);

  const scene = useCallback((): Scene | null => {
    const view = viewRef.current;
    const { width, height } = sizeRef.current;
    if (!view || width === 0 || height === 0) return null;
    return {
      tree,
      positions,
      view,
      width,
      height,
      tipVisible,
      nodeVisible,
      tipCodes: coloring?.tipSlots ?? null,
      paint,
      theme: THEME,
      hoverTip: hoverRef.current,
      hoverBranch: hoverBranchRef.current,
      guides: computeGuides(positions, view, width, padding, height),
      showConfidence,
      branchLabels,
      branchLabelKind,
      showAllBranchLabels,
      tipLabels,
      // Mã của cột thành mã vẽ; giá trị thiếu (-1) giữ nguyên.
      emphasisCode: legendHover === null || !coloring ? null : legendHover < 0 ? -1 : coloring.slotOfValue[legendHover],
      emphasisTips: mapEmphasis,
      clock: clockScene,
    };
  }, [
    clockScene,
    tree,
    positions,
    tipVisible,
    nodeVisible,
    coloring,
    paint,
    padding,
    showConfidence,
    branchLabels,
    branchLabelKind,
    showAllBranchLabels,
    tipLabels,
    legendHover,
    mapEmphasis,
  ]);

  const provisionalLayer = useCallback((): ProvisionalLayer | null => {
    if (!provisionalPositions || !provisionalVisible) return null;
    return {
      positions: provisionalPositions,
      visible: provisionalVisible,
      hover: hoverProvisionalRef.current,
      selected: selectedProvisional,
    };
  }, [provisionalPositions, provisionalVisible, selectedProvisional]);

  const draw = useCallback(() => {
    pendingRef.current = 0;
    const renderer = rendererRef.current;
    const current = scene();
    if (!renderer || !current) return;
    // Tip tạm được vẽ đè lên cây; phần nằm dưới dải nhãn trục (bố cục chữ nhật và clock) thì bỏ.
    const banded = current.guides?.kind === "lines" || current.guides?.kind === "grid";
    const bottom = banded ? current.height - AXIS_BAND : current.height;
    renderer.render({ scene: current, layer: provisionalLayer(), bottom, ratio: window.devicePixelRatio || 1 });
  }, [scene, provisionalLayer]);

  /** Hàm vẽ mới nhất, cho hook debug vẽ ngay một lần vẽ đang chờ. */
  const drawRef = useRef(draw);
  useEffect(() => {
    drawRef.current = draw;
  }, [draw]);

  // Mỗi khung hình vẽ xong (ở worker thì báo về sau) cập nhật số liệu mà hook debug và harness đọc.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onDrawn = (report: DrawnReport) => {
      if (!countsAsDrawn(report, pendingRef.current)) return;
      statsRef.current = report.stats;
      provisionalDrawnRef.current = report.provisionalDrawn;
      drawMsRef.current = report.milliseconds;
      drawnAtRef.current = report.drawnAt;
      framesRef.current += 1;
      if (framesRef.current === 1) {
        performance.mark("vstrain:first-frame");
        // Khung hình kế tiếp bắt đầu nghĩa là khung hình đầu đã được trình duyệt đưa lên màn hình.
        requestAnimationFrame(() => performance.mark("vstrain:first-frame-presented"));
      }
    };
    rendererRef.current = acquireRenderer(canvas, onDrawn);
    return () => {
      rendererRef.current = null;
      releaseRenderer(canvas);
    };
  }, []);

  // Tải về dạng ảnh: vẽ lại đúng cảnh đang xem lên bề mặt SVG, không có tip đang được rê chuột.
  useEffect(() => {
    if (!exportRef) return;
    exportRef.current = () => {
      const current = scene();
      if (!current) return null;
      const surface = new SvgSurface();
      drawTree(surface, { ...current, hoverTip: -1, hoverBranch: -1 }, createScratch());
      return {
        width: current.width,
        height: current.height,
        body: surface.body(),
        font: THEME.font.replace(/^\s*\d+px\s+/, ""),
        background: THEME.background,
      };
    };
    return () => {
      exportRef.current = null;
    };
  }, [exportRef, scene]);

  /** Gom mọi yêu cầu vẽ trong một khung hình thành một lần vẽ. */
  const requestDraw = useCallback(() => {
    if (pendingRef.current === 0) pendingRef.current = requestAnimationFrame(draw);
  }, [draw]);

  // Theo dõi kích thước khung: canvas luôn khớp với pixel thật của màn hình.
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const bar = barRef.current;
    const observer = new ResizeObserver(() => {
      const width = Math.floor(frame.clientWidth);
      const height = Math.floor(frame.clientHeight);
      setSize((previous) => (previous.width === width && previous.height === height ? previous : { width, height }));
      if (bar) setBarBottom(Math.ceil(bar.offsetTop + bar.offsetHeight));
    });
    observer.observe(frame);
    if (bar) observer.observe(bar);
    return () => observer.disconnect();
  }, []);

  // Đổi kích thước, bố cục hay trục: đặt lại khung nhìn cho vừa cả cây.
  useEffect(() => {
    // Bộ đệm pixel của canvas do nơi vẽ đặt theo kích thước này lúc vẽ (canvas có thể đã chuyển sang worker).
    if (!canvasRef.current || size.width === 0 || size.height === 0) return;
    const previous = sizeRef.current;
    const before = paddingRef.current;
    const view = viewRef.current;
    const sameTree = shownRef.current.tree === tree && shownRef.current.positions === positions;
    // Cây khác (bản publish khác, cây tách hay gộp): chỉ số node của clade đang phóng không còn nghĩa.
    if (shownRef.current.tree !== tree) zoomNodeRef.current = 0;
    sizeRef.current = size;
    paddingRef.current = padding;
    shownRef.current = { tree, positions };
    fitRef.current = fitView(size.width, size.height, padding, layout);
    if (sameTree && view && previous.width > 0) {
      // Chỉ kích thước hay lề đổi (mở bảng chi tiết, đổi cỡ cửa sổ, hàng nút xuống dòng): giữ nguyên vùng của cây
      // đang được xem, đo theo lề cũ.
      const box = {
        x0: toWorldX(view, before.left),
        x1: toWorldX(view, previous.width - before.right),
        y0: toWorldY(view, before.top),
        y1: toWorldY(view, previous.height - before.bottom),
      };
      viewRef.current = clampView(fitView(size.width, size.height, padding, layout, box), fitRef.current, ...maxZoom());
    } else {
      // Đổi bố cục hay trục khi đang phóng vào một clade: phóng vào đúng clade đó trong bố cục mới, như Auspice giữ
      // `label=clade:` (C4; trước Phase 61 khung nhìn về cả cây mà URL vẫn ghi clade). Focus on selected: vừa với các
      // node đang hiện của clade đó (cả cây khi không phóng).
      const node = zoomNodeRef.current;
      const box = focusBoxRef.current(node) ?? (node > 0 ? cladeBox(tree, positions, node, ends) : null);
      viewRef.current = box
        ? clampView(fitView(size.width, size.height, padding, layout, box), fitRef.current, ...maxZoom())
        : fitRef.current;
    }
    hoverRef.current = -1;
    hoverProvisionalRef.current = -1;
    hoverBranchRef.current = -1;
    // Các khung nhìn đã lưu tính theo kích thước và bố cục cũ.
    historyRef.current = [];
    setHover(null);
  }, [size, layout, padding, tree, positions, ends, maxZoom]);

  // Mọi thay đổi của dữ liệu vẽ (lọc, màu, tip được chọn, khung nhìn mới) dẫn tới một lần vẽ lại.
  useEffect(() => {
    requestDraw();
    return () => {
      if (pendingRef.current !== 0) cancelAnimationFrame(pendingRef.current);
      pendingRef.current = 0;
    };
  }, [requestDraw, size]);

  /** Điểm của node (đầu cuối của nhánh) trên canvas. */
  const pixelOfNode = useCallback(
    (node: number): { x: number; y: number } | null => {
      const view = viewRef.current;
      if (!view || node < 0 || node >= tree.nodeCount) return null;
      return { x: view.offsetX + positions.x[node] * view.scaleX, y: view.offsetY + positions.y[node] * view.scaleY };
    },
    [tree, positions],
  );

  const pixelOfTip = useCallback(
    (tip: number): { x: number; y: number } | null => {
      const view = viewRef.current;
      if (!view || tip < 0 || tip >= tree.tipCount) return null;
      const node = tree.tipNode[tip];
      return {
        x: view.offsetX + positions.x[node] * view.scaleX,
        y: view.offsetY + positions.y[node] * view.scaleY,
      };
    },
    [tree, positions],
  );

  const tipAt = useCallback(
    (x: number, y: number): number => {
      const view = viewRef.current;
      if (!view) return -1;
      return nearestTip(
        grid,
        tree,
        positions,
        toWorldX(view, x),
        toWorldY(view, y),
        HIT_RADIUS / view.scaleX,
        HIT_RADIUS / view.scaleY,
        tipVisible,
      );
    },
    [grid, tree, positions, tipVisible],
  );

  const branchAt = useCallback(
    (x: number, y: number): number => {
      const view = viewRef.current;
      // Bố cục clock không vẽ nhánh thì cũng không chọn được nhánh.
      if (!view || (clock && !showBranches)) return -1;
      const radiusX = BRANCH_HIT_RADIUS / view.scaleX;
      const radiusY = BRANCH_HIT_RADIUS / view.scaleY;
      return nearestBranch(branchGrid, toWorldX(view, x), toWorldY(view, y), radiusX, radiusY, nodeVisible);
    },
    [branchGrid, nodeVisible, clock, showBranches],
  );

  /** Điểm giữa một đoạn của lưới nhánh trên canvas: thân nhánh (`node`), hay đoạn nối dọc (`nodeCount + node`). */
  const pixelOfSegment = useCallback(
    (segment: number): { x: number; y: number } | null => {
      const view = viewRef.current;
      if (!view || segment <= 0 || segment >= 2 * tree.nodeCount || Number.isNaN(branchGrid.x0[segment])) return null;
      const x = (branchGrid.x0[segment] + branchGrid.x1[segment]) / 2;
      const y = (branchGrid.y0[segment] + branchGrid.y1[segment]) / 2;
      return { x: view.offsetX + x * view.scaleX, y: view.offsetY + y * view.scaleY };
    },
    [tree, branchGrid],
  );

  const pixelOfProvisional = useCallback(
    (index: number): { x: number; y: number } | null => {
      const view = viewRef.current;
      if (!view || !provisionalPositions || index < 0 || index >= provisionalPositions.x.length) return null;
      return {
        x: view.offsetX + provisionalPositions.x[index] * view.scaleX,
        y: view.offsetY + provisionalPositions.y[index] * view.scaleY,
      };
    },
    [provisionalPositions],
  );

  /** Tip tạm dưới điểm (x, y) của canvas; -1 nếu không có. Tip tạm được xét trước tip của build. */
  const provisionalUnder = useCallback(
    (x: number, y: number): number => {
      const view = viewRef.current;
      const layer = provisionalLayer();
      return view && layer ? provisionalAt(layer, view, x, y, HIT_RADIUS) : -1;
    },
    [provisionalLayer],
  );

  const showHover = useCallback(
    (tip: number, provisionalIndex = -1, branch = -1) => {
      if (
        tip === hoverRef.current &&
        provisionalIndex === hoverProvisionalRef.current &&
        branch === hoverBranchRef.current
      ) {
        return;
      }
      hoverRef.current = tip;
      hoverProvisionalRef.current = provisionalIndex;
      hoverBranchRef.current = branch;
      // Bảng neo ở điểm cuối của node (`xTip`, `yTip` của Auspice), với nhánh cũng vậy.
      const point =
        provisionalIndex >= 0
          ? pixelOfProvisional(provisionalIndex)
          : branch >= 0
            ? pixelOfNode(branch)
            : pixelOfTip(tip);
      const any = tip >= 0 || provisionalIndex >= 0 || branch >= 0;
      setHover(any && point ? { tip, provisional: provisionalIndex, branch, ...point } : null);
      requestDraw();
    },
    [pixelOfTip, pixelOfProvisional, pixelOfNode, requestDraw],
  );

  const setView = useCallback(
    (next: View) => {
      const fit = fitRef.current;
      viewRef.current = fit ? clampView(next, fit, ...maxZoom()) : next;
      // Tooltip gắn với vị trí cũ của tip; bỏ nó khi khung nhìn đổi.
      if (hoverRef.current !== -1 || hoverProvisionalRef.current !== -1 || hoverBranchRef.current !== -1) {
        hoverRef.current = -1;
        hoverProvisionalRef.current = -1;
        hoverBranchRef.current = -1;
        setHover(null);
      }
      requestDraw();
    },
    [maxZoom, requestDraw],
  );

  const zoomBy = useCallback(
    (factor: number, x?: number, y?: number, horizontal = false) => {
      const view = viewRef.current;
      const fit = fitRef.current;
      if (!view || !fit) return;
      const { width, height } = sizeRef.current;
      const px = x ?? width / 2;
      const py = y ?? height / 2;
      // Bố cục toả tròn và clock phóng đều hai chiều; bố cục chữ nhật phóng một chiều mỗi lần.
      const factorX = layout !== "rect" || horizontal ? factor : 1;
      const factorY = layout !== "rect" || !horizontal ? factor : 1;
      setView(zoomWithin(view, fit, px, py, factorX, factorY, ...maxZoom()));
    },
    [layout, maxZoom, setView],
  );

  const resetView = useCallback(() => {
    historyRef.current = [];
    zoomNodeRef.current = 0;
    setZoomClade(null);
    if (fitRef.current) setView(fitRef.current);
  }, [setView, setZoomClade]);

  /**
   * Phóng vừa một vùng của cây; khung nhìn hiện tại được lưu để Esc quay lại. `clade` là nhãn clade của vùng đó (để
   * ghi lên URL), `null` khi vùng không phải một clade có nhãn.
   */
  const zoomToBox = useCallback(
    (box: Box, clade: string | null = null, zoomNode = zoomNodeRef.current) => {
      const view = viewRef.current;
      const { width, height } = sizeRef.current;
      if (!view || width === 0 || height === 0) return;
      historyRef.current.push({ view, clade: useUi.getState().zoomClade, zoomNode: zoomNodeRef.current });
      zoomNodeRef.current = zoomNode;
      setZoomClade(clade);
      const fit = fitRef.current;
      setView(
        fit
          ? fitWithin(width, height, padding, layout, box, fit, ...maxZoom())
          : fitView(width, height, padding, layout, box),
      );
    },
    [padding, layout, setView, setZoomClade, maxZoom],
  );

  const zoomToClade = useCallback(
    (node: number) =>
      zoomToBox(focusBox(node) ?? cladeBox(tree, positions, node, ends), cladeOf.get(node) ?? null, node),
    [zoomToBox, focusBox, tree, positions, ends, cladeOf],
  );

  // Tách cây hay gộp lại thì phóng ra cả cây, như `explodeTree` của Auspice (khung nhìn được đặt lại cùng bố cục mới).
  const explodedRef = useRef(explosion);
  useEffect(() => {
    if (explodedRef.current === explosion) return;
    explodedRef.current = explosion;
    zoomNodeRef.current = 0;
    historyRef.current = [];
    setZoomClade(null);
  }, [explosion, setZoomClade]);

  /** Clade nhỏ nhất chứa mọi tip đang hiện. */
  const zoomToFiltered = useCallback(() => {
    const node = commonAncestor(tree, tipVisible);
    if (node >= 0) zoomToClade(node);
  }, [tree, tipVisible, zoomToClade]);

  /** Quay lại khung nhìn trước lần phóng vào clade gần nhất; `false` nếu không còn bước nào. */
  // Một tip được chọn từ ô tìm kiếm: phóng để nó nằm giữa khung nhìn, khoảng mười hàng tip mỗi phía (bố cục chữ
  // nhật), và cuộn trang tới cây nếu cần (màn hình hẹp). Mỗi yêu cầu chỉ xử lý một lần.
  const handledFocus = useRef(0);
  useEffect(() => {
    if (!focus || focus.version === handledFocus.current || focus.tip < 0 || focus.tip >= tree.tipCount) return;
    if (!viewRef.current) return;
    handledFocus.current = focus.version;
    const node = tree.tipNode[focus.tip];
    const { x, y } = positions;
    let box: Box;
    if (layout === "rect") {
      const half = 10 / Math.max(1, tree.tipCount - 1);
      const x1 = x[node];
      const x0 = Math.min(x[tree.parent[node]], x1 - 0.05);
      box = { x0, x1, y0: y[node] - half, y1: y[node] + half };
    } else {
      box = { x0: x[node] - 0.05, x1: x[node] + 0.05, y0: y[node] - 0.05, y1: y[node] + 0.05 };
    }
    zoomToBox(box);
    frameRef.current?.scrollIntoView({ block: "nearest" });
  }, [focus, tree, positions, layout, zoomToBox]);

  const goBack = useCallback((): boolean => {
    const previous = historyRef.current.pop();
    if (!previous) return false;
    zoomNodeRef.current = previous.zoomNode;
    setZoomClade(previous.clade);
    setView(previous.view);
    return true;
  }, [setView, setZoomClade]);

  // URL yêu cầu phóng vào một clade theo nhãn: phóng khi khung nhìn đầu đã có; nhãn không có trên cây thì bỏ qua.
  // Khung nhìn đầu có thể chưa dựng xong lúc yêu cầu tới (canvas chưa có kích thước): thử lại ở khung hình sau.
  const handledClade = useRef(0);
  useEffect(() => {
    if (!cladeRequest || cladeRequest.version === handledClade.current) return;
    let frame = 0;
    const attempt = () => {
      if (!viewRef.current) {
        frame = requestAnimationFrame(attempt);
        return;
      }
      handledClade.current = cladeRequest.version;
      const node = tree.branchLabels.clade.find(([, label]) => label === cladeRequest.label)?.[0];
      if (node !== undefined) zoomToClade(node);
    };
    attempt();
    return () => cancelAnimationFrame(frame);
  }, [cladeRequest, tree, zoomToClade]);

  // Sự kiện lăn chuột phải đăng ký không thụ động thì mới chặn được việc cuộn trang.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const box = canvas.getBoundingClientRect();
      const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY;
      zoomBy(Math.exp(-lines * 0.0015), event.clientX - box.left, event.clientY - box.top, event.shiftKey);
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [zoomBy]);

  // Cửa nhìn cho test đầu-cuối và harness đo hiệu năng.
  useEffect(() => {
    /** Điểm của canvas thành điểm trên trang; `null` khi nằm ngoài phần vẽ cây. */
    // Bố cục clock: phần dưới dải nhãn trục dọc ở mép trái cũng không thấy được.
    const leftEdge = clock ? LEFT_BAND : 0;
    const onPage = (point: { x: number; y: number } | null) => {
      const canvas = canvasRef.current;
      if (!point || !canvas) return null;
      const box = canvas.getBoundingClientRect();
      if (point.x < leftEdge || point.y < 0 || point.x > box.width || point.y > box.height - AXIS_BAND) return null;
      return { x: box.left + point.x, y: box.top + point.y };
    };
    window.__vstrain = {
      get frames() {
        return framesRef.current;
      },
      get stats() {
        return statsRef.current;
      },
      get drawMilliseconds() {
        return drawMsRef.current;
      },
      get lastDrawAt() {
        return drawnAtRef.current;
      },
      tipCount: tree.tipCount,
      tipPoint: (tip) => onPage(pixelOfTip(tip)),
      tipName: (tip) => tree.tipNames[tip] ?? "",
      isTipVisible: (tip) => tipVisible[tip] === 1,
      get provisionalDrawn() {
        return provisionalDrawnRef.current;
      },
      provisionalPoint(internalId) {
        const index = provisional?.tips.findIndex((one) => one.internalId === internalId) ?? -1;
        const point = pixelOfProvisional(index);
        const canvas = canvasRef.current;
        if (!point || !canvas || provisionalVisible?.[index] !== 1) return null;
        const box = canvas.getBoundingClientRect();
        if (point.x < 0 || point.y < 0 || point.x > box.width || point.y > box.height) return null;
        return { x: box.left + point.x, y: box.top + point.y };
      },
      branchPoint: (node) => onPage(node < tree.nodeCount ? pixelOfSegment(node) : null),
      teePoint: (node) => onPage(node >= 0 && node < tree.nodeCount ? pixelOfSegment(tree.nodeCount + node) : null),
      cladeNode: (label) => tree.branchLabels.clade.find(([, name]) => name === label)?.[0] ?? -1,
      tipsBelow(node) {
        const found: number[] = [];
        for (let i = node; i <= ends[node]; i++) if (tree.tipOfNode[i] >= 0) found.push(tree.tipOfNode[i]);
        return found;
      },
      async pixelAt(x, y) {
        const canvas = canvasRef.current;
        const renderer = rendererRef.current;
        if (!canvas || !renderer) throw new Error("The tree is not drawn yet");
        // Lần vẽ còn chờ khung hình của main thread thì vẽ ngay: màu đọc ra là của trạng thái mới nhất của trang.
        if (pendingRef.current !== 0) {
          cancelAnimationFrame(pendingRef.current);
          drawRef.current();
        }
        const box = canvas.getBoundingClientRect();
        return renderer.pixelAt(x - box.left, y - box.top);
      },
      get renderer() {
        const renderer = rendererRef.current;
        return renderer ? (renderer.offscreen ? "worker" : "main") : null;
      },
      layout,
      regression: () => regression,
    };
    return () => {
      delete window.__vstrain;
    };
  }, [
    tree,
    pixelOfTip,
    tipVisible,
    provisional,
    provisionalVisible,
    pixelOfProvisional,
    pixelOfSegment,
    ends,
    clock,
    layout,
    regression,
  ]);

  const local = (event: { clientX: number; clientY: number }) => {
    const box = canvasRef.current!.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { ...local(event), moved: false, pointer: event.pointerId };
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const point = local(event);
    const drag = dragRef.current;
    if (drag && drag.pointer === event.pointerId) {
      const dx = point.x - drag.x;
      const dy = point.y - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      drag.moved = true;
      drag.x = point.x;
      drag.y = point.y;
      if (viewRef.current) setView(pan(viewRef.current, dx, dy));
      return;
    }
    const over = provisionalUnder(point.x, point.y);
    // Tip được ưu tiên hơn nhánh; nhánh chỉ được tìm khi không có tip nào dưới con trỏ.
    const tip = over >= 0 ? -1 : tipAt(point.x, point.y);
    const branch = over >= 0 || tip >= 0 ? -1 : branchAt(point.x, point.y);
    event.currentTarget.classList.toggle("tree__canvas--over", over >= 0 || tip >= 0 || branch >= 0);
    if (over >= 0) {
      showHover(-1, over);
      return;
    }
    if (tip >= 0 || branch >= 0) onNeedMutations();
    if (tip >= 0) showHover(tip);
    else showHover(-1, -1, branch);
  };

  const onPointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || drag.pointer !== event.pointerId || drag.moved) return;
    const point = local(event);
    const over = provisionalUnder(point.x, point.y);
    if (over >= 0) {
      onSelectProvisional(over);
      return;
    }
    const tip = tipAt(point.x, point.y);
    const branch = tip >= 0 ? -1 : branchAt(point.x, point.y);
    if (branch < 0) {
      selectTip(tip);
      return;
    }
    // Như `onBranchClick` của Auspice: shift + bấm mở bảng chi tiết; bấm vào nhánh gốc của khung đang xem thì lùi ra
    // clade cha (qua các bậc đa phân), về tới gốc cây thì xem cả cây; còn lại phóng vào clade.
    if (event.shiftKey) {
      onBranchDetail(branch);
    } else if (branch === zoomNodeRef.current) {
      const parent = parentBeyondPolytomy(tree, positions.axis, branch, mutations);
      if (parent <= 0) resetView();
      else zoomToClade(parent);
    } else {
      zoomToClade(branch);
    }
  };

  // Bảng chi tiết mở ra che con trỏ: nhánh hay tip đang được rê chuột thôi được tô đậm.
  const covered = Boolean(overlay);
  useEffect(() => {
    if (covered) showHover(-1);
  }, [covered, showHover]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLCanvasElement>) => {
    const view = viewRef.current;
    if (!view) return;
    const step = 60;
    const actions: Record<string, () => void> = {
      "+": () => zoomBy(1.4),
      "=": () => zoomBy(1.4),
      "-": () => zoomBy(1 / 1.4),
      "0": resetView,
      ArrowUp: () => setView(pan(view, 0, step)),
      ArrowDown: () => setView(pan(view, 0, -step)),
      ArrowLeft: () => setView(pan(view, step, 0)),
      ArrowRight: () => setView(pan(view, -step, 0)),
      // Esc lùi một bước phóng vào clade; hết bước thì bỏ chọn mẫu như trước.
      Escape: () => {
        if (!goBack()) selectTip(-1);
      },
    };
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  };

  const hoverContext = useMemo(
    (): HoverContext => ({
      tree,
      tips,
      mutations,
      mutationsFailed,
      colorKey: coloring?.key ?? null,
      colorColumn,
      colorTitle,
      t,
    }),
    [tree, tips, mutations, mutationsFailed, coloring, colorColumn, colorTitle, t],
  );

  const hoverInfo = useMemo((): { info: HoverInfo; tag: string | null } | null => {
    if (!hover) return null;
    if (hover.provisional >= 0) {
      const one = provisional?.tips[hover.provisional];
      if (!one) return null;
      const lines = [
        ...(one.collectionDate ? [{ name: t("hoverDate"), value: one.collectionDate }] : []),
        { name: t("privateMutationsValue", { count: one.privateMutations }), value: null },
        ...(one.uncertain ? [{ name: t("uncertainTag"), value: null }] : []),
        ...(one.published === false ? [{ name: t("unpublishedNote"), value: null }] : []),
      ];
      return { info: { heading: one.displayName, lines, comments: [] }, tag: t("provisionalTag") };
    }
    if (hover.branch >= 0)
      return { info: branchInfo(hoverContext, hover.branch, hover.branch === zoomNodeRef.current), tag: null };
    return { info: tipInfo(hoverContext, hover.tip), tag: null };
  }, [hover, provisional, hoverContext, t]);

  return (
    // Bảng chi tiết phủ khung cây từ đáy hàng nút trở xuống: hàng nút xuống nhiều dòng (khung hẹp) không che bảng.
    <div className="tree" ref={frameRef} style={{ "--tree-bar": `${barBottom}px` } as React.CSSProperties}>
      <canvas
        ref={canvasRef}
        className="tree__canvas"
        style={{ width: size.width, height: size.height }}
        role="img"
        aria-label={t("treeLabel", { title })}
        aria-describedby="tree-help"
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => showHover(-1)}
        onDoubleClick={resetView}
        onKeyDown={onKeyDown}
      />

      {/* Một hàng cho nút phóng (trái) và nút chia sẻ (phải); khung cây hẹp thì xuống dòng thay vì đè lên nhau. */}
      <div className="tree__bar" ref={barRef}>
        <div className="tree__zoom toolbar" role="group" aria-label={t("zoomReset")}>
          <button type="button" onClick={() => zoomBy(1.6)} aria-label={t("zoomIn")} title={t("zoomIn")}>
            <Icon name="plus" />
          </button>
          <button type="button" onClick={() => zoomBy(1 / 1.6)} aria-label={t("zoomOut")} title={t("zoomOut")}>
            <Icon name="minus" />
          </button>
          <button
            type="button"
            className="tree__zoom-reset"
            onClick={resetView}
            aria-label={t("zoomReset")}
            title={t("zoomReset")}
          >
            <Icon name="fit" />
          </button>
          <button
            type="button"
            className="tree__zoom-reset"
            onClick={zoomToFiltered}
            disabled={visibleCount === 0 || visibleCount === tree.tipCount}
            aria-label={t("zoomToFiltered")}
            title={t("zoomToFiltered")}
          >
            <Icon name="zoomFiltered" />
          </button>
          <InfoTip topic={t("help")} label={t("help")} icon="help">
            {t("treeHelp")}
          </InfoTip>
          {/* Hướng dẫn luôn có trong trang cho trình đọc màn hình (mô tả của khung cây), dù hộp ⓘ đang đóng. */}
          <p id="tree-help" className="visually-hidden">
            {t("treeHelp")}
          </p>
        </div>

        {tools && <div className="tree__tools">{tools}</div>}
      </div>

      {layout === "rect" && axis === "div" && <p className="tree__unit">{t("divergenceUnit")}</p>}
      {clock && <p className="tree__unit">{t("clockAxes")}</p>}

      {visibleCount === 0 && <p className="tree__empty">{t("noSamplesMatch")}</p>}

      {hover && hoverInfo && !overlay && (
        <HoverPanel
          info={hoverInfo.info}
          tag={hoverInfo.tag}
          placement={hoverPlacement(hover.x, hover.y, size.width, size.height)}
        />
      )}

      {overlay}
    </div>
  );
}
