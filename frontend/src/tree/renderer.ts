/**
 * Chỗ `TreeCanvas` gửi khung hình để vẽ: một Web Worker vẽ trên `OffscreenCanvas` khi trình duyệt cho phép, không thì
 * vẽ ngay trên main thread như trước Phase 33. Hai đường dùng chung `renderFrame`, nên cho cùng một hình.
 */
import { createScratch } from "./draw";
import { renderFrame, type FrameResult } from "./frame";
import {
  canRenderOffscreen,
  SceneSender,
  type FrameInput,
  type RenderReply,
  type RenderRequest,
} from "./renderProtocol";

export interface DrawnReport extends FrameResult {
  /** Lúc vẽ xong, theo `performance.now()` của main thread. */
  drawnAt: number;
  /**
   * Khung hình này vẽ cảnh mới nhất đã gửi đi. Ở đường worker, một khung hình đang vẽ dở có thể báo về sau khi đã có
   * cảnh mới hơn; nó không phản ánh thay đổi mới nhất nên không được đếm là "đã vẽ xong thay đổi".
   */
  current: boolean;
}

/**
 * Một khung hình vẽ xong có được đếm là "đã vẽ thay đổi mới nhất" không: nó vẽ cảnh mới nhất đã gửi, và main thread
 * không còn lần vẽ nào chờ khung hình kế tiếp để gửi (`waitingFrame` là mã requestAnimationFrame, 0 khi không có).
 * Test và harness chờ số khung hình tăng để biết thay đổi của chúng đã lên canvas.
 */
export function countsAsDrawn(report: Pick<DrawnReport, "current">, waitingFrame: number): boolean {
  return report.current && waitingFrame === 0;
}

export interface TreeRenderer {
  /** Vẽ một khung hình. Đường worker gửi đi và trả lời sau qua `onDrawn`; đường main thread vẽ ngay. */
  render(input: FrameInput): void;
  /** Màu (r, g, b) của khung hình gần nhất tại một điểm, tính bằng pixel CSS từ góc trên bên trái canvas. */
  pixelAt(x: number, y: number): Promise<[number, number, number]>;
  readonly offscreen: boolean;
}

type DrawnListener = (report: DrawnReport) => void;
/** Nơi vẽ hỏng (P67, C8): khung cây báo cho người xem thay vì chỉ ghi console. */
export type FailedListener = (message: string) => void;

class MainThreadRenderer implements TreeRenderer {
  readonly offscreen = false;
  private scratch = createScratch();
  private ratio = 1;

  constructor(
    private canvas: HTMLCanvasElement,
    private listener: () => DrawnListener,
  ) {}

  render({ scene, layer, bottom, ratio }: FrameInput): void {
    const width = Math.round(scene.width * ratio);
    const height = Math.round(scene.height * ratio);
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;
    this.ratio = ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const result = renderFrame(ctx, scene, layer, bottom, this.scratch);
    this.listener()({ ...result, drawnAt: performance.now(), current: true });
  }

  pixelAt(x: number, y: number): Promise<[number, number, number]> {
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return Promise.reject(new Error("The tree canvas has no 2D context"));
    const data = ctx.getImageData(Math.floor(x * this.ratio), Math.floor(y * this.ratio), 1, 1).data;
    return Promise.resolve([data[0], data[1], data[2]]);
  }

  dispose(): void {}
}

export class WorkerRenderer implements TreeRenderer {
  readonly offscreen = true;
  private sender = new SceneSender();
  private waiting = new Map<number, { resolve(rgb: [number, number, number]): void; reject(error: Error): void }>();
  private nextId = 1;
  /** Lỗi đầu tiên của worker; từ đó mọi lời hỏi màu bị từ chối ngay. */
  private failure: string | null = null;

  constructor(
    private worker: Worker,
    canvas: OffscreenCanvas,
    private listener: () => DrawnListener,
    private failed: () => FailedListener = () => () => undefined,
  ) {
    worker.onmessage = (event: MessageEvent<RenderReply>) => this.receive(event.data);
    worker.onerror = (event) => this.fail(event.message || "The tree renderer stopped");
    this.send({ type: "init", canvas }, [canvas]);
  }

