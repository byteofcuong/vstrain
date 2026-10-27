import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useT } from "../state/store";
import { Icon } from "./Icon";

/** Hộp đang mở (chỉ một hộp mở một lúc): mở hộp mới thì hộp cũ đóng. */
let closeOpen: (() => void) | null = null;

const MARGIN = 8;

/**
 * Nút ⓘ cạnh một tiêu đề, như các nút ⓘ ở thanh bên của Auspice (`specs/SPEC-viewer-giao-dien.md`): chữ giải thích
 * chỉ hiện khi người xem mở nó. Hộp chữ gắn vào `body` và đặt theo vị trí của nút, nên không bị panel có
 * `overflow: hidden` cắt. Bấm ra ngoài, Esc hay đổi cỡ cửa sổ thì đóng; trang cuộn thì hộp đi theo nút, nút ra khỏi
 * màn hình thì đóng (cuộn để đưa nút vào tầm nhìn có thể tới ngay sau cú bấm mở hộp).
 */
export function InfoTip({
  topic,
  label,
  icon = "info",
  children,
}: {
  /** Tên phần được giải thích, ghi ở `title` của nút ("Giải thích: Tô màu theo"). */
  topic: string;
  /** Tên của nút cho trình đọc màn hình; mặc định "Giải thích". */
  label?: string;
  icon?: "info" | "help";
  children: ReactNode;
}) {
  const t = useT();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);

  // Đặt hộp dưới nút; không đủ chỗ thì đặt trên. `false` khi nút đã ra khỏi màn hình.
  const placeBox = useCallback(() => {
    if (!button.current || !box.current) return true;
    const anchor = button.current.getBoundingClientRect();
    if (anchor.bottom < 0 || anchor.top > window.innerHeight) return false;
    const own = box.current.getBoundingClientRect();
    const left = Math.max(MARGIN, Math.min(anchor.left - 12, window.innerWidth - own.width - MARGIN));
    const below = anchor.bottom + 6;
    const top =
      below + own.height + MARGIN <= window.innerHeight ? below : Math.max(MARGIN, anchor.top - 6 - own.height);
    setPlace({ left, top });
    return true;
  }, []);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    if (closeOpen) closeOpen();
    closeOpen = close;
    const inside = (target: EventTarget | null) =>
      target instanceof Node && (button.current?.contains(target) || box.current?.contains(target));
    const onPointer = (event: PointerEvent) => {
      if (!inside(event.target)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      close();
      button.current?.focus();
    };
    const onScroll = (event: Event) => {
      if (!inside(event.target) && !placeBox()) close();
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
      if (closeOpen === close) closeOpen = null;
      setPlace(null);
    };
  }, [open, placeBox]);

  // Đo sau khi hộp đã có cỡ thật (còn ẩn ở lần vẽ đầu).
  useLayoutEffect(() => {
    if (open) placeBox();
  }, [open, placeBox]);

  return (
    <>
      <button
        ref={button}
        type="button"
        className="info-tip"
        aria-label={label ?? t("explain")}
        title={t("explainTopic", { topic })}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((was) => !was)}
      >
        <Icon name={icon} />
      </button>
      {open &&
        createPortal(
          <div
            ref={box}
            id={id}
            role="note"
            className="info-tip__box"
            style={place ? { left: place.left, top: place.top } : { left: 0, top: 0, visibility: "hidden" }}
          >
            {children}
          </div>,
          document.body,
        )}
    </>
  );
}
