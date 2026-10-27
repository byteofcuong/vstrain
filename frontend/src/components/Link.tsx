import type { AnchorHTMLAttributes, MouseEvent } from "react";

import { navigate } from "../route";

/**
 * Link giữa các trang của ứng dụng (`specs/SPEC-duong-dan.md`): một thẻ `<a>` thường, nên mở tab mới hay chép địa
 * chỉ vẫn được; bấm chuột trái không kèm phím thì chuyển trang không tải lại.
 */
export function Link({ to, onClick, ...rest }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(to);
  };
  return <a {...rest} href={to} onClick={open} />;
}
