import { defineConfig } from "@playwright/test";

import { WEB } from "./e2e/stack.mjs";
import base, { projects } from "./playwright.config";

/**
 * Cùng bộ test đầu-cuối, chạy qua service `web` (nginx) của stack e2e ở cổng 18080 thay vì `vite preview`, cộng
 * thêm các kiểm tra riêng của nginx trong `e2e/deploy.spec.ts` và `e2e/limits.spec.ts`. `globalSetup` tự dựng
 * `dist-e2e` và khôi phục stack (Phase 51).
 */
export default defineConfig({
  ...base,
  globalSetup: "./e2e/global-setup-web.mjs",
  projects: projects([], { throughGateway: true }),
  use: { ...base.use, baseURL: WEB },
  webServer: undefined,
});
