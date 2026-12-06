import { describe, expect, it } from "vitest";

import type { DatasetInfo } from "./api";
import { catalogue, newestPublished, treeAddress } from "./catalogue";

const dataset = (slug: string, pathogen: string, serotype: string, gene: string): DatasetInfo => ({
  slug,
  title: slug,
  pathogen,
  pathogenName: { vi: pathogen, en: pathogen },
  pathogenDescription: { vi: `${pathogen} vi`, en: `${pathogen} en` },
  lineage: null,
  serotype,
  gene,
  path: `/${pathogen}/${serotype}/${gene.toLowerCase()}`,
  oldPaths: [],
  maxSamples: 2000,
  minContextShare: 0.25,
  homeCountry: "Vietnam",
  defaultAxis: "time",
  dateCaveat: null,
  globalTreeUrl: null,
  buildIntervalHours: 24,
  currentBuild: null,
});

const DENGUE = ["all", "denv1", "denv2", "denv3", "denv4"].flatMap((serotype) => [
  dataset(`dengue-${serotype}`, "dengue", serotype, "genome"),
  dataset(`dengue-${serotype}-e`, "dengue", serotype, "E"),
]);
const ALL = [
  ...DENGUE,
  dataset("measles-n450", "measles", "global", "N450"),
  dataset("sars-cov-2-vietnam", "sars-cov-2", "vietnam", "genome"),
];

const built = (one: DatasetInfo, publishedAt: string | null, sampleCount = 100): DatasetInfo => ({
  ...one,
  currentBuild: { id: 1, sampleCount, publishedAt, contentHash: null, manifestUrl: "/m.json" },
});

describe("catalogue", () => {
  it("lays the dengue trees out as serotypes by genes, and a pathogen with one tree as a line (D8)", () => {
    const blocks = catalogue(ALL);
    expect(blocks.map((block) => block.pathogen)).toEqual(["dengue", "measles", "sars-cov-2"]);

    const dengue = blocks[0];
    expect(dengue.count).toBe(10);
    expect(dengue.grid?.rows).toEqual(["all", "denv1", "denv2", "denv3", "denv4"]);
    expect(dengue.grid?.columns).toEqual(["genome", "E"]);
    expect(dengue.grid?.cells.map((row) => row.map((cell) => cell?.slug))).toEqual([
      ["dengue-all", "dengue-all-e"],
      ["dengue-denv1", "dengue-denv1-e"],
      ["dengue-denv2", "dengue-denv2-e"],
      ["dengue-denv3", "dengue-denv3-e"],
      ["dengue-denv4", "dengue-denv4-e"],
    ]);

    expect(blocks[1].grid).toBeNull();
    expect(blocks[1].datasets.map((one) => one.slug)).toEqual(["measles-n450"]);
    expect(blocks[2].grid).toBeNull();
  });

  it("carries the description and the global tree of each pathogen onto its card (Phase 78, R2)", () => {
    const covid = {
      ...dataset("sars-cov-2-vietnam", "sars-cov-2", "vietnam", "genome"),
      globalTreeUrl: "https://nextstrain.org/ncov/open/global/6m",
    };
    const blocks = catalogue([...DENGUE, covid]);

    expect(blocks[0].description).toEqual({ vi: "dengue vi", en: "dengue en" });
    expect(blocks[0].globalTreeUrl).toBeNull();
    expect(blocks[1].globalTreeUrl).toBe("https://nextstrain.org/ncov/open/global/6m");
  });

  it("leaves a cell empty when a serotype has no tree for a gene", () => {
    const blocks = catalogue(DENGUE.filter((one) => one.slug !== "dengue-denv3-e"));
    expect(blocks[0].grid?.cells[3].map((cell) => cell?.slug ?? null)).toEqual(["dengue-denv3", null]);
  });

  it("makes a grid as soon as a pathogen has two genes, even with one serotype", () => {
    const blocks = catalogue([
      dataset("measles-n450", "measles", "global", "N450"),
      dataset("measles-genome", "measles", "global", "genome"),
    ]);
    expect(blocks[0].grid?.rows).toEqual(["global"]);
    expect(blocks[0].grid?.columns).toEqual(["N450", "genome"]);
  });
});

describe("treeAddress", () => {
  it("drops the pathogen segment, so a line names the tree and not the pathogen twice (Phase 82, L2)", () => {
    expect(treeAddress(dataset("dengue-denv1", "dengue", "denv1", "genome"))).toEqual(["denv1", "genome"]);
    const measles = { ...dataset("measles-n450", "measles", "global", "N450"), path: "/measles/n450" };
    expect(treeAddress(measles)).toEqual(["n450"]);
  });

  it("keeps every segment when the first one is not the pathogen", () => {
    const odd = { ...dataset("x", "dengue", "denv1", "genome"), path: "/trees/denv1" };
    expect(treeAddress(odd)).toEqual(["trees", "denv1"]);
  });

  it("keeps a lone segment even when it is the pathogen itself", () => {
    const lone = { ...dataset("x", "dengue", "denv1", "genome"), path: "/dengue" };
    expect(treeAddress(lone)).toEqual(["dengue"]);
  });
});

describe("newestPublished", () => {
  it("takes the most recent build of a group, so the header dates the newest tree (Phase 82, L1)", () => {
    const group = [
      built(dataset("a", "dengue", "all", "genome"), "2026-12-01T10:00:00Z"),
      built(dataset("b", "dengue", "denv1", "genome"), "2026-12-12T09:00:00Z"),
      built(dataset("c", "dengue", "denv2", "genome"), "2026-11-02T09:00:00Z"),
    ];
    expect(newestPublished(group)).toBe("2026-12-12T09:00:00Z");
  });

  it("is null when no tree of the group has been built", () => {
    expect(newestPublished([dataset("a", "rsv", "a", "G")])).toBeNull();
    expect(newestPublished([built(dataset("a", "rsv", "a", "G"), null)])).toBeNull();
  });
});
