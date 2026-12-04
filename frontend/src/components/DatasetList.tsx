import { useEffect, useState } from "react";

import { listDatasets, type DatasetInfo } from "../api";
import { catalogue, geneLabel, serotypeLabel } from "../catalogue";
import { datasetPath } from "../route";
import { useT, useUi } from "../state/store";
import { Link } from "./Link";

type State = { state: "loading" } | { state: "ready"; datasets: DatasetInfo[] } | { state: "failed"; message: string };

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

  return (
    <main className="catalogue">
      <header>
        <h1>{t("datasets")}</h1>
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
      {state.state === "ready" && state.datasets.length === 0 && <p className="hint">{t("noDatasets")}</p>}
      {state.state === "ready" &&
        catalogue(state.datasets).map((block) => {
          const name = block.name[lang];
          // Một ô: số mẫu và ngày dựng, mở cây khi bấm; tên của link là tên đầy đủ của cây, cho trình đọc màn hình.
          const cell = (dataset: DatasetInfo) => {
            const build = dataset.currentBuild;
            if (!build) return <span className="catalogue__empty">{t("notBuiltYet")}</span>;
            // Hai phần không tách, nhưng xuống dòng được giữa chúng: bảng vừa màn hình điện thoại.
            return (
              <Link to={datasetPath(dataset)} aria-label={dataset.title}>
                <span className="catalogue__part">{t("samplesCount", { count: build.sampleCount ?? 0 })}</span>
                {build.publishedAt && (
                  <>
                    {" "}
                    <span className="catalogue__part">· {day.format(new Date(build.publishedAt))}</span>
                  </>
                )}
              </Link>
            );
          };
          return (
            <section key={block.pathogen} className="catalogue__group" aria-label={name}>
              <h2>{name}</h2>
              {/* Mô tả và link cây toàn cầu (Phase 78, #14): thẻ nói mầm bệnh là gì trước khi mời bấm vào một cây. */}
              <p className="catalogue__about">{block.description[lang]}</p>
              <p className="catalogue__count">
                {t("catalogueTrees", { count: block.count })}
                {block.globalTreeUrl && (
                  <>
                    {" · "}
                    <a href={block.globalTreeUrl} target="_blank" rel="noreferrer">
                      {t("catalogueGlobalTree")}
                    </a>
                  </>
                )}
              </p>
              {block.grid ? (
                <table className="catalogue__list catalogue__grid">
                  <thead>
                    <tr>
                      <td />
                      {block.grid.columns.map((gene) => (
                        <th key={gene} scope="col">
                          {geneLabel(gene, t)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.grid.rows.map((serotype, row) => (
                      <tr key={serotype}>
                        <th scope="row">{serotypeLabel(serotype, t)}</th>
                        {block.grid!.cells[row].map((dataset, column) => (
                          <td key={block.grid!.columns[column]}>{dataset ? cell(dataset) : ""}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <ul className="catalogue__list catalogue__single">
                  {block.datasets.map((dataset) => (
                    <li key={dataset.slug}>
                      <span className="catalogue__title">{dataset.title}</span>
                      {cell(dataset)}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
    </main>
  );
}
