/**
 * Animation theo thời gian (`specs/SPEC-viewer-animation.md`), đúng công thức của Auspice
 * (`auspice/src/components/framework/animationController.js`, `util/globals.js`): một cửa sổ rộng 7,5% khoảng ngày của
 * cây trượt qua khoảng đang chọn, mỗi nhịp 50 ms dời một bước tính theo cả khoảng ngày của cây và thời lượng. Ngày là
 * năm thập phân.
 */

export const ANIMATION_TICK_MS = 50;
/** Độ rộng cửa sổ, theo phần của khoảng ngày của cây (`animationWindowWidth`). */
const WINDOW_SHARE = 0.075;
/** Khoảng đang chọn hẹp hơn chừng này lần cửa sổ là animation vừa dừng giữa chừng: chạy tiếp tới điểm cuối cũ. */
const RESUME_SHARE = 1.3;

export type AnimationSpeed = "slow" | "medium" | "fast";
/** Thời lượng của một lượt, theo ba nút tốc độ của Auspice. */
export const SPEEDS: Record<AnimationSpeed, number> = { slow: 60_000, medium: 30_000, fast: 15_000 };
export const DEFAULT_DURATION = SPEEDS.medium;

export interface AnimationSettings {
  loop: boolean;
  cumulative: boolean;
  /** Thời lượng một lượt, mili giây. */
  duration: number;
}

export interface AnimationRun {
  /** Điểm đầu và điểm cuối của lượt: dừng hẳn thì khoảng ngày trở về đây. */
  start: number;
  end: number;
  left: number;
  right: number;
  step: number;
  width: number;
  loop: boolean;
  cumulative: boolean;
}

/**
 * Bắt đầu (hay chạy tiếp) một lượt. `extent` là khoảng ngày của mọi tip, `selected` là khoảng đang chọn, `bounds` là
 * điểm đầu và điểm cuối của lượt vừa dừng giữa chừng (nếu có).
 */
export function beginAnimation(
  extent: [number, number],
  selected: [number, number],
  bounds: [number, number] | null,
  settings: AnimationSettings,
): AnimationRun {
  const total = extent[1] - extent[0];
  const width = WINDOW_SHARE * total;
  const [from, to] = selected;
  const [start, end] = to - from < RESUME_SHARE * width ? (bounds ?? [from, extent[1]]) : [from, to];
  return {
    start,
    end,
    left: from,
    right: from + width,
    step: (ANIMATION_TICK_MS * total) / settings.duration,
    width,
    loop: settings.loop,
    cumulative: settings.cumulative,
  };
}

/**
 * Một nhịp: cửa sổ cần áp ngay bây giờ, và lượt ở nhịp sau; `null` là lượt đã hết (không lặp), khi đó khoảng ngày
 * trở về `[start, end]` của lượt.
 */
export function animationTick(run: AnimationRun): { window: [number, number]; next: AnimationRun | null } {
  const window: [number, number] = [run.left, run.right];
  const left = run.cumulative ? run.left : run.left + run.step;
  const right = run.right + run.step;
  if (right < run.end) return { window, next: { ...run, left, right } };
  if (!run.loop) return { window, next: null };
  return { window, next: { ...run, left: run.start, right: run.start + run.width } };
}
