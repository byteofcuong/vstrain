import { describe, expect, it } from "vitest";

import { smallTree } from "../tree/fixtures";
import { parseTree } from "../tree/parse";
import {
  buildTree,
  columnBuffers,
  DatasetLoadError,
  fileUrl,
  loadColumn,
  loadManifest,
  loadFrequencies,
  loadMeta,
  loadMutations,
  loadTips,
  treeBuffers,
  type FetchJson,
  type Manifest,
} from "./load";
import { columnFromValues } from "../tree/columns";
import { searchTips, searchTraits } from "./search";

const MANIFEST_URL = "/builds/dengue-denv1/b000001/p-0123456789ab/manifest.json";
const BASE = "/builds/dengue-denv1/b000001/p-0123456789ab/";

function manifest(): Manifest {
  const entry = (path: string) => ({ path, bytes: 1, sha256: "0".repeat(64) });
  return {
    format: 2,
    dataset: { slug: "dengue-denv1", title: "DENV1", pathogen: "dengue", serotype: "denv1", gene: "genome" },
    build: { id: 1, createdAt: "2026-10-12T08:31:44+00:00" },
    counts: { nodes: 8, tips: 5 },
    files: {
      tree: entry("tree.json"),
      tips: entry("tips.json"),
      meta: entry("meta.json"),
      mutations: entry("mutations.json"),
      entropy: entry("entropy.json"),
      frequencies: entry("frequencies.json"),
      auspice: entry("auspice.json"),
    },
    columns: [
      {
        key: "clade",
        scope: "node",
        type: "categorical",
        source: "workflow",
        title: { vi: "Genotype", en: "Genotype" },
        valueCount: 2,
        hasConfidence: false,
        file: entry("col.clade.json"),
      },
      {
        key: "country",
        scope: "tip",
        type: "categorical",
        source: "workflow",
        title: { vi: "Country", en: "Country" },
        valueCount: 2,
        hasConfidence: false,
        file: entry("col.country.json"),
      },
    ],
    skippedColorings: [],
    contentHash: "0".repeat(64),
  };
}

/** Một "máy chủ" trong bộ nhớ: trả nội dung theo URL và ghi lại những URL đã được hỏi. */
function server(files: Record<string, unknown>): { get: FetchJson; asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    get: async (url) => {
      asked.push(url);
      if (!(url in files)) throw new DatasetLoadError(`${url}: HTTP 404`);
      return files[url];
    },
  };
}

describe("fileUrl", () => {
  it("resolves a file of the manifest next to the manifest", () => {
    expect(fileUrl(MANIFEST_URL, "tree.json")).toBe(`${BASE}tree.json`);
    expect(fileUrl(MANIFEST_URL, "col.country.json")).toBe(`${BASE}col.country.json`);
  });

  it.each([
    "../secret.json",
    "sub/tree.json",
    "/etc/passwd",
    "https://example.org/tree.json",
    "//example.org/x",
    "",
    ".hidden",
    "a b.json",
    "tree.json?x=1",
    "a\\b.json",
  ])("refuses %j, which is not a bare file name", (path) => {
    expect(() => fileUrl(MANIFEST_URL, path)).toThrow(DatasetLoadError);
  });
});

