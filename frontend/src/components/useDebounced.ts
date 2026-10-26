import { useEffect, useState } from "react";

/**
 * Giá trị chỉ đổi theo `value` sau khi `value` đứng yên `delay` ms (như lần tính lại tần suất và entropy của Auspice,
 * trễ 500 ms); `hold` giữ nguyên giá trị cũ (khi animation chạy). Trả kèm `pending`: giá trị đang chờ đổi.
 */
export function useDebounced<T>(value: T, delay: number, hold = false): [T, boolean] {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (hold || Object.is(value, settled)) return;
    const timer = window.setTimeout(() => setSettled(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, settled, delay, hold]);
  return [settled, !Object.is(value, settled)];
}
