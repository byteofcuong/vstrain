import { describe, expect, it } from "vitest";

import type { WeeklyReport } from "../api";
import { columnTotals, reportTsv, weekLabel } from "./table";

const TEXT = {
  province: "Tỉnh, thành",
  total: "Tổng",
  weekTotal: "Tổng theo tuần",
  noUnit: "Không rõ tỉnh",
  genotype: "Genotype",
  lastWeek: "Tuần gần nhất",
  noLineage: "Chưa có genotype",
  undated: "Ngày không đủ",
};

const REPORT: WeeklyReport = {
  weeks: ["2024-W18", "2024-W19"],
  rows: [
    { unitCode: "vn63:khanh-hoa", counts: [2, 1], total: 3 },
    { unitCode: "vn63:ha-noi", counts: [0, 1], total: 1 },
  ],
  lineages: [
    { lineage: "1V_A", total: 3, lastWeek: "2024-W19" },
    { lineage: "1I_K.1", total: 1, lastWeek: "2024-W18" },
  ],
  total: 5,
  noUnit: { counts: [1, 0], total: 1 },
  noLineage: 1,
  undated: 2,
};

const NAMES: Record<string, string> = { "vn63:khanh-hoa": "Khánh Hòa", "vn63:ha-noi": "Hà Nội" };
const name = (code: string) => NAMES[code] ?? code;

describe("weekLabel", () => {
  it("splits an ISO week into the week number and the ISO year", () => {
    expect(weekLabel("2024-W18")).toEqual({ week: "18", year: "2024" });
    expect(weekLabel("2026-W01")).toEqual({ week: "01", year: "2026" });
  });

  it("gives back a label it cannot read, without inventing a year", () => {
    expect(weekLabel("lạ")).toEqual({ week: "lạ", year: "" });
  });
});

describe("columnTotals", () => {
  it("adds up every province of a week, and the samples with no province", () => {
    expect(columnTotals(REPORT)).toEqual([3, 2]);
    // B5: Σ ô + "không rõ tỉnh" = tổng mẫu đặt được vào tuần, theo cả hai chiều của bảng.
    expect(columnTotals(REPORT).reduce((sum, one) => sum + one, 0)).toBe(REPORT.total);
    expect(REPORT.rows.reduce((sum, row) => sum + row.total, 0) + REPORT.noUnit.total).toBe(REPORT.total);
  });
});

describe("reportTsv", () => {
  const text = reportTsv(REPORT, name, TEXT);
  const lines = text.split("\n");

  it("starts with a BOM so Excel reads the Vietnamese names", () => {
    expect(text.startsWith("﻿")).toBe(true);
  });

  it("writes the province table with a column per ISO week and the totals of both ways", () => {
    expect(lines.slice(0, 5)).toEqual([
      "﻿Tỉnh, thành\t2024-W18\t2024-W19\tTổng",
      "Khánh Hòa\t2\t1\t3",
      "Hà Nội\t0\t1\t1",
      "Không rõ tỉnh\t1\t0\t1",
      "Tổng theo tuần\t3\t2\t5",
    ]);
  });

  it("writes the genotypes and the count that stands outside the table", () => {
    expect(lines.slice(5)).toEqual([
      "",
      "Genotype\tTổng\tTuần gần nhất",
      "1V_A\t3\t2024-W19",
      "1I_K.1\t1\t2024-W18",
      "Chưa có genotype\t1\t",
      "",
      "Ngày không đủ\t2",
      "",
    ]);
  });

  it("writes a zero for a week the server sent no cell for", () => {
    const short: WeeklyReport = {
      ...REPORT,
      rows: [{ unitCode: "vn63:khanh-hoa", counts: [2], total: 2 }],
      noUnit: { counts: [], total: 0 },
    };
    const written = reportTsv(short, name, TEXT).split("\n");
    expect(written[1]).toBe("Khánh Hòa\t2\t0\t2");
    expect(written[2]).toBe("Không rõ tỉnh\t0\t0\t0");
  });

  it("disables a cell a spreadsheet would run as a formula", () => {
    const attack: WeeklyReport = {
      ...REPORT,
      rows: [{ unitCode: "=cmd|' /c calc'!A", counts: [1, 0], total: 1 }],
      lineages: [{ lineage: "@SUM(1+1)", total: 1, lastWeek: "2024-W18" }],
    };
    const written = reportTsv(attack, (code) => code, TEXT);
    expect(written).toContain("'=cmd|' /c calc'!A\t1\t0\t1");
    expect(written).toContain("'@SUM(1+1)\t1\t2024-W18");
  });
});
