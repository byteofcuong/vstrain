import { useState } from "react";

import type { Lang } from "../i18n";
import { dayInputText, readDayInput } from "../tree/dates";

interface Props {
  id: string;
  /** Ngày đang lọc (YYYY-MM-DD), `null` khi không giới hạn. */
  value: string | null;
  /** Ngày gợi ý trong ô trống: ngày đầu hay ngày cuối của các tip (YYYY-MM-DD). */
  hint: string;
  lang: Lang;
  onChange: (day: string | null) => void;
}

/**
 * Ô ngày của bộ lọc (Phase 73, C5): ô chữ thay cho `input type="date"`, vì ô đó hiện theo locale của trình duyệt
 * (`mm/dd/yyyy` trong giao diện tiếng Việt). Nhận `dd/mm/yyyy` và `yyyy-mm-dd`; chỉ ghi vào bộ lọc khi đã ra một ngày có
 * thật, hay khi ô bị xoá trắng. Thôi gõ thì ô hiện lại ngày đang lọc theo định dạng của ngôn ngữ.
 */
export function DateField({ id, value, hint, lang, onChange }: Props) {
  // Chữ đang gõ dở; `null` khi ô hiện đúng ngày đang lọc (thanh trượt hay URL đổi ngày thì ô theo ngay).
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      id={id}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      spellCheck={false}
      placeholder={dayInputText(lang, hint)}
      value={draft ?? dayInputText(lang, value)}
      onChange={(event) => {
        const text = event.target.value;
        setDraft(text);
        if (text.trim() === "") onChange(null);
        else {
          const day = readDayInput(text);
          if (day !== null && day !== value) onChange(day);
        }
      }}
      onBlur={() => setDraft(null)}
      onKeyDown={(event) => {
        if (event.key === "Enter") setDraft(null);
      }}
    />
  );
}
