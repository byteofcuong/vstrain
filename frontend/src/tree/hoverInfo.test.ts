import { describe, expect, it } from "vitest";

import { translate, type MessageKey } from "../i18n";
import { parseColumn } from "./columns";
import { isoDate } from "./dates";
import { smallTree } from "./fixtures";
import { branchInfo, hoverPlacement, tipInfo, type HoverContext } from "./hoverInfo";
import { parseMutations } from "./mutations";
import { parseTree } from "./parse";

/**
 * Nội dung bảng khi rê chuột như `HoverInfoPanel` (`auspice/src/components/tree/infoPanels/hover.js`), so bằng bản
 * tiếng Anh để đối chiếu thẳng với chữ của Auspice. Cây nhỏ của `fixtures.ts` (0 gốc; 1 A → 2 a1, 3 a2; 4 B → 5 b1,
 * 6 b2, 7 b3), đột biến như `mutations.test.ts`.
 */
const tree = parseTree(smallTree());
const mutations = parseMutations(
  {
    genes: ["nuc", "E"],
    nodes: [
      [1, { nuc: ["A10G", "C20T"], E: ["K5R"] }],
      [2, { nuc: ["G10A", "T30-"] }],
      [3, { nuc: ["C40N", "-50A"] }],
      [4, { nuc: ["C20T"], E: ["K5R"] }],
      [6, { nuc: ["T20C"], E: ["K7X"] }],
    ],
    rootSequence: { nuc: "ACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGTACGT", E: "MKVLK" },
  },
  tree.nodeCount,
);
const country = parseColumn(
  {
    key: "country",
    scope: "node",
    values: ["Vietnam", "Thailand"],
    codes: [0, 0, 0, 0, 1, 1, 1, 1],
    confidence: [0.6, 0.9, 1, 1, 0.75, 1, 1, 1],
    alternatives: [
      [
        ["Vietnam", 0.6],
        ["Thailand", 0.4],
      ],
      [["Vietnam", 0.9]],
      [["Vietnam", 1]],
      [["Vietnam", 1]],
      [
        ["Thailand", 0.75],
        ["Vietnam", 0.25],
      ],
      [["Thailand", 1]],
      [["Thailand", 1]],
      [["Thailand", 1]],
    ],
  },
  tree,
);
const t = (key: MessageKey, values?: Record<string, string | number>) => translate("en", key, values);
const context = (overrides: Partial<HoverContext> = {}): HoverContext => ({
  tree,
  tips: {
    displayName: ["a1", "a2", "b1", "b2", "b3"],
    accession: [null, null, null, null, null],
    collectionDate: ["2015-01-01", null, null, null, null],
    authors: ["Nguyen et al", null, null, null, null],
    institution: [null, null, null, null, null],
    url: [null, null, null, null, null],
  },
  mutations,
  mutationsFailed: false,
  colorKey: "country",
  colorColumn: country,
  colorTitle: "Country",
  t,
  ...overrides,
});
const asText = (info: ReturnType<typeof tipInfo>) => [
  info.heading,
  ...info.lines.map((line) => [line.name, line.value]),
  ...info.comments,
];