describe("loading a published dataset", () => {
  it("rejects a manifest of a format it does not know, including the first format", async () => {
    for (const format of [1, 3]) {
      const { get } = server({ [MANIFEST_URL]: { ...manifest(), format } });

      await expect(loadManifest(get, MANIFEST_URL)).rejects.toThrow(`Unsupported dataset format: ${format}`);
    }
  });

  it("offers dictionary encoded columns and continuous ones (P73), not temporal ones", async () => {
    const withNumbers = manifest();
    withNumbers.columns.push({ ...withNumbers.columns[1], key: "coverage", type: "continuous", valueCount: null });
    withNumbers.columns.push({ ...withNumbers.columns[1], key: "sampled", type: "temporal", valueCount: null });
    const { get } = server({ [MANIFEST_URL]: withNumbers });

    const loaded = await loadManifest(get, MANIFEST_URL);

    expect(loaded.columns.map((column) => column.key)).toEqual(["clade", "country", "coverage"]);
  });

  it("rejects something that is not a manifest at all", async () => {
    const { get } = server({ [MANIFEST_URL]: null });

    await expect(loadManifest(get, MANIFEST_URL)).rejects.toThrow(DatasetLoadError);
  });

  it("builds the tree and checks it against the counts of the manifest", () => {
    expect(buildTree(smallTree(), manifest()).tipCount).toBe(5);

    const wrong = manifest();
    wrong.counts.tips = 6;
    expect(() => buildTree(smallTree(), wrong)).toThrow("does not match the counts");
  });

  it("loads the tip names and rejects a file of the wrong length", async () => {
    const tips = {
      displayName: ["a", "b", "c", "d", "e"],
      accession: [null, "X1", null, null, null],
      collectionDate: ["2019-XX-XX", null, null, null, null],
      authors: [null, "Nguyen et al.", null, null, null],
      institution: [null, null, null, null, null],
      url: [null, "https://www.ncbi.nlm.nih.gov/nuccore/X1", null, null, null],
    };
    const good = server({ [`${BASE}tips.json`]: tips });
    const short = server({ [`${BASE}tips.json`]: { ...tips, accession: ["X1"] } });

    await expect(loadTips(good.get, MANIFEST_URL, manifest())).resolves.toEqual(tips);
    await expect(loadTips(short.get, MANIFEST_URL, manifest())).rejects.toThrow("accession must have 5 entries");
    const noAuthors = server({ [`${BASE}tips.json`]: { ...tips, authors: undefined } });
    await expect(loadTips(noAuthors.get, MANIFEST_URL, manifest())).rejects.toThrow("authors must have 5 entries");
  });

  it("loads a column from the file the manifest names for it", async () => {
    const tree = parseTree(smallTree());
    const { get, asked } = server({
      [`${BASE}col.country.json`]: {
        key: "country",
        scope: "tip",
        values: ["Vietnam", "Thailand"],
        codes: [0, 0, 1, -1, 0],
      },
    });

    const column = await loadColumn(get, MANIFEST_URL, manifest(), tree, "country");

    expect(asked).toEqual([`${BASE}col.country.json`]);
    expect(Array.from(column.counts)).toEqual([3, 1]);
  });

  it("trusts the manifest, not the column file, about what the column is", async () => {
    const tree = parseTree(smallTree());
    // File tự nhận là cột theo tip tên "country"; manifest nói đây là cột "clade" theo node.
    const { get } = server({
      [`${BASE}col.clade.json`]: {
        key: "country",
        scope: "tip",
        values: ["I", "II"],
        codes: [-1, 0, 0, 0, 1, 1, 1, 1],
      },
    });

    const column = await loadColumn(get, MANIFEST_URL, manifest(), tree, "clade");

    expect(column.key).toBe("clade");
    expect(column.nodeCodes).not.toBeNull();
    expect(Array.from(column.tipCodes)).toEqual([0, 0, 1, 1, 1]);
  });

  it("refuses a column the manifest does not list, without asking the server", async () => {
    const { get, asked } = server({});

    await expect(loadColumn(get, MANIFEST_URL, manifest(), parseTree(smallTree()), "../secret")).rejects.toThrow(
      "No column named",
    );
    expect(asked).toEqual([]);
  });

  it("refuses a manifest whose file name points somewhere else", async () => {
    const hostile = manifest();
    hostile.columns[1].file.path = "https://example.org/col.country.json";
    const { get, asked } = server({});

    await expect(loadColumn(get, MANIFEST_URL, hostile, parseTree(smallTree()), "country")).rejects.toThrow(
      "Unexpected file name",
    );
    expect(asked).toEqual([]);
  });
});

