import { signalLine } from "../data/signals";
import { useProvinces } from "../data/provinces";
import { useT, useUi } from "../state/store";
import { InfoTip } from "./InfoTip";
import { Link } from "./Link";
import type { SignalsState } from "./useSignals";

/**
 * Mục "Tín hiệu giám sát" của thanh bên (Phase 75): mới nhất trước, mỗi dòng một câu, bấm thì mở mẫu đó trên cây
 * (`/t/S…`, cùng đường với kết quả tìm). Mẫu không có trên bản hiện hành (đã ra khỏi cây, hay bị cắt) thì dòng đó
 * không bấm được: không dẫn tới một chỗ trống. Không có tín hiệu nào, hay đang tải, hay hỏi không được thì mục này
 * không hiện: tín hiệu là phần thêm, cây vẫn xem được như cũ (lỗi đã vào console).
 */
export function SignalsPanel({ signals, path }: { signals: SignalsState; path: string }) {
  const t = useT();
  const lang = useUi((state) => state.lang);
  const provinces = useProvinces();

  if (signals.state !== "ready" || signals.items.length === 0) return null;
  const lines = signals.items.map((signal) => signalLine(t, lang, provinces.units, signal));

  return (
    <section className="signals">
      <div className="section-head">
        <h2>{t("signals")}</h2>
        <InfoTip topic={t("signals")}>{t("signalsNote")}</InfoTip>
      </div>
      <ul className="signals__list">
        {lines.map((line) => {
          const inside = (
            <>
              <span className="signals__text">{line.text}</span>
              <span className="signals__meta">
                <span className="signals__day">{line.day}</span>
                {line.unpublished && <span className="tag tag--private">{t("unpublishedTag")}</span>}
              </span>
            </>
          );
          return (
            <li key={`${line.internalId}:${line.text}`}>
              {line.inTree ? (
                <Link className="signals__item" to={`${path}/t/${encodeURIComponent(line.internalId)}`}>
                  {inside}
                </Link>
              ) : (
                <span className="signals__item">{inside}</span>
              )}
            </li>
          );
        })}
      </ul>
      {signals.total > signals.items.length && (
        <p className="hint">{t("signalsMore", { count: signals.total - signals.items.length })}</p>
      )}
    </section>
  );
}