describe("bảng khi rê chuột vào tip", () => {
  it("tên; thay đổi nt và aa so với gốc; độ phân kỳ; ngày; giá trị màu; tác giả; ghi chú", () => {
    // a1: vị trí 10 trở về gốc, 20 đổi (C→T ở A), 30 thành gap; gen E: K5R ở A.
    expect(asText(tipInfo(context(), 0))).toEqual([
      "a1",
      ["Nucleotide changes:", "1 + 1 reversions to root + 1 gaps"],
      ["Amino Acid changes:", "1"],
      ["Divergence:", "0.02"],
      ["Date:", isoDate(2015)],
      ["Country:", "Vietnam"],
      ["Author:", "Nguyen et al"],
      "Click on tip to display more info",
    ]);
  });

  it("ngày của tip được suy luận (khoảng tin cậy có độ rộng): ngày suy luận, khoảng tin cậy, ngày đã khai", () => {
    const numDateLower = Float64Array.from(tree.numDateLower);
    const numDateUpper = Float64Array.from(tree.numDateUpper);
    numDateLower[2] = 2014.5;
    numDateUpper[2] = 2015.5;
    const ranged = context({ tree: { ...tree, numDateLower, numDateUpper } });
    const lines = tipInfo(ranged, 0).lines.map((line) => [line.name, line.value]);

    expect(lines).toEqual(
      expect.arrayContaining([
        ["Inferred Date:", isoDate(2015)],
        ["Date Confidence Interval:", `(${isoDate(2014.5)}, ${isoDate(2015.5)})`],
        ["Provided Date:", "2015-01-01"],
      ]),
    );
    expect(lines.map(([name]) => name)).not.toContain("Date:");
  });

  it("đột biến chưa tải thì có một dòng chờ thay cho hai dòng thay đổi", () => {
    const info = tipInfo(context({ mutations: null }), 0);
    expect(info.lines[0]).toEqual({ name: "Loading mutations…", value: null });
    expect(info.lines.map((line) => line.name)).not.toContain("Nucleotide changes:");
  });

  it("tô theo ngày thì không có dòng màu; tô theo kiểu gen thì ghi vị trí", () => {
    expect(tipInfo(context({ colorKey: "num_date", colorColumn: null }), 0).lines.map((l) => l.name)).not.toContain(
      "Country:",
    );
    const genotype = parseColumn(
      { key: "gt-E_5", scope: "node", values: ["R", "K"], codes: [1, 0, 0, 0, 0, 0, 0, 0] },
      tree,
    );
    const nt = parseColumn({ key: "gt-nuc_20", scope: "node", values: ["T"], codes: [0, 0, 0, 0, 0, 0, 0, 0] }, tree);
    expect(tipInfo(context({ colorKey: "gt-E_5", colorColumn: genotype }), 0).lines).toContainEqual({
      name: "Amino Acid at E site 5:",
      value: "R",
    });
    expect(tipInfo(context({ colorKey: "gt-nuc_20", colorColumn: nt }), 0).lines).toContainEqual({
      name: "Nucleotide at pos 20:",
      value: "T",
    });
  });

  it("tô theo cột số thì dòng màu ghi số thật của node, không ghi khoảng của legend (P73)", () => {
    const score = parseColumn(
      { key: "S1_mutations", scope: "node", type: "continuous", numbers: [0, 2, 3, 7, 1, 4, 5, null] } as never,
      tree,
    );
    const hover = context({ colorKey: "S1_mutations", colorColumn: score, colorTitle: "S1 mutations" });
    expect(tipInfo(hover, 1).lines).toContainEqual({ name: "S1 mutations:", value: "7" });
    expect(branchInfo(hover, 1, false).lines).toContainEqual({ name: "S1 mutations:", value: "2" });
    expect(tipInfo(hover, 4).lines.map((line) => line.name)).not.toContain("S1 mutations:");
  });
});

