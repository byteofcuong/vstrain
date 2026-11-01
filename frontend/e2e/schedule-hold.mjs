// Đặt và gỡ tạm dừng lịch tự động (`specs/SPEC-tam-dung-lich.md`, Phase 46) trên stack của test đầu-cuối, bằng
// chính lệnh quản trị `schedule-hold`. Từ Phase 51, stack e2e tắt hẳn lịch dựng cây (`VS_BUILD_SCHEDULE=off`), nên
// tạm dừng chỉ còn là đối tượng của test trang quản trị (H7, H8), không còn là lớp bảo vệ của cả lượt chạy.
import { docker } from "./stack.mjs";

export const REASON = "e2e";

function command(args) {
  return docker(["exec", "-T", "api", "python", "-m", "app.cli", ...args]);
}

/** Đặt tạm dừng 60 phút với lý do `e2e`, không đụng tạm dừng khác. */
export function holdSchedule() {
  return command(["schedule-hold", "--minutes", "60", "--reason", REASON, "--keep-other"]);
}

/** Gỡ tạm dừng của e2e. */
export function releaseSchedule() {
  return command(["schedule-release", "--reason", REASON]);
}
