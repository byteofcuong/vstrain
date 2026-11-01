// Dựng frontend vào `dist-e2e` cho các lượt chạy qua nginx của stack e2e (`e2e:web`, `e2e:https`), bằng chính Vite
// của dự án và Node đang chạy Playwright (không dùng `npx`). `dist` của stack phát triển không bị đụng tới.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

export function buildDist() {
  const run = spawnSync(process.execPath, ["node_modules/vite/bin/vite.js", "build", "--outDir", "dist-e2e"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  if (run.status !== 0) throw new Error(`vite build failed:\n${run.stderr || run.stdout}`);
}
