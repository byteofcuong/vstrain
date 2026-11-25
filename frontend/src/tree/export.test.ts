import { describe, expect, it } from "vitest";

import { columnFromValues } from "./columns";
import {
  acknowledgementTable,
  authorTable,
  diversityTable,
  metadataTable,
  newickName,
  toNewick,
  toNexus,
  spreadsheetSafe,
  tsv,
  type TipText,
} from "./export";
import { smallTree } from "./fixtures";
import { parseTree } from "./parse";

// Tip: a1, a2, b1, b2, b3 (b3 không có ngày). Tên hiển thị có ký tự phải đặt trong nháy.
const tree = parseTree(smallTree());
const names = ["a 1", "a2", "b'1", "b2", "b3"];
const all = new Uint8Array(5).fill(1);
const tips: TipText = {
  displayName: names,
  accession: ["OR1", null, "OR3", "OR4", "OR5"],
  authors: ["Henn et al.", null, "Henn et al.", "Duong et al.", "Henn et al."],
  institution: ["Broad", null, "Broad", "Pasteur", "Broad"],
  url: ["https://www.ncbi.nlm.nih.gov/nuccore/OR1", null, null, null, null],
};

describe("newickName", () => {
  it("giữ nguyên tên an toàn; đặt trong nháy đơn tên có khoảng trắng hay ký tự của Newick, nháy bên trong nhân đôi", () => {
    expect(newickName("DENV1/VN/2019|x.1-2_a")).toBe("DENV1/VN/2019|x.1-2_a");
    expect(newickName("a 1")).toBe("'a 1'");
    expect(newickName("b'1")).toBe("'b''1'");
    for (const special of ["(", ")", ",", ":", ";", "[", "]"]) expect(newickName(`x${special}`)).toBe(`'x${special}'`);
  });
});

describe("toNewick, như treeToNewick của Auspice", () => {
  it("cây thời gian: độ dài nhánh là chênh ngày; tip không có ngày thì không ghi độ dài", () => {
    expect(toNewick(tree, all, names, "time")).toBe("(('a 1':5,a2:10):10,('b''1':7,b2:13,b3):5):0;");
  });

  it("cây độ phân kỳ: độ dài nhánh là chênh độ phân kỳ, sáu chữ số có nghĩa", () => {
    expect(toNewick(tree, all, names, "div")).toBe(
      "(('a 1':0.01,a2:0.03):0.01,('b''1':0.01,b2:0.025,b3:0.005):0.005):0;",
    );
  });

  it("phần đang lọc: gốc là tổ tiên chung của các tip đang hiện; nhánh không còn tip bị bỏ, node một con được giữ", () => {
    expect(toNewick(tree, Uint8Array.from([1, 0, 1, 0, 0]), names, "time")).toBe("(('a 1':5):10,('b''1':7):5):0;");
    expect(toNewick(tree, Uint8Array.from([1, 1, 0, 0, 0]), names, "time")).toBe("('a 1':5,a2:10):0;");
  });

  it("không tip nào đang hiện: không có cây", () => {
    expect(toNewick(tree, new Uint8Array(5), names, "time")).toBeNull();
  });
});

describe("toNexus, như treeToNexus của Auspice", () => {
  it("cây thời gian kèm chú thích ngày, khoảng tin cậy, giá trị các cột và độ phân kỳ ở mỗi node", () => {
    const country = columnFromValues("country", ["VN", "TH", "VN", null, "L[a]o=s,"]);
    const nexus = toNexus(tree, Uint8Array.from([1, 0, 0, 0, 1]), names, [country]);

    expect(nexus).toBe(
      [
        "#nexus",
        "begin trees;",
        "  tree one = (('a 1'[&num_date=2015,num_date_CI={2015,2015},country=VN,div=0.02]:5)" +
          "[&num_date=2010,num_date_CI={2009,2011},div=0.01]:10," +
          "(b3[&country=Laos,div=0.01])[&num_date=2005,num_date_CI={2004,2006},div=0.005]:5)" +
          "[&num_date=2000,num_date_CI={1998,2002},div=0]:0;",
        "end;",
      ].join("\n"),
    );
  });

  // Review 2026-11-23 và P67: `t()` của Auspice bỏ mọi ký tự từ U+0250 tới U+E007, gồm cả chữ Việt có dấu dựng sẵn
  // (U+1EA0–U+1EF9) và dấu tổ hợp. VStrain giữ chữ Việt (khác Auspice), chỉ bỏ các chữ khác ngoài Latin.
  it("giữ chữ Việt có dấu trong chú thích, bỏ chữ ngoài Latin như Auspice", () => {
    const decomposed = "Hu" + "e" + String.fromCodePoint(0x0302, 0x0301);
    const country = columnFromValues("country", ["Hồ Chí Minh", "x", "x", null, `Thừa Thiên ${decomposed} αβ`]);
    const nexus = toNexus(tree, Uint8Array.from([1, 0, 0, 0, 1]), names, [country])!;

    expect(nexus).toContain("country=Hồ Chí Minh,");
    expect(nexus).toContain(`country=Thừa Thiên ${decomposed} ,`);
  });
});

