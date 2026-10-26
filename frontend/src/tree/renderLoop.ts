/**
 * Vòng vẽ của worker vẽ cây (`render.worker.ts`), tách khỏi phạm vi toàn cục của worker để test được.
 *
 * Thông điệp cảnh tới bất cứ lúc nào; mỗi khung hình chỉ vẽ cảnh mới nhất một lần. Yêu cầu đọc pixel thì vẽ ngay
 * cảnh đang chờ trước, để màu đọc ra là màu của cảnh mới nhất đã gửi, không phải của khung hình trước đó.
 */
import { createScratch } from "./draw";
import { renderFrame, type FrameSurface } from "./frame";
import { SceneReceiver, type RenderReply, type RenderRequest } from "./renderProtocol";

export class RenderLoop {
  private canvas: OffscreenCanvas | null = null;
  private ctx: OffscreenCanvasRenderingContext2D | null = null;
  private ratio = 1;
  private scheduled = false;
  private receiver = new SceneReceiver();
  private scratch = createScratch();

  constructor(
    private reply: (message: RenderReply) => void,
    private nextFrame: (callback: () => void) => void,
  ) {}

  handle(message: RenderRequest): void {
    switch (message.type) {
      case "init":
        this.canvas = message.canvas;
        this.ctx = message.canvas.getContext("2d");
        break;
      case "frame":
        this.receiver.apply(message);
        if (!this.scheduled) {
          this.scheduled = true;
          this.nextFrame(() => {
            if (this.scheduled) this.draw();
          });
        }
        break;
      case "pixel":
        if (this.scheduled) this.draw();
        this.pixel(message.id, message.x, message.y);
        break;
    }
  }

  private draw(): void {
    this.scheduled = false;
    const frame = this.receiver.frame();
    const { canvas, ctx } = this;
    if (!canvas || !ctx || !frame) return;
    const width = Math.round(frame.scene.width * frame.ratio);
    const height = Math.round(frame.scene.height * frame.ratio);
    // Đổi kích thước xoá canvas và đặt lại trạng thái của ngữ cảnh; khung hình nào cũng tô nền lại từ đầu.
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    this.ratio = frame.ratio;
    ctx.setTransform(frame.ratio, 0, 0, frame.ratio, 0, 0);
    const result = renderFrame(ctx as unknown as FrameSurface, frame.scene, frame.layer, frame.bottom, this.scratch);
    this.reply({
      type: "drawn",
      sequence: this.receiver.sequence,
      ...result,
      drawnAt: performance.timeOrigin + performance.now(),
    });
  }

  private pixel(id: number, x: number, y: number): void {
    if (!this.ctx) throw new Error("The tree canvas is not ready");
    const data = this.ctx.getImageData(Math.floor(x * this.ratio), Math.floor(y * this.ratio), 1, 1).data;
    this.reply({ type: "pixel", id, rgb: [data[0], data[1], data[2]] });
  }
}
