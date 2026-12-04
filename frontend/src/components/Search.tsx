import { useId, useMemo, useState } from "react";

import type { TipInfo } from "../data/load";
import { MIN_QUERY_LENGTH, searchTips, searchTraits } from "../data/search";
import { useT, useUi } from "../state/store";
import type { Column } from "../tree/columns";

const MAX_RESULTS = 12;

interface Props {
  tips: TipInfo | null;
  /** Mã nội bộ của từng tip (`tree.tipNames`): bộ lọc "Chỉ giữ mẫu này" ghi mã, không ghi chỉ số (Phase 77). */
  tipNames: readonly string[];
  /** Các cột đã tải (kể cả tác giả) để tìm theo giá trị; `titles` là tên của từng cột. */
  columns: readonly Column[];
  titles: ReadonlyMap<string, string>;
}

/** Tìm theo tên, accession, rồi theo giá trị của các cột đã tải; chọn một kết quả thì cây phóng tới mẫu đó. */
export function Search({ tips, tipNames, columns, titles }: Props) {
  const t = useT();
  const id = useId();
  const [query, setQuery] = useState("");
  const focusTip = useUi((state) => state.focusTip);
  const toggleName = useUi((state) => state.toggleName);
  const named = useMemo(() => (tips ? searchTips(tips, query, MAX_RESULTS) : { matches: [], total: 0 }), [tips, query]);
  // Theo giá trị: chỉ những tip chưa có trong kết quả theo tên, và còn chỗ trong danh sách.
  const traits = useMemo(() => {
    const found = searchTraits(columns, query, MAX_RESULTS + named.matches.length);
    const shown = new Set(named.matches);
    return found.matches.filter((match) => !shown.has(match.tip)).slice(0, MAX_RESULTS - named.matches.length);
  }, [columns, query, named]);
  const result = { matches: named.matches, total: named.total + traits.length };
  const searching = query.trim().length >= MIN_QUERY_LENGTH;

  return (
    <div className="search">
      <label htmlFor={id}>{t("search")}</label>
      <input
        id={id}
        type="search"
        value={query}
        placeholder={t("searchPlaceholder")}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => setQuery(event.target.value)}
      />
      {searching && !tips && <p className="hint">{t("searchLoading")}</p>}
      {searching && tips && result.total === 0 && <p className="hint">{t("searchNone")}</p>}
      {tips && named.matches.length > 0 && (
        <ul className="search__results">
          {result.matches.map((tip) => (
            <li key={tip}>
              <button type="button" onClick={() => focusTip(tip)}>
                <span className="search__name">{tips.displayName[tip]}</span>
                {tips.accession[tip] && <span className="search__accession">{tips.accession[tip]}</span>}
              </button>
              <button
                type="button"
                className="quiet search__only"
                aria-label={t("onlyThisOf", { name: tips.displayName[tip] })}
                onClick={() => toggleName(tipNames[tip])}
              >
                {t("onlyThis")}
              </button>
            </li>
          ))}
        </ul>
      )}
      {tips && traits.length > 0 && (
        <ul className="search__results">
          {traits.map((match) => (
            <li key={match.tip}>
              <button type="button" onClick={() => focusTip(match.tip)}>
                <span className="search__name">{tips.displayName[match.tip]}</span>
                <span className="search__accession">
                  {titles.get(match.key) ?? match.key}: {match.label}
                </span>
              </button>
              <button
                type="button"
                className="quiet search__only"
                aria-label={t("onlyThisOf", { name: tips.displayName[match.tip] })}
                onClick={() => toggleName(tipNames[match.tip])}
              >
                {t("onlyThis")}
              </button>
            </li>
          ))}
        </ul>
      )}
      {named.total > named.matches.length && (
        <p className="hint">{t("searchMore", { count: named.total - named.matches.length })}</p>
      )}
    </div>
  );
}
