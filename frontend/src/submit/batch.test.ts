import { describe, expect, it } from "vitest";

import type { BatchItem, BatchResult } from "../api";
import { BATCH_TEMPLATE, batchProblemMessage, identicalNames, mergeResults, onlyRows } from "./batch";

const item = (name: string, status: BatchItem["status"]): BatchItem => ({
  name,
  status,
  submission: null,
  problems: [],
  matches: [],
  matchCount: 0,
});

describe("onlyRows", () => {
  const fasta = "\ufeff>a mô tả\r\nACGT\r\nACGT\r\n>b\nTTTT\n>Ha\u0300\nGG\nGG\n>c\nCC\n";
  const metadata =
    "\n Name \tcollection_date\tprovince\r\na\t2024\tvn63:ha-noi\r\nb\t2024\tx\n Hà \t2025\ty\nc\t2024\tz\n";

  it("keeps only the records and the rows of the names asked for, copied as the lab wrote them", () => {
    const kept = onlyRows(fasta, metadata, ["a", "Hà"]);

    // Bản ghi nhiều dòng giữ nguyên các dòng của nó; tên so như server (NFC, bỏ khoảng trắng hai đầu).
    expect(kept.fasta).toBe(">a mô tả\nACGT\nACGT\n>Ha\u0300\nGG\nGG\n");
    expect(kept.metadata).toBe(" Name \tcollection_date\tprovince\na\t2024\tvn63:ha-noi\n Hà \t2025\ty\n");
  });

  it("finds the name column wherever it is", () => {
    const kept = onlyRows(">x\nA\n>y\nC\n", "province\tname\tcollection_date\np\tx\t2024\nq\ty\t2024\n", ["y"]);

    expect(kept).toEqual({ fasta: ">y\nC\n", metadata: "province\tname\tcollection_date\nq\ty\t2024\n" });
  });

  it("keeps nothing for a name not in the files", () => {
    expect(onlyRows(fasta, metadata, ["khong-co"])).toEqual({
      fasta: "",
      metadata: " Name \tcollection_date\tprovince\n",
    });
  });
});

describe("identicalNames", () => {
  it("lists the rows the server asked about, and only those", () => {
    const result: BatchResult = {
      items: [item("a", "submitted"), item("b", "identical"), item("c", "invalid"), item("d", "identical")],
      submitted: 1,
      refused: 3,
    };

    expect(identicalNames(result)).toEqual(["b", "d"]);
  });
});

describe("mergeResults", () => {
  it("replaces the rows sent again by their new outcome and keeps the order of the first batch", () => {
    const first: BatchResult = {
      items: [item("a", "submitted"), item("b", "identical"), item("c", "invalid"), item("d", "identical")],
      submitted: 1,
      refused: 3,
    };
    const again: BatchResult = { items: [item("b", "submitted"), item("d", "identical")], submitted: 1, refused: 1 };

    const merged = mergeResults(first, again);

    expect(merged.items.map((one) => [one.name, one.status])).toEqual([
      ["a", "submitted"],
      ["b", "submitted"],
      ["c", "invalid"],
      ["d", "identical"],
    ]);
    expect([merged.submitted, merged.refused]).toEqual([2, 2]);
  });
});

describe("batchProblemMessage", () => {
  it("has a message of its own for what only a batch can get wrong", () => {
    expect(batchProblemMessage("DUPLICATE_NAME")).toBe("batch_DUPLICATE_NAME");
    expect(batchProblemMessage("CSV_NOT_TSV")).toBe("batch_CSV_NOT_TSV"); // Phase 68 (G10)
    expect(batchProblemMessage("AMBIGUOUS_UNIT")).toBe("batch_AMBIGUOUS_UNIT");
    expect(batchProblemMessage("UNKNOWN_UNIT")).toBe("batch_UNKNOWN_UNIT");
    expect(batchProblemMessage("MISSING_COLUMN")).toBe("batch_MISSING_COLUMN");
  });

  it("uses the message of a single submission for the same rule, and a general one for a code it does not know", () => {
    expect(batchProblemMessage("SEQUENCE_TOO_SHORT")).toBe("problem_SEQUENCE_TOO_SHORT");
    expect(batchProblemMessage("A_NEW_CODE")).toBe("problem_OTHER");
    expect(batchProblemMessage(undefined)).toBe("problem_OTHER");
  });
});

describe("BATCH_TEMPLATE", () => {
  it("has the columns the server reads, tab separated", () => {
    // Cùng các cột `METADATA_COLUMNS` và `OPTIONAL_METADATA_COLUMNS` của `validate.py` (Phase 59: ba cột riêng).
    const [header, ...rows] = BATCH_TEMPLATE.split("\n").filter((line) => line !== "");
    expect(header.split("\t")).toEqual([
      "name",
      "collection_date",
      "province",
      "host",
      "district",
      "lab_code",
      "sent_by",
    ]);
    for (const row of rows) expect(row.split("\t")).toHaveLength(7);
    // Không ô nào mở đầu như một công thức bảng tính.
    expect(BATCH_TEMPLATE.split(/[\t\n]/).filter((cell) => /^[=+\-@]/.test(cell))).toEqual([]);
  });
});
