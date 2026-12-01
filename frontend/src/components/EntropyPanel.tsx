import { useId, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from "react";

import type { GeneSpan } from "../data/load";
import { formatNumber } from "../i18n";
import { useT, useUi } from "../state/store";
import { labelAnchor } from "../tree/axis";
import { brushMove, brushStart, type BrushDrag } from "../tree/brush";
import { niceTicks } from "../tree/dates";
import { entropyBars, type GeneEntropy } from "../tree/entropy";
import { InfoTip } from "./InfoTip";
import { useSize } from "./useSize";

/**
 * Panel "Đa dạng theo vị trí" (`specs/SPEC-viewer-panel-auspice.md`), vẽ và thao tác như panel entropy của Auspice
 * (`auspice/src/components/entropy/`): thanh theo vị trí, dải gen, dải điều hướng có vùng kéo; entropy hay số sự kiện;
 * bấm một thanh để tô cây theo kiểu gen, Shift + bấm để thêm hay bớt vị trí.
 */

interface Props {
  /** Các thanh của gen đang xem; `null` khi chưa có. */
  data: GeneEntropy | null;
  /** Số liệu là của `entropy.json` (mọi tip của cây), chưa tính lại theo bộ lọc. */
  overAll: boolean;
  /** Đang chờ tính lại sau khi bộ lọc đổi. */
  pending: boolean;
  failed: boolean;
  onRetry(): void;
  /** Các gen có thể xem; `nuc` là cả genome. */
  genes: string[];
  annotations: Record<string, GeneSpan>;
  gene: string;
  /** Độ dài của gen đang xem: số nucleotide (cả genome) hay số codon (một gen). */
  length: number;
  zoom: [number, number] | null;
  onZoom(zoom: [number, number] | null): void;
  onGene(gene: string): void;
  /** Các vị trí đang tô theo kiểu gen ở gen này. */
  selected: number[];
  onPick(position: number, add: boolean): void;
}

/** Màu xoay vòng của các gen (`genotypeColors` của Auspice). */
const GENE_COLORS = [
  "#60AA9E",
  "#D9AD3D",
  "#5097BA",
  "#E67030",
  "#8EBC66",
  "#E59637",
  "#AABD52",
  "#DF4327",
  "#C4B945",
  "#75B681",
];
const LEFT = 36;
const RIGHT = 12;
const TOP = 8;
const AXIS = 18;
const GENE_TRACK = 22;
const NAV_TRACK = 26;
const GAP = 6;
const BAR_COLOR = "#333";
const SELECTED_COLOR = "red";
/** Bấm cách thanh gần nhất không quá chừng này (px) thì coi là bấm trúng thanh đó. */
const REACH = 6;

type Hover =
  | { kind: "bar"; position: number; value: number; x: number; y: number }
  | { kind: "gene"; name: string; x: number; y: number };

export function EntropyPanel(props: Props) {
  const t = useT();
  const lang = useUi((state) => state.lang);
  const id = useId();
  const mode = useUi((state) => state.entropyMode);
  const setMode = useUi((state) => state.setEntropyMode);
  const [typed, setTyped] = useState("");
  const [hover, setHover] = useState<Hover | null>(null);
  const [dragging, setDragging] = useState<[number, number] | null>(null);
  const drag = useRef<BrushDrag | null>(null);
  const [chartRef, size] = useSize<HTMLDivElement>();
  const { data, gene, length, zoom, annotations } = props;
  const genome = gene === "nuc";
  const range = dragging ?? zoom;
  const from = range ? Math.max(1, range[0]) : 1;
  const to = range ? Math.min(length, range[1]) : length;
  const span = Math.max(1, to - from + 1);
  const bars = useMemo(() => (data ? entropyBars(data, mode, from, to) : []), [data, mode, from, to]);
  const highest = bars.reduce((most, bar) => Math.max(most, bar.value), 0) || 1;
  const selected = new Set(props.selected);
  const cds = Object.entries(annotations).filter(([name]) => name !== "nuc");
  const colorOf = (name: string) =>
    GENE_COLORS[
      Math.max(
        0,
        cds.findIndex(([one]) => one === name),
      ) % GENE_COLORS.length
    ];

  const width = Math.max(size.width, LEFT + RIGHT + 60);
  const height = Math.max(size.height, 140);
  const plotWidth = width - LEFT - RIGHT;
  const barsBottom = height - NAV_TRACK - GENE_TRACK - AXIS - GAP * 2;
  const geneTop = barsBottom + AXIS;
  const navTop = geneTop + GENE_TRACK + GAP;
  const x = (position: number) => LEFT + ((position - from) / span) * plotWidth;
  const navX = (position: number) => LEFT + ((position - 1) / Math.max(1, length)) * plotWidth;
  const fromNavX = (px: number) => 1 + ((px - LEFT) / plotWidth) * length;
  const y = (value: number) => barsBottom - (value / highest) * (barsBottom - TOP);
  const barWidth = Math.max(1.5, (plotWidth / span) * 0.9);

  const nearestBar = (clientX: number, box: DOMRect) => {
    const at = clientX - box.left;
    let best: (typeof bars)[number] | null = null;
    let distance = REACH;
    for (const bar of bars) {
      const gap = Math.abs(x(bar.position) - at);
      if (gap <= distance) {
        distance = gap;
        best = bar;
      }
    }
    return best;
  };

  const onBarsMove = (event: MouseEvent<SVGGElement>) => {
    const box = event.currentTarget.ownerSVGElement!.getBoundingClientRect();
    const bar = nearestBar(event.clientX, box);
    setHover(bar ? { kind: "bar", ...bar, x: x(bar.position), y: y(bar.value) } : null);
  };

  const onBarsClick = (event: MouseEvent<SVGGElement>) => {
    const bar = nearestBar(event.clientX, event.currentTarget.ownerSVGElement!.getBoundingClientRect());
    if (bar) props.onPick(bar.position, event.shiftKey);
  };

  const navAt = (event: PointerEvent<SVGRectElement>) =>
    fromNavX(event.clientX - event.currentTarget.ownerSVGElement!.getBoundingClientRect().left);
  const onNavDown = (event: PointerEvent<SVGRectElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = brushStart(zoom, navAt(event), (length / plotWidth) * 4);
    setDragging(brushMove(drag.current, navAt(event), length));
  };
  const onNavMove = (event: PointerEvent<SVGRectElement>) => {
    if (drag.current) setDragging(brushMove(drag.current, navAt(event), length));
  };
  const onNavUp = (event: PointerEvent<SVGRectElement>) => {
    if (!drag.current) return;
    const next = brushMove(drag.current, navAt(event), length);
    drag.current = null;
    setDragging(null);
    props.onZoom(next[0] <= 1 && next[1] >= length ? null : next);
  };

  const setEnd = (end: 0 | 1, text: string) => {
    const value = Number(text);
    if (!Number.isInteger(value)) return;
    const next: [number, number] = end === 0 ? [value, to] : [from, value];
    if (next[0] >= 1 && next[1] <= length && next[0] < next[1]) {
      props.onZoom(next[0] === 1 && next[1] === length ? null : next);
    }
  };

  const valueText = (value: number) =>
    mode === "entropy" ? formatNumber(lang, Number(value.toFixed(3))) : String(value);
  const tooltip = () => {
    if (!hover) return null;
    const right = hover.x > width * 0.7;
    const style = {
      [right ? "right" : "left"]: right ? width - hover.x + 10 : hover.x + 10,
      top: Math.min(hover.y, height - 120),
    };
    if (hover.kind === "gene") {
      const span = annotations[hover.name];
      return (
        <div className="entropy__tooltip" style={style}>
          <p>
            <strong>{hover.name}</strong>
          </p>
          <p>{t("entropyTipGene", { start: span.start, end: span.end, length: span.end - span.start + 1 })}</p>
          <p>{t("entropyTipGeneClick")}</p>
        </div>
      );
    }
    const position = hover.position;
    const overlapping = genome ? cds.filter(([, one]) => position >= one.start && position <= one.end) : [];
    const span = annotations[gene];
    return (
      <div className="entropy__tooltip" style={style}>
        <p>
          <strong>
            {genome ? t("entropyTipNucleotide", { position }) : t("entropyTipCodon", { codon: position, gene })}
          </strong>
        </p>
        {overlapping.map(([name, one]) => {
          const nt = one.strand === "-" ? one.end - position + 1 : position - one.start + 1;
          return <p key={name}>{t("entropyTipInGene", { gene: name, nt, codon: Math.ceil(nt / 3) })}</p>;
        })}
        {!genome && span && (
          <p>
            {t("entropyTipNucleotides", {
              from: span.start + (position - 1) * 3,
              to: span.start + (position - 1) * 3 + 2,
            })}
          </p>
        )}
        <p>
          {t(mode === "entropy" ? "entropyBarEntropy" : "entropyBarEvents", {
            position,
            value: valueText(hover.value),
          })}
        </p>
        <p>{t("entropyTipClick")}</p>
      </div>
    );
  };

  const geneTrack = () => {
    if (genome) {
      return cds
        .filter(([, one]) => one.end >= from && one.start <= to)
        .map(([name, one]) => {
          const left = Math.max(LEFT, x(one.start));
          const right = Math.min(LEFT + plotWidth, x(one.end));
          return (
            <g
              key={name}
              className="entropy__cds"
              data-gene={name}
              role="button"
              aria-label={t("entropyGeneButton", { gene: name })}
              onClick={() => props.onGene(name)}
              onMouseEnter={() => setHover({ kind: "gene", name, x: (left + right) / 2, y: geneTop })}
              onMouseLeave={() => setHover(null)}
            >
              <rect
                x={left}
                y={geneTop}
                width={Math.max(1, right - left)}
                height={GENE_TRACK - 4}
                fill={colorOf(name)}
                opacity={0.85}
              />
              {right - left > name.length * 8 + 6 && (
                <text
                  x={(left + right) / 2}
                  y={geneTop + (GENE_TRACK - 4) / 2}
                  textAnchor="middle"
                  dominantBaseline="middle"
                >
                  {name}
                </text>
              )}
            </g>
          );
        });
    }
    return (
      <g className="entropy__cds entropy__cds--whole" data-gene={gene}>
        <rect x={LEFT} y={geneTop} width={plotWidth} height={GENE_TRACK - 4} fill={colorOf(gene)} />
        <text x={LEFT + plotWidth / 2} y={geneTop + (GENE_TRACK - 4) / 2} textAnchor="middle" dominantBaseline="middle">
          {gene}
        </text>
      </g>
    );
  };

  const chart = () => {
    if (props.failed) {
      return (
        <div className="notice" role="alert">
          <p>{t("entropyFailed")}</p>
          <button type="button" onClick={props.onRetry}>
            {t("retry")}
          </button>
        </div>
      );
    }
    if (!data) return <p className="hint">{t("loading")}</p>;
    const brushFrom = navX(range ? range[0] : 1);
    const brushTo = navX(range ? range[1] : length);
    return (
      <svg
        className="entropy__chart"
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={t("entropyChart", { gene, from, to, count: bars.length })}
      >
        {niceTicks(0, highest, 4).map((value) => (
          <g key={value} className="entropy__tick">
            <line x1={LEFT} x2={LEFT + plotWidth} y1={y(value)} y2={y(value)} />
            <text x={LEFT - 4} y={y(value)} textAnchor="end" dominantBaseline="middle">
              {mode === "entropy" ? formatNumber(lang, Number(value.toFixed(2))) : value}
            </text>
          </g>
        ))}
        {/* Rê và bấm tìm thanh gần nhất, như Auspice; lớp trong suốt nằm dưới các thanh để bắt chỗ trống giữa chúng. */}
        <g className="entropy__bars" onMouseMove={onBarsMove} onMouseLeave={() => setHover(null)} onClick={onBarsClick}>
          <rect
            className="entropy__hit"
            x={LEFT}
            y={TOP}
            width={plotWidth}
            height={barsBottom - TOP}
            fill="transparent"
          />
          {bars.map((bar) => (
            <rect
              key={bar.position}
              data-position={bar.position}
              data-value={mode === "entropy" ? Number(bar.value.toFixed(4)) : bar.value}
              className={selected.has(bar.position) ? "entropy__bar is-selected" : "entropy__bar"}
              x={x(bar.position) - barWidth / 2}
              width={barWidth}
              y={y(bar.value)}
              height={Math.max(1, barsBottom - y(bar.value))}
              fill={selected.has(bar.position) ? SELECTED_COLOR : BAR_COLOR}
            />
          ))}
        </g>
        {niceTicks(from, to, 6)
          .filter((value) => Number.isInteger(value) && value >= from && value <= to)
          .map((value) => {
            // Mốc sát mép neo về phía trong, để chữ không bị cắt (Phase 73).
            const label = formatNumber(lang, value);
            return (
              <text
                key={value}
                className="entropy__axis-label"
                x={x(value)}
                y={barsBottom + 13}
                textAnchor={labelAnchor(x(value), label, width)}
              >
                {label}
              </text>
            );
          })}
        {geneTrack()}
        <g className="entropy__navigation">
          <rect className="entropy__nav-line" x={LEFT} y={navTop + NAV_TRACK / 2 - 1} width={plotWidth} height={2} />
          {genome &&
            cds.map(([name, one]) => (
              <rect
                key={name}
                x={navX(one.start)}
                y={navTop + 6}
                width={Math.max(1, navX(one.end) - navX(one.start))}
                height={NAV_TRACK - 12}
                fill={colorOf(name)}
                opacity={0.6}
              />
            ))}
          <rect
            className="entropy__brush"
            x={brushFrom}
            y={navTop}
            width={Math.max(2, brushTo - brushFrom)}
            height={NAV_TRACK}
          />
          <rect
            className="entropy__nav"
            x={LEFT}
            y={navTop}
            width={plotWidth}
            height={NAV_TRACK}
            fill="transparent"
            onPointerDown={onNavDown}
            onPointerMove={onNavMove}
            onPointerUp={onNavUp}
          />
        </g>
      </svg>
    );
  };

  return (
    <section className="entropy" aria-label={t("entropyTitle")} aria-busy={props.pending ? true : undefined}>
      <header className="entropy__header">
        <h2>{genome ? t("entropyTitleGenome") : t("entropyTitleGene", { gene })}</h2>
        <InfoTip topic={t("entropyTitle")}>{props.overAll ? t("entropyNoteAll") : t("entropyNote")}</InfoTip>
        <div className="entropy__tabs" role="tablist" aria-label={t("entropyMode")}>
          {(["entropy", "events"] as const).map((one) => (
            <button
              key={one}
              type="button"
              role="tab"
              aria-selected={mode === one}
              className={mode === one ? "entropy__tab is-active" : "entropy__tab"}
              onClick={() => setMode(one)}
            >
              {t(one === "entropy" ? "entropyByEntropy" : "entropyByEvents")}
            </button>
          ))}
        </div>
        <span className="entropy__gene">
          <label htmlFor={`${id}-gene`}>{t("entropyGene")}</label>
          <select id={`${id}-gene`} value={gene} onChange={(event) => props.onGene(event.target.value)}>
            {props.genes.map((name) => (
              <option key={name} value={name}>
                {name === "nuc" ? t("entropyNucleotides") : name}
              </option>
            ))}
          </select>
        </span>
        {annotations.nuc && (!genome || zoom) && (
          <button type="button" onClick={() => (genome ? props.onZoom(null) : props.onGene("nuc"))}>
            {t("entropyWholeGenome")}
          </button>
        )}
        {zoom && !genome && (
          <button type="button" onClick={() => props.onZoom(null)}>
            {t("entropyWholeGene")}
          </button>
        )}
        {/* Ô nhập vị trí cho người dùng bàn phím: thu gọn, mở ra thì đè lên biểu đồ, không đẩy panel dài ra. */}
        <details className="entropy__manual">
          <summary>{t("entropyPositions")}</summary>
          <div className="entropy__footer">
            <div className="entropy__zoom">
              <label>
                {t("entropyFrom")}
                <input
                  type="number"
                  min={1}
                  max={length}
                  key={`from-${from}`}
                  defaultValue={from}
                  onBlur={(event) => setEnd(0, event.target.value)}
                  onKeyDown={(event) => event.key === "Enter" && setEnd(0, event.currentTarget.value)}
                />
              </label>
              <label>
                {t("entropyTo")}
                <input
                  type="number"
                  min={1}
                  max={length}
                  key={`to-${to}`}
                  defaultValue={to}
                  onBlur={(event) => setEnd(1, event.target.value)}
                  onKeyDown={(event) => event.key === "Enter" && setEnd(1, event.currentTarget.value)}
                />
              </label>
            </div>
            <form
              className="entropy__pick"
              onSubmit={(event) => {
                event.preventDefault();
                const position = Number(typed);
                if (Number.isInteger(position) && position >= 1 && position <= length) props.onPick(position, false);
              }}
            >
              <label>
                {t("entropyPosition")}
                <input
                  type="number"
                  min={1}
                  max={length}
                  value={typed}
                  onChange={(event) => setTyped(event.target.value)}
                />
              </label>
              <button type="submit">{t("entropyColorBy")}</button>
            </form>
          </div>
        </details>
      </header>
      <div ref={chartRef} className="entropy__plot">
        {chart()}
        {tooltip()}
      </div>
    </section>
  );
}
