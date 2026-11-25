import { useEffect, useRef, type MutableRefObject } from "react";

import { useUi } from "../state/store";
import type { Explosion } from "../tree/arrange";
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
  explosion,
  explosionPending,
}: {
  viewRef: MutableRefObject<View | null>;
  frameRef: MutableRefObject<HTMLDivElement | null>;
  tree: Tree;
  positions: Positions;
  layout: Positions["layout"];
  zoomToBox(box: Box, clade: string | null, zoomNode: number): void;
  zoomToClade(node: number): void;
  explosion: Explosion | null;
  /** Cột tách chưa về: tách cây đặt lại khung nhìn, nên clade của URL áp sau đó. */
  explosionPending: boolean;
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
    // Khung nhìn theo mẫu, không theo clade nào: đổi bố cục sau đó không phóng lại vào clade cũ (P67, C7).
    zoomToBox(box, null, 0);
    frameRef.current?.scrollIntoView({ block: "nearest" });
  }, [focus, tree, positions, layout, zoomToBox, viewRef, frameRef]);

  // Tách cây hay gộp lại thì phóng ra cả cây, như `explodeTree` của Auspice: khung nhìn, clade đang phóng và lịch sử
  // khung nhìn được đặt lại ở effect khung nhìn của `TreeCanvas`; ở đây bỏ nhãn clade khỏi store (và URL). Chạy trước
  // effect bên dưới: clade của URL chờ cây tách rồi mới áp (P67, #4).
  const setZoomClade = useUi((state) => state.setZoomClade);
  const explodedRef = useRef(explosion);
  useEffect(() => {
    if (explodedRef.current === explosion) return;
    explodedRef.current = explosion;
    setZoomClade(null);
  }, [explosion, setZoomClade]);

  // URL yêu cầu phóng vào một clade theo nhãn: phóng khi khung nhìn đầu đã có; nhãn không có trên cây thì bỏ qua.
  // Khung nhìn đầu có thể chưa dựng xong lúc yêu cầu tới (canvas chưa có kích thước): thử lại ở khung hình sau.
  const handledClade = useRef(0);
  useEffect(() => {
    if (!cladeRequest || cladeRequest.version === handledClade.current || explosionPending) return;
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
  }, [cladeRequest, tree, zoomToClade, viewRef, explosionPending]);
}
