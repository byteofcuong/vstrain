// `globalSetup` của các cấu hình Playwright: đưa stack của test đầu-cuối về đúng snapshot của fixture trước test
// đầu tiên (`fixture.mjs`, Phase 51), để mọi lượt chạy bắt đầu từ cùng một trạng thái; rồi kiểm rằng trang test
// thật sự nói chuyện với stack đó. Playwright bật `webServer` (vite preview) trước bước này.
import { assertPagesReachTheStack, restore } from "./fixture.mjs";

export default async function globalSetup(config) {
  await restore();
  await assertPagesReachTheStack(config.projects[0].use.baseURL);
}
