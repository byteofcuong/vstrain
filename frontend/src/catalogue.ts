import { byPathogen, type DatasetInfo } from "./api";

/**
 * Trang danh sách gom theo mầm bệnh (`specs/SPEC-duong-dan.md`, D8): mầm bệnh có hơn một serotype hay hơn một gen là
 * một bảng serotype × gen, như thẻ dengue của nextstrain.org (`dengue | denv1 | E / genome`); mầm bệnh chỉ có một cây
 * là một dòng.
 */
export interface CatalogueBlock {
  pathogen: string;
  name: DatasetInfo["pathogenName"];
  /** Mô tả của mầm bệnh, hiện trên thẻ (Phase 78, #14). */
  description: DatasetInfo["pathogenDescription"];
  count: number;
  datasets: DatasetInfo[];
  /** Cây toàn cầu của Nextstrain cho mầm bệnh này; `null` khi cấu hình không khai. */
  globalTreeUrl: string | null;
  /** Hàng là serotype, cột là gen, theo thứ tự của API; ô trống khi serotype đó không có cây cho gen đó. */
  grid: { rows: string[]; columns: string[]; cells: (DatasetInfo | null)[][] } | null;
}

export function catalogue(datasets: DatasetInfo[]): CatalogueBlock[] {
  return byPathogen(datasets).map((group) => {
    const rows = [...new Set(group.map((one) => one.serotype))];
    const columns = [...new Set(group.map((one) => one.gene))];
    const grid =
      rows.length > 1 || columns.length > 1
        ? {
            rows,
            columns,
            cells: rows.map((serotype) =>
              columns.map((gene) => group.find((one) => one.serotype === serotype && one.gene === gene) ?? null),
            ),
          }
        : null;
    return {
      pathogen: group[0].pathogen,
      name: group[0].pathogenName,
      description: group[0].pathogenDescription,
      count: group.length,
      datasets: group,
      globalTreeUrl: group[0].globalTreeUrl,
      grid,
    };
  });
}

type Labels = (key: "catalogueAllSerotypes" | "catalogueGenome" | "catalogueGene", values?: { gene: string }) => string;

/** Tên của một hàng: "Gộp các serotype" cho `all`, chữ hoa cho serotype ("DENV1"). */
export function serotypeLabel(serotype: string, t: Labels): string {
  return serotype === "all" ? t("catalogueAllSerotypes") : serotype.toUpperCase();
}

/** Tên của một cột: "Cả bộ gen" cho `genome`, "Gen E" cho gen khác. */
export function geneLabel(gene: string, t: Labels): string {
  return gene === "genome" ? t("catalogueGenome") : t("catalogueGene", { gene });
}
