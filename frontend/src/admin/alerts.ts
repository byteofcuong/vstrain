import type { AdminAlert } from "../api";
import { translate, type Lang, type MessageKey } from "../i18n";
import { duration, when } from "./format";

/** Câu chữ của băng cảnh báo admin (Phase 56), tách khỏi component để thử được mà không cần trình duyệt. */

export interface AlertLine {
  key: MessageKey;
  values: Record<string, string | number>;
  /** Trang admin nơi xem hay sửa được điều cảnh báo nói; `null` khi không có trang như vậy. */
  link: string | null;
  tone: AdminAlert["level"];
}

const ROLES: ReadonlyMap<string, MessageKey> = new Map([
  ["all", "workerRole_all"],
  ["fast", "workerRole_fast"],
]);
const LANES: ReadonlyMap<string, MessageKey> = new Map([
  ["fast", "queueLane_fast"],
  ["other", "queueLane_other"],
]);
const PARTS: ReadonlyMap<string, MessageKey> = new Map([
  ["db", "backupPart_db"],
  ["builds", "backupPart_builds"],
]);

const text = (value: unknown): string => (value === null || value === undefined ? "" : String(value));
const number = (value: unknown): number => (typeof value === "number" ? value : 0);

function named(names: ReadonlyMap<string, MessageKey>, value: unknown, lang: Lang): string {
  const key = names.get(text(value));
  return key ? translate(lang, key) : text(value);
}

/** Câu, giá trị và link của một cảnh báo; `kind` chưa biết (backend mới hơn) vẫn có một câu chung. */
export function alertLine(alert: AdminAlert, lang: Lang): AlertLine {
  const values = alert.values;
  const line = (key: MessageKey, filled: Record<string, string | number>, link: string | null = null): AlertLine => ({
    key,
    values: filled,
    link,
    tone: alert.level,
  });
  switch (alert.kind) {
    case "worker_silent":
      return line("alert_worker_silent", {
        role: named(ROLES, values.role, lang),
        time: duration(number(values.seconds), lang),
      });
    case "worker_missing":
      return line("alert_worker_missing", { role: named(ROLES, values.role, lang) });
    case "publish_unfinished":
      return line(
        number(values.count) === 1 ? "alert_publish_unfinished_one" : "alert_publish_unfinished",
        { count: number(values.count), builds: text(values.builds) },
        "/admin/jobs",
      );
    case "submissions_failed":
      // Phase 68 (#8): admin xem các mẫu ở "Mọi mẫu" của trang mẫu.
      return line("alert_submissions_failed", { count: number(values.count) }, "/mine");
    case "jobs_failed":
      return line("alert_jobs_failed", { count: number(values.count), id: text(values.latestId) }, "/admin/jobs");
    case "queue_slow":
      return line(
        "alert_queue_slow",
        {
          lane: named(LANES, values.lane, lang),
          time: duration(number(values.seconds), lang),
          id: text(values.jobId),
        },
        "/admin/jobs",
      );
    case "ingest_failed":
      return line("alert_ingest_failed", { pathogen: text(values.pathogen), id: text(values.jobId) }, "/admin/jobs");
    case "ingest_stale":
      return values.lastSucceededAt
        ? line(
            "alert_ingest_stale",
            { pathogen: text(values.pathogen), date: when(text(values.lastSucceededAt), lang) },
            "/admin/jobs",
          )
        : line("alert_ingest_never", { pathogen: text(values.pathogen) }, "/admin/jobs");
    case "backup_stale":
      return values.newest
        ? line("alert_backup_stale", { part: named(PARTS, values.part, lang), date: text(values.newest) })
        : line("alert_backup_none", { part: named(PARTS, values.part, lang) });
    case "schedule_held":
      return line(
        "scheduleHeld",
        {
          time: new Intl.DateTimeFormat(lang, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(
            new Date(text(values.until)),
          ),
          reason: text(values.reason),
        },
        "/admin/datasets",
      );
    default:
      return line("alert_unknown", { kind: alert.kind });
  }
}