describe("transfer lists", () => {
  it("lists each buffer of a tree exactly once", () => {
    const buffers = treeBuffers(parseTree(smallTree()));

    expect(buffers).toHaveLength(9);
    expect(new Set(buffers).size).toBe(9);
  });

  it("lists each buffer of a column exactly once, for both kinds of column", async () => {
    const tree = parseTree(smallTree());
    const { get } = server({
      [`${BASE}col.country.json`]: { key: "country", scope: "tip", values: ["A"], codes: [0, 0, 0, -1, 0] },
      [`${BASE}col.clade.json`]: {
        key: "clade",
        scope: "node",
        values: ["I"],
        codes: [0, 0, 0, 0, 0, 0, 0, 0],
        confidence: [1, 1, null, null, 1, null, null, null],
      },
    });

    const byTip = columnBuffers(await loadColumn(get, MANIFEST_URL, manifest(), tree, "country"));
    const byNode = columnBuffers(await loadColumn(get, MANIFEST_URL, manifest(), tree, "clade"));

    expect(new Set(byTip).size).toBe(byTip.length);
    expect(byTip).toHaveLength(2);
    expect(new Set(byNode).size).toBe(byNode.length);
    expect(byNode).toHaveLength(4); // mã theo tip, số đếm, mã theo node, độ tin cậy
  });

  it("lists the numbers of a continuous column once, whether by tip or by node (P73)", async () => {
    const tree = parseTree(smallTree());
    const withNumbers = manifest();
    for (const [key, scope] of [
      ["score", "tip"],
      ["s1", "node"],
    ] as const) {
      withNumbers.columns.push({
        ...withNumbers.columns[1],
        key,
        scope,
        type: "continuous",
        valueCount: null,
        file: { ...withNumbers.columns[1].file, path: `col.${key}.json` },
      });
    }
    const { get } = server({
      [`${BASE}col.score.json`]: { key: "score", scope: "tip", type: "continuous", numbers: [1, 2, null, 4, 5] },
      [`${BASE}col.s1.json`]: { key: "s1", scope: "node", type: "continuous", numbers: [0, 1, 2, 3, 4, 5, 6, 7] },
    });

    const byTip = columnBuffers(await loadColumn(get, MANIFEST_URL, withNumbers, tree, "score"));
    const byNode = columnBuffers(await loadColumn(get, MANIFEST_URL, withNumbers, tree, "s1"));

    expect(new Set(byTip).size).toBe(byTip.length);
    expect(byTip).toHaveLength(3); // mã theo tip, số đếm, số
    expect(new Set(byNode).size).toBe(byNode.length);
    expect(byNode).toHaveLength(5); // mã theo tip, số đếm, mã theo node, số theo node, số theo tip
  });
});

describe("searchTips", () => {
  const tips = {
    displayName: ["DENV-1/VN/BID-V3982/2008", "Hà_Nội/01/2024", "Brun2014", "ThD1_0442_80", "hà_nội/02/2024"],
    accession: ["GU131755", null, "KR919820", "AY732474", "gu131999"],
    collectionDate: [null, null, null, null, null],
    authors: [null, null, null, null, null],
    institution: [null, null, null, null, null],
    url: [null, null, null, null, null],
  };

  it("matches the name or the accession, ignoring case", () => {
    expect(searchTips(tips, "gu131", 10)).toEqual({ matches: [0, 4], total: 2 });
    expect(searchTips(tips, "HÀ_NỘI", 10)).toEqual({ matches: [1, 4], total: 2 });
    expect(searchTips(tips, "brun", 10)).toEqual({ matches: [2], total: 1 });
  });

  it("keeps the first matches in tree order and still counts the rest", () => {
    expect(searchTips(tips, "20", 2)).toEqual({ matches: [0, 1], total: 4 });
  });

  it("does not search for fewer than two characters, ignoring surrounding spaces", () => {
    expect(searchTips(tips, "  b ", 10)).toEqual({ matches: [], total: 0 });
    expect(searchTips(tips, "", 10)).toEqual({ matches: [], total: 0 });
    expect(searchTips(tips, "  br  ", 10)).toEqual({ matches: [2], total: 1 });
  });

  it("treats the query as plain text, not as a pattern", () => {
    expect(searchTips(tips, ".*", 10)).toEqual({ matches: [], total: 0 });
    expect(searchTips(tips, "D1_", 10)).toEqual({ matches: [3], total: 1 });
  });
});

