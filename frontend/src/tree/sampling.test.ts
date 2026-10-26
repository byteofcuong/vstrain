import { describe, expect, it } from "vitest";

import type { ColumnInfo } from "../data/load";
import { parseColumn } from "./columns";
import { biasedTrait, samplingSummary } from "./sampling";

const shape = (tipCount: number) => ({
  nodeCount: tipCount,
  tipCount,
  tipNode: Int32Array.from({ length: tipCount }, (_, index) => index),
});

const role = (codes: number[], values = ["context", "home"]) =>
  parseColumn({ key: "role", scope: "tip", values, codes }, shape(codes.length));

describe("samplingSummary", () => {
  it("counts the samples from Vietnam and the context ones from the role column of the build", () => {
    // Bảy mẫu Việt Nam, ba mẫu bối cảnh.
    const summary = samplingSummary(role([1, 1, 0, 1, 1, 0, 1, 1, 0, 1]), 2000, 0.25);

    expect(summary).toEqual({ home: 7, context: 3, share: 70, homeCap: 1500, cap: 2000 });
  });

  it("rounds the share to a whole percent, and takes the cap for Vietnam as the selection does", () => {
    // 2 trong 3 là 66,67%; trần của Việt Nam là phần nguyên như `int()` ở `selection.py`.
    const summary = samplingSummary(role([1, 1, 0], ["context", "home"]), 3001, 0.25);

    expect(summary).toMatchObject({ share: 67, homeCap: 2250, cap: 3001 });
  });

  it("reads the codes of the role column by value, not by position", () => {
    expect(samplingSummary(role([0, 0, 1], ["home", "context"]), 2000, 0.25)).toMatchObject({ home: 2, context: 1 });
  });

  it("counts a tip with no role as neither", () => {
    expect(samplingSummary(role([1, -1, 0]), 2000, 0.25)).toMatchObject({ home: 1, context: 1, share: 50 });
  });

  it("says nothing without a role column, or with no sample in it", () => {
    expect(samplingSummary(null, 2000, 0.25)).toBeNull();
    expect(samplingSummary(role([-1, -1]), 2000, 0.25)).toBeNull();
  });
});

describe("biasedTrait", () => {
  const column = (key: string, hasConfidence: boolean) => ({ key, hasConfidence }) as ColumnInfo;

  it("is a geographic trait the workflow inferred on the tree", () => {
    expect(biasedTrait(column("country", true))).toBe(true);
    expect(biasedTrait(column("region", true))).toBe(true);
    expect(biasedTrait(column("division", true))).toBe(true);
  });

  it("is not a trait read from the samples, nor an inferred trait that is not a place", () => {
    expect(biasedTrait(column("country", false))).toBe(false);
    expect(biasedTrait(column("serotype_genbank", true))).toBe(false);
    expect(biasedTrait(column("clade", false))).toBe(false);
    expect(biasedTrait(null)).toBe(false);
  });
});
