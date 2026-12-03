import { useEffect, useMemo, useState } from "react";

import {
  listDatasets,
  REPORT_WEEK_CHOICES,
  REPORT_WEEKS,
  type AdminUnit,
  type DatasetInfo,
  type WeeklyReport,
} from "../api";
import { unitName, useProvinces } from "../data/provinces";
import { datasetPath, navigate } from "../route";
import { columnTotals, reportTsv, weekLabel } from "../report/table";
import { useAuth } from "../state/auth";
import { useT, useUi } from "../state/store";
import { Link } from "./Link";
import { SignalsPanel } from "./SignalsPanel";
import { useReport } from "./useReport";
import { useSignals } from "./useSignals";

const MIME_TSV = "text/tab-separated-values;charset=utf-8";

/** Số tuần trên địa chỉ; giá trị lạ về mặc định. */
function weeksOf(query: URLSearchParams): number {
  const asked = Number(query.get("weeks"));
  return REPORT_WEEK_CHOICES.includes(asked as (typeof REPORT_WEEK_CHOICES)[number]) ? asked : REPORT_WEEKS;
}

function save(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: MIME_TSV }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Trang báo cáo theo tỉnh và theo tuần ISO (Phase 76, `specs/SPEC-bao-cao-tinh-tuan.md`): số mẫu theo tỉnh × tuần,
 * genotype đang lưu hành, và các tín hiệu giám sát của Phase 75. In được bằng lệnh in của trình duyệt
 * (`@media print` trong `styles.css`) và tải được thành TSV dựng ngay ở trình duyệt.
 *
 * Trạng thái nằm trên địa chỉ (`?d=<slug>&weeks=<n>`), nên một báo cáo gửi được bằng link.
 */
