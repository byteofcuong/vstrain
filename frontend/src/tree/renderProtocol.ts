/**
 * Thông điệp giữa `TreeCanvas` và worker vẽ cây (`render.worker.ts`), và cách gửi cảnh theo phần thay đổi.
 *
 * Phần nặng của cảnh (cây, vị trí, mặt nạ, màu, nhãn, tip tạm) đổi ít: chỉ gửi lại khi đối tượng đổi. Phần nhẹ
 * (khung nhìn, hover, công tắc) đổi ở mỗi lần phóng hay rê chuột: gửi mỗi lần. Structured clone sao chép mọi thứ được
 * gửi, nên gửi lại cả cây ở mỗi lần rê chuột sẽ tốn chính thời gian của main thread mà worker được dùng để tiết kiệm.
 */
import type { DrawStats, Scene } from "./draw";
import type { Paint } from "./paint";
import type { ProvisionalLayer, ProvisionalPositions } from "./provisional";

/** Mọi thứ cần để vẽ một khung hình. */
export interface FrameInput {
  scene: Scene;
  layer: ProvisionalLayer | null;
  /** Tip tạm có tâm dưới mức này (pixel CSS) không được vẽ. */
  bottom: number;
  /** devicePixelRatio: số pixel thật của canvas cho mỗi pixel CSS. */
  ratio: number;
}

/**
 * Màu dạng bảng màu và chỉ số. `paint` có một chuỗi cho mỗi node và hai cho mỗi tip (140 nghìn chuỗi ở cây 35 nghìn
 * tip) nhưng chỉ vài chục màu khác nhau.
 */
export interface EncodedPaint {
  palette: string[];
  branch: Int32Array;
  tipStroke: Int32Array;
  tipFill: Int32Array;
}

export function encodePaint(paint: Paint): EncodedPaint {
  const palette: string[] = [];
  const indexOf = new Map<string, number>();
  const encode = (colors: readonly string[]) => {
    const codes = new Int32Array(colors.length);
    for (let i = 0; i < colors.length; i++) {
      let code = indexOf.get(colors[i]);
      if (code === undefined) {
        code = palette.length;
        indexOf.set(colors[i], code);
        palette.push(colors[i]);
      }
      codes[i] = code;
    }
    return codes;
  };
  return { palette, branch: encode(paint.branch), tipStroke: encode(paint.tipStroke), tipFill: encode(paint.tipFill) };
}

export function decodePaint({ palette, branch, tipStroke, tipFill }: EncodedPaint): Paint {
  const decode = (codes: Int32Array) => Array.from(codes, (code) => palette[code]);
  return { branch: decode(branch), tipStroke: decode(tipStroke), tipFill: decode(tipFill) };
}

/** Phần nặng: gửi khi đối tượng đổi. */
export interface HeavyParts {
  tree: Scene["tree"];
  positions: Scene["positions"];
  tipVisible: Scene["tipVisible"];
  nodeVisible: Scene["nodeVisible"];
  tipCodes: Scene["tipCodes"];
  paint: EncodedPaint;
  branchLabels: Scene["branchLabels"];
  tipLabels: Scene["tipLabels"];
  emphasisTips: Scene["emphasisTips"];
  provisionalPositions: ProvisionalPositions;
  provisionalVisible: Uint8Array;
}

/** Phần nhẹ: gửi mỗi lần. */
export interface LightParts {
  view: Scene["view"];
  width: number;
  height: number;
  ratio: number;
  bottom: number;
  theme: Scene["theme"];
  hoverTip: number;
  hoverBranch: number;
  guides: Scene["guides"];
  showConfidence: boolean;
  branchLabelKind: Scene["branchLabelKind"];
  showAllBranchLabels: Scene["showAllBranchLabels"];
  emphasisCode: Scene["emphasisCode"];
  clock: Scene["clock"];
  /** Tip tạm đang được rê chuột và đang được chọn; `null` khi không có lớp tip tạm. */
  provisional: { hover: number; selected: number } | null;
}

export interface FrameMessage {
  type: "frame";
  /** Số thứ tự của thông điệp, từ 1: khung hình vẽ xong báo lại số của cảnh nó vẽ. */
  sequence: number;
  light: LightParts;
  heavy: Partial<HeavyParts>;
}

export type RenderRequest =
  | { type: "init"; canvas: OffscreenCanvas }
  | FrameMessage
  /** Màu của khung hình gần nhất tại một điểm (pixel CSS tính từ góc trên bên trái canvas). */
  | { type: "pixel"; id: number; x: number; y: number };

export type RenderReply =
  | {
      type: "drawn";
      /** Số của thông điệp mới nhất có trong cảnh vừa vẽ. */
      sequence: number;
      stats: DrawStats;
      provisionalDrawn: number;
      milliseconds: number;
      /** Lúc vẽ xong, theo đồng hồ tuyệt đối (`performance.timeOrigin + performance.now()` của worker). */
      drawnAt: number;
    }
  | { type: "pixel"; id: number; rgb: [number, number, number] }
  | { type: "error"; message: string };

