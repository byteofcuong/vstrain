/**
 * Bảng của trang báo cáo (Phase 76, `specs/SPEC-bao-cao-tinh-tuan.md`): nhãn tuần, tổng theo tuần, và file TSV.
 *
 * File TSV dựng ngay ở trình duyệt từ chính dữ liệu đang hiện, nên không có đường đọc nào khác ở server có thể cho số
 * khác số trên trang. Ô đi qua `spreadsheetSafe` của `tree/export.ts`, cùng luật chặn công thức với server (Phase 59).
 */

import type { WeeklyReport } from "../api";
import { tsv } from "../tree/export";

/** Chữ của ba khối trong file TSV; trang truyền vào theo ngôn ngữ đang chọn. */
export interface TableText {
  province: string;
  total: string;
  weekTotal: string;
  noUnit: string;
  genotype: string;
  lastWeek: string;
  noLineage: string;
  undated: string;
}

const ISO_WEEK = /^(\d{4})-W(\d{2})$/;

/**
 * Số tuần và năm ISO của một nhãn `2024-W18`, để đầu bảng xếp hai dòng mà vẫn hẹp. Nhãn không đọc được thì trả về
 * nguyên nhãn và không có năm: không bịa ra một năm nào.
 */
export function weekLabel(week: string): { week: string; year: string } {
  const found = ISO_WEEK.exec(week);
  return found ? { week: found[2], year: found[1] } : { week, year: "" };
}

/** Tổng của từng tuần: mọi tỉnh cộng với các mẫu không rõ tỉnh của tuần đó. */
export function columnTotals(report: WeeklyReport): number[] {
  return report.weeks.map(
    (_, index) =>
      report.rows.reduce((sum, row) => sum + (row.counts[index] ?? 0), 0) + (report.noUnit.counts[index] ?? 0),
  );
}

const BOM = "﻿";

/**
 * File TSV của một báo cáo: bảng tỉnh × tuần (có dòng "không rõ tỉnh" và dòng tổng theo tuần), bảng genotype, rồi số
 * mẫu có ngày không đủ. Mở đầu bằng BOM UTF-8 như file của trang "Mẫu của tôi" (Excel đọc file không BOM bằng bảng mã
 * của máy, vỡ chữ có dấu).
 */
export function reportTsv(report: WeeklyReport, name: (code: string) => string, text: TableText): string {
  const numbers = (cells: readonly number[]) => report.weeks.map((_, index) => String(cells[index] ?? 0));
  const places = [
    ...report.rows.map((row) => [name(row.unitCode), ...numbers(row.counts), String(row.total)]),
    [text.noUnit, ...numbers(report.noUnit.counts), String(report.noUnit.total)],
    [text.weekTotal, ...columnTotals(report).map(String), String(report.total)],
  ];
  const genotypes = [
    ...report.lineages.map((row) => [row.lineage, String(row.total), row.lastWeek]),
    [text.noLineage, String(report.noLineage), ""],
  ];
  return [
    BOM + tsv([text.province, ...report.weeks, text.total], places),
    tsv([text.genotype, text.total, text.lastWeek], genotypes),
    tsv([text.undated, String(report.undated)], []),
  ].join("\n");
}
