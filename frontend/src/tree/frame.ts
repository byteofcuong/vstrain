/**
 * Một khung hình của cây: vẽ cây rồi vẽ tip tạm đè lên, và đo thời gian. Dùng chung cho worker vẽ trên
 * `OffscreenCanvas` (`render.worker.ts`) và cho đường dự phòng vẽ trên main thread (`renderer.ts`), để hai đường
 * luôn cho cùng một hình.
 */
import { drawTree, type DrawStats, type Scene, type Scratch, type Surface } from "./draw";
import { drawProvisional, type MarkerSurface, type ProvisionalLayer } from "./provisional";

export type FrameSurface = Surface & MarkerSurface;

export interface FrameResult {
  stats: DrawStats;
  /** Số tip tạm đã vẽ. */
  provisionalDrawn: number;
  /** Thời gian vẽ cả khung hình (mili giây). */
  milliseconds: number;
}

/**
 * Vẽ `scene` lên `ctx` (đã đặt tỉ lệ theo devicePixelRatio). Tip tạm có tâm nằm dưới `bottom` (dải nhãn trục của bố
 * cục chữ nhật) không được vẽ.
 */
export function renderFrame(
  ctx: FrameSurface,
  scene: Scene,
  layer: ProvisionalLayer | null,
  bottom: number,
  scratch: Scratch,
): FrameResult {
  const started = performance.now();
  const stats = drawTree(ctx, scene, scratch);
  const colors = { ink: scene.theme.highlight, background: scene.theme.background };
  const provisionalDrawn = layer ? drawProvisional(ctx, scene.view, layer, colors, bottom) : 0;
  return { stats, provisionalDrawn, milliseconds: performance.now() - started };
}
