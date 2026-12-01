import { describe, expect, it } from "vitest";

import type { Manifest } from "../data/load";
import { explodableKeys } from "./datasetKeys";

const column = (key: string, scope: "tip" | "node", type: string) => ({
  key,
  scope,
  type,
  source: "workflow" as const,
  title: { vi: key, en: key },
  valueCount: null,
  hasConfidence: false,
  file: { path: `col.${key}.json`, bytes: 1, sha256: "0" },
});

describe("explodableKeys", () => {
  it("chỉ cột phân loại theo node: không cột theo tip, kiểu gen hay cột số (P73)", () => {
    const manifest = {
      columns: [
        column("clade", "node", "categorical"),
        column("country", "tip", "categorical"),
        column("S1_mutations", "node", "continuous"),
        column("gt-E_5", "node", "categorical"),
      ],
    } as unknown as Manifest;

    expect(explodableKeys(manifest)).toEqual(["clade"]);
  });
});