describe("searchTraits", () => {
  const authors = columnFromValues("authors", ["Nguyen et al.", null, "Bui et al.", "Nguyen T et al.", "Bui et al."]);
  const country = columnFromValues("country", ["Vietnam", "Thailand", "Vietnam", "Laos", null]);

  it("finds the tips whose value of a column contains the query, and says which column matched", () => {
    expect(searchTraits([authors, country], "nguyen", 10)).toEqual({
      matches: [
        { tip: 0, key: "authors", label: "Nguyen et al." },
        { tip: 3, key: "authors", label: "Nguyen T et al." },
      ],
      total: 2,
    });
  });

  it("lists a tip once, under the first column that matched, in tree order", () => {
    const both = [
      columnFromValues("a", ["qqa", "qqb", null, null, null]),
      columnFromValues("b", [null, "qqc", "qqd", null, null]),
    ];
    expect(searchTraits(both, "qq", 10).matches.map((match) => [match.tip, match.key])).toEqual([
      [0, "a"],
      [1, "a"],
      [2, "b"],
    ]);
  });

  it("keeps the first matches and counts the rest; short queries find nothing", () => {
    expect(searchTraits([country], "a", 10)).toEqual({ matches: [], total: 0 });
    const found = searchTraits([country], "ai", 1);
    expect(found.matches).toEqual([{ tip: 1, key: "country", label: "Thailand" }]);
    expect(found.total).toBe(1);
    expect(searchTraits([country], "am", 1).total).toBe(2);
  });
});

describe("loadMutations", () => {
  it("reads the mutation file named in the manifest, checked against the tree", async () => {
    const tree = parseTree(smallTree());
    const { get, asked } = server({
      [`${BASE}mutations.json`]: { genes: ["nuc"], nodes: [[1, { nuc: ["A10G"] }]], rootSequence: { nuc: "A" } },
    });

    const mutations = await loadMutations(get, MANIFEST_URL, manifest(), tree.nodeCount);

    expect(asked).toEqual([`${BASE}mutations.json`]);
    expect(mutations.byNode[1]).toEqual({ nuc: ["A10G"] });
    expect(mutations.observed.get("nuc:A10G")).toBe(1);
  });

  it("refuses a mutation file that names a node the tree does not have", async () => {
    const { get } = server({
      [`${BASE}mutations.json`]: { genes: ["nuc"], nodes: [[8, { nuc: ["A10G"] }]], rootSequence: {} },
    });

    await expect(loadMutations(get, MANIFEST_URL, manifest(), 8)).rejects.toThrow("not in the tree");
  });
});

describe("loadFrequencies", () => {
  it("reads the frequency file named in the manifest, one row per tip", async () => {
    const { get, asked } = server({
      [`${BASE}frequencies.json`]: {
        pivots: [2019, 2020],
        tips: [
          [0.1, 0],
          [0, 0.2],
          [0, 0],
          [0.3, 0.3],
          [0, 0],
        ],
      },
    });

    const frequencies = await loadFrequencies(get, MANIFEST_URL, manifest(), 5);

    expect(asked).toEqual([`${BASE}frequencies.json`]);
    expect(Array.from(frequencies!.pivots)).toEqual([2019, 2020]);
    expect(frequencies!.values[3 * 2 + 1]).toBeCloseTo(0.3);
  });

  it("gives nothing, without asking the server, when the build has no frequencies", async () => {
    const { get, asked } = server({});
    const files = { ...manifest().files };
    delete files.frequencies;

    expect(await loadFrequencies(get, MANIFEST_URL, { ...manifest(), files }, 5)).toBeNull();
    expect(asked).toEqual([]);
  });

  it("refuses a frequency file whose rows do not match the tips of the tree", async () => {
    const { get } = server({ [`${BASE}frequencies.json`]: { pivots: [2019], tips: [[0.1]] } });

    await expect(loadFrequencies(get, MANIFEST_URL, manifest(), 5)).rejects.toThrow("expected 5 tips");
  });
});

