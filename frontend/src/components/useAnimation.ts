import { useEffect } from "react";

import { ANIMATION_TICK_MS, animationTick, beginAnimation } from "../state/animation";
import { useUi } from "../state/store";
import { decimalYear, isoDate } from "../tree/dates";

/**
 * Vòng nhịp của animation (`specs/SPEC-viewer-animation.md`): khi `animation.playing`, mỗi 50 ms áp cửa sổ kế tiếp
 * làm khoảng ngày của bộ lọc. Hết lượt (không lặp) thì dừng và trả khoảng ngày về điểm đầu, điểm cuối của lượt, bỏ
 * đầu nào trùng đầu của cây (như Auspice không ghi `dmin`, `dmax` khi bằng khoảng của dataset). `extent` là khoảng
 * ngày của các tip; `null` (cây chưa tải, hay không có ngày) thì chưa chạy.
 */
export function useAnimation(extent: [number, number] | null): void {
  const playing = useUi((state) => state.animation.playing);
  useEffect(() => {
    // Link có `animate` bật chạy trước khi cây về: chờ tới khi có khoảng ngày. Cây không có ngày thì không chạy.
    if (!playing || !extent) return;
    const ui = useUi.getState();
    const { dateFrom, dateTo } = ui.filters;
    const selected: [number, number] = [
      (dateFrom ? decimalYear(dateFrom) : null) ?? extent[0],
      (dateTo ? decimalYear(dateTo) : null) ?? extent[1],
    ];
    let run = beginAnimation(extent, selected, ui.animationBounds, ui.animation);
    ui.setAnimationBounds([run.start, run.end]);
    const timer = window.setInterval(() => {
      const now = useUi.getState();
      // Lặp và tích luỹ đổi được giữa chừng, như Auspice đọc lại chúng ở mỗi nhịp.
      run = { ...run, loop: now.animation.loop, cumulative: now.animation.cumulative };
      const { window: shown, next } = animationTick(run);
      if (next) {
        now.setDateRange(isoDate(shown[0]), isoDate(shown[1]));
        run = next;
        return;
      }
      window.clearInterval(timer);
      now.finishAnimation(
        run.start <= extent[0] ? null : isoDate(run.start),
        run.end >= extent[1] ? null : isoDate(run.end),
      );
    }, ANIMATION_TICK_MS);
    return () => window.clearInterval(timer);
  }, [playing, extent]);
}
