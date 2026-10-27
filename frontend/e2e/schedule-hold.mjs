// Tạm dừng lịch tự động của stack trong lúc chạy test đầu-cuối (`specs/SPEC-tam-dung-lich.md`, Phase 46): test nộp
// lô công bố mẫu thử, và lịch xét mỗi phút sẽ dựng lại cây có mẫu thử nếu không dừng. Hết 60 phút thì tạm dừng
// tự hết hạn, nên một lượt chạy bị giết giữa chừng không tắt lịch mãi.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { sql } from "./accounts.mjs";

const COMPOSE = ["compose", "-f", fileURLToPath(new URL("../../deploy/docker-compose.yml", import.meta.url))];
export const REASON = "e2e";

function command(args) {
  const run = spawnSync("docker", [...COMPOSE, "exec", "-T", "api", "python", "-m", "app.cli", ...args], {
    encoding: "utf8",
  });
  if (run.status !== 0) throw new Error(`app.cli ${args[0]} failed: ${(run.stderr || run.stdout).trim()}`);
  return run.stdout.trim();
}

/** Đặt tạm dừng, rồi mới xem job: lượt xét đang dở lúc đặt có thể đã kịp xếp một job dựng cây. */
export function holdSchedule() {
  console.warn(command(["schedule-hold", "--minutes", "60", "--reason", REASON, "--keep-other"]));
  const waiting = sql(
    "SELECT status, count(*) FROM job WHERE kind = 'build_dataset' AND status IN ('queued', 'running') GROUP BY status",
  );
  const counts = Object.fromEntries(
    waiting
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split("\t")),
  );
  if (Number(counts.queued ?? 0) > 0) {
    releaseSchedule();
    // Job đang chờ chọn mẫu lúc bắt đầu, có thể giữa lượt chạy, và sẽ lấy mẫu thử.
    throw new Error(
      `${counts.queued} build job(s) are waiting; let them finish (or cancel them at /admin/jobs) before the end-to-end tests`,
    );
  }
  if (Number(counts.running ?? 0) > 0) {
    console.warn(`${counts.running} build job(s) are running; they chose their samples before the tests started`);
  }
}

/** Gỡ tạm dừng của e2e, không gỡ tạm dừng do người vận hành đặt. Lỗi chỉ được in ra. */
export function releaseSchedule() {
  try {
    console.warn(command(["schedule-release", "--reason", REASON]));
  } catch (error) {
    console.error(String(error));
  }
}
