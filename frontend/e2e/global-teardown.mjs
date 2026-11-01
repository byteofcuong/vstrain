// `globalTeardown` của các cấu hình Playwright: dừng stack của test đầu-cuối sau test cuối cùng, trả RAM cho máy.
// Đặt `E2E_KEEP=1` để giữ stack chạy (xem lỗi bằng `docker compose -p vstrain-e2e ... logs`).
import { stop } from "./fixture.mjs";

export default function globalTeardown() {
  if (process.env.E2E_KEEP !== "1") stop();
}
