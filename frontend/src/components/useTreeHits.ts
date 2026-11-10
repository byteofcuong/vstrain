import { useCallback, type MutableRefObject } from "react";

import { nearestBranch, nearestTip, type BranchGrid, type TipGrid } from "../tree/grid";
import type { Positions } from "../tree/layout";
import type { Tree } from "../tree/parse";
import { provisionalAt, type ProvisionalLayer, type ProvisionalPositions } from "../tree/provisional";
import { toWorldX, toWorldY, type View } from "../tree/view";
import { BRANCH_HIT_RADIUS, HIT_RADIUS } from "./treeCanvasModel";

type Point = { x: number; y: number } | null;

export interface TreeHits {
  pixelOfNode(node: number): Point;
  pixelOfTip(tip: number): Point;
  tipAt(x: number, y: number): number;
  branchAt(x: number, y: number): number;
  pixelOfSegment(segment: number): Point;
  pixelOfProvisional(index: number): Point;
  provisionalUnder(x: number, y: number): number;
}

/** Toạ độ trên canvas và thứ dưới con trỏ, theo khung nhìn hiện tại (tách khỏi `TreeCanvas`, Phase 65). */
export function useTreeHits({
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
}: {
  viewRef: MutableRefObject<View | null>;
  tree: Tree;
  positions: Positions;
  grid: TipGrid;
  branchGrid: BranchGrid;
  tipVisible: Uint8Array;
  nodeVisible: Uint8Array;
  provisionalPositions: ProvisionalPositions | null;
  provisionalLayer(): ProvisionalLayer | null;
  clock: boolean;
  showBranches: boolean;
}): TreeHits {
  /** Điểm của node (đầu cuối của nhánh) trên canvas. */
  const pixelOfNode = useCallback(
    (node: number): { x: number; y: number } | null => {
      const view = viewRef.current;
      if (!view || node < 0 || node >= tree.nodeCount) return null;
      return { x: view.offsetX + positions.x[node] * view.scaleX, y: view.offsetY + positions.y[node] * view.scaleY };
    },
    [tree, positions, viewRef],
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
    [tree, positions, viewRef],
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
    [grid, tree, positions, tipVisible, viewRef],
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
    [branchGrid, nodeVisible, clock, showBranches, viewRef],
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
    [tree, branchGrid, viewRef],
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
    [provisionalPositions, viewRef],
  );

  /** Tip tạm dưới điểm (x, y) của canvas; -1 nếu không có. Tip tạm được xét trước tip của build. */
  const provisionalUnder = useCallback(
    (x: number, y: number): number => {
      const view = viewRef.current;
      const layer = provisionalLayer();
      return view && layer ? provisionalAt(layer, view, x, y, HIT_RADIUS) : -1;
    },
    [provisionalLayer, viewRef],
  );
  return { pixelOfNode, pixelOfTip, tipAt, branchAt, pixelOfSegment, pixelOfProvisional, provisionalUnder };
}
