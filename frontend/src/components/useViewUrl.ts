import { useEffect, useMemo } from "react";

import { useUi, type UiState } from "../state/store";
import { viewQuery } from "../state/view";
import { throttledReplace, viewOfStore, type SyncContext } from "../state/viewSync";

/** Khoảng tối thiểu giữa hai lần ghi địa chỉ (C8). */
export const URL_INTERVAL = 250;

/** Bộ ghi địa chỉ của trang cây đang mở; `null` ở các trang khác. */
let active: { flush(): void } | null = null;

/** Ghi ngay trạng thái xem đang chờ lên địa chỉ: "Sao chép liên kết" gọi trước khi đọc `location.href`. */
export function flushViewUrl(): void {
  active?.flush();
}

/**
 * Ghi trạng thái xem lên URL (thay địa chỉ hiện tại, không thêm bước vào lịch sử), từ khi `restored` (đã áp xong URL
 * lúc mở) (`specs/SPEC-viewer-url.md`). Nghe store trực tiếp thay cho một effect có 30 phụ thuộc; ghi nhiều nhất một lần
 * mỗi `URL_INTERVAL` ms, lần cuối luôn được ghi. Rời trang hay đổi cây thì lần ghi đang chờ bị huỷ, để địa chỉ của
 * trang mới không bị ghi đè bằng trạng thái của trang cũ.
 */
export function useViewUrl(restored: boolean, context: SyncContext | null, path: string): void {
  const replace = useMemo(
    () =>
      throttledReplace((address) => {
        if (window.location.pathname + window.location.search + window.location.hash !== address) {
          window.history.replaceState(window.history.state, "", address);
        }
      }, URL_INTERVAL),
    [],
  );
  useEffect(() => {
    active = replace;
    return () => {
      replace.cancel();
      if (active === replace) active = null;
    };
  }, [replace]);

  useEffect(() => {
    if (!restored || !context) return;
    let last: string | null = null;
    const write = (state: UiState) => {
      const query = viewQuery(viewOfStore(state, context), context.defaultColor, context.defaultAxis);
      const tip = state.selectedProvisional ? `/t/${state.selectedProvisional}` : "";
      const address = `${path}${tip}${query ? `?${query}` : ""}`;
      // Phần lớn lần đổi của store (rê chuột, tải cột) không đổi địa chỉ.
      if (address === last) return;
      last = address;
      replace(address);
    };
    write(useUi.getState());
    const unsubscribe = useUi.subscribe(write);
    return () => {
      unsubscribe();
      replace.cancel();
    };
  }, [restored, context, path, replace]);
}
