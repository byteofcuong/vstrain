import { byPathogen, type DatasetInfo } from "./api";

/**
 * Gom dataset theo mầm bệnh (`specs/SPEC-duong-dan.md`, D8 và mục Phase 82). Trang danh sách dùng `datasets` của
 * từng nhóm và xếp chúng thành cột; `grid` (serotype × gen) là của ô chọn cây trên trang cây (`DatasetFrame`), nơi
 * người xem đổi serotype và gen bằng hai ô riêng.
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

/**
 * Đường dẫn của một cây, bỏ đoạn mầm bệnh vì đoạn đó đã là tên của nhóm: `/dengue/denv1/genome` →
 * `["denv1", "genome"]`. Đường dẫn chỉ có một đoạn thì giữ nguyên, để dòng không bao giờ rỗng.
 */
export function treeAddress(dataset: DatasetInfo): string[] {
  const parts = dataset.path.split("/").filter(Boolean);
  return parts[0] === dataset.pathogen && parts.length > 1 ? parts.slice(1) : parts;
}

/** Ngày publish mới nhất trong một nhóm; `null` khi chưa cây nào của nhóm được dựng. */
export function newestPublished(group: DatasetInfo[]): string | null {
  const days = group.map((one) => one.currentBuild?.publishedAt).filter((when): when is string => Boolean(when));
  return days.length > 0 ? days.reduce((a, b) => (a > b ? a : b)) : null;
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
