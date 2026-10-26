/// <reference lib="webworker" />
/**
 * Web Worker vẽ cây lên `OffscreenCanvas` mà `TreeCanvas` chuyển sang.
 *
 * Ở cây vài chục nghìn tip, vẽ và raster một khung hình tốn hàng chục tới hàng trăm mili giây
 * (`specs/SPEC-viewer-hien-thi-auspice.md`, mục "Tốc độ ở quy mô lớn"). Làm việc đó ở đây thì main thread chỉ còn
 * React và tương tác, nên trang không đứng hình khi lọc hay đổi màu. Logic nằm ở `RenderLoop`.
 */
import { RenderLoop } from "./renderLoop";
import type { RenderReply, RenderRequest } from "./renderProtocol";

declare const self: DedicatedWorkerGlobalScope;

const text = (error: unknown) => (error instanceof Error ? error.message : String(error));
const reply = (message: RenderReply) => self.postMessage(message);

/** Khung hình kế tiếp của worker; trình duyệt chưa có `requestAnimationFrame` trong worker thì dùng `setTimeout`. */
const nextFrame: (callback: () => void) => void =
  typeof self.requestAnimationFrame === "function"
    ? (callback) => void self.requestAnimationFrame(() => guarded(callback))
    : (callback) => void setTimeout(() => guarded(callback), 0);

function guarded(callback: () => void): void {
  try {
    callback();
  } catch (error) {
    reply({ type: "error", message: text(error) });
  }
}

const loop = new RenderLoop(reply, nextFrame);

self.onmessage = (event: MessageEvent<RenderRequest>) => guarded(() => loop.handle(event.data));
