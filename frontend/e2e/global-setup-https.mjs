// `globalSetup` của `playwright.https.config.ts`: như `global-setup.mjs`, với nginx của stack e2e chạy HTTPS. Cổng
// 18443 chỉ do nginx của stack e2e mở, nên trang test không thể tới API phát triển qua nó.
import { buildDist } from "./build-dist.mjs";
import { restore } from "./fixture.mjs";
import { HTTPS_FILES } from "./stack.mjs";

export default async function globalSetup() {
  buildDist();
  await restore(HTTPS_FILES);
}
