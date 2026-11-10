import { useEffect, useRef, type MutableRefObject, type ReactNode } from "react";

import { useUi } from "../state/store";
import { parentBeyondPolytomy } from "../tree/clade";
import type { Positions } from "../tree/layout";
import type { Mutations } from "../tree/mutations";
import type { Tree } from "../tree/parse";
import { pan, type View } from "../tree/view";
import { DRAG_THRESHOLD } from "./treeCanvasModel";
import type { TreeHits } from "./useTreeHits";

export interface TreePointer {
  onPointerDown(event: React.PointerEvent<HTMLCanvasElement>): void;
  onPointerMove(event: React.PointerEvent<HTMLCanvasElement>): void;
  onPointerUp(event: React.PointerEvent<HTMLCanvasElement>): void;
  onKeyDown(event: React.KeyboardEvent<HTMLCanvasElement>): void;
}

/** Chuột và bàn phím trên canvas của cây: kéo, rê, bấm, phím phóng và lùi (tách khỏi `TreeCanvas`, Phase 65). */
export function useTreePointer({
  canvasRef,
  viewRef,
  zoomNodeRef,
  hits: { provisionalUnder, tipAt, branchAt },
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
}: {
  canvasRef: MutableRefObject<HTMLCanvasElement | null>;
  viewRef: MutableRefObject<View | null>;
  zoomNodeRef: MutableRefObject<number>;
  hits: Pick<TreeHits, "provisionalUnder" | "tipAt" | "branchAt">;
  tree: Tree;
  positions: Positions;
  mutations: Mutations | null;
  overlay: ReactNode;
  setView(view: View): void;
  showHover(tip: number, provisionalIndex?: number, branch?: number): void;
  zoomBy(factor: number, x?: number, y?: number, horizontal?: boolean): void;
  resetView(): void;
  zoomToClade(node: number): void;
  goBack(): boolean;
  onNeedMutations(): void;
  onSelectProvisional(index: number): void;
  onBranchDetail(node: number): void;
}): TreePointer {
  const selectTip = useUi((state) => state.selectTip);
  const dragRef = useRef<{ x: number; y: number; moved: boolean; pointer: number } | null>(null);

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

  return { onPointerDown, onPointerMove, onPointerUp, onKeyDown };
}
