// Dựng và khôi phục stack của test đầu-cuối (`specs/SPEC-e2e-co-lap.md`, Phase 51). Chạy trong `frontend/`:
//
//   node e2e/fixture.mjs build     dựng fixture từ đầu (nạp mẫu, dựng cây thật), rồi chụp snapshot
//   node e2e/fixture.mjs restore   đưa stack về đúng snapshot (Playwright tự gọi trước mỗi lượt chạy)
//   node e2e/fixture.mjs stop      dừng stack e2e, trả RAM cho máy
//
// Snapshot nằm ở `data-e2e/snapshot/` (ngoài git): bản dump của database và bản chép thư mục `builds`. Mọi lệnh
// Docker đi qua `stack.mjs`, chỉ nhắm vào project `vstrain-e2e`.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { API, DATABASE, FILES, docker, sqlArgs } from "./stack.mjs";

const DATA = fileURLToPath(new URL("../../data-e2e/", import.meta.url));
const BUILDS = `${DATA}builds`;
const SNAPSHOT = `${DATA}snapshot`;
const DUMP = `${SNAPSHOT}/db.dump`;
const SNAPSHOT_BUILDS = `${SNAPSHOT}/builds`;
const BUILD_TIMEOUT_MINUTES = 40;

function pause(milliseconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

function sql(text) {
  return docker(sqlArgs(text));
}

async function waitForApi(timeoutSeconds = 120) {
  const deadline = Date.now() + timeoutSeconds * 1000;
  for (;;) {
    try {
      // Chỉ hỏi tiến trình API: `/api/health` trả 503 tới khi worker báo lần đầu (Phase 56).
      const response = await fetch(`${API}/api/health/live`);
      if (response.ok) return;
    } catch {
      // API chưa nghe cổng.
    }
    if (Date.now() > deadline) throw new Error(`The end-to-end API at ${API} did not come up`);
    pause(1000);
  }
}

function waitForBuilds() {
  const deadline = Date.now() + BUILD_TIMEOUT_MINUTES * 60 * 1000;
  for (;;) {
    const waiting = Number(sql("SELECT count(*) FROM job WHERE status IN ('queued', 'running')"));
    if (waiting === 0) break;
    if (Date.now() > deadline) throw new Error(`Fixture builds did not finish in ${BUILD_TIMEOUT_MINUTES} minutes`);
    pause(10_000);
  }
  const failed = sql("SELECT kind || ' ' || id || ': ' || coalesce(error, '') FROM job WHERE status <> 'succeeded'");
  if (failed) throw new Error(`Fixture jobs did not succeed:\n${failed}`);
}

function snapshot() {
  mkdirSync(SNAPSHOT, { recursive: true });
  writeFileSync(DUMP, docker(["exec", "-T", "db", "pg_dump", "-Fc", "-U", DATABASE, "-d", DATABASE], { binary: true }));
  rmSync(SNAPSHOT_BUILDS, { recursive: true, force: true });
  cpSync(BUILDS, SNAPSHOT_BUILDS, { recursive: true });
}

/** Dựng fixture từ đầu: database mới, nạp mẫu, dựng cây thật, rồi chụp snapshot. */
export async function build() {
  const started = Date.now();
  docker(["down", "--volumes", "--remove-orphans"]);
  rmSync(BUILDS, { recursive: true, force: true });
  rmSync(SNAPSHOT, { recursive: true, force: true });
  mkdirSync(BUILDS, { recursive: true });
  docker(["up", "-d", "--wait", "db"]);
  docker(["run", "--rm", "init"]);
  console.warn(
    docker(["run", "--rm", "--no-deps", "worker", "python", "-m", "e2e.fixture", "load", "--sources", "/srv/sources"]),
  );
  docker(["up", "-d", "--no-deps", "worker"]);
  waitForBuilds();
  docker(["stop", "worker"]);
  snapshot();
  console.warn(`Fixture built in ${Math.round((Date.now() - started) / 1000)} s`);
}

/** Đưa stack về đúng snapshot, rồi bật api, worker và web (`files`: thêm file Compose của bản HTTPS). */
export async function restore(files = FILES) {
  const started = Date.now();
  if (!existsSync(DUMP) || !existsSync(SNAPSHOT_BUILDS)) {
    throw new Error("No end-to-end snapshot: run `node e2e/fixture.mjs build` in frontend/ first");
  }
  docker(["up", "-d", "--wait", "db"]);
  docker(["stop", "api", "worker", "web"]);
  docker(["exec", "-T", "db", "dropdb", "-U", DATABASE, "--if-exists", "--force", DATABASE]);
  docker(["exec", "-T", "db", "createdb", "-U", DATABASE, "-O", DATABASE, DATABASE]);
  // `pg_restore` đọc bản dump từ stdin (không chép file vào container).
  const restored = spawnRestore(readFileSync(DUMP));
  if (restored) console.warn(restored);
  rmSync(BUILDS, { recursive: true, force: true });
  cpSync(SNAPSHOT_BUILDS, BUILDS, { recursive: true });
  // Migration mới (nếu có) chạy trên dữ liệu của snapshot: mỗi lượt test cũng thử đường nâng cấp schema.
  docker(["run", "--rm", "init"]);
  docker(["up", "-d", "--no-deps", "worker"]);
  // `--force-recreate`: api (cookie `Secure`) và web đổi giữa bản HTTP và HTTPS tuỳ cấu hình của lượt chạy.
  docker(["up", "-d", "--no-deps", "--force-recreate", "api", "web"], { files });
  await waitForApi();
  console.warn(`End-to-end stack restored in ${Math.round((Date.now() - started) / 1000)} s`);
}

function spawnRestore(dump) {
  return docker(["exec", "-T", "db", "pg_restore", "-U", DATABASE, "-d", DATABASE, "--no-owner", "--exit-on-error"], {
    input: dump,
  });
}

/**
 * Trang test phải nói chuyện với API của stack e2e: qua `baseURL` (vite preview hay nginx của stack e2e) và gọi thẳng
 * API e2e phải thấy cùng một danh sách build. Ngày 2026-11-17, một `vite.config.ts` trỏ nhầm cổng 8000 làm một lượt e2e
 * gửi request đăng nhập sang API phát triển; từ đó, lệch là dừng trước test đầu tiên (`specs/SPEC-e2e-co-lap.md`, E1).
 */
export async function assertPagesReachTheStack(baseURL) {
  const builds = async (origin) => {
    const response = await fetch(`${origin}/api/datasets?limit=500`);
    if (!response.ok) throw new Error(`${origin}/api/datasets answered ${response.status}`);
    const page = await response.json();
    return page.items.map((item) => `${item.slug}:${item.currentBuild?.id ?? "-"}`).join(" ");
  };
  const [throughPages, direct] = await Promise.all([builds(baseURL), builds(API)]);
  if (throughPages !== direct) {
    throw new Error(`The pages at ${baseURL} do not reach the end-to-end API at ${API}; refusing to run any test`);
  }
}

/** Dừng stack e2e (giữ database và snapshot), trả RAM cho máy. */
export function stop() {
  docker(["stop"]);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const commands = { build, restore, stop };
  const command = commands[process.argv[2]];
  if (!command) {
    console.error("Usage: node e2e/fixture.mjs build|restore|stop");
    process.exit(2);
  }
  await command();
}
