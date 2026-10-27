// `globalTeardown` của các cấu hình Playwright: gỡ tạm dừng lịch sau test cuối cùng (`schedule-hold.mjs`).
import { releaseSchedule } from "./schedule-hold.mjs";

export default function globalTeardown() {
  releaseSchedule();
}