export function ReportPage({ query }: { query: string }) {
  const t = useT();
  const lang = useUi((state) => state.lang);
  const user = useAuth((state) => state.user);
  const provinces = useProvinces();
  const asked = useMemo(() => new URLSearchParams(query), [query]);
  const [datasets, setDatasets] = useState<DatasetInfo[] | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    listDatasets(controller.signal)
      .then((found) => current && setDatasets(found))
      .catch((error: unknown) => {
        if (controller.signal.aborted || !current) return;
        console.error(error);
        setDatasets([]);
      });
    return () => {
      current = false;
      controller.abort();
    };
  }, []);

  const weeks = weeksOf(asked);
  const wanted = asked.get("d") ?? "";
  // Dataset trên địa chỉ; không có hay không còn thì cây đầu tiên đã có bản dựng, như trang danh sách chọn.
  const dataset =
    datasets?.find((one) => one.slug === wanted) ??
    datasets?.find((one) => one.currentBuild !== null) ??
    datasets?.[0] ??
    null;
  const slug = dataset?.slug ?? "";
  const mine = user !== null;
  const report = useReport({ slug, mine, weeks });
  const signals = useSignals({ slug, mine, reload: slug });

  const go = (next: { d?: string; weeks?: number }) => {
    const query = new URLSearchParams(asked);
    if (next.d !== undefined) query.set("d", next.d);
    if (next.weeks !== undefined) query.set("weeks", String(next.weeks));
    navigate(`/report?${query.toString()}`, { replace: true });
  };

  const text = {
    province: t("reportProvince"),
    total: t("reportTotal"),
    weekTotal: t("reportWeekTotal"),
    noUnit: t("reportNoUnit"),
    genotype: t("reportGenotype"),
    lastWeek: t("reportLastWeek"),
    noLineage: t("reportNoLineage"),
    undated: t("reportUndatedShort"),
  };
  const download = () => {
    if (report.state !== "ready") return;
    const name = (code: string) => unitName(provinces.units, code, lang) ?? code;
    save(`${slug}-${report.report.weeks[0]}-${report.report.weeks.at(-1)}.tsv`, reportTsv(report.report, name, text));
  };

  return (
    <main className="page page--wide report">
      <h1>{t("reportTitle")}</h1>
      <p className="report__intro">{t("reportIntro")}</p>
      <div className="report__controls">
        <label>
          {t("reportDataset")}
          <select
            value={slug}
            onChange={(event) => go({ d: event.target.value })}
            disabled={datasets === null || datasets.length === 0}
          >
            {(datasets ?? []).map((one) => (
              <option key={one.slug} value={one.slug}>
                {lang === "vi" ? one.title : one.slug}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("reportWeeks")}
          <select value={weeks} onChange={(event) => go({ weeks: Number(event.target.value) })}>
            {REPORT_WEEK_CHOICES.map((choice) => (
              <option key={choice} value={choice}>
                {choice}
              </option>
            ))}
          </select>
        </label>
        <div className="report__buttons">
          <button type="button" onClick={() => window.print()}>
            {t("reportPrint")}
          </button>
          <button type="button" onClick={download} disabled={report.state !== "ready"}>
            {t("reportDownload")}
          </button>
        </div>
        {dataset && (
          <Link className="report__tree" to={datasetPath(dataset)}>
            {t("reportOnTree")}
          </Link>
        )}
      </div>
      {mine && <p className="report__scope">{t("reportMine")}</p>}
      {report.state === "loading" && <p className="hint">{t("reportLoading")}</p>}
      {report.state === "error" && <p className="form__error">{t("reportFailed")}</p>}
      {report.state === "ready" && (
        <ReportTables report={report.report} title={dataset?.title ?? slug} units={provinces.units} lang={lang} />
      )}
      <SignalsPanel signals={signals} path={dataset ? datasetPath(dataset) : ""} />
    </main>
  );
}

/** Hai bảng của báo cáo và các số đứng ngoài bảng. */
function ReportTables({
  report,
  title,
  units,
  lang,
}: {
  report: WeeklyReport;
  title: string;
  units: readonly AdminUnit[];
  lang: "vi" | "en";
}) {
  const t = useT();
  const totals = columnTotals(report);
  const span = { from: report.weeks[0], to: report.weeks.at(-1) ?? report.weeks[0] };

  return (
    <>
      <h2 className="report__caption">
        {title} — {t("reportWindow", span)}
      </h2>
      <div className="report__frame">
        <table className="report__table">
          <thead>
            <tr>
              <th scope="col">{t("reportProvince")}</th>
              {report.weeks.map((week) => {
                const label = weekLabel(week);
                return (
                  <th scope="col" className="report__week" key={week} title={week}>
                    <span className="report__weekNumber">{label.week}</span>
                    <span className="report__weekYear">{label.year}</span>
                  </th>
                );
              })}
              <th scope="col">{t("reportTotal")}</th>
            </tr>
          </thead>
          <tbody>
            {report.rows.map((row) => (
              <tr key={row.unitCode}>
                <th scope="row">{unitName(units, row.unitCode, lang) ?? row.unitCode}</th>
                {report.weeks.map((week, index) => (
                  <td key={week}>{row.counts[index] ?? 0}</td>
                ))}
                <td className="report__rowTotal">{row.total}</td>
              </tr>
            ))}
            <tr>
              <th scope="row">{t("reportNoUnit")}</th>
              {report.weeks.map((week, index) => (
                <td key={week}>{report.noUnit.counts[index] ?? 0}</td>
              ))}
              <td className="report__rowTotal">{report.noUnit.total}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">{t("reportWeekTotal")}</th>
              {totals.map((count, index) => (
                <td key={report.weeks[index]}>{count}</td>
              ))}
              <td className="report__rowTotal">{report.total}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="report__undated">{t("reportUndated", { count: report.undated })}</p>
      <section className="report__lineages">
        <h2>{t("reportGenotype")}</h2>
        {report.lineages.length === 0 && report.noLineage === 0 ? (
          <p className="hint">{t("reportEmpty")}</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th scope="col">{t("reportGenotype")}</th>
                <th scope="col">{t("reportTotal")}</th>
                <th scope="col">{t("reportLastWeek")}</th>
              </tr>
            </thead>
            <tbody>
              {report.lineages.map((row) => (
                <tr key={row.lineage}>
                  <td>{row.lineage}</td>
                  <td>{row.total}</td>
                  <td>{row.lastWeek}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>{t("reportNoLineage")}</td>
                <td>{report.noLineage}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        )}
        <p className="hint">{t("reportGenotypeNote")}</p>
      </section>
    </>
  );
}
