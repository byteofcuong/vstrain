import { useEffect, useMemo, useRef, useState } from "react";

import { ApiError, getDataset, getPlacements, listDatasets, type DatasetInfo } from "../api";
import { DatasetSession } from "../data/session";
import { datasetPath, resolveDataset, type DatasetAddress } from "../route";
import { useAuth } from "../state/auth";
import { useT, useUi } from "../state/store";
import { parseViewQuery } from "../state/view";
import { Message, OpenDataset } from "./OpenDataset";
import type { PlacementsState } from "./useProvisionalView";

type Lookup =
  | { state: "loading" }
  | { state: "found"; dataset: DatasetInfo }
  | { state: "missing" }
  | { state: "failed"; message: string };

/** Chờ danh sách tip tạm lâu nhất bấy nhiêu mili giây rồi vẽ cây mà không có chúng. */
const PLACEMENTS_TIMEOUT = 3000;
/** Hỏi lại (bấm "Thử lại", ẩn một mẫu) không giữ cây nào lại, nên được chờ lâu hơn (P67, C3). */
const PLACEMENTS_RETRY_TIMEOUT = 30_000;

/** Dataset mà các đoạn của đường dẫn chỉ tới; không có thì báo như API báo một slug không có. */
async function findDataset(by: DatasetAddress, signal: AbortSignal): Promise<DatasetInfo> {
  if ("slug" in by) return getDataset(by.slug, signal);
  const found = resolveDataset(by.segments, await listDatasets(signal));
  if (!found) throw new ApiError(404, "DATASET_NOT_FOUND", "No such dataset");
  return found;
}

export function DatasetView({ by, tip, query }: { by: DatasetAddress; tip: string | null; query: string }) {
  const t = useT();
  const resetForDataset = useUi((state) => state.resetForDataset);
  const [lookup, setLookup] = useState<Lookup>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [session, setSession] = useState<DatasetSession | null>(null);
  const [placements, setPlacements] = useState<PlacementsState>({ state: "loading" });
  const [placementsAttempt, setPlacementsAttempt] = useState(0);
  const askedFor = useRef<string | null>(null);
  const request = useMemo(() => parseViewQuery(query), [query]);

  useEffect(() => {
    const controller = new AbortController();
    setLookup({ state: "loading" });
    resetForDataset();
    findDataset(by, controller.signal)
      .then((dataset) => {
        if (controller.signal.aborted) return;
        // Link cũ (`#/d/<slug>`) hay đường dẫn ngắn (`/dengue`): thay bằng đường dẫn đầy đủ, giữ trạng thái xem.
        const address = `${datasetPath(dataset)}${tip ? `/t/${tip}` : ""}${query ? `?${query}` : ""}`;
        if (window.location.pathname + window.location.search + window.location.hash !== address) {
          window.history.replaceState(window.history.state, "", address);
        }
        setLookup({ state: "found", dataset });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 404) setLookup({ state: "missing" });
        else setLookup({ state: "failed", message: error instanceof Error ? error.message : String(error) });
      });
    return () => controller.abort();
  }, [by, tip, query, attempt, resetForDataset]);

  const slug = lookup.state === "found" ? lookup.dataset.slug : "";

  const manifestUrl = lookup.state === "found" ? (lookup.dataset.currentBuild?.manifestUrl ?? null) : null;

  // Mỗi bản publish một phiên (một worker); đóng phiên cũ khi rời trang hoặc khi có bản publish khác.
  useEffect(() => {
    if (!manifestUrl) {
      setSession(null);
      return;
    }
    const opened = new DatasetSession(manifestUrl);
    setSession(opened);
    return () => opened.dispose();
  }, [manifestUrl]);

  // Người đã đăng nhập thấy thêm mẫu chưa công bố của mình (admin: của mọi người). Đăng nhập hay đăng xuất thì hỏi
  // lại, nên mẫu chưa công bố không còn trên trang sau khi đăng xuất.
  const mine = Boolean(useAuth((state) => state.user));

  // Các tip tạm được hỏi song song với việc tải cây. Hỏi không được, hoặc quá lâu, thì cây vẫn được vẽ.
  useEffect(() => {
    if (!manifestUrl) return;
    const controller = new AbortController();
    let current = true;
    // Chỉ lần hỏi đầu của một bản publish mới giữ cây lại chờ. Hỏi lại (sau khi ẩn một mẫu, hay bấm thử lại) thì cây
    // đang xem vẫn đứng yên cho tới khi có câu trả lời mới.
    const first = askedFor.current !== manifestUrl;
    const timer = window.setTimeout(() => controller.abort(), first ? PLACEMENTS_TIMEOUT : PLACEMENTS_RETRY_TIMEOUT);
    if (first) setPlacements({ state: "loading" });
    askedFor.current = manifestUrl;
    getPlacements(slug, mine, controller.signal)
      .catch((error: unknown) => {
        // Phiên đã hết hạn: cây vẫn có các tip tạm công khai, như với khách, và trang hỏi lại server xem ai đang dùng.
        if (!(mine && error instanceof ApiError && error.status === 401)) throw error;
        void useAuth.getState().refresh();
        return getPlacements(slug, false, controller.signal);
      })
      .then((found) => current && setPlacements({ state: "ready", ...found }))
      .catch((error: unknown) => {
        if (!current) return;
        console.error(error);
        setPlacements({ state: "error" });
      })
      .finally(() => window.clearTimeout(timer));
    return () => {
      current = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [slug, manifestUrl, placementsAttempt, mine]);

  if (lookup.state === "loading") return <Message>{t("loading")}</Message>;
  if (lookup.state === "missing") return <Message>{t("datasetNotFound")}</Message>;
  if (lookup.state === "failed") {
    return (
      <Message onRetry={() => setAttempt((count) => count + 1)}>
        {t("loadFailed")}: {lookup.message}
      </Message>
    );
  }
  if (!manifestUrl) return <Message>{t("datasetNotBuilt")}</Message>;
  if (!session) return <Message>{t("loadingTree")}</Message>;
  return (
    <OpenDataset
      session={session}
      placements={placements}
      onReloadPlacements={() => setPlacementsAttempt((count) => count + 1)}
      wantedTip={tip}
      slug={slug}
      path={datasetPath(lookup.dataset)}
      request={request}
      fromLink={query !== ""}
      manifestUrl={manifestUrl}
      selection={lookup.dataset}
    />
  );
}
