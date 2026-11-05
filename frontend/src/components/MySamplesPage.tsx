import { useCallback, useEffect, useRef, useState } from "react";

import { listDatasets, listSubmissions, publishSample, setSampleHidden, type Submission } from "../api";
import { unitName, useProvinces } from "../data/provinces";
import { datasetPath } from "../route";
import { useAuth } from "../state/auth";
import { useT, useUi } from "../state/store";
import { useSubmissions } from "../state/submissions";
import { canCorrect, canPublish, droppedReasonKey, kindLabel, rejectionMessage } from "../submit/form";
import { checkingIsSlow, nextRefresh } from "../submit/progress";
import { Choice } from "./Choice";
import { Link } from "./Link";

type Scope = "mine" | "all";
type Loaded = { state: "loading" } | { state: "ready"; items: Submission[] } | { state: "error" };

function when(iso: string, lang: "vi" | "en"): string {
  return new Intl.DateTimeFormat(lang === "vi" ? "vi-VN" : "en-GB", { dateStyle: "short", timeStyle: "short" }).format(
    new Date(iso),
  );
}

export function MySamplesPage() {
  const t = useT();
  const lang = useUi((state) => state.lang);
  const user = useAuth((state) => state.user);
  // Lời báo "đã nhận mẫu" chỉ dành cho lần mở trang ngay sau khi nộp: đọc một lần rồi xoá khỏi store.
  const [justSubmitted] = useState(() => useSubmissions.getState().justSubmitted);
  const [justCorrected] = useState(() => useSubmissions.getState().justCorrected);
  const provinces = useProvinces();
  // Đường dẫn của từng cây (theo slug), cho lối tắt "Xem trên cây". Chưa tải xong hay tải không được thì lối tắt dùng
  // link cũ `#/d/<slug>`, trang cây tự đổi nó sang đường dẫn đầy đủ.
  const [paths, setPaths] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    const controller = new AbortController();
    listDatasets(controller.signal).then(
      (datasets) => setPaths(new Map(datasets.map((one) => [one.slug, datasetPath(one)]))),
      () => undefined,
    );
    return () => controller.abort();
  }, []);
  const [scope, setScope] = useState<Scope>("mine");
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  const [actionFailed, setActionFailed] = useState(false);
  // Mẫu đang được công bố: mọi nút "Công bố" bị khoá cho tới khi xong.
  const [publishing, setPublishing] = useState<string | null>(null);
  // Trong lúc còn mẫu đang được kiểm tra, danh sách tự tải lại: nhanh lúc đầu, chậm dần, rồi thôi và nói ra
  // (`submit/progress.ts`, Phase 56).
  const refreshes = useRef(0);
  const watchedSince = useRef(Date.now());
  const [refreshStopped, setRefreshStopped] = useState(false);
  const loggedIn = Boolean(user);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const page = await listSubmissions(scope, signal);
        setLoaded({ state: "ready", items: page.items });
      } catch (error) {
        if (signal?.aborted) return;
        console.error(error);
        setLoaded({ state: "error" });
      }
    },
    [scope],
  );

  useEffect(() => {
    if (!loggedIn) return;
    const controller = new AbortController();
    refreshes.current = 0;
    watchedSince.current = Date.now();
    setRefreshStopped(false);
    setLoaded({ state: "loading" });
    void load(controller.signal);
    return () => controller.abort();
  }, [loggedIn, load]);

  // Việc kiểm tra một mẫu mất vài giây: tự tải lại cho tới khi không còn mẫu nào đang được kiểm tra.
  const checking = loaded.state === "ready" && loaded.items.some((item) => item.stage === "processing");
  useEffect(() => {
    if (!checking) return;
    const delay = nextRefresh(refreshes.current, Date.now() - watchedSince.current);
    if (delay === null) {
      setRefreshStopped(true);
      return;
    }
    const timer = window.setTimeout(() => {
      refreshes.current += 1;
      void load();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [checking, loaded, load]);

  /** Tải lại ngay và bắt đầu tự tải lại từ đầu, sau khi trang đã thôi tự cập nhật. */
  const refreshNow = () => {
    refreshes.current = 0;
    watchedSince.current = Date.now();
    setRefreshStopped(false);
    void load();
  };

  useEffect(() => {
    useSubmissions.getState().setJustSubmitted(null);
    useSubmissions.getState().setJustCorrected(null);
  }, []);

  if (user === undefined) return <main className="page" />;
  if (user === null) {
    return (
      <main className="page">
        <h1>{t("mySamples")}</h1>
        <p>
          {t("submitNeedsLogin")} <Link to="/login">{t("logIn")}</Link>
        </p>
      </main>
    );
  }

  const admin = user.role === "admin";
  const everyone = admin && scope === "all";

  const publish = async (item: Submission) => {
    if (publishing !== null || !window.confirm(t("publishConfirm", { name: item.displayName }))) return;
    setActionFailed(false);
    setPublishing(item.internalId);
    try {
      await publishSample(item.internalId);
      await load();
    } catch (error) {
      console.error(error);
      setActionFailed(true);
    } finally {
      setPublishing(null);
    }
  };

  const setHidden = async (item: Submission, hidden: boolean) => {
    setActionFailed(false);
    try {
      await setSampleHidden(item.internalId, hidden);
      await load();
    } catch (error) {
      console.error(error);
      setActionFailed(true);
    }
  };

  return (
    <main className="page page--wide">
      <h1>{t(everyone ? "allSubmissions" : "mySamples")}</h1>
      <p>
        {everyone
          ? t("allSubmissionsIntro")
          : user.labName
            ? t("mySamplesIntro", { lab: user.labName })
            : t("mySamplesNoLab")}{" "}
        <Link to="/submit">{t("submitSample")}</Link>
      </p>
      {admin && (
        <Choice<Scope>
          legend={t("submissionsShown")}
          value={scope}
          options={[
            ["mine", t("onlyMine")],
            ["all", t("allSubmissions")],
          ]}
          onChange={setScope}
        />
      )}
      {justSubmitted !== null && (
        <p className="notice notice--good" role="status">
          {t("submittedNotice", { name: justSubmitted })}
        </p>
      )}
      {justCorrected !== null && (
        <p className="notice notice--good" role="status">
          {t("correctedNotice", { name: justCorrected })}
        </p>
      )}
      {actionFailed && (
        <p className="notice" role="alert">
          {t("actionFailed")}
        </p>
      )}

      {checking && refreshStopped && (
        <div className="notice" role="status">
          <p>{t("refreshStopped")}</p>
          <button type="button" onClick={refreshNow}>
            {t("refreshNow")}
          </button>
        </div>
      )}
      {loaded.state === "loading" && <p className="hint">{t("loading")}</p>}
      {loaded.state === "error" && (
        <div className="notice" role="alert">
          <p>{t("submissionsFailed")}</p>
          <button type="button" onClick={() => void load()}>
            {t("retry")}
          </button>
        </div>
      )}
      {loaded.state === "ready" && loaded.items.length === 0 && <p className="hint">{t("noSubmissions")}</p>}
      {loaded.state === "ready" && loaded.items.length > 0 && (
        <table className="submissions">
          <thead>
            <tr>
              <th scope="col">{t("sampleName")}</th>
              <th scope="col">{t("collectionDate")}</th>
              <th scope="col">{t("adminUnit")}</th>
              <th scope="col">{t("serotype")}</th>
              <th scope="col">{t("stageLabel")}</th>
              <th scope="col">{t("submittedAt")}</th>
              {/* Mẫu thuộc về phòng (Phase 58): người của phòng cần biết ai đã nộp từng mẫu. */}
              <th scope="col">{t("submitter")}</th>
              {everyone && <th scope="col">{t("labColumn")}</th>}
            </tr>
          </thead>
          <tbody>
            {loaded.items.map((item) => (
              <tr key={item.internalId} data-stage={item.stage}>
                <th scope="row">
                  {item.displayName}
                  <small>{item.internalId}</small>
                </th>
                <td>{item.collectionDate}</td>
                <td>{unitName(provinces.units, item.unitCode, lang)}</td>
                <td>
                  {item.lineage?.toUpperCase() ?? ""}
                  {item.kind !== null && (
                    <small className="kind" data-kind={item.kind}>
                      {t(kindLabel(item.kind).key, { gene: kindLabel(item.kind).gene ?? "" })}
                    </small>
                  )}
                </td>
                <td>
                  <span className="stage">{t(`stage_${item.stage}`)}</span>
                  {item.publishedAt === null && <span className="tag tag--private">{t("unpublishedTag")}</span>}
                  {item.stage === "rejected" && <small>{t(rejectionMessage(item.rejectCode))}</small>}
                  {checkingIsSlow(item, Date.now()) && (
                    <small className="checking-slow" role="note">
                      {t("checkingSlow")}
                    </small>
                  )}
                  {[...item.placements, ...item.inDatasets].map((where) => (
                    <span key={where.dataset} className="where">
                      <Link to={`${paths.get(where.dataset) ?? `/#/d/${where.dataset}`}/t/${item.internalId}`}>
                        {t("viewOnTree", { title: where.title })}
                      </Link>
                      {"uncertain" in where && where.uncertain === true && (
                        <small className="uncertain">{t("uncertainTag")}</small>
                      )}
                    </span>
                  ))}
                  {item.stage === "placed" && <small className="placed-note">{t("placedNote")}</small>}
                  {item.targets.length > 0 && (
                    <small className="targets">
                      {t("targetsNote", { titles: item.targets.map((target) => target.title).join(", ") })}
                    </small>
                  )}
                  {item.droppedFrom.map((where) => (
                    <small key={`dropped-${where.dataset}`} className="dropped" data-reason={where.reason}>
                      {t(droppedReasonKey(where.reason), { title: where.title })}
                    </small>
                  ))}
                  {/* Chỉ ở danh sách của chính mình: mẫu của người khác thì admin xem được nhưng không sửa hộ. */}
                  {!everyone && canCorrect(item) && (
                    <Link to={`/mine/${item.internalId}/edit`}>{t("correctSample")}</Link>
                  )}
                  {canPublish(item) && (
                    <button
                      type="button"
                      className="button"
                      disabled={publishing !== null}
                      onClick={() => void publish(item)}
                    >
                      {t("publishSample")}
                    </button>
                  )}
                  {admin && (item.status === "accepted" || item.status === "hidden") && (
                    <button
                      type="button"
                      className="quiet"
                      onClick={() => void setHidden(item, item.status === "accepted")}
                    >
                      {t(item.status === "accepted" ? "hideSample" : "unhideSample")}
                    </button>
                  )}
                </td>
                <td>{when(item.submittedAt, lang)}</td>
                <td>{item.submitterName}</td>
                {everyone && <td>{item.labName}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}