/** Ở main thread: nhớ đối tượng nào đã gửi, để mỗi thông điệp chỉ mang phần nặng vừa đổi. */
export class SceneSender {
  private sent = new Map<keyof HeavyParts, unknown>();
  /** Số của thông điệp gần nhất đã tạo; 0 khi chưa có. */
  latest = 0;

  private changed(key: keyof HeavyParts, value: unknown): boolean {
    if (this.sent.has(key) && this.sent.get(key) === value) return false;
    this.sent.set(key, value);
    return true;
  }

  message({ scene, layer, bottom, ratio }: FrameInput): FrameMessage {
    const heavy: Partial<HeavyParts> = {};
    if (this.changed("tree", scene.tree)) heavy.tree = scene.tree;
    if (this.changed("positions", scene.positions)) heavy.positions = scene.positions;
    if (this.changed("tipVisible", scene.tipVisible)) heavy.tipVisible = scene.tipVisible;
    if (this.changed("nodeVisible", scene.nodeVisible)) heavy.nodeVisible = scene.nodeVisible;
    if (this.changed("tipCodes", scene.tipCodes)) heavy.tipCodes = scene.tipCodes;
    if (this.changed("paint", scene.paint)) heavy.paint = encodePaint(scene.paint);
    if (this.changed("branchLabels", scene.branchLabels)) heavy.branchLabels = scene.branchLabels;
    if (this.changed("tipLabels", scene.tipLabels)) heavy.tipLabels = scene.tipLabels;
    if (this.changed("emphasisTips", scene.emphasisTips)) heavy.emphasisTips = scene.emphasisTips;
    if (layer) {
      if (this.changed("provisionalPositions", layer.positions)) heavy.provisionalPositions = layer.positions;
      if (this.changed("provisionalVisible", layer.visible)) heavy.provisionalVisible = layer.visible;
    }
    const light: LightParts = {
      view: scene.view,
      width: scene.width,
      height: scene.height,
      ratio,
      bottom,
      theme: scene.theme,
      hoverTip: scene.hoverTip,
      hoverBranch: scene.hoverBranch,
      guides: scene.guides,
      showConfidence: scene.showConfidence,
      branchLabelKind: scene.branchLabelKind,
      showAllBranchLabels: scene.showAllBranchLabels,
      emphasisCode: scene.emphasisCode,
      clock: scene.clock,
      provisional: layer ? { hover: layer.hover, selected: layer.selected } : null,
    };
    this.latest += 1;
    return { type: "frame", sequence: this.latest, light, heavy };
  }
}

/** Ở worker: gộp các thông điệp thành cảnh hiện tại. */
export class SceneReceiver {
  private heavy: Partial<HeavyParts> = {};
  /** Màu đã giải mã, giữ nguyên đối tượng giữa các khung hình: bộ vẽ chỉ gom lại nét khi màu đổi. */
  private paint: Paint | null = null;
  private light: LightParts | null = null;
  /** Số của thông điệp mới nhất đã gộp vào cảnh; 0 khi chưa có. */
  sequence = 0;

  apply(message: FrameMessage): void {
    Object.assign(this.heavy, message.heavy);
    if (message.heavy.paint) this.paint = decodePaint(message.heavy.paint);
    this.light = message.light;
    this.sequence = message.sequence;
  }

  /** Cảnh mới nhất; `null` khi chưa nhận đủ mọi phần. */
  frame(): FrameInput | null {
    const { light, paint, heavy } = this;
    const { tree, positions, tipVisible, nodeVisible, tipCodes, branchLabels, tipLabels } = heavy;
    if (!light || !paint || !tree || !positions || !tipVisible || !nodeVisible) return null;
    if (tipCodes === undefined || branchLabels === undefined || tipLabels === undefined) return null;
    const scene: Scene = {
      tree,
      positions,
      view: light.view,
      width: light.width,
      height: light.height,
      tipVisible,
      nodeVisible,
      tipCodes,
      paint,
      theme: light.theme,
      hoverTip: light.hoverTip,
      hoverBranch: light.hoverBranch,
      guides: light.guides,
      showConfidence: light.showConfidence,
      branchLabels,
      branchLabelKind: light.branchLabelKind,
      showAllBranchLabels: light.showAllBranchLabels,
      tipLabels,
      emphasisCode: light.emphasisCode,
      emphasisTips: heavy.emphasisTips ?? null,
      clock: light.clock,
    };
    const { provisionalPositions, provisionalVisible } = heavy;
    const layer =
      light.provisional && provisionalPositions && provisionalVisible
        ? { positions: provisionalPositions, visible: provisionalVisible, ...light.provisional }
        : null;
    return { scene, layer, bottom: light.bottom, ratio: light.ratio };
  }
}

/** Vẽ trong worker được khi canvas chuyển được sang `OffscreenCanvas` và trình duyệt có Web Worker. */
export function canRenderOffscreen(canvas: object, workerAvailable: boolean): boolean {
  return (
    workerAvailable &&
    typeof (canvas as { transferControlToOffscreen?: unknown }).transferControlToOffscreen === "function"
  );
}
