import { describe, expect, it } from "vitest";

import {
  datasetPath,
  legacyPath,
  parseRoute,
  resolveDataset,
  withoutProvisionalTip,
  type DatasetTarget,
} from "./route";

// 12 dataset của database phát triển, theo thứ tự của `/api/datasets`, với đường dẫn khai trong `pathogen.toml`
// (`specs/SPEC-duong-dan-mam-benh.md`).
const DATASETS: (DatasetTarget & { slug: string })[] = [
  ["dengue-all", "/dengue/all/genome"],
  ["dengue-all-e", "/dengue/all/e"],
  ["dengue-denv1", "/dengue/denv1/genome"],
  ["dengue-denv1-e", "/dengue/denv1/e"],
  ["dengue-denv2", "/dengue/denv2/genome"],
  ["dengue-denv2-e", "/dengue/denv2/e"],
  ["dengue-denv3", "/dengue/denv3/genome"],
  ["dengue-denv3-e", "/dengue/denv3/e"],
  ["dengue-denv4", "/dengue/denv4/genome"],
  ["dengue-denv4-e", "/dengue/denv4/e"],
  ["measles-n450", "/measles/n450", "/measles/global/n450"],
  ["sars-cov-2-vietnam", "/sars-cov-2/vietnam", "/sars-cov-2/vietnam/genome"],
].map(([slug, path, ...oldPaths]) => ({ slug, path, oldPaths }));

const tree = (segments: string[], tip: string | null = null, query = "") => ({
  page: "dataset",
  by: { segments },
  tip,
  query,
});

describe("parseRoute", () => {
  it("reads each page from the path (D1)", () => {
    expect(parseRoute("/")).toEqual({ page: "list" });
    expect(parseRoute("/login")).toEqual({ page: "login" });
    expect(parseRoute("/submit")).toEqual({ page: "submit" });
    expect(parseRoute("/mine")).toEqual({ page: "mine" });
    expect(parseRoute("/mine/S0059552/edit")).toEqual({ page: "editSample", internalId: "S0059552" });
    expect(parseRoute("/account")).toEqual({ page: "account" });
    for (const section of ["jobs", "datasets", "places", "users"]) {
      expect(parseRoute(`/admin/${section}`)).toEqual({ page: "admin", section });
    }
  });

  it("reads the guide page, a reserved segment of its own (Phase 78, R2)", () => {
    expect(parseRoute("/guide")).toEqual({ page: "guide" });
    // `guide` là đoạn dành riêng: không mầm bệnh nào chiếm được nó (cùng `RESERVED_SEGMENTS` của backend).
    expect(parseRoute("/guide/extra")).toEqual({ page: "notFound" });
    expect(parseRoute("/guide/a/g")).toEqual({ page: "notFound" });
  });

  it("reads the report page with the dataset and the window on the address (Phase 76, B4)", () => {
    expect(parseRoute("/report")).toEqual({ page: "report", query: "" });
    expect(parseRoute("/report", "?d=dengue-denv1&weeks=26")).toEqual({
      page: "report",
      query: "d=dengue-denv1&weeks=26",
    });
    // `report` là đoạn dành riêng: không mầm bệnh nào chiếm được nó (cùng `RESERVED_SEGMENTS` của backend).
    expect(parseRoute("/report/extra")).toEqual({ page: "notFound" });
    expect(parseRoute("/report/denv1/genome")).toEqual({ page: "notFound" });
  });

  it("reads a tree from up to three segments, its provisional tip and its view state (D1, D4)", () => {
    expect(parseRoute("/dengue/denv1/genome")).toEqual(tree(["dengue", "denv1", "genome"]));
    expect(parseRoute("/dengue/denv1/genome/")).toEqual(tree(["dengue", "denv1", "genome"]));
    expect(parseRoute("/dengue/denv1")).toEqual(tree(["dengue", "denv1"]));
    expect(parseRoute("/dengue")).toEqual(tree(["dengue"]));
    expect(parseRoute("/sars-cov-2/vietnam/genome")).toEqual(tree(["sars-cov-2", "vietnam", "genome"]));
    expect(parseRoute("/sars-cov-2/vietnam")).toEqual(tree(["sars-cov-2", "vietnam"]));
    expect(parseRoute("/measles/n450")).toEqual(tree(["measles", "n450"]));
    expect(parseRoute("/dengue/denv1/genome", "?c=country&f_country=Vietnam")).toEqual(
      tree(["dengue", "denv1", "genome"], null, "c=country&f_country=Vietnam"),
    );
    expect(parseRoute("/dengue/denv1/genome/t/S0059552", "?ci")).toEqual(
      tree(["dengue", "denv1", "genome"], "S0059552", "ci"),
    );
  });

  it("finds no page for anything else, so no odd text from the address reaches an API call (D6)", () => {
    for (const path of [
      "/Dengue/denv1/genome",
      "/dengue/denv1/genome/extra",
      "/dengue/../etc",
      "/dengue/a b",
      "/dengue/denv1/genome/t/",
      "/dengue/denv1/genome/t/S123",
      "/dengue/denv1/genome/t/S0059552/extra",
      "/.env",
      "/index.html",
      "/login/extra",
      "/submit/",
      "/mine/S0059552",
      "/mine/S123/edit",
      "/mine/S0059552/delete",
      "/admin",
      "/admin/accounts",
      "/admin/jobs/7",
      "/account/password",
      // Đoạn đầu dành riêng không bao giờ là một mầm bệnh.
      "/api",
      "/api/datasets",
      "/builds/dengue-denv1",
      "/assets/x",
    ]) {
      expect(parseRoute(path), path).toEqual({ page: "notFound" });
    }
  });

  it("still reads an old address after #, ahead of the path (D3)", () => {
    expect(parseRoute("/", "", "#/d/dengue-denv1?c=country&f_country=Vietnam")).toEqual({
      page: "dataset",
      by: { slug: "dengue-denv1" },
      tip: null,
      query: "c=country&f_country=Vietnam",
    });
    expect(parseRoute("/", "", "#/d/dengue-denv1/t/S0059552?ci")).toEqual({
      page: "dataset",
      by: { slug: "dengue-denv1" },
      tip: "S0059552",
      query: "ci",
    });
    expect(parseRoute("/", "", "#/mine")).toEqual({ page: "mine" });
    expect(parseRoute("/", "", "#/admin/jobs")).toEqual({ page: "admin", section: "jobs" });
    // Một link cũ hỏng đưa về danh sách, như trước.
    expect(parseRoute("/", "", "#/d/Dengue")).toEqual({ page: "list" });
    // Phần # không bắt đầu bằng "#/" (một neo trong trang) không phải link cũ.
    expect(parseRoute("/dengue/denv1/genome", "", "#top")).toEqual(tree(["dengue", "denv1", "genome"]));
  });
});

