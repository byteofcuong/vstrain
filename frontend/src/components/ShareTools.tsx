import { useEffect, useRef, useState } from "react";

import { useT } from "../state/store";
import { Icon } from "./Icon";

/**
 * Nút "Sao chép liên kết": địa chỉ trang luôn mang trạng thái xem hiện tại (`state/view.ts`), nên chỉ cần chép nó.
 * Trình duyệt không cho ghi clipboard (trang http không phải localhost) thì hiện địa chỉ để người xem tự chép.
 */
export function CopyLink() {
  const t = useT();
  const [state, setState] = useState<"idle" | "copied" | "manual">("idle");
  const fieldRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (state === "manual") fieldRef.current?.select();
    if (state !== "copied") return;
    const timer = window.setTimeout(() => setState("idle"), 2500);
    return () => window.clearTimeout(timer);
  }, [state]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setState("copied");
    } catch {
      setState("manual");
    }
  };

  return (
    <div className="share">
      <button type="button" onClick={() => void copy()} aria-label={t("copyLink")} title={t("copyLink")}>
        <Icon name="link" />
      </button>
      <span className="share__status" aria-live="polite">
        {state === "copied" ? t("linkCopied") : ""}
      </span>
      {state === "manual" && (
        <label className="share__manual">
          <span className="visually-hidden">{t("linkToCopy")}</span>
          <input ref={fieldRef} type="text" readOnly value={window.location.href} onBlur={() => setState("idle")} />
        </label>
      )}
    </div>
  );
}
