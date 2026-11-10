import { useEffect, useRef, type MutableRefObject } from "react";

import { useUi } from "../state/store";
import type { Positions } from "../tree/layout";
import type { Tree } from "../tree/parse";
import type { Box, View } from "../tree/view";

/**
 * Phóng theo yêu cầu từ ngoài khung cây (tách khỏi `TreeCanvas`, Phase 65): một mẫu chọn từ ô tìm kiếm, và clade mà
 * URL ghi (`label=clade:`).
 */
export function useZoomRequests({
  viewRef,
  frameRef,
  tree,
  positions,
  layout,
  zoomToBox,
  zoomToClade,
}: {
  viewRef: MutableRefObject<View | null>;
  frameRef: MutableRefObject<HTMLDivElement | null>;
  tree: Tree;
  positions: Positions;
  layout: Positions["layout"];
  zoomToBox(box: Box): void;
  zoomToClade(node: number): void;
}): void {
  const focus = useUi((state) => state.focus);
  const cladeRequest = useUi((state) => state.cladeRequest);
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
  }, [focus, tree, positions, layout, zoomToBox, viewRef, frameRef]);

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
  }, [cladeRequest, tree, zoomToClade, viewRef]);
}
