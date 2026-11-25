import type { MutableRefObject, ReactNode } from "react";

import type { TipInfo } from "../data/load";
import type { Explosion } from "../tree/arrange";
import type { Coloring } from "../tree/colors";
import type { Column } from "../tree/columns";
import { AXIS_BAND, LEFT_BAND, type DrawStats, type Theme } from "../tree/draw";
import type { Positions } from "../tree/layout";
import type { Mutations } from "../tree/mutations";
import type { Tree } from "../tree/parse";
import type { Provisional } from "../tree/provisional";
import type { Regression } from "../tree/regression";
import type { Padding } from "../tree/view";

// Hằng số và kiểu của khung cây (tách khỏi `TreeCanvas.tsx`, Phase 65).

/** Hình cây đang xem dạng SVG (phần thân, chưa có tiêu đề và legend), cùng font và màu nền của cây. */
export type TreeExport = () => { width: number; height: number; body: string; font: string; background: string } | null;

// Lưới, chữ mốc và nhãn nhánh theo `defaultParams.ts` của Auspice.
export const THEME: Theme = {
  highlight: "#17242b",
  background: "#fcfcfb",
  guide: "#ddd",
  guideText: "#333",
  minorGuide: "#eee",
  branchLabel: "#777",
  font: '12px "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif',
};

// Lề trên chừa chỗ cho hàng nút phóng to ở góc trên bên trái, nơi nhánh của gốc cây đi qua. Hàng nút xuống nhiều
// dòng (khung cây hẹp) thì lề trên nới ra tới đáy của nó cộng BAR_GAP: đủ cho nhãn clade (14 px, cao hơn node 5 px).
export const RECT_PADDING: Padding = { top: 52, right: 28, bottom: AXIS_BAND + 12, left: 16 };
export const RADIAL_PADDING: Padding = { top: 28, right: 28, bottom: 28, left: 28 };
/** Bố cục clock: như bố cục chữ nhật, cộng dải nhãn trục dọc ở mép trái. */
export const CLOCK_PADDING: Padding = { ...RECT_PADDING, left: LEFT_BAND + 12 };
/** Đường chân chữ của nhãn tốc độ, tính từ mép trên của vùng vẽ. */
export const RATE_LABEL_OFFSET = 30;
export const BAR_GAP = 20;
/** Bán kính (pixel) quanh con trỏ trong đó một tip được coi là "dưới con trỏ". */
export const HIT_RADIUS = 8;
/** Bán kính (pixel) quanh con trỏ trong đó một thân nhánh được coi là "dưới con trỏ", khi không có tip nào. */
export const BRANCH_HIT_RADIUS = 6;
/** Con trỏ đi xa hơn mức này giữa lúc nhấn và lúc thả thì là kéo, không phải bấm. */
export const DRAG_THRESHOLD = 4;
export const MAX_ZOOM_X = 60;
/** Khi phóng hết cỡ theo chiều dọc, hai tip kề nhau cách nhau chừng này pixel. */
export const MAX_TIP_SPACING = 28;

/** Thứ đang dưới con trỏ: một tip của build, một tip tạm, hoặc một nhánh (node); hai cái còn lại là -1. */
export interface Hover {
  tip: number;
  provisional: number;
  branch: number;
  x: number;
  y: number;
}

