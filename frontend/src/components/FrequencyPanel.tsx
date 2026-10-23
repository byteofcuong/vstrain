import { useMemo, useState } from "react";

import { formatPercent } from "../i18n";
import { useT, useUi, type FrequencyScope } from "../state/store";
import { isoDate } from "../tree/dates";
import { frequencyMatrix, MISSING_SLOT, stackRows, type Frequencies } from "../tree/frequencies";
import { Choice } from "./Choice";

/** Giá trị của từng tip theo cách tô màu đang dùng, để gộp tần suất: mã, thứ tự legend, nhãn và màu của mỗi mã. */
export interface FrequencyCategories {
  tipCodes: Int32Array;
  order: number[];
  label(code: number): string;
  color(code: number): string;
}

interface Props {
  /** `undefined`: đang tải; `null`: build không có tần suất. */
  frequencies: Frequencies | null | undefined;
  failed: boolean;
  onRetry(): void;
  categories: FrequencyCategories | null;
  colorTitle: string | null;
  tipVisible: Uint8Array;
  /** Tip của Việt Nam; `null` khi build không có cột quốc gia (khi đó chỉ tính được trên toàn bộ). */
  home: Uint8Array | null;
}

const WIDTH = 440;
const HEIGHT = 200;
const LEFT = 36;
const RIGHT = 8;
const TOP = 8;
const BOTTOM = 22;
/** Số dòng tối đa trong chú thích khi rê chuột; phần còn lại gộp thành một dòng đếm. */
const LISTED = 12;
const MISSING_COLOR = "#adb1b3";

function yearTicks(first: number, last: number): number[] {
  const span = Math.max(1, Math.floor(last) - Math.ceil(first));
  const step = [1, 2, 5, 10, 20, 50].find((candidate) => span / candidate <= 6) ?? 100;
  const ticks: number[] = [];
  for (let year = Math.ceil(first / step) * step; year <= last; year += step) ticks.push(year);
  return ticks;
}

/**
 * Tần suất theo thời gian của các giá trị của cách tô màu đang dùng, trên các tip đang hiện (như panel tần suất của
 * Auspice). Mặc định chỉ tính tip Việt Nam.
 */