  render(input: FrameInput): void {
    this.send(this.sender.message(input));
  }

  pixelAt(x: number, y: number): Promise<[number, number, number]> {
    if (this.failure !== null) return Promise.reject(new Error(this.failure));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.send({ type: "pixel", id, x, y });
    });
  }

  private fail(message: string): void {
    console.error(`Tree renderer failed: ${message}`);
    if (this.failure === null) this.failure = message;
    for (const { reject } of this.waiting.values()) reject(new Error(message));
    this.waiting.clear();
    this.failed()(message);
  }

  dispose(): void {
    this.worker.terminate();
    this.waiting.clear();
  }

  private send(request: RenderRequest, transfer: Transferable[] = []): void {
    this.worker.postMessage(request, transfer);
  }

  private receive(reply: RenderReply): void {
    switch (reply.type) {
      case "drawn": {
        const { stats, provisionalDrawn, milliseconds, drawnAt, sequence } = reply;
        this.listener()({
          stats,
          provisionalDrawn,
          milliseconds,
          // Đồng hồ của worker có mốc riêng: đổi qua đồng hồ tuyệt đối về đồng hồ của main thread.
          drawnAt: drawnAt - performance.timeOrigin,
          current: sequence === this.sender.latest,
        });
        break;
      }
      case "pixel":
        this.waiting.get(reply.id)?.resolve(reply.rgb);
        this.waiting.delete(reply.id);
        break;
      case "error":
        this.fail(reply.message);
        break;
    }
  }
}

function create(
  canvas: HTMLCanvasElement,
  listener: () => DrawnListener,
  failed: () => FailedListener,
): MainThreadRenderer | WorkerRenderer {
  if (canRenderOffscreen(canvas, typeof Worker !== "undefined")) {
    let worker: Worker | null = null;
    try {
      worker = new Worker(new URL("./render.worker.ts", import.meta.url), { type: "module" });
      return new WorkerRenderer(worker, canvas.transferControlToOffscreen(), listener, failed);
    } catch {
      // Không tạo được worker hay không chuyển được canvas: vẽ trên main thread.
      worker?.terminate();
    }
  }
  return new MainThreadRenderer(canvas, listener);
}

interface Entry {
  renderer: MainThreadRenderer | WorkerRenderer;
  listener: DrawnListener;
  failed: FailedListener;
  users: number;
  release: ReturnType<typeof setTimeout> | null;
}

/**
 * Một renderer cho mỗi phần tử canvas. Canvas đã chuyển sang worker thì không chuyển lại được, mà `StrictMode` gắn
 * effect, gỡ ra rồi gắn lại trên cùng phần tử: lần gỡ chỉ hẹn giải phóng, lần gắn lại ngay sau đó lấy lại renderer.
 */
const entries = new WeakMap<HTMLCanvasElement, Entry>();

export function acquireRenderer(
  canvas: HTMLCanvasElement,
  onDrawn: DrawnListener,
  onFailed: FailedListener = () => undefined,
): TreeRenderer {
  let entry = entries.get(canvas);
  if (entry) {
    if (entry.release !== null) clearTimeout(entry.release);
    entry.release = null;
    entry.listener = onDrawn;
    entry.failed = onFailed;
  } else {
    const created: Partial<Entry> = { listener: onDrawn, failed: onFailed, users: 0, release: null };
    created.renderer = create(
      canvas,
      () => created.listener!,
      () => created.failed!,
    );
    entry = created as Entry;
    entries.set(canvas, entry);
  }
  entry.users++;
  return entry.renderer;
}

export function releaseRenderer(canvas: HTMLCanvasElement): void {
  const entry = entries.get(canvas);
  if (!entry) return;
  entry.users--;
  if (entry.users > 0) return;
  entry.release = setTimeout(() => {
    entry.renderer.dispose();
    entries.delete(canvas);
  }, 0);
}
