import { useId, useMemo, useState, type MouseEvent } from "react";

import { formatNumber } from "../i18n";
import { useT, useUi } from "../state/store";
import { entropyBars, type Entropy, type EntropyMode } from "../tree/entropy";
import { Choice } from "./Choice";

/**
 * Panel "Đa dạng theo vị trí" (`specs/SPEC-viewer-du-nhap-dot-bien.md`, D2), như panel entropy của Auspice: thanh
 * theo vị trí của một gen, theo entropy hay số sự kiện đột biến; phóng vào một khoảng vị trí (`gmin`, `gmax`); bấm
 * một thanh để tô cây theo kiểu gen tại vị trí đó.
 */

const WIDTH = 600;
const HEIGHT = 140;
/** Bấm cách thanh gần nhất không quá chừng này (đơn vị của hình) thì coi là bấm trúng thanh đó. */
const REACH = 6;

interface Props {
  entropy: Entropy | null;
  failed: boolean;
  onRetry(): void;
  gene: string;
  /** Độ dài của gen (từ chuỗi gốc, hay vị trí lớn nhất có đột biến khi chưa có chuỗi gốc). */
  length: number;
  zoom: [number, number] | null;
  onZoom(zoom: [number, number] | null): void;
  onGene(gene: string): void;
  /** Vị trí đang tô theo kiểu gen ở gen này; `null` khi không tô theo kiểu gen ở gen này. */
  selected: number | null;
  onPick(position: number): void;
}

export function EntropyPanel(props: Props) {
  const t = useT();
  const lang = useUi((state) => state.lang);
  const id = useId();
  const [mode, setMode] = useState<EntropyMode>("entropy");
  const [typed, setTyped] = useState("");
  const { entropy, gene, length, zoom } = props;
  const from = zoom ? Math.max(1, zoom[0]) : 1;
  const to = zoom ? Math.min(length, zoom[1]) : length;
  const span = Math.max(1, to - from + 1);
  const data = entropy?.get(gene) ?? null;
  const bars = useMemo(() => (data ? entropyBars(data, mode, from, to) : []), [data, mode, from, to]);
  const highest = bars.reduce((most, bar) => Math.max(most, bar.value), 0) || 1;
  const x = (position: number) => ((position - from) / span) * WIDTH;
  const barWidth = Math.max(1.5, WIDTH / span);

  const pick = (event: MouseEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const at = ((event.clientX - box.left) / box.width) * WIDTH;
    let best: number | null = null;
    let distance = REACH;
    for (const bar of bars) {
      const gap = Math.abs(x(bar.position) + barWidth / 2 - at);
      if (gap <= distance) {
        distance = gap;
        best = bar.position;
      }
    }
    if (best !== null) props.onPick(best);
  };

  const setEnd = (end: 0 | 1, text: string) => {
    const value = Number(text);
    if (!Number.isInteger(value)) return;
    const next: [number, number] = end === 0 ? [value, to] : [from, value];
    if (next[0] >= 1 && next[1] <= length && next[0] < next[1]) {
      props.onZoom(next[0] === 1 && next[1] === length ? null : next);
    }
  };

  const body = () => {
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
    if (!entropy) return <p className="hint">{t("loading")}</p>;
    return (
      <>
        <svg
          className="entropy__chart"
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={t("entropyChart", { gene, from, to, count: bars.length })}
          onClick={pick}
        >
          {bars.map((bar) => (
            <rect
              key={bar.position}
              data-position={bar.position}
              className={bar.position === props.selected ? "entropy__bar is-selected" : "entropy__bar"}
              x={x(bar.position)}
              width={barWidth}
              y={HEIGHT - (bar.value / highest) * HEIGHT}
              height={Math.max(1, (bar.value / highest) * HEIGHT)}
            >
              <title>
                {t(mode === "entropy" ? "entropyBarEntropy" : "entropyBarEvents", {
                  position: bar.position,
                  value: mode === "entropy" ? formatNumber(lang, Number(bar.value.toFixed(3))) : bar.value,
                })}
              </title>
            </rect>
          ))}
        </svg>
        <div className="entropy__axis">
          <span>{formatNumber(lang, from)}</span>
          <span>{formatNumber(lang, to)}</span>
        </div>
      </>
    );
  };

  return (
    <section className="entropy" aria-label={t("entropyTitle")}>
      <h2>{t("entropyTitle")}</h2>
      <div className="entropy__controls">
        <label htmlFor={`${id}-gene`}>{t("entropyGene")}</label>
        <select id={`${id}-gene`} value={gene} onChange={(event) => props.onGene(event.target.value)}>
          {[...(entropy?.keys() ?? [gene])].map((name) => (
            <option key={name} value={name}>
              {name === "nuc" ? t("entropyNucleotides") : name}
            </option>
          ))}
        </select>
      </div>
      <Choice<EntropyMode>
        legend={t("entropyMode")}
        value={mode}
        options={[
          ["entropy", t("entropyByEntropy")],
          ["events", t("entropyByEvents")],
        ]}
        onChange={setMode}
      />
      {body()}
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
        {zoom && (
          <button type="button" onClick={() => props.onZoom(null)}>
            {t("entropyWholeGene")}
          </button>
        )}
      </div>
      <form
        className="entropy__pick"
        onSubmit={(event) => {
          event.preventDefault();
          const position = Number(typed);
          if (Number.isInteger(position) && position >= 1 && position <= length) props.onPick(position);
        }}
      >
        <label>
          {t("entropyPosition")}
          <input type="number" min={1} max={length} value={typed} onChange={(event) => setTyped(event.target.value)} />
        </label>
        <button type="submit">{t("entropyColorBy")}</button>
      </form>
      <p className="map__note">{t("entropyNote")}</p>
    </section>
  );
}
