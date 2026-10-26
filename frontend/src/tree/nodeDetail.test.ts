import { describe, expect, it } from "vitest";

import { translate, type MessageKey } from "../i18n";
import { parseColumn } from "./columns";
import { isoDate } from "./dates";
import { smallTree } from "./fixtures";
import { detailRows, mutationTable, type DetailContext } from "./nodeDetail";
import { parseMutations } from "./mutations";
import { parseTree } from "./parse";

/**
 * Nội dung bảng chi tiết như `NodeClickedPanel` và `MutationTable` của Auspice (`infoPanels/click.js`,
 * `MutationTable.js`), so bằng bản tiếng Anh. Cây nhỏ của `fixtures.ts` (0 gốc; 1 A → 2 a1, 3 a2; 4 B → 5 b1, 6 b2,
 * 7 b3).
 */
const tree = parseTree(smallTree());
const mutations = parseMutations(
  {
    genes: ["nuc", "E"],
    nodes: [
      [1, { nuc: ["A10G", "C20T"], E: ["K5R"] }],
      [2, { nuc: ["G10A", "T30-", "T31-", "A33-"] }],
      [3, { nuc: ["C40N", "-50A"] }],
      [4, { nuc: ["C20T"], E: ["K5R"] }],
    ],
    rootSequence: { nuc: "ACGT", E: "MKV" },
  },
  tree.nodeCount,
);
const country = parseColumn(
  {
    key: "country",
    scope: "node",
    values: ["Vietnam", "Thailand"],
    codes: [0, 0, 0, 0, 1, 1, 1, 1],
    confidence: [0.6, 0.9, 1, 0.98, 0.75, 1, 1, 1],
  },
  tree,
);
const host = parseColumn({ key: "host", scope: "tip", values: ["Homo sapiens"], codes: [0, 0, -1, 0, 0] }, tree);
const t = (key: MessageKey, values?: Record<string, string | number>) => translate("en", key, values);
const context: DetailContext = {
  tree,
  tips: {
    displayName: ["a1", "a2", "b1", "b2", "b3"],
    accession: ["OQ000001", null, null, null, null],
    collectionDate: ["2015-01-01", null, null, null, null],
    authors: ["Nguyen et al", null, null, null, null],
    institution: [null, null, null, null, null],
    url: ["https://www.ncbi.nlm.nih.gov/nuccore/OQ000001", null, null, null, null],
  },
  traits: [
    { key: "country", title: "Country", column: country },
    { key: "host", title: "Host", column: host },
    { key: "region", title: "Region", column: null },
  ],
  mutations,
  t,
};

describe("bảng thông tin của bảng chi tiết", () => {
  it("tip: tên; ngày lấy mẫu; tác giả; mọi trait có giá trị; accession có liên kết", () => {
    expect(detailRows(context, 2, true)).toEqual({
      heading: "a1",
      rows: [
        { name: "Collection date", value: isoDate(2015) },
        { name: "Authors", value: "Nguyen et al" },
        // Tip chắc chắn (≥ 0,99) thì không ghi phần trăm; trait chưa tải (region) không có dòng.
        { name: "Country", value: "Vietnam" },
        { name: "Host", value: "Homo sapiens" },
        { name: "Accession", value: "OQ000001", href: "https://www.ncbi.nlm.nih.gov/nuccore/OQ000001" },
      ],
    });
  });

  it("tip có trait suy luận dưới 0,99 thì ghi phần trăm", () => {
    const rows = detailRows(context, 3, true).rows;
    expect(rows).toContainEqual({ name: "Country", value: "Vietnam (98%)" });
  });

  it("nhánh trong: tiêu đề, số tip, ngày suy luận và khoảng tin cậy, trait kèm phần trăm", () => {
    expect(detailRows(context, 1, false)).toEqual({
      heading: "Internal branch",
      rows: [
        { name: "Number of terminal tips", value: "2" },
        { name: "Inferred date", value: isoDate(2010) },
        { name: "Date Confidence Interval", value: `(${isoDate(2009)}, ${isoDate(2011)})` },
        { name: "Country", value: "Vietnam (90%)" },
      ],
    });
  });

  it("nhánh dẫn tới một tip: tiêu đề ghi tên tip, không có accession", () => {
    const branch = detailRows(context, 2, false);
    expect(branch.heading).toBe("Branch leading to a1");
    expect(branch.rows.map((row) => row.name)).not.toContain("Accession");
    expect(branch.rows[0]).toEqual({ name: "Collection date", value: isoDate(2015) });
  });
});

describe("bảng đột biến", () => {
  it("nhánh: mỗi gen một dòng (Nt trước), mỗi loại một dòng con; đột biến là nút, xếp theo vị trí", () => {
    const table = mutationTable(context, 1, false)!;
    expect(table.heading).toBe("Mutations observed on branch");
    expect(table.genes.map((gene) => [gene.label, gene.lines.map((line) => line.title)])).toEqual([
      ["Nt", ["Unique (1):", "Homoplasies (1):"]],
      ["E", ["Homoplasies (1):"]],
    ]);
    expect(table.genes[0].lines[0].items).toEqual([{ text: "A10G", gene: "nuc", position: 10 }]);
  });

  it("gap, N, undeletion gom thành vùng", () => {
    const a1 = mutationTable(context, 2, false)!;
    // T30-, T31-, A33-: hai vùng (30..31 và 33).
    expect(a1.genes[0].lines).toContainEqual({
      title: "Gaps (2 regions, 3bp):",
      items: [{ text: "30..31 (2 bp)" }, { text: "33" }],
    });
    const a2 = mutationTable(context, 3, false)!;
    expect(a2.genes[0].lines.map((line) => line.title)).toEqual([
      "Undeletions (1 regions, 1bp):",
      "Ns (1 regions, 1bp):",
    ]);
  });

  it("tip: thay đổi so với gốc, trở về gốc tách riêng; TSV có mọi dòng", () => {
    const table = mutationTable(context, 2, true)!;
    expect(table.heading).toBe("Sequence changes observed (from root)");
    expect(table.genes[0].lines.map((line) => line.title)).toEqual([
      "Changes (1):",
      "Reversions to root (1):",
      "Gaps (2 regions, 3bp):",
    ]);
    expect(table.tsv).toBe(
      ["nuc\tchanges\tC20T", "nuc\treversionsToRoot\tA10A", "nuc\tgaps\tT30-, T31-, A33-", "E\tchanges\tK5R"].join(
        "\n",
      ),
    );
    expect(table.copyLabel).toBe("Click to copy all changes to clipboard as TSV");
  });

  it("không có đột biến thì ghi không có; đột biến chưa tải thì chưa có bảng", () => {
    expect(mutationTable(context, 5, false)).toMatchObject({ heading: "No mutations observed on branch", genes: [] });
    expect(mutationTable(context, 0, true)).toMatchObject({ heading: "No sequence changes observed", genes: [] });
    expect(mutationTable({ ...context, mutations: null }, 1, false)).toBeNull();
  });
});
