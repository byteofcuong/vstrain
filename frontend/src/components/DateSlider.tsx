import { useId, type CSSProperties } from "react";
import { useShallow } from "zustand/react/shallow";

import { SPEEDS, type AnimationSpeed } from "../state/animation";
import { useT, useUi } from "../state/store";
import { sidebarSlice } from "../state/viewSync";
import { dayInputText, isoDate } from "../tree/dates";
import { Choice } from "./Choice";

const DAY = 86_400_000;

function dayOf(iso: string): number {
  return Date.parse(`${iso}T00:00:00Z`) / DAY;
}

function isoOf(day: number): string {
  return new Date(day * DAY).toISOString().slice(0, 10);
}

/**
 * Thanh trượt ngày hai đầu và các nút animation (`specs/SPEC-viewer-animation.md`), như thanh trượt ngày và
 * "Play/Reset" ở thanh bên của Auspice. Bước một ngày; kéo thanh trượt thì dừng animation. Đầu nào trùng đầu của cây
 * thì bỏ giới hạn ở đầu đó.
 */
export function DateSlider({ extent }: { extent: [number, number] }) {
  const t = useT();
  const id = useId();
  // Cả store trừ các trường đổi theo chuột: rê bản đồ không vẽ lại phần này (C10).
  const ui = useUi(useShallow(sidebarSlice));
  const { dateFrom, dateTo } = ui.filters;
  const { playing, loop, cumulative, duration } = ui.animation;
  const lang = useUi((state) => state.lang);

  const first = dayOf(isoDate(extent[0]));
  const last = dayOf(isoDate(extent[1]));
  const from = dateFrom ? Math.min(last, Math.max(first, dayOf(dateFrom))) : first;
  const to = dateTo ? Math.min(last, Math.max(first, dayOf(dateTo))) : last;

  const slide = (end: "from" | "to", day: number) => {
    if (playing) ui.pauseAnimation();
    const low = end === "from" ? Math.min(day, to) : from;
    const high = end === "to" ? Math.max(day, from) : to;
    ui.setDateRange(low <= first ? null : isoOf(low), high >= last ? null : isoOf(high));
  };
  const speed = (Object.keys(SPEEDS) as AnimationSpeed[]).find((one) => SPEEDS[one] === duration) ?? "medium";
  const share = (day: number) => `${((day - first) / Math.max(1, last - first)) * 100}%`;

  return (
    <div className="date-slider">
      <p className="date-slider__dates" aria-hidden="true">
        {/* Ngày hiện như ô ngày (P73, C5): dd/mm/yyyy ở giao diện tiếng Việt. */}
        <span>{dayInputText(lang, isoOf(from))}</span>
        <span>{dayInputText(lang, isoOf(to))}</span>
      </p>
      <div className="date-slider__track" style={{ "--from": share(from), "--to": share(to) } as CSSProperties}>
        <input
          type="range"
          aria-label={t("sliderFrom")}
          aria-valuetext={isoOf(from)}
          min={first}
          max={last}
          step={1}
          value={from}
          onChange={(event) => slide("from", Number(event.target.value))}
        />
        <input
          type="range"
          aria-label={t("sliderTo")}
          aria-valuetext={isoOf(to)}
          min={first}
          max={last}
          step={1}
          value={to}
          onChange={(event) => slide("to", Number(event.target.value))}
        />
      </div>
      <div className="date-slider__buttons">
        <button
          type="button"
          className={playing ? "is-active" : undefined}
          onClick={() => (playing ? ui.pauseAnimation() : ui.playAnimation())}
        >
          {playing ? t("animationPause") : t("animationPlay")}
        </button>
        <button type="button" onClick={() => ui.resetAnimation()}>
          {t("animationReset")}
        </button>
      </div>
      {/* Như Auspice: đổi tốc độ khi đang chạy không có tác dụng, nên khoá lại. */}
      <Choice<AnimationSpeed>
        legend={t("animationSpeed")}
        value={speed}
        options={[
          ["slow", t("animationSlow")],
          ["medium", t("animationMedium")],
          ["fast", t("animationFast")],
        ]}
        onChange={(next) => ui.setAnimation({ duration: SPEEDS[next] })}
        disabled={playing}
      />
      <label className="check" htmlFor={`${id}-loop`}>
        <input
          id={`${id}-loop`}
          type="checkbox"
          checked={loop}
          onChange={(event) => ui.setAnimation({ loop: event.target.checked })}
        />
        {t("animationLoop")}
      </label>
      <label className="check" htmlFor={`${id}-cumulative`}>
        <input
          id={`${id}-cumulative`}
          type="checkbox"
          checked={cumulative}
          onChange={(event) => ui.setAnimation({ cumulative: event.target.checked })}
        />
        {t("animationCumulative")}
      </label>
    </div>
  );
}
