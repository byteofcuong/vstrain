import { useMemo, useState } from "react";

import { formatPercent } from "../i18n";
import { useT, useUi, type FrequencyScope } from "../state/store";
import { isoDate, niceTicks } from "../tree/dates";
import {
  frequencyMatrix,
  MISSING_SLOT,
  streamLabelAt,
  streamSeries,
  type Frequencies,
  type StreamRow,
} from "../tree/frequencies";
import { timeTicks } from "../tree/timeTicks";
import { Choice } from "./Choice";
import { InfoTip } from "./InfoTip";
import { useDebounced } from "./useDebounced";
import { useSize } from "./useSize";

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
  /** Đang chạy animation: giữ hình cũ, tính lại khi dừng (Auspice không tính lại tần suất trong lúc chạy). */
  holding?: boolean;
}

/** Lề của hình, như `chartGeom` của panel tần suất của Auspice. */
const LEFT = 40;
const RIGHT = 10;
const TOP = 10;
const BOTTOM = 20;
/** Số dòng tối đa trong danh sách số; phần còn lại gộp thành một dòng đếm. */
const LISTED = 12;
const MISSING_COLOR = "#ADB1B3";
const HOVER_COLOR = "rgba(55, 55, 55, 0.9)";
/** Tính lại sau khi bộ lọc đứng yên chừng này (`updateFrequencyDataDebounced` của Auspice). */
const SETTLE_MS = 500;

/**
 * Tần suất theo thời gian của các giá trị của cách tô màu đang dùng, trên các tip đang hiện, vẽ và thao tác như panel
 * tần suất của Auspice (`specs/SPEC-viewer-panel-auspice.md`). Mặc định chỉ tính tip Việt Nam.
 */
