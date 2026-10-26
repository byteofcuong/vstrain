import { useId } from "react";

import { useT } from "../state/store";
import { Choice } from "./Choice";

export type Visibility = "private" | "public";

/** Ai được thấy mẫu vừa nộp (Phase 38): mặc định chỉ người nộp và admin; công bố ngay là lựa chọn phải bấm. */
export function VisibilityChoice({
  value,
  onChange,
  batch = false,
}: {
  value: Visibility;
  onChange(value: Visibility): void;
  batch?: boolean;
}) {
  const t = useT();
  const hint = useId();
  return (
    <div className="field" aria-describedby={hint}>
      <Choice<Visibility>
        legend={t("visibility")}
        value={value}
        options={[
          ["private", t("visibility_private")],
          ["public", t("visibility_public")],
        ]}
        onChange={onChange}
      />
      <p id={hint} className="hint">
        {t("visibilityHint")}
        {batch && <> {t("visibilityHintBatch")}</>}
      </p>
    </div>
  );
}
