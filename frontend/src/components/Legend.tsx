import { useMemo } from "react";

import { formatNumber, translate, type Lang } from "../i18n";
import { useT, useUi } from "../state/store";
import { UNKNOWN_COLOR, type Coloring } from "../tree/colors";
import type { Column } from "../tree/columns";
import { valueLabel } from "../tree/continuous";
import { isoDate } from "../tree/dates";
import { MISSING, visibleCounts } from "../tree/filter";
import type { LegendRange } from "../tree/temporal";

interface Props {
  column: Column;
  coloring: Coloring;
  /** Mặt nạ tip đang hiện, để chú giải ghi số mẫu còn thấy của từng giá trị. */
  tipVisible: Uint8Array;
}

/**
 * Chú giải của cột đang tô màu, đồng thời là bộ lọc: mỗi dòng là một nút bật, tắt.
 * Thanh mờ phía sau mỗi dòng cho biết giá trị đó chiếm bao nhiêu mẫu so với giá trị đông nhất.
 */
export function Legend({ column, coloring, tipVisible }: Props) {
  const t = useT();
  const lang = useUi((state) => state.lang);
  const selected = useUi((state) => state.filters.values.get(column.key));
  const toggleValue = useUi((state) => state.toggleValue);
  const setLegendHover = useUi((state) => state.setLegendHover);
  const shown = useMemo(() => visibleCounts(column, tipVisible), [column, tipVisible]);

  const largest = Math.max(1, column.missing, ...column.counts);
  const rows = [
    ...coloring.order.map((code) => ({
      code,
      label: valueLabel(lang, column, code),
      color: coloring.colors[coloring.slotOfValue[code]],
      total: column.counts[code],
      visible: shown.counts[code],
    })),
    ...(column.missing > 0
      ? [
          {
            code: MISSING,
            label: t("missingValue"),
            color: UNKNOWN_COLOR,
            total: column.missing,
            visible: shown.missing,
          },
        ]
      : []),
  ];

  return (
    <div className="legend">
      <ul className="legend__list">
        {rows.map((row) => (
          <li key={row.code}>
            <button
              type="button"
              className="legend__row"
              aria-pressed={selected?.includes(row.code) ?? false}
              onClick={() => toggleValue(column.key, row.code)}
              onMouseEnter={() => setLegendHover(row.code)}
              onMouseLeave={() => setLegendHover(null)}
              onFocus={() => setLegendHover(row.code)}
              onBlur={() => setLegendHover(null)}
            >
              <i className="legend__bar" style={{ width: `${(row.total / largest) * 100}%` }} />
              <i className="swatch" style={{ background: row.color }} />
              <span className="legend__label">{row.label}</span>
              <span className="legend__count">
                {row.visible === row.total
                  ? formatNumber(lang, row.total)
                  : `${formatNumber(lang, row.visible)} / ${formatNumber(lang, row.total)}`}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Chú giải của thang ngày: mỗi dòng một khoảng ngày (hai đầu mở ở dòng đầu và dòng cuối). Không phải bộ lọc. */
/** Nhãn của một dòng thang ngày: "trước …" ở dòng đầu, "từ …" ở dòng cuối, "… – …" ở giữa. */
export function rangeLabel(lang: Lang, legend: readonly LegendRange[], index: number): string {
  const entry = legend[index];
  // Mọi tip cùng một ngày: một dòng, hai đầu đều mở (P67, C5).
  if (legend.length === 1) return isoDate(entry.value);
  if (index === 0) return translate(lang, "dateBefore", { date: isoDate(entry.to) });
  if (index === legend.length - 1) return translate(lang, "dateAfter", { date: isoDate(entry.from) });
  return translate(lang, "dateBetween", { from: isoDate(entry.from), to: isoDate(entry.to) });
}

export function TemporalLegend({ legend }: { legend: LegendRange[] }) {
  const lang = useUi((state) => state.lang);
  return (
    <div className="legend">
      <ul className="legend__list">
        {legend.map((entry, index) => (
          <li key={entry.value} className="legend__row legend__row--static">
            <i className="swatch" style={{ background: entry.color }} />
            <span className="legend__label">{rangeLabel(lang, legend, index)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
