import { useEffect, useState } from "react";

import { ApiError, getSignals, type SurveillanceSignal } from "../api";
import { useAuth } from "../state/auth";

/** Tín hiệu giám sát của dataset đang mở: đang tải, đã có, hay tải không được (cây vẫn xem được). */
export type SignalsState =
  { state: "loading" } | { state: "ready"; items: SurveillanceSignal[]; total: number } | { state: "error" };

/**
 * Hỏi các tín hiệu mới nhất của một dataset (Phase 75). Người đã đăng nhập hỏi `scope=mine`, nên thấy thêm tín hiệu
 * của mẫu chưa công bố mà mình được thấy; phiên hết hạn giữa lúc hỏi thì hỏi lại phần công khai, như các tip tạm.
 * `reload` đổi giá trị thì hỏi lại: công bố hay ẩn một mẫu đổi tập tín hiệu người xem được thấy.
 */
export function useSignals({ slug, mine, reload }: { slug: string; mine: boolean; reload: unknown }): SignalsState {
  const [signals, setSignals] = useState<SignalsState>({ state: "loading" });

  useEffect(() => {
    if (!slug) return;
    const controller = new AbortController();
    let current = true;
    getSignals(slug, mine, controller.signal)
      .catch((error: unknown) => {
        if (!(mine && error instanceof ApiError && error.status === 401)) throw error;
        void useAuth.getState().refresh();
        return getSignals(slug, false, controller.signal);
      })
      .then((found) => current && setSignals({ state: "ready", ...found }))
      .catch((error: unknown) => {
        if (controller.signal.aborted || !current) return;
        console.error(error);
        setSignals({ state: "error" });
      });
    return () => {
      current = false;
      controller.abort();
    };
  }, [slug, mine, reload]);

  return signals;
}
