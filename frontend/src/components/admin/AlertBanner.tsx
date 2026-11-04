import { useEffect, useState } from "react";

import { listAlerts, type AdminAlert } from "../../api";
import { alertLine } from "../../admin/alerts";
import { useT, useUi } from "../../state/store";
import { Link } from "../Link";

/** Băng cảnh báo tự hỏi lại theo nhịp này: đủ để admin đang mở trang thấy sự cố mới mà không phải tải lại. */
const REFRESH_MILLISECONDS = 60_000;

/**
 * Băng cảnh báo ở đầu mọi trang quản trị (Phase 56): worker vắng, job hỏng, việc chờ lâu, lần nạp, sao lưu, lịch tạm
 * dừng. Không có gì để báo thì không hiện gì.
 */
export function AlertBanner() {
  const t = useT();
  const lang = useUi((state) => state.lang);
  const [alerts, setAlerts] = useState<AdminAlert[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        setAlerts(await listAlerts(controller.signal));
        setFailed(false);
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error(error);
        setFailed(true);
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), REFRESH_MILLISECONDS);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, []);

  if (failed) {
    return (
      <p className="alerts__failed" role="alert">
        {t("alertsFailed")}
      </p>
    );
  }
  if (alerts.length === 0) return null;
  return (
    <section className="alerts" aria-label={t("alertsLabel")}>
      <ul>
        {alerts.map((alert, index) => {
          const line = alertLine(alert, lang);
          return (
            <li
              key={`${alert.kind}-${index}`}
              className={`alerts__item alerts__item--${line.tone}`}
              data-kind={alert.kind}
            >
              {t(line.key, line.values)}{" "}
              {line.link && (
                <Link to={line.link}>{t(line.link === "/admin/jobs" ? "seeJobs" : "alertsSeeSchedule")}</Link>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