export interface TreeCanvasProps {
  title: string;
  tree: Tree;
  tips: TipInfo | null;
  /** Mặt nạ tip qua bộ lọc, tính ở trang dataset để cây và chú giải dùng chung một kết quả. */
  tipVisible: Uint8Array;
  /** Cây tách theo một cột ("Explode tree by", Phase 49); `null` là cây nguyên. */
  explosion: Explosion | null;
  /** URL hay người xem đã chọn cột tách mà cột chưa tải xong: clade trên URL chờ nó (P67, #4). */
  explosionPending?: boolean;
  visibleCount: number;
  coloring: Coloring | null;
  colorColumn: Column | null;
  colorTitle: string | null;
  /** Các tip tạm của build này; `null` khi không có hoặc chưa tải. */
  provisional: Provisional | null;
  /** Tip tạm nào đang hiện (qua bộ lọc và công tắc ở thanh bên). */
  provisionalVisible: Uint8Array | null;
  /** Tip tạm đang được chọn (chỉ số trong `provisional.tips`), -1 là không chọn. */
  selectedProvisional: number;
  onSelectProvisional(index: number): void;
  /** Nhãn nhánh đang hiện; `null` là tắt. */
  branchLabels: readonly (readonly [number, string])[] | null;
  branchLabelKind: "clade" | "aa";
  /** Nhãn của từng tip; `null` là tắt. */
  tipLabels: readonly (string | null)[] | null;
  showConfidence: boolean;
  /** Đột biến của cây, khi đã tải; `onNeedMutations` yêu cầu tải (lần đầu rê chuột vào cây). */
  mutations: Mutations | null;
  mutationsFailed: boolean;
  onNeedMutations(): void;
  /** Các nút chia sẻ (sao chép liên kết, tải về), đặt ở góc trên bên phải của cây. */
  tools?: ReactNode;
  /** Nhận hàm vẽ khung nhìn hiện tại ra SVG (để tải về); `null` khi cây chưa có khung nhìn. */
  exportRef?: MutableRefObject<TreeExport | null>;
  /** Shift + bấm vào một nhánh: mở bảng chi tiết của nhánh đó. */
  onBranchDetail(node: number): void;
  /** Bảng chi tiết đang mở, phủ lên khung cây; khi có nó, cây không nhận chuột và không hiện bảng rê chuột. */
  overlay?: ReactNode;
}

/** Thứ mà test đầu-cuối và harness đo hiệu năng đọc được từ trang. Chỉ đọc, không đổi được trạng thái. */
export interface DebugHook {
  frames: number;
  stats: DrawStats | null;
  /** Thời gian của lần vẽ gần nhất (mili giây), chỉ tính phần vẽ lên canvas. */
  drawMilliseconds: number;
  /** Thời điểm lần vẽ gần nhất kết thúc, theo `performance.now()`. */
  lastDrawAt: number;
  tipCount: number;
  /** Toạ độ của một tip trên trang (pixel của viewport), hoặc `null` nếu nó nằm ngoài canvas. */
  tipPoint(tip: number): { x: number; y: number } | null;
  tipName(tip: number): string;
  isTipVisible(tip: number): boolean;
  /** Số tip tạm được vẽ ở khung hình gần nhất, và toạ độ trên trang của một tip tạm theo mã nội bộ. */
  provisionalDrawn: number;
  provisionalPoint(internalId: string): { x: number; y: number } | null;
  /** Điểm giữa thân nhánh của một node trên trang, hoặc `null` nếu nằm ngoài canvas. */
  branchPoint(node: number): { x: number; y: number } | null;
  /** Điểm giữa đoạn nối dọc của một node trong (bố cục chữ nhật) trên trang, hoặc `null`. */
  teePoint(node: number): { x: number; y: number } | null;
  /** Node mang một nhãn clade, hoặc -1. */
  cladeNode(label: string): number;
  /** Các tip (chỉ số tip) dưới một node. */
  tipsBelow(node: number): number[];
  /** Bố cục đang vẽ, và đường hồi quy đang vẽ ở bố cục clock (`null` khi không có). */
  readonly layout: Positions["layout"];
  regression(): Regression | null;
  /** Màu (r, g, b) của cây tại một điểm trên trang, ở khung hình gần nhất; canvas có thể đã chuyển sang worker. */
  pixelAt(x: number, y: number): Promise<number[]>;
  /** Nơi vẽ cây: "worker" (`OffscreenCanvas`) hoặc "main". */
  readonly renderer: "worker" | "main" | null;
  /** Cây đang vẽ đã tách theo một cột chưa (P67). */
  readonly exploded: boolean;
}

declare global {
  interface Window {
    __vstrain?: DebugHook;
  }
}