describe("ô có thể là công thức bảng tính (Phase 59, C5)", () => {
  it.each([
    ["=1+1", "'=1+1"],
    ["+1-2", "'+1-2"],
    ["-cmd", "'-cmd"],
    ["@SUM(A1)", "'@SUM(A1)"],
    ["  =1", "'  =1"],
    ["\uff1d1", "'\uff1d1"],
    ["-0.5", "-0.5"],
    ["+12", "+12"],
    ["1e-3", "1e-3"],
    ["Hà Nội", "Hà Nội"],
    ["", ""],
  ])("spreadsheetSafe(%j) là %j", (value, safe) => {
    expect(spreadsheetSafe(value)).toBe(safe);
  });

  it("tsv vô hiệu ô công thức trước khi đặt ô trong nháy kép", () => {
    expect(tsv(["name"], [['=HYPERLINK("x")'], ["\t=1"]])).toBe('name\n"\'=HYPERLINK(""x"")"\n"\'\t=1"\n');
  });
});

describe("bảng TSV của phần đang lọc", () => {
  it("tsv: tab giữa các ô; ô có tab, xuống dòng hay nháy kép thì đặt trong nháy kép", () => {
    expect(
      tsv(
        ["a", "b"],
        [
          ["x\ty", 'say "hi"'],
          ["line\nbreak", "plain"],
        ],
      ),
    ).toBe('a\tb\n"x\ty"\t"say ""hi"""\n"line\nbreak"\tplain\n');
  });

  it("metadata: một dòng mỗi tip đang hiện; ngày, các cột, tác giả, accession và đường dẫn", () => {
    const country = columnFromValues("country", ["VN", "TH", "VN", null, "LA"]);
    const table = metadataTable(tree, tips, [country], Uint8Array.from([1, 0, 0, 1, 1]));

    expect(table.header).toEqual(["strain", "date", "country", "author", "accession", "accession__url"]);
    expect(table.rows).toEqual([
      ["a 1", "2015-01-01", "VN", "Henn et al.", "OR1", "https://www.ncbi.nlm.nih.gov/nuccore/OR1"],
      ["b2", "2018-01-01", "", "Duong et al.", "OR4", ""],
      ["b3", "", "LA", "Henn et al.", "OR5", ""],
    ]);
  });

  it("tác giả: mỗi nhóm tác giả một dòng, số mẫu và tên các mẫu đang hiện", () => {
    const table = authorTable(tips, Uint8Array.from([1, 1, 1, 1, 0]));

    expect(table.header).toEqual(["Author", "n (strains)", "strains"]);
    expect(table.rows).toEqual([
      ["Henn et al.", "2", "a 1,b'1"],
      ["Duong et al.", "1", "b2"],
    ]);
  });

  it("ghi công: mỗi tip đang hiện một dòng, accession GenBank, tác giả, nơi gửi", () => {
    const table = acknowledgementTable(tips, Uint8Array.from([0, 1, 1, 0, 0]));

    expect(table.header).toEqual(["strain", "genbank_accession", "author", "institution"]);
    expect(table.rows).toEqual([
      ["a2", "", "", ""],
      ["b'1", "OR3", "Henn et al.", "Broad"],
    ]);
  });
});

describe("diversityTable: Genetic diversity data (TSV) as Auspice writes it (Phase 48, N3)", () => {
  const data = {
    positions: Int32Array.from([3, 160, 161]),
    entropy: Float32Array.from([0.1234567, 0, 0.5]),
    events: Int32Array.from([2, 0, 7]),
  };

  it("has gene, position and entropy for a gene, entropy to three decimals", () => {
    expect(diversityTable("E", data, "entropy")).toEqual({
      header: ["gene", "position", "entropy"],
      rows: [
        ["E", "3", "0.123"],
        ["E", "160", "0.000"],
        ["E", "161", "0.500"],
      ],
    });
  });

  it("has base and events for the whole genome", () => {
    expect(diversityTable("nuc", data, "events")).toEqual({
      header: ["base", "events"],
      rows: [
        ["3", "2"],
        ["160", "0"],
        ["161", "7"],
      ],
    });
  });
});