describe("loadMeta", () => {
  it("keeps the fields the page frame shows, as text, and drops anything of the wrong kind", async () => {
    const { get } = server({
      [`${BASE}meta.json`]: {
        title: "Real-time tracking of dengue virus evolution",
        updated: "2026-10-23",
        maintainers: [{ name: "the Nextstrain team", url: "https://nextstrain.org/team" }, { name: 3 }],
        dataProvenance: [{ name: "GenBank", url: "https://www.ncbi.nlm.nih.gov/genbank/" }],
        warning: "Data are preliminary",
        workflow: { commit: "f6bb8a3", repository: "nextstrain/dengue" },
        description: "We gratefully acknowledge the authors.",
        toolVersions: {},
      },
    });

    expect(await loadMeta(get, MANIFEST_URL, manifest())).toEqual({
      updated: "2026-10-23",
      maintainers: [{ name: "the Nextstrain team", url: "https://nextstrain.org/team" }],
      dataProvenance: [{ name: "GenBank", url: "https://www.ncbi.nlm.nih.gov/genbank/" }],
      warning: "Data are preliminary",
      workflowCommit: "f6bb8a3",
      workflowRepository: "nextstrain/dengue",
      genomeAnnotations: {},
    });
  });

  it("gives empty fields for a meta file without them, and refuses a link that is not http(s)", async () => {
    const { get } = server({
      [`${BASE}meta.json`]: {
        warning: null,
        workflow: { commit: null, repository: "../../evil" },
        maintainers: [{ name: "x", url: "javascript:alert(1)" }],
      },
    });

    expect(await loadMeta(get, MANIFEST_URL, manifest())).toEqual({
      updated: null,
      maintainers: [{ name: "x", url: null }],
      dataProvenance: [],
      warning: null,
      workflowCommit: null,
      workflowRepository: null,
      genomeAnnotations: {},
    });
  });

  it("keeps the genes of the genome annotations in their order, and drops an entry that is not a gene (Phase 39)", async () => {
    const { get } = server({
      [`${BASE}meta.json`]: {
        genomeAnnotations: {
          nuc: { start: 1, end: 10735, strand: "+", type: "source", seqid: "reference.gb" },
          C: { start: 95, end: 436, strand: "+", type: "CDS" },
          E: { start: 936, end: 2420, strand: "-" },
          broken: { start: "1", end: 9 },
          backwards: { start: 50, end: 10, strand: "+" },
        },
      },
    });

    const { genomeAnnotations } = await loadMeta(get, MANIFEST_URL, manifest());

    expect(genomeAnnotations).toEqual({
      nuc: { start: 1, end: 10735, strand: "+" },
      C: { start: 95, end: 436, strand: "+" },
      E: { start: 936, end: 2420, strand: "-" },
    });
    expect(Object.keys(genomeAnnotations)).toEqual(["nuc", "C", "E"]);
  });

  it.each(["../evil", "nextstrain/..", "https://github.com/x", "nextstrain"])(
    "refuses %s as the workflow repository",
    async (repository) => {
      const { get } = server({ [`${BASE}meta.json`]: { workflow: { commit: "f6bb8a3", repository } } });

      expect((await loadMeta(get, MANIFEST_URL, manifest())).workflowRepository).toBeNull();
    },
  );
});
