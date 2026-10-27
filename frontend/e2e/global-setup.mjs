// `globalSetup` của các cấu hình Playwright: tạm dừng lịch tự động trước test đầu tiên (`schedule-hold.mjs`).
import { holdSchedule } from "./schedule-hold.mjs";

export default function globalSetup() {
  holdSchedule();
}
