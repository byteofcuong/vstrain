import { useEffect, useState } from "react";

import { listDatasets, type DatasetInfo } from "../api";
import { catalogue, newestPublished, treeAddress } from "../catalogue";
import { formatNumber } from "../i18n";
import { datasetPath } from "../route";
import { useT, useUi } from "../state/store";
import { Link } from "./Link";

type State = { state: "loading" } | { state: "ready"; datasets: DatasetInfo[] } | { state: "failed"; message: string };

/** Ký hiệu của một nhóm: một cây nhỏ, tô theo màu của mầm bệnh. Vẽ thẳng trong trang, không tải file ngoài. */
function Mark() {
  return (
    <svg className="catalogue__mark" viewBox="0 0 20 22" aria-hidden="true" focusable="false">
      <path
        d="M1 11h4M5 5v12M5 5h5M5 17h9M10 2v6M10 2h4M10 8h4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <circle cx="15" cy="2" r="1.9" />
      <circle cx="15" cy="8" r="1.9" />
      <circle cx="15" cy="17" r="1.9" />
    </svg>
  );
}

/** Số cây của một nhóm, như ô đếm ở đầu mỗi nhóm của trang `/pathogens` trên nextstrain.org. */
function Tally({ count, label }: { count: number; label: string }) {
  return (
    <span className="catalogue__count" title={label}>
      <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
        <path d="M2 4h12M2 8h12M2 12h12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
      {count}
    </span>
  );
}

export function DatasetList() {
  const t = useT();
  const lang = useUi((state) => state.lang);
  const [state, setState] = useState<State>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState({ state: "loading" });
    listDatasets(controller.signal)
      .then((datasets) => setState({ state: "ready", datasets }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setState({ state: "failed", message: error instanceof Error ? error.message : String(error) });
        }
      });
    return () => controller.abort();
  }, [attempt]);

  const day = new Intl.DateTimeFormat(lang === "vi" ? "vi-VN" : "en-GB", { dateStyle: "medium" });
  const datasets = state.state === "ready" ? state.datasets : [];
  const blocks = catalogue(datasets);
  // Một dòng của danh sách: đường dẫn của cây rồi số mẫu, như một resource của nextstrain.org. Tên đầy đủ của cây là
  // tên của link (cho trình đọc màn hình) và là chữ hiện khi rê chuột.
  const row = (dataset: DatasetInfo) => {
    const parts = treeAddress(dataset);
    const name = (
      <span className="catalogue__path">
        {parts.slice(0, -1).map((part) => (
          <span key={part}>{part} / </span>
        ))}
        <b>{parts[parts.length - 1]}</b>
      </span>
    );
    const build = dataset.currentBuild;
    if (!build) {
      return (
        <span className="catalogue__item catalogue__item--empty" title={dataset.title}>
          {name}
          <span className="catalogue__n">{t("notBuiltYet")}</span>
        </span>
      );
    }
    return (
      <Link to={datasetPath(dataset)} className="catalogue__item" aria-label={dataset.title} title={dataset.title}>
        {name}
        <span className="catalogue__n">{formatNumber(lang, build.sampleCount ?? 0)}</span>
      </Link>
    );
  };

  return (
    <main className="catalogue">
      <header>
        <h1>{t("datasets")}</h1>
        {state.state === "ready" && datasets.length > 0 && (
          <p className="catalogue__stats">
            <b>{formatNumber(lang, blocks.length)}</b> {t("cataloguePathogens")}
            {" · "}
            <b>{formatNumber(lang, datasets.length)}</b> {t("catalogueTreesUnit")}
          </p>
        )}
      </header>

      {state.state === "loading" && <p className="hint">{t("loading")}</p>}
      {state.state === "failed" && (
        <div className="message">
          <p>
            {t("loadFailed")}: {state.message}
          </p>
          <button type="button" onClick={() => setAttempt((count) => count + 1)}>
            {t("retry")}
          </button>
        </div>
      )}
      {state.state === "ready" && datasets.length === 0 && <p className="hint">{t("noDatasets")}</p>}
      {blocks.map((block) => {
        const name = block.name[lang];
        const when = newestPublished(block.datasets);
        return (
          <section key={block.pathogen} className="catalogue__group" data-pathogen={block.pathogen} aria-label={name}>
            <div className="catalogue__head">
              <Mark />
              <h2>{name}</h2>
              {when && (
                <span className="catalogue__when">{t("catalogueUpdated", { date: day.format(new Date(when)) })}</span>
              )}
              <Tally count={block.count} label={t("catalogueTrees", { count: block.count })} />
            </div>
            {/* Mô tả mầm bệnh (Phase 78, #14): một câu nói mầm bệnh là gì trước khi mời bấm vào một cây. */}
            <p className="catalogue__about">{block.description[lang]}</p>
            <ul className="catalogue__list">
              {block.datasets.map((dataset) => (
                <li key={dataset.slug}>{row(dataset)}</li>
              ))}
            </ul>
            {block.globalTreeUrl && (
              <p className="catalogue__links">
                <a href={block.globalTreeUrl} target="_blank" rel="noreferrer">
                  {t("catalogueGlobalTree")}
                </a>
              </p>
            )}
          </section>
        );
      })}
    </main>
  );
}
