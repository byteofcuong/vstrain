import { useCallback, useEffect, useState } from "react";

import {
  ApiError,
  CHECK_OUTCOMES,
  getScheduleHold,
  holdSchedule,
  listDatasets,
  releaseSchedule,
  requestBuild,
  setBuildInterval,
  type DatasetInfo,
  type ScheduleOverview,
} from "../../api";
import { adminErrorMessage, intervalLabel, intervalOptions, when } from "../../admin/format";
import type { MessageKey } from "../../i18n";
import { useT, useUi } from "../../state/store";
import { Link } from "../Link";

type Loaded = { state: "loading" } | { state: "ready"; items: DatasetInfo[] } | { state: "error" };
type Notice = { tone: "good" | "bad"; key: MessageKey; values?: Record<string, string | number>; jobs?: boolean };

const OFF = "off";
const HOLD_MINUTES = [30, 60, 120];

/** Tên của kết quả một lượt xét lịch; giá trị lạ (backend mới hơn) hiện nguyên văn. */
function outcomeKey(outcome: string): MessageKey | null {
  return (CHECK_OUTCOMES as readonly string[]).includes(outcome) ? (`check_${outcome}` as MessageKey) : null;
}

export function DatasetsPanel() {
  const t = useT();
  const lang = useUi((state) => state.lang);
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  const [notice, setNotice] = useState<Notice | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [hold, setHold] = useState<ScheduleOverview | null>(null);
  const [holdMinutes, setHoldMinutes] = useState(60);
  const [holdReason, setHoldReason] = useState("");
  const [holding, setHolding] = useState(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const [items, held] = await Promise.all([listDatasets(signal), getScheduleHold(signal)]);
      setLoaded({ state: "ready", items });
      setHold(held);
    } catch (error) {
      if (signal?.aborted) return;
      console.error(error);
      setLoaded({ state: "error" });
    }
  }, []);
  const clock = (iso: string) =>
    new Intl.DateTimeFormat(lang, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
  const heldUntil = hold?.heldUntil ? clock(hold.heldUntil) : null;
  const checks = new Map((hold?.checks ?? []).map((check) => [check.dataset, check]));

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  /** Chạy một việc trên một dataset; trong lúc đó các nút của dòng ấy bị khoá để không bấm hai lần. */
  const act = async (dataset: DatasetInfo, action: () => Promise<Notice>) => {
    setNotice(null);
    setWorking(dataset.slug);
    try {
      setNotice(await action());
      await load();
    } catch (error) {
      console.error(error);
      setNotice({ tone: "bad", key: error instanceof ApiError ? adminErrorMessage(error.code) : "actionFailed" });
    } finally {
      setWorking(null);
    }
  };

  /** Tạm dừng hay gỡ tạm dừng lịch (Phase 56); trong lúc đó nút bị khoá để không bấm hai lần. */
  const changeHold = async (release: boolean) => {
    setNotice(null);
    if (!release && !holdReason.trim()) {
      setNotice({ tone: "bad", key: "holdNeedsReason" });
      return;
    }
    setHolding(true);
    try {
      const result = release ? await releaseSchedule() : await holdSchedule(holdMinutes, holdReason.trim());
      setNotice(
        release || !result.heldUntil
          ? { tone: "good", key: "scheduleReleased" }
          : { tone: "good", key: "holdSaved", values: { time: clock(result.heldUntil) } },
      );
      if (!release) setHoldReason("");
      await load();
    } catch (error) {
      console.error(error);
      setNotice({ tone: "bad", key: error instanceof ApiError ? adminErrorMessage(error.code) : "actionFailed" });
    } finally {
      setHolding(false);
    }
  };

  const changeSchedule = (dataset: DatasetInfo, value: string) =>
    act(dataset, async () => {
      await setBuildInterval(dataset.slug, value === OFF ? null : Number(value));
      return { tone: "good", key: "scheduleSaved", values: { title: dataset.title } };
    });

  const buildNow = (dataset: DatasetInfo) =>
    act(dataset, async () => {
      const id = await requestBuild(dataset.slug);
      return { tone: "good", key: "buildQueued", values: { id: String(id), title: dataset.title }, jobs: true };
    });

  return (
    <>
      <h1>{t("adminDatasets")}</h1>
      <p>{t("datasetsAdminIntro")}</p>
      {heldUntil && (
        <p className="notice" role="note">
          {t("scheduleHeld", { time: heldUntil, reason: hold?.reason ?? "" })}
        </p>
      )}
      {hold && (
        <form
          className="hold"
          onSubmit={(event) => {
            event.preventDefault();
            void changeHold(false);
          }}
        >
          <label>
            {t("holdMinutes")}
            <select
              value={holdMinutes}
              disabled={holding}
              onChange={(event) => setHoldMinutes(Number(event.target.value))}
            >
              {HOLD_MINUTES.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {t("holdMinutesValue", { count: minutes })}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("holdReason")}
            <input
              type="text"
              value={holdReason}
              maxLength={200}
              disabled={holding}
              onChange={(event) => setHoldReason(event.target.value)}
            />
          </label>
          <button type="submit" disabled={holding}>
            {t("holdSchedule")}
          </button>
          {heldUntil && (
            <button type="button" disabled={holding} onClick={() => void changeHold(true)}>
              {t("releaseSchedule")}
            </button>
          )}
        </form>
      )}
      {notice && (
        <p className={notice.tone === "good" ? "notice notice--good" : "notice"} role="status">
          {t(notice.key, notice.values)} {notice.jobs && <Link to="/admin/jobs">{t("seeJobs")}</Link>}
        </p>
      )}

      {loaded.state === "loading" && <p className="hint">{t("loading")}</p>}
      {loaded.state === "error" && (
        <div className="notice" role="alert">
          <p>{t("loadFailed")}</p>
          <button type="button" onClick={() => void load()}>
            {t("retry")}
          </button>
        </div>
      )}
      {loaded.state === "ready" && (
        <table className="records">
          <thead>
            <tr>
              <th scope="col">{t("datasetColumn")}</th>
              <th scope="col">{t("currentTree")}</th>
              <th scope="col">{t("schedule")}</th>
              <td />
            </tr>
          </thead>
          <tbody>
            {loaded.items.map((dataset) => {
              const build = dataset.currentBuild;
              return (
                <tr key={dataset.slug} data-dataset={dataset.slug}>
                  <th scope="row">
                    {dataset.title}
                    <small>{dataset.slug}</small>
                  </th>
                  <td>
                    {build?.publishedAt
                      ? t("currentTreeValue", {
                          count: build.sampleCount ?? 0,
                          date: when(build.publishedAt, lang),
                        })
                      : t("notBuiltYet")}
                  </td>
                  <td>
                    <select
                      aria-label={t("scheduleFor", { title: dataset.title })}
                      value={dataset.buildIntervalHours === null ? OFF : String(dataset.buildIntervalHours)}
                      disabled={working === dataset.slug}
                      onChange={(event) => void changeSchedule(dataset, event.target.value)}
                    >
                      <option value={OFF}>{t("scheduleOff")}</option>
                      {intervalOptions(dataset.buildIntervalHours).map((hours) => {
                        const label = intervalLabel(hours);
                        return (
                          <option key={hours} value={hours}>
                            {t(label.key, label.values)}
                          </option>
                        );
                      })}
                    </select>
                    <small className="check" data-check={checks.get(dataset.slug)?.outcome ?? "none"}>
                      {(() => {
                        const check = checks.get(dataset.slug);
                        if (!check) return t("scheduleNotChecked");
                        const key = outcomeKey(check.outcome);
                        return t("scheduleCheckValue", {
                          outcome: key ? t(key) : check.outcome,
                          time: when(check.checkedAt, lang),
                        });
                      })()}
                    </small>
                  </td>
                  <td className="records__actions">
                    <button
                      type="button"
                      aria-label={`${t("buildNow")}: ${dataset.title}`}
                      disabled={working === dataset.slug}
                      onClick={() => void buildNow(dataset)}
                    >
                      {t("buildNow")}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </>
  );
}
