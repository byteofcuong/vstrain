import { defineConfig } from "@playwright/test";

import { HTTPS } from "./e2e/stack.mjs";
import base from "./playwright.config";

/**
 * Kiểm tra bản triển khai sau HTTPS (`e2e/https.spec.ts`), trên stack e2e với nginx chạy HTTPS ở cổng 18443. Cần
 * chứng chỉ trong `deploy/certs/` (`sh deploy/make-dev-cert.sh`, một lần). `globalSetup` tự dựng `dist-e2e` và bật
 * bản HTTPS của stack e2e; lượt chạy `e2e` hay `e2e:web` sau đó tự bật lại bản HTTP (Phase 51).
 */
export default defineConfig({
  ...base,
  globalSetup: "./e2e/global-setup-https.mjs",
  projects: [{ name: "https", testMatch: "https.spec.ts" }],
  use: { ...base.use, baseURL: HTTPS, ignoreHTTPSErrors: true },
  webServer: undefined,
});
