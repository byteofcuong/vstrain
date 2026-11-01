// `globalSetup` của `playwright.web.config.ts`: dựng `dist-e2e` mà nginx của stack e2e phát, khôi phục stack, rồi
// kiểm rằng trang test thật sự nói chuyện với stack đó.
import { buildDist } from "./build-dist.mjs";
import { assertPagesReachTheStack, restore } from "./fixture.mjs";

export default async function globalSetup(config) {
  buildDist();
  await restore();
  await assertPagesReachTheStack(config.projects[0].use.baseURL);
}
