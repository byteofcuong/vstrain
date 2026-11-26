import { describe, expect, it } from "vitest";

import type { AdminAlert } from "../api";
import { translate } from "../i18n";
import { alertLine } from "./alerts";

const alert = (kind: string, values: AdminAlert["values"], level: AdminAlert["level"] = "warning"): AdminAlert => ({
  kind,
  level,
  values,
});

const said = (one: AdminAlert, lang: "vi" | "en" = "vi") => {
  const line = alertLine(one, lang);
  return translate(lang, line.key, line.values);
};

describe("alertLine", () => {
  it("names the worker that is silent or missing by what it does", () => {
    expect(said(alert("worker_silent", { role: "all", seconds: 400 }, "error"))).toBe(
      "Worker chung không báo gì đã 6 phút 40 giây: các việc nó nhận đang không chạy.",
    );
    expect(said(alert("worker_missing", { role: "fast" }, "error"), "en")).toBe(
      "The fast-lane worker is not there: the jobs it takes are not running.",
    );
    // Vai lạ (worker chạy với `--only`) hiện bằng chính tên của nó.
    expect(said(alert("worker_missing", { role: "tool_versions" }, "error"))).toContain("Worker tool_versions");
  });

  it("says how many jobs failed and how long work has waited, with a link to the jobs", () => {
    const failed = alertLine(alert("jobs_failed", { count: 3, latestId: 812 }), "vi");
    expect(translate("vi", failed.key, failed.values)).toBe(
      "3 việc nền hỏng trong 24 giờ qua mà chưa được chạy lại (mới nhất: việc 812).",
    );
    expect(failed.link).toBe("/admin/jobs");
    expect(said(alert("queue_slow", { lane: "fast", seconds: 900, jobId: 5 }))).toBe(
      "Một việc ở làn nhanh (kiểm tra mẫu, công bố, gắn tạm) đã chờ 15 phút 00 giây (việc 5).",
    );
    expect(said(alert("queue_slow", { lane: "other", seconds: 50_000, jobId: 6 }), "en")).toBe(
      "A job of the general worker (building trees, ingesting) has waited 13 h 53 min (job 6).",
    );
  });

  it("says which trees still serve what a failed or cancelled republication should have changed", () => {
    // Phase 66 (A3): ẩn hay rút một mẫu chỉ xong khi job publish lại xong.
    const unfinished = alertLine(alert("publish_unfinished", { count: 2, builds: "7, 8" }, "error"), "vi");
    expect(translate("vi", unfinished.key, unfinished.values)).toBe(
      "2 cây chưa được công bố lại sau khi việc công bố lại hỏng hay bị huỷ (build 7, 8): bản đang phát có thể còn mẫu đã ẩn hay giá trị cũ. Chạy lại việc đó.",
    );
    expect(unfinished.link).toBe("/admin/jobs");
    expect(said(alert("publish_unfinished", { count: 1, builds: "9" }, "error"), "en")).toBe(
      "1 tree was not republished after its republication failed or was cancelled (build 9): what is served may still hold a hidden sample or old values. Run that job again.",
    );
  });

  it("tells a failed ingest from one that has not happened for too long", () => {
    expect(said(alert("ingest_failed", { pathogen: "dengue", jobId: 9 }))).toBe(
      "Lần nạp GenBank gần nhất của dengue bị hỏng (việc 9).",
    );
    expect(said(alert("ingest_stale", { pathogen: "measles", lastSucceededAt: "2026-11-01T20:05:00Z" }))).toMatch(
      /^Dữ liệu GenBank của measles chưa được nạp lại từ /,
    );
    expect(said(alert("ingest_stale", { pathogen: "measles", lastSucceededAt: null }), "en")).toBe(
      "measles has never been ingested from GenBank.",
    );
  });

  it("says which backup is old, or that there is none", () => {
    expect(said(alert("backup_stale", { part: "db", newest: "2026-11-01" }, "error"))).toBe(
      "Bản sao lưu database mới nhất là của 2026-11-01: sao lưu đang không chạy.",
    );
    expect(said(alert("backup_stale", { part: "builds", newest: null }, "error"), "en")).toBe(
      "There is no backup of the builds yet.",
    );
  });

  it("says the schedule is held with the same words as the schedule page, linking to it", () => {
    const line = alertLine(alert("schedule_held", { until: "2026-11-04T10:30:00Z", reason: "bảo trì" }, "info"), "vi");
    expect(line.key).toBe("scheduleHeld");
    expect(line.values.reason).toBe("bảo trì");
    expect(line.link).toBe("/admin/datasets");
  });

  it("still says something about a kind it does not know", () => {
    expect(said(alert("disk_full", {}, "error"), "en")).toBe("Unknown alert: disk_full.");
  });

  it("gives every alert a tone from its level", () => {
    expect(alertLine(alert("jobs_failed", { count: 1, latestId: 1 }), "vi").tone).toBe("warning");
    expect(alertLine(alert("worker_missing", { role: "all" }, "error"), "vi").tone).toBe("error");
  });
});

describe("alertLine for stuck submissions (Phase 68, #8)", () => {
  it("counts the submitted samples whose check broke down and links to the samples", () => {
    const line = alertLine(alert("submissions_failed", { count: 4 }), "vi");
    expect(translate("vi", line.key, line.values)).toBe(
      "4 mẫu nộp kẹt vì việc kiểm tra bị lỗi; phòng của chúng đang được báo là quản trị viên sẽ xem lại.",
    );
    expect(line.link).toBe("/mine");
    expect(line.tone).toBe("warning");
  });
});