describe("legacyPath", () => {
  it("turns an old address into its path, except a tree, which needs its dataset first (D3)", () => {
    expect(legacyPath("#/")).toBe("/");
    expect(legacyPath("#/login")).toBe("/login");
    expect(legacyPath("#/mine")).toBe("/mine");
    expect(legacyPath("#/mine/S0059552/edit")).toBe("/mine/S0059552/edit");
    expect(legacyPath("#/admin/places")).toBe("/admin/places");
    expect(legacyPath("#/account")).toBe("/account");
    expect(legacyPath("#/d/dengue-denv1?c=country")).toBeNull();
    expect(legacyPath("#/khong-co")).toBe("/");
    expect(legacyPath("")).toBeNull();
    expect(legacyPath("#top")).toBeNull();
  });
});

describe("datasetPath and resolveDataset", () => {
  it("gives every dataset the path its config declares, each one different (D1, L5)", () => {
    const paths = DATASETS.map(datasetPath);
    expect(paths).toEqual([
      "/dengue/all/genome",
      "/dengue/all/e",
      "/dengue/denv1/genome",
      "/dengue/denv1/e",
      "/dengue/denv2/genome",
      "/dengue/denv2/e",
      "/dengue/denv3/genome",
      "/dengue/denv3/e",
      "/dengue/denv4/genome",
      "/dengue/denv4/e",
      "/measles/n450",
      "/sars-cov-2/vietnam",
    ]);
    expect(new Set(paths).size).toBe(DATASETS.length);
  });

  it("finds each dataset from its own path", () => {
    for (const dataset of DATASETS) {
      const route = parseRoute(datasetPath(dataset));
      expect(route.page).toBe("dataset");
      const segments = (route as { by: { segments: string[] } }).by.segments;
      expect(resolveDataset(segments, DATASETS)?.slug).toBe(dataset.slug);
    }
  });

  it("opens the first matching tree from a shorter path, in the order of the API (D4)", () => {
    expect(resolveDataset(["dengue"], DATASETS)?.slug).toBe("dengue-all");
    expect(resolveDataset(["dengue", "denv1"], DATASETS)?.slug).toBe("dengue-denv1");
    expect(resolveDataset(["measles"], DATASETS)?.slug).toBe("measles-n450");
    expect(resolveDataset(["dengue", "denv5"], DATASETS)).toBeNull();
    expect(resolveDataset(["dengue", "denv1", "ns1"], DATASETS)).toBeNull();
    expect(resolveDataset(["zika"], DATASETS)).toBeNull();
  });

  it("prefers a matching tree that has a build, as a shorter path never opens an empty tree while one is drawn", () => {
    const built = new Set(["dengue-denv1", "dengue-denv1-e", "measles-n450"]);
    const listed = DATASETS.map((dataset) => ({ ...dataset, currentBuild: built.has(dataset.slug) ? {} : null }));
    expect(resolveDataset(["dengue"], listed)?.slug).toBe("dengue-denv1");
    expect(resolveDataset(["dengue", "denv1"], listed)?.slug).toBe("dengue-denv1");
    // Không cây nào khớp có bản dựng: vẫn mở cây đầu tiên khớp, trang cây báo chưa có bản dựng.
    expect(resolveDataset(["dengue", "denv2"], listed)?.slug).toBe("dengue-denv2");
    expect(resolveDataset(["sars-cov-2"], listed)?.slug).toBe("sars-cov-2-vietnam");
  });

  it("finds a tree from one of its old paths, or from the start of one, so a link sent before still opens (L5)", () => {
    expect(resolveDataset(["measles", "global", "n450"], DATASETS)?.slug).toBe("measles-n450");
    expect(resolveDataset(["measles", "global"], DATASETS)?.slug).toBe("measles-n450");
    expect(resolveDataset(["sars-cov-2", "vietnam", "genome"], DATASETS)?.slug).toBe("sars-cov-2-vietnam");
    expect(resolveDataset(["measles", "n450"], DATASETS)?.slug).toBe("measles-n450");
    // Đoạn phải khớp nguyên: `/measles/n4` không phải phần đầu của `/measles/n450`.
    expect(resolveDataset(["measles", "n4"], DATASETS)).toBeNull();
    expect(resolveDataset(["measles", "global", "n450", "x"], DATASETS)).toBeNull();
  });

  it("looks at old paths only when no tree has the path, and still prefers a tree with a build", () => {
    const moved = [
      { slug: "a", path: "/zika/asia/genome", oldPaths: [], currentBuild: null },
      { slug: "b", path: "/zika/americas", oldPaths: ["/zika/asia/e"], currentBuild: {} },
      { slug: "c", path: "/zika/africa", oldPaths: ["/zika/old/one"], currentBuild: null },
      { slug: "d", path: "/zika/europe", oldPaths: ["/zika/old/two"], currentBuild: {} },
    ];
    // Cây "b" có bản dựng, nhưng `/zika/asia` là phần đầu của đường dẫn hiện hành của cây "a".
    expect(resolveDataset(["zika", "asia"], moved)?.slug).toBe("a");
    expect(resolveDataset(["zika", "asia", "e"], moved)?.slug).toBe("b");
    expect(resolveDataset(["zika", "old"], moved)?.slug).toBe("d");
  });
});

describe("withoutProvisionalTip (Phase 61, C9, V9)", () => {
  it("bỏ phần /t/S… của địa chỉ, giữ đường dẫn cây", () => {
    expect(withoutProvisionalTip("/dengue/denv1/genome/t/S0059552")).toBe("/dengue/denv1/genome");
    expect(withoutProvisionalTip("/dengue/denv1/genome/t/S0059552/")).toBe("/dengue/denv1/genome");
    expect(withoutProvisionalTip("/dengue/denv1/genome")).toBe("/dengue/denv1/genome");
    expect(withoutProvisionalTip("/mine")).toBe("/mine");
  });
});