describe("bảng khi rê chuột vào nhánh", () => {
  it("số con cháu; đột biến theo loại; aa theo gen; độ phân kỳ; ngày suy luận và khoảng tin cậy; màu kèm độ tin cậy", () => {
    expect(asText(branchInfo(context(), 1, false))).toEqual([
      null,
      ["Number of descendants:", "2"],
      ["Unique Nucleotide mutations:", "A10G"],
      ["Homoplasic mutations:", "C20T"],
      ["AA mutations:", ["E:\u00a0\u00a0K5R"]],
      ["Divergence:", "1.000e-2"],
      ["Inferred Date:", isoDate(2010)],
      ["Date Confidence Interval:", `(${isoDate(2009)}, ${isoDate(2011)})`],
      ["Country (confidence):", ["Vietnam (90%)"]],
      "Click to zoom into clade",
      "Shift + Click to display more info",
    ]);
    expect(branchInfo(context(), 1, false).lines[0].padBelow).toBe(true);
  });

  it("nhánh gốc của khung đang xem: ghi chú lùi ra clade cha", () => {
    expect(branchInfo(context(), 1, true).comments[0]).toBe("Click to zoom out to parent clade");
  });

  it("nhánh dẫn tới một tip ghi tên tip; gap, N, undeletion theo vùng; trở về gốc đếm riêng", () => {
    const a1 = asText(branchInfo(context(), 2, false));
    expect(a1.slice(1, 5)).toEqual([
      ["Branch leading to a1", null],
      ["Unique Nucleotide mutations:", "G10A"],
      ["Reversions to Root:", "1"],
      ["Gaps:", "1 regions, 1bp."],
    ]);
    const a2 = branchInfo(context(), 3, false).lines.map((line) => [line.name, line.value]);
    expect(a2).toContainEqual(["Undeletions:", "1 regions, 1bp."]);
    expect(a2).toContainEqual(["Ns:", "1 regions, 1bp."]);
    // Có đột biến nt nhưng không có aa: ghi "không có đột biến aa".
    expect(a2).toContainEqual(["No amino acid mutations", null]);
  });

  it("nhánh không có đột biến nt: ghi không có; đột biến aa kết thúc bằng X không hiện", () => {
    const b1 = branchInfo(context(), 5, false).lines.map((line) => line.name);
    expect(b1).toContain("No nucleotide mutations");
    const b2 = branchInfo(context(), 6, false).lines;
    expect(b2.map((line) => line.name)).not.toContain("AA mutations:");
  });

  it("tối đa 5 đột biến nt mỗi loại, 3 aa mỗi gen, 7 gen", () => {
    const many = parseMutations(
      {
        genes: ["nuc", "G1", "G2", "G3", "G4", "G5", "G6", "G7", "G8"],
        nodes: [
          [
            1,
            {
              nuc: ["A1G", "A2G", "A3G", "A4G", "A5G", "A6G", "A7G"],
              ...Object.fromEntries(
                ["G1", "G2", "G3", "G4", "G5", "G6", "G7", "G8"].map((gene) => [gene, ["K1R", "K2R", "K3R", "K4R"]]),
              ),
            },
          ],
        ],
        rootSequence: { nuc: "AAAAAAA" },
      },
      tree.nodeCount,
    );
    const lines = branchInfo(context({ mutations: many }), 1, false).lines;
    expect(lines).toContainEqual({ name: "Unique Nucleotide mutations:", value: "A1G, A2G, A3G, A4G, A5G + 2 more" });
    const aa = lines.find((line) => line.name === "AA mutations:")!.value as string[];
    expect(aa).toHaveLength(8);
    expect(aa[0]).toBe("G1:\u00a0\u00a0K1R, K2R, K3R + 1 more");
    expect(aa[7]).toBe("(protein mutations truncated)");
  });
});

describe("vị trí và độ rộng của bảng (`Container` của hover.js)", () => {
  it("nửa trái: cách node 10 px về bên phải; nửa phải: neo mép phải", () => {
    expect(hoverPlacement(100, 50, 800, 600)).toMatchObject({ left: 110, top: 90 });
    expect(hoverPlacement(500, 50, 800, 600)).toMatchObject({ right: 310, top: 90 });
  });

  it("55% phía trên: dưới node 40 px; phần dưới: neo mép dưới, trên node 10 px", () => {
    expect(hoverPlacement(100, 400, 800, 600)).toMatchObject({ left: 110, bottom: 210 });
    expect(hoverPlacement(100, 329, 800, 600)).toMatchObject({ top: 369 });
  });

  it("rộng 200, 220, 240, 260, 280 px theo bề rộng khung cây", () => {
    expect([400, 440, 480, 520, 900].map((width) => hoverPlacement(0, 0, width, 600).width)).toEqual([
      200, 220, 240, 260, 280,
    ]);
  });
});
