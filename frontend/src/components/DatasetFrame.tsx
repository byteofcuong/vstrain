import { useEffect, useId, useState } from "react";

import { byPathogen, listDatasets, type DatasetInfo } from "../api";
import type { DatasetMeta, Link, Manifest } from "../data/load";
import { formatNumber } from "../i18n";
import { useT, useUi } from "../state/store";
import { isoDate } from "../tree/dates";
import type { Tree } from "../tree/parse";
import type { SamplingSummary } from "../tree/sampling";

/**
 * Khung trang của một dataset (`specs/SPEC-viewer-chia-se.md`, V3.5, V3.6): chọn dataset, byline, tóm tắt, ghi công,
 * banner cảnh báo. Như byline và footer của Auspice.
 */

function Linked({ link }: { link: Link }) {
  return link.url ? (
    <a href={link.url} target="_blank" rel="noreferrer">
      {link.name}
    </a>
  ) : (
    <>{link.name}</>
  );
}

/** Chọn dataset khác ngay trong viewer; giữ cách tô màu nếu dataset mới có cột đó (URL tự kiểm). */
export function DatasetPicker({ slug }: { slug: string }) {
  const t = useT();
  const id = useId();
  const colorKey = useUi((state) => state.colorKey);
  const lang = useUi((state) => state.lang);
  const [datasets, setDatasets] = useState<DatasetInfo[] | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    listDatasets(controller.signal).then(setDatasets, () => setDatasets(null));
    return () => controller.abort();
  }, []);

  if (!datasets || datasets.length < 2) return null;
  return (
    <div className="dataset-picker">
      <label htmlFor={id}>{t("dataset")}</label>
      <select
        id={id}
        value={slug}
        onChange={(event) => {
          const query = colorKey ? `?c=${encodeURIComponent(colorKey)}` : "";
          window.location.hash = `#/d/${event.target.value}${query}`;
        }}
      >
        {byPathogen(datasets).map((group) => (
          <optgroup key={group[0].pathogen} label={group[0].pathogenName[lang]}>
            {group.map((dataset) => (
              <option key={dataset.slug} value={dataset.slug} disabled={!dataset.currentBuild && dataset.slug !== slug}>
                {dataset.title}
                {dataset.currentBuild ? "" : ` (${t("notBuilt")})`}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </div>
  );
}

/**
 * Byline và tóm tắt: workflow, thời điểm dựng, nguồn dữ liệu; số mẫu, số mẫu Việt Nam, khoảng ngày lấy mẫu; cây cố ý
 * dồn mẫu vào Việt Nam bao nhiêu (Phase 35).
 */
export function Byline({
  manifest,
  meta,
  tree,
  homeCount,
  sampling,
}: {
  manifest: Manifest;
  meta: DatasetMeta | null;
  tree: Tree;
  homeCount: number | null;
  sampling: SamplingSummary | null;
}) {
  const t = useT();
  const lang = useUi((state) => state.lang);
  let first = Infinity;
  let last = -Infinity;
  for (const node of tree.tipNode) {
    const date = tree.numDate[node];
    if (date < first) first = date;
    if (date > last) last = date;
  }
  const built = new Intl.DateTimeFormat(lang === "vi" ? "vi-VN" : "en-GB", { dateStyle: "medium" }).format(
    new Date(manifest.build.createdAt),
  );

  return (
    <div className="byline">
      <p>
        {meta?.workflowRepository && (
          <>
            {t("bylineWorkflow")}{" "}
            <a href={`https://github.com/${meta.workflowRepository}`} target="_blank" rel="noreferrer">
              {meta.workflowRepository}
            </a>
            {meta.workflowCommit && <code> @{meta.workflowCommit.slice(0, 7)}</code>}
          </>
        )}
        {meta && meta.maintainers.length > 0 && (
          <>
            {" "}
            (
            {meta.maintainers.map((one, index) => (
              <span key={one.name}>
                {index > 0 && ", "}
                <Linked link={one} />
              </span>
            ))}
            )
          </>
        )}
        {" · "}
        {t("bylineBuilt", { date: built })}
        {meta && meta.dataProvenance.length > 0 && (
          <>
            {" · "}
            {t("bylineData")}{" "}
            {meta.dataProvenance.map((one, index) => (
              <span key={one.name}>
                {index > 0 && ", "}
                <Linked link={one} />
              </span>
            ))}
          </>
        )}
      </p>
      <p className="byline__summary">
        {t("summaryTips", { count: formatNumber(lang, tree.tipCount) })}
        {homeCount !== null && ` · ${t("summaryHome", { count: formatNumber(lang, homeCount) })}`}
        {Number.isFinite(first) && ` · ${t("summaryDates", { from: isoDate(first), to: isoDate(last) })}`}
      </p>
      {sampling && (
        <p className="byline__sampling" data-testid="sampling-note">
          {t("samplingNote", {
            share: sampling.share,
            context: formatNumber(lang, sampling.context),
            homeCap: formatNumber(lang, sampling.homeCap),
            cap: formatNumber(lang, sampling.cap),
          })}
        </p>
      )}
    </div>
  );
}

/**
 * Một dòng tóm tắt luôn hiện dưới tên dataset: số mẫu trên cây, số và tỉ lệ mẫu Việt Nam, khoảng năm lấy mẫu. Ngày
 * đầy đủ, nguồn và ghi chú chọn mẫu nằm trong hộp ⓘ (`Byline`).
 */
export function Summary({ tree, homeCount }: { tree: Tree; homeCount: number | null }) {
  const t = useT();
  let first = Infinity;
  let last = -Infinity;
  for (const node of tree.tipNode) {
    const date = tree.numDate[node];
    if (date < first) first = date;
    if (date > last) last = date;
  }
  const parts = [t("summaryTipsShort", { count: tree.tipCount })];
  if (homeCount !== null && tree.tipCount > 0) {
    parts.push(
      t("summaryHomeShort", { count: homeCount, share: String(Math.round((100 * homeCount) / tree.tipCount)) }),
    );
  }
  if (Number.isFinite(first)) {
    parts.push(t("summaryYears", { from: isoDate(first).slice(0, 4), to: isoDate(last).slice(0, 4) }));
  }
  return <p className="sidebar__facts">{parts.join(" · ")}</p>;
}

/** Lời cảm ơn người tạo dữ liệu (như footer của Auspice), số nhóm tác giả, và chỗ tải bảng ghi công. */
export function Credits({ authors }: { authors: readonly (string | null)[] | null }) {
  const t = useT();
  const lang = useUi((state) => state.lang);
  const groups = authors ? new Set(authors.filter((one) => one !== null)).size : null;
  return (
    <div className="credits">
      <p>{t("creditsThanks")}</p>
      {groups !== null && <p>{t("creditsGroups", { count: formatNumber(lang, groups) })}</p>}
    </div>
  );
}

/** Cảnh báo của workflow (`meta.warning`), như banner của Auspice. */
export function WarningBanner({ meta }: { meta: DatasetMeta | null }) {
  if (!meta?.warning) return null;
  return (
    <p className="warning-banner" role="alert">
      {meta.warning}
    </p>
  );
}