export function FrequencyPanel({
  frequencies,
  failed,
  onRetry,
  categories,
  colorTitle,
  tipVisible,
  home,
  holding,
}: Props) {
  const t = useT();
  const lang = useUi((state) => state.lang);
  const wantedScope = useUi((state) => state.frequencyScope);
  const setScope = useUi((state) => state.setFrequencyScope);
  const normalize = useUi((state) => state.frequencyNormalized);
  const scope: FrequencyScope = home ? wantedScope : "all";
  const [pivotHover, setPivotHover] = useState<number | null>(null);
  const [streamHover, setStreamHover] = useState<number | null>(null);
  const [plotRef, size] = useSize<HTMLDivElement>();
  const [visible, pending] = useDebounced(tipVisible, SETTLE_MS, holding);

  const included = useMemo(() => {
    if (scope === "all" || !home) return visible;
    return visible.map((shown, tip) => (shown && home[tip] ? 1 : 0));
  }, [scope, home, visible]);
  const counted = useMemo(() => included.reduce((sum, value) => sum + value, 0), [included]);
  const matrix = useMemo(
    () =>
      frequencies && categories
        ? frequencyMatrix(frequencies, categories.tipCodes, included, categories.order, normalize)
        : null,
    [frequencies, categories, included, normalize],
  );
  const stream = useMemo(() => (matrix ? streamSeries(matrix) : null), [matrix]);

  const colorOf = (code: number) =>
    code === MISSING_SLOT ? MISSING_COLOR : (categories?.color(code) ?? MISSING_COLOR);
  const labelOf = (code: number) =>
    code === MISSING_SLOT ? t("frequenciesUnassigned") : (categories?.label(code) ?? String(code));

  const figure = () => {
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
    if (frequencies === undefined || !categories || !matrix || !stream) {
      return <p className="hint">{t("frequenciesLoading")}</p>;
    }
    if (counted === 0) return <p className="hint">{t("frequenciesEmpty")}</p>;

    const { pivots } = frequencies;
    const { series, maxY } = stream;
    const first = pivots[0];
    const last = pivots[pivots.length - 1];
    const width = Math.max(size.width, LEFT + RIGHT + 40);
    const height = Math.max(size.height, TOP + BOTTOM + 40);
    const plotWidth = width - LEFT - RIGHT;
    const top = maxY || 1;
    const x = (date: number) => LEFT + ((date - first) / (last - first || 1)) * plotWidth;
    const y = (share: number) => height - BOTTOM - (share / top) * (height - TOP - BOTTOM);
    const point = pivotHover !== null && pivotHover < pivots.length ? pivotHover : null;
    const at = point ?? pivots.length - 1;
    const step = (key: string) => {
      const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: pivots.length - 1 }[key];
      return next === undefined ? null : Math.min(pivots.length - 1, Math.max(0, next));
    };
    const area = ({ lower, upper }: StreamRow) => {
      const upperEdge = Array.from(upper, (share, pivot) => `${x(pivots[pivot]).toFixed(1)},${y(share).toFixed(1)}`);
      const lowerEdge = Array.from(lower, (share, pivot) => `${x(pivots[pivot]).toFixed(1)},${y(share).toFixed(1)}`);
      return `M${upperEdge.join("L")}L${lowerEdge.reverse().join("L")}Z`;
    };
    // Dải và mốc dưới con trỏ: mốc gần nhất theo x, dải chứa điểm đó theo y (như `handleMouseMove` của Auspice).
    const hoverAt = (clientX: number, clientY: number, box: DOMRect) => {
      const date = first + ((clientX - box.left - LEFT) / plotWidth) * (last - first);
      let nearest = 0;
      pivots.forEach((pivot, index) => {
        if (Math.abs(pivot - date) < Math.abs(pivots[nearest] - date)) nearest = index;
      });
      const share = ((height - BOTTOM - (clientY - box.top)) / (height - TOP - BOTTOM)) * top;
      const band = series.findIndex((row) => share >= row.lower[nearest] && share <= row.upper[nearest]);
      setPivotHover(nearest);
      setStreamHover(band >= 0 ? band : null);
    };
    const hovered = streamHover !== null && streamHover < series.length && point !== null ? series[streamHover] : null;
    // Danh sách số (cho bàn phím và trình đọc màn hình): từ trên xuống, đúng thứ tự các dải trên hình.
    const shares = [...series]
      .reverse()
      .map((row) => ({ code: row.code, share: row.upper[at] - row.lower[at] }))
      .filter((entry) => entry.share > 0);
    const tooltip = hovered && point !== null && (
      <div
        className="frequencies__tooltip"
        style={{
          [x(pivots[point]) > width / 2 ? "right" : "left"]:
            x(pivots[point]) > width / 2 ? width - x(pivots[point]) + 25 : x(pivots[point]) + 25,
          top: y(hovered.upper[point]) > height / 2 ? y(0) - 50 - 60 : y(hovered.upper[point]) + 25,
        }}
      >
        <p>{`${colorTitle ?? ""}: ${labelOf(hovered.code)}`}</p>
        <p>{t("frequenciesTimePoint", { date: isoDate(pivots[point]) })}</p>
        <p>
          {t("frequenciesShare", {
            share:
              hovered.upper[point] - hovered.lower[point] < 0.01
                ? "<1%"
                : formatPercent(lang, hovered.upper[point] - hovered.lower[point], 0),
          })}
        </p>
      </div>
    );

    return (
      <div className="frequencies__figure">
        {/* Rê chuột, hoặc dùng phím mũi tên, Home, End, để đọc tần suất ở một mốc. */}
        <div
          ref={plotRef}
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
            setPivotHover(next);
            setStreamHover(null);
          }}
        >
          <svg
            className="frequencies__svg"
            width={width}
            height={height}
            viewBox={`0 0 ${width} ${height}`}
            aria-hidden="true"
            onMouseMove={(event) => hoverAt(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect())}
            onMouseLeave={() => {
              setPivotHover(null);
              setStreamHover(null);
            }}
          >
            {niceTicks(0, top, 5).map((share) => (
              <g key={share} className="frequencies__tick">
                <line x1={LEFT} x2={width - RIGHT} y1={y(share)} y2={y(share)} />
                <text x={LEFT - 4} y={y(share)} textAnchor="end" dominantBaseline="middle">
                  {formatPercent(lang, share, 0)}
                </text>
              </g>
            ))}
            {timeTicks(first, last, plotWidth).major.map((tick) =>
              tick.value < first || tick.value > last ? null : (
                <text
                  key={tick.value}
                  className="frequencies__year"
                  x={x(tick.value)}
                  y={height - 5}
                  textAnchor="middle"
                >
                  {tick.label}
                </text>
              ),
            )}
            {series.map((row, index) => (
              <path
                key={row.code}
                className="frequencies__stream"
                data-label={labelOf(row.code)}
                d={area(row)}
                fill={colorOf(row.code)}
                opacity={streamHover === index ? 1 : 0.85}
              />
            ))}
            {series.map((row) => {
              const pivot = streamLabelAt(row, maxY);
              if (pivot < 0) return null;
              const middle = (index: number) => (row.upper[index] + row.lower[index]) / 2;
              return (
                <text
                  key={`label-${row.code}`}
                  className="frequencies__stream-label"
                  x={x(pivots[pivot + 1])}
                  y={(y(middle(pivot)) + y(middle(pivot + 3))) / 2}
                  dominantBaseline="middle"
                >
                  {labelOf(row.code)}
                </text>
              );
            })}
            {hovered && point !== null && (
              <line
                className="frequencies__hover"
                x1={x(pivots[point])}
                x2={x(pivots[point])}
                y1={y(hovered.upper[point])}
                y2={y(hovered.lower[point])}
                stroke={HOVER_COLOR}
                strokeWidth={4}
              />
            )}
            {point !== null && !hovered && (
              <line className="frequencies__cursor" x1={x(pivots[point])} x2={x(pivots[point])} y1={TOP} y2={y(0)} />
            )}
          </svg>
          {tooltip}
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
    <section className="frequencies" aria-label={t("frequenciesTitle")} aria-busy={pending ? true : undefined}>
      <header className="frequencies__header">
        <h2>{t("frequenciesTitle")}</h2>
        <InfoTip topic={t("frequenciesTitle")}>{t("frequenciesNote", { count: counted })}</InfoTip>
        {colorTitle && (
          <p className="frequencies__by">
            {t("frequenciesBy", { title: colorTitle })}
            {!normalize && <> · {t("frequenciesRaw")}</>}
          </p>
        )}
        {home && (
          <Choice<FrequencyScope>
            compact
            legend={t("frequencyScope")}
            value={scope}
            options={[
              ["home", t("frequencyHome")],
              ["all", t("frequencyAll")],
            ]}
            onChange={setScope}
          />
        )}
      </header>
      {figure()}
    </section>
  );
}
