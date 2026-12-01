import { useEffect, useId, useMemo, useState } from "react";

import type { Manifest } from "../data/load";
import { formatNumber } from "../i18n";
import { useT, useUi } from "../state/store";
import type { Column } from "../tree/columns";
import { valueLabel } from "../tree/continuous";
import { visibleCounts } from "../tree/filter";

/** Khoá của cột "Tác giả", dựng ở trình duyệt từ `tips.json` (không phải một cột của bản publish). */
export const AUTHORS_KEY = "authors";
/** Số giá trị hiện ra cùng lúc; gõ để tìm những giá trị khác. */
const SHOWN = 30;

interface Props {
  manifest: Manifest;
  columns: ReadonlyMap<string, Column>;
  tipVisible: Uint8Array;
  /** Yêu cầu tải một cột của bản publish khi người xem chọn nó để lọc. */
  onNeedColumn(key: string): void;
}

/**
 * Thuộc tính mà bảng lọc đang chọn: `chosen` khi nó còn trong manifest (hay là cột tác giả), không thì thuộc tính đầu.
 * Cột từ file thả mất khi xoá file (P67, C10): trước đó ô chọn giữ khoá cũ và bảng lọc xin tải một cột không còn.
 */
export function shownFilterKey(columns: readonly { key: string }[], chosen: string): string {
  if (chosen === AUTHORS_KEY || columns.some((column) => column.key === chosen)) return chosen;
  return columns[0]?.key ?? AUTHORS_KEY;
}

/**
 * Lọc theo mọi thuộc tính (như `f_<key>` của Auspice): chọn một thuộc tính, tìm giá trị, bấm để thêm vào bộ lọc.
 * Nhiều giá trị của một thuộc tính là "hoặc"; các thuộc tính với nhau là "và" (`tipMask`).
 */
export function FilterPanel({ manifest, columns, tipVisible, onNeedColumn }: Props) {
  const t = useT();
  const lang = useUi((state) => state.lang);
  const selected = useUi((state) => state.filters.values);
  const toggleValue = useUi((state) => state.toggleValue);
  const traitId = useId();
  const queryId = useId();
  const [chosenKey, setKey] = useState(manifest.columns[0]?.key ?? AUTHORS_KEY);
  const key = shownFilterKey(manifest.columns, chosenKey);
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (key !== AUTHORS_KEY) onNeedColumn(key);
  }, [key, onNeedColumn]);

  const column = columns.get(key) ?? null;
  const shown = useMemo(() => (column ? visibleCounts(column, tipVisible) : null), [column, tipVisible]);
  const matches = useMemo(() => {
    if (!column) return [];
    const needle = query.trim().toLocaleLowerCase();
    const codes = column.labels
      .map((_, code) => ({ label: valueLabel(lang, column, code), code }))
      .filter(({ label }) => label.toLocaleLowerCase().includes(needle))
      .map(({ code }) => code);
    // Giá trị đang được chọn trước, rồi theo số mẫu.
    const chosen = new Set(selected.get(key) ?? []);
    return codes.sort((a, b) => Number(chosen.has(b)) - Number(chosen.has(a)) || column.counts[b] - column.counts[a]);
  }, [column, query, selected, key, lang]);

  return (
    <section className="filter-panel" aria-label={t("filterByTrait")}>
      <label htmlFor={traitId}>{t("filterByTrait")}</label>
      <select
        id={traitId}
        value={key}
        onChange={(event) => {
          setKey(event.target.value);
          setQuery("");
        }}
      >
        {manifest.columns.map((info) => (
          <option key={info.key} value={info.key}>
            {info.title[lang]}
          </option>
        ))}
        <option value={AUTHORS_KEY}>{t("authors")}</option>
      </select>
      <label htmlFor={queryId} className="visually-hidden">
        {t("filterValueSearch")}
      </label>
      <input
        id={queryId}
        type="search"
        value={query}
        placeholder={t("filterValueSearch")}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => setQuery(event.target.value)}
      />
      {!column && <p className="hint">{t("loading")}</p>}
      {column && matches.length === 0 && <p className="hint">{t("searchNone")}</p>}
      {column && shown && matches.length > 0 && (
        <ul className="filter-panel__values">
          {matches.slice(0, SHOWN).map((code) => (
            <li key={code}>
              <button
                type="button"
                aria-pressed={selected.get(key)?.includes(code) ?? false}
                onClick={() => toggleValue(key, code)}
              >
                <span className="filter-panel__label">{valueLabel(lang, column, code)}</span>
                <span className="filter-panel__count">
                  {formatNumber(lang, shown.counts[code])} / {formatNumber(lang, column.counts[code])}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {matches.length > SHOWN && <p className="hint">{t("searchMore", { count: matches.length - SHOWN })}</p>}
    </section>
  );
}
