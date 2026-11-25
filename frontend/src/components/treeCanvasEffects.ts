import { useEffect, useState, type MutableRefObject } from "react";

import { AXIS_BAND, createScratch, drawTree, LEFT_BAND, type DrawStats, type Scene } from "../tree/draw";
import type { Positions } from "../tree/layout";
import type { Tree } from "../tree/parse";
import type { Provisional } from "../tree/provisional";
import type { Regression } from "../tree/regression";
import { acquireRenderer, countsAsDrawn, releaseRenderer, type DrawnReport, type TreeRenderer } from "../tree/renderer";
import { SvgSurface } from "../tree/svg";
import { THEME, type TreeExport } from "./treeCanvasModel";

// Hiệu ứng phụ của khung cây (tách khỏi `TreeCanvas`, Phase 65): nơi vẽ và số liệu của từng khung hình, hàm vẽ ra
// SVG để tải về, và cửa nhìn chỉ đọc cho test đầu-cuối và harness đo hiệu năng.

/** Số liệu của khung hình gần nhất mà nơi vẽ báo về. */
export interface FrameRefs {
  canvasRef: MutableRefObject<HTMLCanvasElement | null>;
  rendererRef: MutableRefObject<TreeRenderer | null>;
  pendingRef: MutableRefObject<number>;
  statsRef: MutableRefObject<DrawStats | null>;
  provisionalDrawnRef: MutableRefObject<number>;
  drawMsRef: MutableRefObject<number>;
  drawnAtRef: MutableRefObject<number>;
  framesRef: MutableRefObject<number>;
}

export function useTreeRenderer({
  canvasRef,
  rendererRef,
  pendingRef,
  statsRef,
  provisionalDrawnRef,
  drawMsRef,
  drawnAtRef,
  framesRef,
}: FrameRefs): string | null {
  /** Nơi vẽ hỏng (P67, C8): khung cây báo lỗi, không chỉ ghi console. */
  const [failure, setFailure] = useState<string | null>(null);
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
    rendererRef.current = acquireRenderer(canvas, onDrawn, setFailure);
    return () => {
      rendererRef.current = null;
      releaseRenderer(canvas);
    };
  }, [canvasRef, rendererRef, pendingRef, statsRef, provisionalDrawnRef, drawMsRef, drawnAtRef, framesRef]);
  return failure;
}

export function useTreeExport(
  exportRef: MutableRefObject<TreeExport | null> | undefined,
  scene: () => Scene | null,
): void {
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
}

type Point = { x: number; y: number } | null;

export function useTreeDebugHook({
  canvasRef,
  rendererRef,
  pendingRef,
  statsRef,
  provisionalDrawnRef,
  drawMsRef,
  drawnAtRef,
  framesRef,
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
  exploded,
}: FrameRefs & {
  drawRef: MutableRefObject<() => void>;
  tree: Tree;
  tipVisible: Uint8Array;
  provisional: Provisional | null;
  provisionalVisible: Uint8Array | null;
  pixelOfTip(tip: number): Point;
  pixelOfProvisional(index: number): Point;
  pixelOfSegment(segment: number): Point;
  ends: Int32Array;
  clock: boolean;
  layout: Positions["layout"];
  regression: Regression | null;
  exploded: boolean;
}): void {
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
      exploded,
    };
    return () => {
      delete window.__vstrain;
    };
  }, [
    canvasRef,
    framesRef,
    statsRef,
    drawMsRef,
    drawnAtRef,
    provisionalDrawnRef,
    rendererRef,
    pendingRef,
    drawRef,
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
    exploded,
  ]);
}
