import { describe, expect, it } from "vitest";

import { DropError, parseDelimited, readDroppedMetadata, tipLookup } from "./dropped";

// Năm tip: tên hiển thị, accession, mã nội bộ.
const lookup = tipLookup(
  ["S0000001", "S0000002", "S0000003", "S0000004", "S0000005"],
  ["DENV1/VN/A/2019", "DENV1/VN/B/2020", "DENV1/TH/C/2018", "DENV1/VN/A/2019", "DENV1/LA/E/2017"],
  ["OR001", null, "OR003", "OR004", "OR005"],
);
const reserved = new Set(["country", "num_date"]);

describe("tipLookup", () => {
  it("prefers display names, then accessions, then internal codes when one string names two tips", () => {
    const both = tipLookup(["S1", "OR9"], ["OR2", "x"], ["a", "OR2"]);

    expect(both.get("OR2")).toEqual([0]);
    expect(both.get("OR9")).toEqual([1]);
  });
});

describe("parseDelimited", () => {
  it("reads quoted cells with the delimiter, quotes and line breaks inside them", () => {
    expect(parseDelimited('a,b\n"x,1","say ""hi"""\n"two\nlines",z\n', ",")).toEqual([
      ["a", "b"],
      ["x,1", 'say "hi"'],
      ["two\nlines", "z"],
    ]);
  });

  it("drops a byte order mark, carriage returns, empty lines and lines starting with #", () => {
    expect(parseDelimited("\ufeffa\tb\r\n# note\r\n\r\n1\t2\r\n", "\t")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });
});

describe("readDroppedMetadata, as handleCsvLikeDroppedFile in Auspice (Phase 49, X3)", () => {
  it("matches the first column to display names, accessions and internal codes, one column per field", () => {
    const text = [
      "strain\tlineage\tward",
      "DENV1/VN/A/2019\tL1\tW1",
      "OR003\tL2\t",
      "S0000005\tL1\tW2",
      "NOT/IN/TREE\tL3\tW3",
      "other\tL3\tW4",
    ].join("\n");
    const result = readDroppedMetadata({ name: "extra.tsv", text }, lookup, 5, reserved);

    expect(result.columns.map(({ key }) => key)).toEqual(["lineage", "ward", "extra.tsv"]);
    const lineage = result.columns[0].column;
    // Tên hiển thị trùng ở hai tip (0 và 3): cả hai nhận giá trị.
    expect(Array.from(lineage.tipCodes, (code) => (code < 0 ? null : lineage.values[code]))).toEqual([
      "L1",
      null,
      "L2",
      "L1",
      "L1",
    ]);
    // Ô trống bị bỏ qua.
    const ward = result.columns[1].column;
    expect(Array.from(ward.tipCodes, (code) => (code < 0 ? null : ward.values[code]))).toEqual([
      "W1",
      null,
      null,
      "W1",
      "W2",
    ]);
    // Cột mang tên file: các mẫu có trong file.
    const present = result.columns[2].column;
    expect(present.values).toEqual(["Mẫu có trong extra.tsv"]);
    expect(Array.from(present.tipCodes)).toEqual([0, -1, 0, 0, 0]);
    expect(result.matchedRows).toBe(3);
    expect(result.unmatched).toEqual(["NOT/IN/TREE", "other"]);
    expect(result.unmatchedRows).toBe(2);
  });

  it("detects the delimiter from the extension, else from the first line", () => {
    const comma = readDroppedMetadata({ name: "a.csv", text: "name2,x\nOR001,1\n" }, lookup, 5, reserved);
    expect(comma.columns.map(({ key }) => key)).toEqual(["x", "a.csv"]);
    const tabs = readDroppedMetadata({ name: "a.txt", text: "name2\tx\nOR001\t1\n" }, lookup, 5, reserved);
    expect(tabs.columns.map(({ key }) => key)).toEqual(["x", "a.txt"]);
  });

  it("skips the fields Auspice ignores, and latitude and longitude, and reports them", () => {
    const text = "strain,date,accession,latitude,longitude,host\nOR001,2020-01-01,OR001,10,106,human\n";
    const result = readDroppedMetadata({ name: "m.csv", text }, lookup, 5, reserved);

    expect(result.columns.map(({ key }) => key)).toEqual(["host", "m.csv"]);
    expect(result.ignored).toEqual(["date", "accession", "latitude", "longitude"]);
  });

  it("takes colours from <field>__colour, averaging several colours for one value", () => {
    const text = [
      "strain,group,group__colour",
      "OR001,a,#ff0000",
      "OR004,a,#0000ff",
      "OR003,b,#00ff00",
      "OR005,c,not-a-colour",
    ].join("\n");
    const result = readDroppedMetadata({ name: "c.csv", text }, lookup, 5, reserved);
    const group = result.columns[0].column;

    expect(result.columns.map(({ key }) => key)).toEqual(["group", "c.csv"]);
    expect(group.colors).toEqual({ a: "#800080", b: "#00ff00" });
  });

  it("keeps the columns of the build: a field with the same key carries the file name", () => {
    const text = "strain,country\nOR001,Vietnam\n";
    const result = readDroppedMetadata({ name: "c.csv", text }, lookup, 5, reserved);

    expect(result.columns.map(({ key }) => key)).toEqual(["country (c.csv)", "c.csv"]);
  });

  it("refuses a file with no row matching the tree, or with no usable column", () => {
    const code = (text: string) => {
      try {
        readDroppedMetadata({ name: "x.csv", text }, lookup, 5, reserved);
      } catch (error) {
        return error instanceof DropError ? error.code : "other";
      }
      return "accepted";
    };

    expect(code("strain,a\nnope,1\n")).toBe("noMatch");
    expect(code("strain,date\nOR001,2020\n")).toBe("noColumns");
    expect(code("strain,a\nOR001,\n")).toBe("noColumns");
    expect(code("")).toBe("empty");
  });

  it("lists at most ten unmatched names", () => {
    const rows = Array.from({ length: 15 }, (_, k) => `missing${k},1`);
    const text = ["strain,a", "OR001,1", ...rows].join("\n");
    const result = readDroppedMetadata({ name: "x.csv", text }, lookup, 5, reserved);

    expect(result.unmatchedRows).toBe(15);
    expect(result.unmatched).toHaveLength(10);
  });
});
