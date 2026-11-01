import { defineConfig } from "@playwright/test";

import { API } from "./e2e/stack.mjs";

/** Test của việc nộp mẫu. Chúng thêm tip tạm vào dataset mà các test khác đang đọc, nên chạy riêng, sau cùng. */
export const SUBMISSION = "submission.spec.ts";
/** Test của các trang quản trị. Chúng xếp job và thêm dataset tạm, nên cũng chạy riêng. */
export const ADMIN = "admin.spec.ts";
/** Test giới hạn đăng nhập của nginx. Nó dùng hết lượt đăng nhập của máy chạy test, nên chạy sau cùng. */
export const LIMITS = "limits.spec.ts";
/** Test của bản triển khai sau HTTPS; chạy bằng cấu hình riêng (`playwright.https.config.ts`). */
export const HTTPS = "https.spec.ts";

/**
 * Ba nhóm test: `viewer` chạy song song và chỉ đọc; `submission` rồi `admin` chạy sau khi `viewer` xong, lần lượt
 * từng test, vì chúng ghi vào dữ liệu dùng chung (mỗi nhóm tự dọn những gì nó tạo ra). Khi chạy qua nginx có
 * thêm nhóm thứ tư, `limits`, sau tất cả.
 */
export function projects(viewerIgnore: string[], { throughGateway = false } = {}) {
  const groups = [
    { name: "viewer", testIgnore: [...viewerIgnore, SUBMISSION, ADMIN, LIMITS, HTTPS] },
    { name: "submission", testMatch: SUBMISSION, dependencies: ["viewer"], fullyParallel: false },
    { name: "admin", testMatch: ADMIN, dependencies: ["submission"], fullyParallel: false },
  ];
  return throughGateway ? [...groups, { name: "limits", testMatch: LIMITS, dependencies: ["admin"] }] : groups;
}

/**
 * Test đầu-cuối chạy trên bản build của frontend (thứ sẽ được triển khai), không phải dev server: mỗi lần chạy
 * build lại vào `dist-e2e` rồi phục vụ ở cổng 4173. API và file publish do stack riêng của test phục vụ (project
 * Compose `vstrain-e2e`, cổng 18000; `e2e/stack.mjs`), khôi phục từ snapshot của fixture trước mỗi lượt chạy
 * (`e2e/fixture.mjs`, Phase 51). Database phát triển không bao giờ bị đụng tới.
 */
export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.spec.ts",
  // Khôi phục stack e2e trước test đầu tiên, dừng nó sau test cuối; cấu hình qua nginx kế thừa hai dòng này.
  globalSetup: "./e2e/global-setup.mjs",
  globalTeardown: "./e2e/global-teardown.mjs",
  // Các kiểm tra của nginx chỉ có nghĩa khi chạy qua service `web`: xem `playwright.web.config.ts`.
  projects: projects(["deploy.spec.ts"]),
  timeout: 30_000,
  fullyParallel: true,
  reporter: [["list"]],
  use: {
    baseURL: "http://127.0.0.1:4173",
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
  },
  webServer: {
    // `dist-e2e`, không phải `dist`: nginx của stack phát triển phát `dist`, và một lượt mutation không được để lại
    // bản build từ mã mutant ở đó.
    command: "npm run build -- --outDir dist-e2e && npm run preview -- --outDir dist-e2e",
    env: { VS_BACKEND: API },
    url: "http://127.0.0.1:4173",
    // Không dùng lại server đang chạy sẵn: nó có thể đang phục vụ một bản build cũ.
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
