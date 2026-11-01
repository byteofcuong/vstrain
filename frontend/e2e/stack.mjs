// Stack riêng của test đầu-cuối (`specs/SPEC-e2e-co-lap.md`, Phase 51): nguồn duy nhất cho tham số Compose, tên
// database và địa chỉ của stack. Mọi lệnh Docker của test đi qua `docker()` ở đây, và hàm này chỉ nhắm vào project
// `vstrain-e2e`: một lệnh của test không thể chạm vào database phát triển. File này là JavaScript thuần vì nó
// dùng API của Node; kiểu của nó nằm ở `stack.d.mts`.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const PROJECT = "vstrain-e2e";
/** Project Compose của stack phát triển (giữ tên cũ, ADR-014); chỉ để lớp chặn biết mà từ chối. */
export const DEV_PROJECT = "vietstrain";
export const DATABASE = "vstrain_e2e";
export const API = "http://127.0.0.1:18000";
export const WEB = "http://127.0.0.1:18080";
export const HTTPS = "https://127.0.0.1:18443";

export const FILES = ["docker-compose.yml", "docker-compose.e2e.yml"];
export const HTTPS_FILES = [...FILES, "docker-compose.https.yml", "docker-compose.e2e-https.yml"];

const DEPLOY = new URL("../../deploy/", import.meta.url);

/** Tham số `docker compose` của stack e2e. Từ chối mọi project khác, và mọi bộ file thiếu file của stack e2e. */
export function composeArgs(files = FILES, project = PROJECT) {
  if (project !== PROJECT) throw new Error(`Refusing to run against Compose project ${project}; tests use ${PROJECT}`);
  if (!files.includes("docker-compose.e2e.yml")) throw new Error("Refusing to run without docker-compose.e2e.yml");
  return ["compose", "-p", project, ...files.flatMap((name) => ["-f", fileURLToPath(new URL(name, DEPLOY))])];
}

/**
 * Chạy `docker compose <args>` trên stack e2e. `input` là thân đưa vào stdin; `binary` trả về Buffer thay cho chuỗi
 * (bản dump của database). Lỗi thì ném, kèm stderr.
 */
export function docker(args, { input, binary = false, files = FILES } = {}) {
  const run = spawnSync("docker", [...composeArgs(files), ...args], {
    encoding: binary ? "buffer" : "utf8",
    input,
    maxBuffer: 512 * 1024 * 1024,
  });
  if (run.status !== 0) {
    throw new Error(`docker compose ${args.slice(0, 6).join(" ")} failed: ${String(run.stderr || run.stdout)}`);
  }
  return binary ? run.stdout : run.stdout.trim();
}

/** Tham số `psql` cho một câu SQL trên database của stack e2e. */
export function sqlArgs(text) {
  return ["exec", "-T", "db", "psql", "-U", DATABASE, "-d", DATABASE, "-At", "-F", "\t", "-c", text];
}
