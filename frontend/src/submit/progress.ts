/**
 * Nhịp tự tải lại của "Mẫu của tôi" khi còn mẫu đang được kiểm tra, và lúc nào việc kiểm tra là "lâu hơn thường lệ"
 * (Phase 56). Việc kiểm tra một mẫu thường mất vài giây ở làn nhanh; chậm hơn nhiều là hệ thống đang bận hay hỏng.
 */

export const SLOW_AFTER_MS = 120_000;
const FAST_TRIES = 60;
const FAST_MS = 1000;
const SLOW_MS = 15_000;
/** Trang mở lâu hơn thế mà mẫu vẫn chưa xong thì thôi tự tải lại, và nói ra điều đó. */
export const WATCH_LIMIT_MS = 30 * 60_000;

/** Bao lâu nữa thì tải lại, sau `tries` lần đã tải trong `watchedMs` mili giây; `null` là thôi. */
export function nextRefresh(tries: number, watchedMs: number): number | null {
  if (watchedMs >= WATCH_LIMIT_MS) return null;
  return tries < FAST_TRIES ? FAST_MS : SLOW_MS;
}

/** Mẫu đang được kiểm tra lâu hơn thường lệ, tính từ lúc nộp tới `now` (mili giây). */
export function checkingIsSlow(item: { stage: string; submittedAt: string }, now: number): boolean {
  return item.stage === "processing" && now - Date.parse(item.submittedAt) >= SLOW_AFTER_MS;
}
