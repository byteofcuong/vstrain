import { useEffect, useId, useState } from "react";

import { listDatasets, type DatasetInfo } from "../api";
import { catalogue, geneLabel, serotypeLabel } from "../catalogue";
import type { DatasetMeta, Link, Manifest } from "../data/load";
import { formatNumber } from "../i18n";
import { datasetPath, navigate } from "../route";
import { useT, useUi } from "../state/store";
import { isoDate } from "../tree/dates";
import type { Tree } from "../tree/parse";
import type { SamplingSummary } from "../tree/sampling";
import { Choice } from "./Choice";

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

/**
 * Chọn cây khác ngay trong viewer (`specs/SPEC-duong-dan.md`, D9): một ô chọn theo mầm bệnh và serotype, cạnh đó các
 * nút gen khi nhóm có hơn một gen, như trang danh sách. Giữ cách tô màu nếu cây mới có cột đó (URL tự kiểm).
 */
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

  const current = datasets?.find((one) => one.slug === slug);
  if (!datasets || datasets.length < 2 || !current) return null;
  const open = (target: DatasetInfo) =>
    navigate(`${datasetPath(target)}${colorKey ? `?c=${encodeURIComponent(colorKey)}` : ""}`);
  const groupOf = (one: DatasetInfo) => `${one.pathogen}/${one.serotype}`;
  const sameGroup = (key: string) => datasets.filter((one) => groupOf(one) === key);
  const genes = sameGroup(groupOf(current));

  return (
    <div className="dataset-picker">
      <label htmlFor={id}>{t("dataset")}</label>
      <select
        id={id}
        value={groupOf(current)}
        onChange={(event) => {
          // Đổi serotype thì giữ gen đang xem nếu serotype mới có cây cho gen đó.
          const group = sameGroup(event.target.value);
          const target =
            group.find((one) => one.gene === current.gene && one.currentBuild) ??
            group.find((one) => one.currentBuild) ??
            group[0];
          if (target) open(target);
        }}
      >
        {catalogue(datasets).map((block) => (
          <optgroup key={block.pathogen} label={block.name[lang]}>
            {(block.grid ? block.grid.rows : [block.datasets[0].serotype]).map((serotype) => {
              const group = block.datasets.filter((one) => one.serotype === serotype);
              const key = `${block.pathogen}/${serotype}`;
              const built = group.some((one) => one.currentBuild);
              return (
                <option key={key} value={key} disabled={!built && key !== groupOf(current)}>
                  {block.grid ? serotypeLabel(serotype, t) : group[0].title}
                  {built ? "" : ` (${t("notBuilt")})`}
                </option>
              );
            })}
          </optgroup>
        ))}
      </select>
      {genes.length > 1 && (
        <Choice<string>
          compact
          legend={t("catalogueGeneLegend")}
          value={current.gene}
          options={genes.map((one): [string, string] => [one.gene, geneLabel(one.gene, t)])}
          onChange={(gene) => {
            const target = genes.find((one) => one.gene === gene);
            if (target) open(target);
          }}
        />
      )}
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
