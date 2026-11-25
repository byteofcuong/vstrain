import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useT, useUi } from "../state/store";
import { computeGuides } from "../tree/axis";
import { AXIS_BAND, type ClockScene, type DrawStats, type Scene } from "../tree/draw";
import { arrangeRows, type Explosion } from "../tree/arrange";
import { cladeBox, commonAncestor, subtreeEnd } from "../tree/clade";
import { HoverPanel } from "./HoverPanel";
import { nodeMask } from "../tree/filter";
import { buildBranchGrid, buildTipGrid } from "../tree/grid";
import { computePositions, type Positions } from "../tree/layout";
import { paintTree } from "../tree/paint";
import { clockRegression, rateText } from "../tree/regression";
import { hoverPlacement } from "../tree/hoverInfo";
import type { Tree } from "../tree/parse";
import { placeProvisional, provisionalExtent, type ProvisionalLayer } from "../tree/provisional";
import type { TreeRenderer } from "../tree/renderer";
import {
  clampView,
  fitView,
  fitWithin,
  toWorldX,
  toWorldY,
  zoomWithin,
  type Box,
  type Padding,
  type View,
} from "../tree/view";
import { useTreeDebugHook, useTreeExport, useTreeRenderer } from "./treeCanvasEffects";
import {
  BAR_GAP,
  CLOCK_PADDING,
  MAX_TIP_SPACING,
  MAX_ZOOM_X,
  RADIAL_PADDING,
  RATE_LABEL_OFFSET,
  RECT_PADDING,
  THEME,
  type Hover,
  type TreeCanvasProps,
} from "./treeCanvasModel";
import { TreeToolbar } from "./TreeToolbar";
import { useHoverInfo } from "./useHoverInfo";
import { useTreeHits } from "./useTreeHits";
import { useTreePointer } from "./useTreePointer";
import { useZoomRequests } from "./useZoomRequests";

export type { DebugHook, TreeExport } from "./treeCanvasModel";

export function TreeCanvas({
  title,
  tree,
  tips,
  tipVisible,
  explosion,
  explosionPending = false,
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
}: TreeCanvasProps) {
  const t = useT();
  const layout = useUi((state) => state.layout);
  const axis = useUi((state) => state.axis);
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
  const shownRef = useRef<{ tree: Tree | null; positions: Positions | null; explosion: Explosion | null }>({
    tree: null,
    positions: null,
    explosion: null,
  });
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

  const frameRefs = {
    canvasRef,
    rendererRef,
    pendingRef,
    statsRef,
    provisionalDrawnRef,
    drawMsRef,
    drawnAtRef,
    framesRef,
  };
  // Mỗi khung hình vẽ xong (ở worker thì báo về sau) cập nhật số liệu mà hook debug và harness đọc.
  const renderFailure = useTreeRenderer(frameRefs);
  // Tải về dạng ảnh: vẽ lại đúng cảnh đang xem lên bề mặt SVG, không có tip đang được rê chuột.
  useTreeExport(exportRef, scene);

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
    // Cây khác (bản publish khác): chỉ số node của clade đang phóng không còn nghĩa. Tách hay gộp cây cũng về cả cây,
    // như `explodeTree` của Auspice (P67, #4: trước đó khung nhìn vẫn phóng vào clade cũ trong bố cục mới, còn effect
    // `explosion` bên dưới xoá `label=` khỏi URL).
    if (shownRef.current.tree !== tree || shownRef.current.explosion !== explosion) zoomNodeRef.current = 0;
    sizeRef.current = size;
    paddingRef.current = padding;
    shownRef.current = { tree, positions, explosion };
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
  }, [size, layout, padding, tree, positions, explosion, ends, maxZoom]);

  // Mọi thay đổi của dữ liệu vẽ (lọc, màu, tip được chọn, khung nhìn mới) dẫn tới một lần vẽ lại.
  useEffect(() => {
    requestDraw();
    return () => {
      if (pendingRef.current !== 0) cancelAnimationFrame(pendingRef.current);
      pendingRef.current = 0;
    };
  }, [requestDraw, size]);

  const hits = useTreeHits({
    viewRef,
    tree,
    positions,
    grid,
    branchGrid,
    tipVisible,
    nodeVisible,
    provisionalPositions,
    provisionalLayer,
    clock,
    showBranches,
  });
  const { pixelOfNode, pixelOfTip, pixelOfSegment, pixelOfProvisional } = hits;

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

  /** Clade nhỏ nhất chứa mọi tip đang hiện. */
  const zoomToFiltered = useCallback(() => {
    const node = commonAncestor(tree, tipVisible);
    if (node >= 0) zoomToClade(node);
  }, [tree, tipVisible, zoomToClade]);

  useZoomRequests({ viewRef, frameRef, tree, positions, layout, zoomToBox, zoomToClade, explosion, explosionPending });

  const goBack = useCallback((): boolean => {
    const previous = historyRef.current.pop();
    if (!previous) return false;
    zoomNodeRef.current = previous.zoomNode;
    setZoomClade(previous.clade);
    setView(previous.view);
    return true;
  }, [setView, setZoomClade]);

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
  useTreeDebugHook({
    ...frameRefs,
    drawRef,
    tree,
    tipVisible,
    provisional,
    provisionalVisible,
    pixelOfTip,
    pixelOfProvisional,
    pixelOfSegment,
    ends,
    clock,
    layout,
    regression,
    exploded: explosion !== null,
  });

  const { onPointerDown, onPointerMove, onPointerUp, onKeyDown } = useTreePointer({
    canvasRef,
    viewRef,
    zoomNodeRef,
    hits,
    tree,
    positions,
    mutations,
    overlay,
    setView,
    showHover,
    zoomBy,
    resetView,
    zoomToClade,
    goBack,
    onNeedMutations,
    onSelectProvisional,
    onBranchDetail,
  });

  const hoverInfo = useHoverInfo({
    hover,
    tree,
    tips,
    mutations,
    mutationsFailed,
    coloring,
    colorColumn,
    colorTitle,
    provisional,
    zoomNodeRef,
  });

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

      <TreeToolbar
        barRef={barRef}
        zoomBy={zoomBy}
        resetView={resetView}
        zoomToFiltered={zoomToFiltered}
        filteredDisabled={visibleCount === 0 || visibleCount === tree.tipCount}
        tools={tools}
      />

      {layout === "rect" && axis === "div" && <p className="tree__unit">{t("divergenceUnit")}</p>}
      {clock && <p className="tree__unit">{t("clockAxes")}</p>}

      {visibleCount === 0 && <p className="tree__empty">{t("noSamplesMatch")}</p>}
      {renderFailure !== null && (
        <p className="tree__empty" role="alert">
          {t("treeDrawFailed")}
        </p>
      )}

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
