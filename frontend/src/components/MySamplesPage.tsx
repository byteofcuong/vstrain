import { useCallback, useEffect, useRef, useState } from "react";

import {
  ApiError,
  SUBMISSIONS_PER_PAGE,
  deleteSubmission,
  listDatasets,
  listSubmissions,
  publishSample,
  setSampleHidden,
  submissionsExportUrl,
  type Submission,
} from "../api";
import { unitName, useProvinces } from "../data/provinces";
import { datasetPath } from "../route";
import { useAuth } from "../state/auth";
import type { MessageKey } from "../i18n";
import { useT, useUi } from "../state/store";
import { useSubmissions } from "../state/submissions";
import {
  canCorrect,
  canDelete,
  canPublish,
  deleteRefusal,
  droppedReasonKey,
  hideReasonTooLong,
  kindLabel,
  lastPageOffset,
  offsetOf,
  pagingKey,
  rejectionMessage,
  type Paging,
} from "../submit/form";
import { checkingIsSlow, nextRefresh } from "../submit/progress";
import { Choice } from "./Choice";
import { Link } from "./Link";
import { useDebounced } from "./useDebounced";

type Scope = "mine" | "all";
type Loaded = { state: "loading" } | { state: "ready"; items: Submission[]; total: number } | { state: "error" };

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
  // Ô tìm và trang (Phase 59): tìm sau khi ngừng gõ 300 ms; đổi phạm vi hay chuỗi tìm thì về trang đầu.
  const [query, setQuery] = useState("");
  const [search] = useDebounced(query, 300);
  // Trang gắn với phạm vi và chuỗi tìm của nó: đổi một trong hai thì lần tải đầu đã là trang đầu (review P59 pha 2).
  const pageKey = pagingKey(scope, search);
  const [paging, setPaging] = useState<Paging>({ key: pageKey, offset: 0 });
  const offset = offsetOf(paging, pageKey);
  const setOffset = useCallback((value: number) => setPaging({ key: pageKey, offset: value }), [pageKey]);
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  const [actionFailed, setActionFailed] = useState(false);
  const [refusal, setRefusal] = useState<MessageKey | null>(null);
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
        const page = await listSubmissions(scope, { q: search, offset }, signal);
        if (page.items.length === 0 && page.total > 0 && offset > 0) {
          // Trang đã trống (vừa xoá mẫu cuối của trang cuối): về trang cuối còn mẫu.
          setOffset(lastPageOffset(page.total, SUBMISSIONS_PER_PAGE));
          return;
        }
        setLoaded({ state: "ready", items: page.items, total: page.total });
      } catch (error) {
        if (signal?.aborted) return;
        console.error(error);
        setLoaded({ state: "error" });
      }
    },
    [scope, search, offset, setOffset],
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
    // Ẩn thì hỏi lý do (Phase 59): phòng đã nộp thấy nó. Bấm "Huỷ" thì không ẩn.
    const reason = hidden ? window.prompt(t("hideReasonPrompt", { name: item.displayName }), "") : "";
    if (reason === null) return;
    setActionFailed(false);
    setRefusal(null);
    if (hideReasonTooLong(reason)) {
      setRefusal("hideReasonTooLong");
      return;
    }
    try {
      await setSampleHidden(item.internalId, hidden, reason.trim() || undefined);
      await load();
    } catch (error) {
      console.error(error);
      setActionFailed(true);
    }
  };

  const remove = async (item: Submission) => {
    if (!window.confirm(t("deleteConfirm", { name: item.displayName }))) return;
    setActionFailed(false);
    setRefusal(null);
    try {
      await deleteSubmission(item.internalId);
      await load();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) setRefusal(deleteRefusal(error.code));
      else {
        console.error(error);
        setActionFailed(true);
      }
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
      {refusal !== null && (
        <p className="notice" role="alert">
          {t(refusal)}
        </p>
      )}

      <div className="samples-tools">
        <div className="field">
          <label htmlFor="samples-search">{t("searchSamples")}</label>
          <input
            id="samples-search"
            type="search"
            maxLength={100}
            placeholder={t("searchSamplesHint")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <a className="button" href={submissionsExportUrl(everyone ? "all" : "mine", search)} download>
          {t("downloadSamples")}
        </a>
      </div>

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
      {loaded.state === "ready" && loaded.items.length === 0 && (
        <p className="hint">{t(search.trim() === "" ? "noSubmissions" : "noMatchingSamples")}</p>
      )}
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
                <th scope="row" data-label={t("sampleName")}>
                  {item.displayName}
                  <small>{item.internalId}</small>
                  {item.labCode && <small className="lab-code">{t("labCodeShort", { code: item.labCode })}</small>}
                </th>
                <td data-label={t("collectionDate")}>{item.collectionDate}</td>
                <td data-label={t("adminUnit")}>
                  {unitName(provinces.units, item.unitCode, lang)}
                  {item.district && <small>{item.district}</small>}
                </td>
                <td data-label={t("serotype")}>
                  {item.lineage?.toUpperCase()}
                  {item.kind !== null && (
                    <small className="kind" data-kind={item.kind}>
                      {t(kindLabel(item.kind).key, { gene: kindLabel(item.kind).gene ?? "" })}
                    </small>
                  )}
                </td>
                <td data-label={t("stageLabel")}>
                  <span className="stage">{t(`stage_${item.stage}`)}</span>
                  {item.hiddenReason && (
                    <small className="hidden-reason">{t("hiddenReasonNote", { reason: item.hiddenReason })}</small>
                  )}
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
                  {canDelete(item) && (
                    <button
                      type="button"
                      className="quiet"
                      aria-label={t("deleteSampleNamed", { name: item.displayName })}
                      onClick={() => void remove(item)}
                    >
                      {t("deleteSample")}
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
                <td data-label={t("submittedAt")}>{when(item.submittedAt, lang)}</td>
                <td data-label={t("submitter")}>{item.submitterName}</td>
                {everyone && <td data-label={t("labColumn")}>{item.labName}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {loaded.state === "ready" && loaded.total > SUBMISSIONS_PER_PAGE && (
        <nav className="pager" aria-label={t("pagesOfSamples")}>
          <button
            type="button"
            disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - SUBMISSIONS_PER_PAGE))}
          >
            {t("previousPage")}
          </button>
          <span role="status">
            {t("pageRange", {
              first: String(offset + 1),
              last: String(offset + loaded.items.length),
              total: String(loaded.total),
            })}
          </span>
          <button
            type="button"
            disabled={offset + SUBMISSIONS_PER_PAGE >= loaded.total}
            onClick={() => setOffset(offset + SUBMISSIONS_PER_PAGE)}
          >
            {t("nextPage")}
          </button>
        </nav>
      )}
    </main>
  );
}