export function FrequencyPanel({ frequencies, failed, onRetry, categories, colorTitle, tipVisible, home }: Props) {
  const t = useT();
  const lang = useUi((state) => state.lang);
  const wantedScope = useUi((state) => state.frequencyScope);
  const setScope = useUi((state) => state.setFrequencyScope);
  const scope: FrequencyScope = home ? wantedScope : "all";
  const [hover, setHover] = useState<number | null>(null);

  const included = useMemo(() => {
    if (scope === "all" || !home) return tipVisible;
    return tipVisible.map((visible, tip) => (visible && home[tip] ? 1 : 0));
  }, [scope, home, tipVisible]);
  const counted = useMemo(() => included.reduce((sum, value) => sum + value, 0), [included]);
  const matrix = useMemo(
    () =>
      frequencies && categories ? frequencyMatrix(frequencies, categories.tipCodes, included, categories.order) : null,
    [frequencies, categories, included],
  );

  const body = () => {
    if (failed) {
      return (
        <div className="notice" role="alert">
          <p>{t("frequenciesFailed")}</p>
          <button type="button" onClick={onRetry}>
            {t("retry")}
          </button>
        </div>
      );
    }
    if (frequencies === null) return <p className="hint">{t("frequenciesNone")}</p>;
    if (frequencies === undefined || !categories || !matrix) return <p className="hint">{t("frequenciesLoading")}</p>;
    if (counted === 0) return <p className="hint">{t("frequenciesEmpty")}</p>;

    const { pivots } = frequencies;
    const first = pivots[0];
    const last = pivots[pivots.length - 1];
    const x = (date: number) => LEFT + ((date - first) / (last - first || 1)) * (WIDTH - LEFT - RIGHT);
    const y = (share: number) => HEIGHT - BOTTOM - share * (HEIGHT - TOP - BOTTOM);
    const rows = stackRows(matrix);
    // Mốc đang được trỏ tới (bỏ qua khi bản publish đổi và chỉ số cũ không còn). Chú thích luôn hiện, ở mốc cuối khi
    // không trỏ vào đâu: nó không hiện ra rồi biến mất làm xô lệch các nút bên dưới.
    const point = hover !== null && hover < pivots.length ? hover : null;
    const at = point ?? pivots.length - 1;
    const step = (key: string) => {
      const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: pivots.length - 1 }[key];
      return next === undefined ? null : Math.min(pivots.length - 1, Math.max(0, next));
    };
    const colorOf = (code: number) => (code === MISSING_SLOT ? MISSING_COLOR : categories.color(code));
    const labelOf = (code: number) => (code === MISSING_SLOT ? t("frequenciesUnassigned") : categories.label(code));
    const area = ({ lower, upper }: { lower: Float64Array; upper: Float64Array }) => {
      const top = Array.from(upper, (share, pivot) => `${x(pivots[pivot]).toFixed(1)},${y(share).toFixed(1)}`);
      const bottom = Array.from(lower, (share, pivot) => `${x(pivots[pivot]).toFixed(1)},${y(share).toFixed(1)}`);
      return `M${top.join("L")}L${bottom.reverse().join("L")}Z`;
    };
    const pointAt = (clientX: number, box: DOMRect) => {
      const date =
        first + (((clientX - box.left) / box.width) * WIDTH - LEFT) / ((WIDTH - LEFT - RIGHT) / (last - first || 1));
      let nearest = 0;
      pivots.forEach((pivot, index) => {
        if (Math.abs(pivot - date) < Math.abs(pivots[nearest] - date)) nearest = index;
      });
      return nearest;
    };
    // Chú thích liệt kê từ trên xuống, đúng thứ tự các dải trên hình.
    const shares = matrix.categories
      .map((code, row) => ({ code, share: matrix.values[row][at] }))
      .filter((entry) => entry.share > 0)
      .reverse();

    return (
      <div className="frequencies__figure">
        {/* Rê chuột, hoặc dùng phím mũi tên, Home, End, để đọc tần suất ở một mốc. */}
        <div
          className="frequencies__plot"
          role="slider"
          tabIndex={0}
          aria-label={t("frequenciesOf", { title: colorTitle ?? "" })}
          aria-valuemin={0}
          aria-valuemax={pivots.length - 1}
          aria-valuenow={at}
          aria-valuetext={isoDate(pivots[at])}
          onKeyDown={(event) => {
            const next = step(event.key);
            if (next === null) return;
            event.preventDefault();
            setHover(next);
          }}
        >
          <svg
            className="frequencies__svg"
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            aria-hidden="true"
            onMouseMove={(event) => setHover(pointAt(event.clientX, event.currentTarget.getBoundingClientRect()))}
            onMouseLeave={() => setHover(null)}
          >
            {rows.map((row, index) => (
              <path key={matrix.categories[index]} d={area(row)} fill={colorOf(matrix.categories[index])} />
            ))}
            {[0, 0.5, 1].map((share) => (
              <g key={share} className="frequencies__tick">
                <line x1={LEFT} x2={WIDTH - RIGHT} y1={y(share)} y2={y(share)} />
                <text x={LEFT - 4} y={y(share)} textAnchor="end" dominantBaseline="middle">
                  {formatPercent(lang, share, 0)}
                </text>
              </g>
            ))}
            {yearTicks(first, last).map((year) => (
              <text key={year} className="frequencies__year" x={x(year)} y={HEIGHT - 6} textAnchor="middle">
                {year}
              </text>
            ))}
            {point !== null && (
              <line
                className="frequencies__cursor"
                x1={x(pivots[point])}
                x2={x(pivots[point])}
                y1={TOP}
                y2={HEIGHT - BOTTOM}
              />
            )}
          </svg>
        </div>
        <div className="frequencies__readout" role="status">
          <strong>{isoDate(pivots[at])}</strong>
          <ul>
            {shares.slice(0, LISTED).map(({ code, share }) => (
              <li key={code}>
                <i className="swatch" style={{ background: colorOf(code) }} />
                <span className="frequencies__label">{labelOf(code)}</span>
                <span className="frequencies__share">{formatPercent(lang, share, 1)}</span>
              </li>
            ))}
          </ul>
          {shares.length > LISTED && <p>{t("frequenciesMore", { count: shares.length - LISTED })}</p>}
        </div>
      </div>
    );
  };

  return (
    <section className="frequencies" aria-label={t("frequenciesTitle")}>
      <h2>{t("frequenciesTitle")}</h2>
      {colorTitle && <p className="frequencies__by">{t("frequenciesBy", { title: colorTitle })}</p>}
      {home && (
        <Choice<FrequencyScope>
          legend={t("frequencyScope")}
          value={scope}
          options={[
            ["home", t("frequencyHome")],
            ["all", t("frequencyAll")],
          ]}
          onChange={setScope}
        />
      )}
      {body()}
      <p className="map__note">{t("frequenciesNote", { count: counted })}</p>
    </section>
  );
}
