import { describe, expect, it } from "vitest";

import type { AdminUnit, SurveillanceSignal } from "../api";
import { translate } from "../i18n";
import { signalLine } from "./signals";

const KHANH_HOA: AdminUnit = {
  code: "vn63:khanh-hoa",
  level: "province",
  unitSet: "vn63",
  nameVi: "Khánh Hòa",
  nameEn: "Khanh Hoa",
  parentCode: null,
  successorCode: null,
  validFrom: null,
  validTo: null,
};

const signal = (over: Partial<SurveillanceSignal> = {}): SurveillanceSignal => ({
  kind: "new_lineage",
  createdAt: "2026-12-03T08:20:00Z",
  unitCode: "vn63:khanh-hoa",
  lineage: "1V_A",
  branchSubstitutions: null,
  internalId: "S000123",
  displayName: "VN/HCM/2024/123",
  collectionDate: "2024-05-01",
  published: true,
  inTree: true,
  ...over,
});

const line = (lang: "vi" | "en", one: SurveillanceSignal, units: AdminUnit[] = [KHANH_HOA]) =>
  signalLine((key, values) => translate(lang, key, values), lang, units, one);

describe("signalLine", () => {
  it("says a lineage was seen in a province for the first time, in both languages", () => {
    const undated = signal({ collectionDate: null });
    expect(line("vi", undated).text).toBe("1V_A lần đầu ở Khánh Hòa");
    expect(line("en", undated).text).toBe("1V_A seen in Khanh Hoa for the first time");
  });

  it("says when the sample of a first time was collected, so an old sample does not read as news", () => {
    expect(line("vi", signal()).text).toBe("1V_A lần đầu ở Khánh Hòa (mẫu 01/05/2024)");
    expect(line("en", signal()).text).toBe("1V_A seen in Khanh Hoa for the first time (sample 2024-05-01)");
  });

  it("only points at the tree for a sample that is in the current one", () => {
    expect(line("vi", signal()).inTree).toBe(true);
    expect(line("vi", signal({ inTree: false })).inTree).toBe(false);
  });

  it("falls back to the code of a province that is not in the catalogue yet", () => {
    expect(line("vi", signal(), []).text).toContain("vn63:khanh-hoa");
  });

  it("says a sample sits on a long branch, with the number of substitutions", () => {
    const long = signal({ kind: "long_branch", lineage: null, unitCode: null, branchSubstitutions: 1489 });
    expect(line("vi", long).text).toBe("VN/HCM/2024/123 nằm trên cành dài (khoảng 1.489 thay thế)");
    expect(line("en", long).text).toBe("VN/HCM/2024/123 sits on a long branch (about 1,489 substitutions)");
  });

  it("writes the day the signal was recorded the way each language does", () => {
    expect(line("vi", signal()).day).toBe("03/12/2026");
    expect(line("en", signal()).day).toBe("2026-12-03");
  });

  it("names the sample a signal points to, so the viewer can open it", () => {
    expect(line("vi", signal()).internalId).toBe("S000123");
  });

  it("marks a signal of an unpublished sample, and says nothing about one that is published", () => {
    expect(line("vi", signal({ published: false })).unpublished).toBe(true);
    expect(line("vi", signal()).unpublished).toBe(false);
  });

  it("keeps an unknown kind readable instead of throwing", () => {
    expect(line("vi", signal({ kind: "new_kind" })).text).toBe("VN/HCM/2024/123");
  });
});
