import { useEffect, useState } from "react";

import { ApiError, getReport, type WeeklyReport } from "../api";
import { useAuth } from "../state/auth";

/** Báo cáo của dataset đang chọn: đang tải, đã có, hay tải không được. */
export type ReportState = { state: "loading" } | { state: "ready"; report: WeeklyReport } | { state: "error" };

/**
 * Hỏi báo cáo của một dataset (Phase 76). Người đã đăng nhập hỏi `scope=mine`, nên đếm thêm mẫu chưa công bố mà mình
 * được thấy; phiên hết hạn giữa lúc hỏi thì hỏi lại phần công khai, như các tip tạm và các tín hiệu.
 */
export function useReport({ slug, mine, weeks }: { slug: string; mine: boolean; weeks: number }): ReportState {
  const [report, setReport] = useState<ReportState>({ state: "loading" });

  useEffect(() => {
    if (!slug) return;
    const controller = new AbortController();
    let current = true;
    setReport({ state: "loading" });
    getReport(slug, mine, weeks, controller.signal)
      .catch((error: unknown) => {
        if (!(mine && error instanceof ApiError && error.status === 401)) throw error;
        void useAuth.getState().refresh();
        return getReport(slug, false, weeks, controller.signal);
      })
      .then((found) => current && setReport({ state: "ready", report: found }))
      .catch((error: unknown) => {
        if (controller.signal.aborted || !current) return;
        console.error(error);
        setReport({ state: "error" });
      });
    return () => {
      current = false;
      controller.abort();
    };
  }, [slug, mine, weeks]);

  return report;
}
