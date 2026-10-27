import { useEffect, useState } from "react";

import { byPathogen, listDatasets, type DatasetInfo } from "../api";
import { formatNumber } from "../i18n";
import { useT, useUi } from "../state/store";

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
        byPathogen(state.datasets).map((group) => {
          const name = group[0].pathogenName[lang];
          return (
            <section key={group[0].pathogen} className="catalogue__group" aria-label={name}>
              <h2>{name}</h2>
              <table className="catalogue__list">
                <thead>
                  <tr>
                    <th scope="col">{t("dataset")}</th>
                    <th scope="col">{t("catalogueSamples")}</th>
                    <th scope="col">{t("catalogueBuilt")}</th>
                  </tr>
                </thead>
                <tbody>
                  {group.map((dataset) => {
                    const build = dataset.currentBuild;
                    return (
                      // Cả dòng bấm được: link ở ô đầu phủ lên cả dòng (CSS), vẫn là một link cho bàn phím.
                      <tr key={dataset.slug} className={build ? undefined : "is-empty"}>
                        <th scope="row">
                          {build ? <a href={`#/d/${dataset.slug}`}>{dataset.title}</a> : dataset.title}
                        </th>
                        <td>{build ? formatNumber(lang, build.sampleCount ?? 0) : t("notBuiltYet")}</td>
                        <td>{build?.publishedAt ? day.format(new Date(build.publishedAt)) : ""}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          );
        })}
    </main>
  );
}
