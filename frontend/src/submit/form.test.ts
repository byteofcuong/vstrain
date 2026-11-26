import { describe, expect, it } from "vitest";

import type { AdminUnit, SubmissionStage } from "../api";
import { translate, type MessageKey } from "../i18n";
import { ApiError } from "../api";
import {
  MAX_HIDE_REASON,
  canCorrect,
  canDelete,
  canPublish,
  deleteRefusal,
  hideReasonTooLong,
  lastPageOffset,
  offsetOf,
  pagingKey,
  correctionMessage,
  droppedReasonKey,
  identicalSamples,
  identicalSampleNote,
  kindLabel,
  isLimit,
  limitMessage,
  problemMessage,
  provincesOn,
  readCollectionDate,
  rejectionMessage,
  typedDate,
} from "./form";

describe("readCollectionDate", () => {
  it("reads a day, a month or a year, with the days each one could mean", () => {
    expect(readCollectionDate("day", "2024-01-15")).toEqual({
      value: "2024-01-15",
      first: "2024-01-15",
      last: "2024-01-15",
    });
    expect(readCollectionDate("month", "2024-02")).toEqual({
      value: "2024-02",
      first: "2024-02-01",
      last: "2024-02-29",
    });
    expect(readCollectionDate("month", "2023-02")?.last).toBe("2023-02-28");
    expect(readCollectionDate("month", "2024-12")?.last).toBe("2024-12-31");
    expect(readCollectionDate("year", " 2023 ")).toEqual({ value: "2023", first: "2023-01-01", last: "2023-12-31" });
  });

  it("gives nothing for text that is empty, of another precision, or not a real date", () => {
    for (const [precision, typed] of [
      ["day", ""],
      ["day", "2024-01"],
      ["day", "2024-02-30"],
      ["day", "2024-13-01"],
      ["day", "2024-00-10"],
      ["day", "2024-01-00"],
      ["day", "15/01/2024"],
      ["month", "2024"],
      ["month", "2024-13"],
      ["month", "2024-00"],
      ["month", "2024-01-15"],
      ["year", "24"],
      ["year", "2024-01"],
      ["year", "năm nay"],
    ] as const) {
      expect(readCollectionDate(precision, typed), `${precision} ${typed}`).toBeNull();
    }
  });
});

function unit(code: string, nameVi: string, changes: Partial<AdminUnit> = {}): AdminUnit {
  const old = code.startsWith("vn63:");
  return {
    code,
    level: "province",
    unitSet: old ? "vn63" : "vn34",
    nameVi,
    nameEn: nameVi,
    parentCode: null,
    successorCode: null,
    validFrom: old ? null : "2025-07-01",
    validTo: old ? "2025-06-30" : null,
    ...changes,
  };
}

const UNITS = [
  unit("vn63:ha-noi", "Hà Nội"),
  unit("vn63:an-giang", "An Giang"),
  unit("vn63:dak-lak", "Đắk Lắk"),
  unit("vn34:ha-noi", "Hà Nội"),
  unit("vn34:dak-lak", "Đắk Lắk"),
  unit("vnr:red-river-delta", "Đồng bằng sông Hồng", {
    level: "region",
    unitSet: null,
    validFrom: null,
    validTo: null,
  }),
];
const codes = (precision: "day" | "month" | "year", typed: string) =>
  provincesOn(UNITS, readCollectionDate(precision, typed)!).map((one) => one.code);

describe("provincesOn", () => {
  it("offers the 63 provinces up to 30 June 2025 and the 34 units from 1 July 2025", () => {
    expect(codes("day", "2025-06-30")).toEqual(["vn63:an-giang", "vn63:dak-lak", "vn63:ha-noi"]);
    expect(codes("day", "2025-07-01")).toEqual(["vn34:dak-lak", "vn34:ha-noi"]);
    expect(codes("year", "2019")).toEqual(["vn63:an-giang", "vn63:dak-lak", "vn63:ha-noi"]);
    expect(codes("month", "2026-01")).toEqual(["vn34:dak-lak", "vn34:ha-noi"]);
  });

  it("offers both sets when the date could fall on either side of the merger", () => {
    expect(codes("year", "2025")).toHaveLength(5);
    expect(codes("month", "2025-06")).toHaveLength(3);
    expect(codes("month", "2025-07")).toHaveLength(2);
  });

  it("lists provinces only, in Vietnamese alphabetical order", () => {
    // "Đ" đứng sau "D" và trước "E" trong tiếng Việt, không phải ở cuối bảng như khi xếp theo mã ký tự.
    expect(provincesOn(UNITS, readCollectionDate("year", "2019")!).map((one) => one.nameVi)).toEqual([
      "An Giang",
      "Đắk Lắk",
      "Hà Nội",
    ]);
  });
});

describe("problemMessage and rejectionMessage", () => {
  const SERVER_CODES = [
    "NOT_FASTA",
    "MULTIPLE_SEQUENCES",
    "EMPTY_SEQUENCE",
    "INVALID_CHARACTERS",
    "SEQUENCE_TOO_SHORT",
    "SEQUENCE_TOO_LONG",
    "TOO_FEW_KNOWN_BASES",
    "FASTA_TOO_LARGE",
    "INVALID_NAME",
    "INVALID_DATE",
    "DATE_IN_FUTURE",
    "INVALID_HOST",
    "UNKNOWN_UNIT",
    "UNIT_NOT_VALID_ON_DATE",
  ];

  it("has its own wording, in both languages, for every code the server sends", () => {
    const keys = SERVER_CODES.map((code) => problemMessage(code));
    expect(keys).toEqual(SERVER_CODES.map((code) => `problem_${code}`));
    for (const key of keys) {
      const [vi, en] = [translate("vi", key), translate("en", key)];
      expect(vi.length).toBeGreaterThan(5);
      expect(en).not.toBe(vi);
    }
    expect(new Set(keys.map((key) => translate("vi", key))).size).toBe(keys.length);
  });

  it("falls back to general wording for a code it does not know, or none at all", () => {
    expect(problemMessage("SOMETHING_NEW")).toBe("problem_OTHER");
    expect(problemMessage(undefined)).toBe("problem_OTHER");
    expect(problemMessage("OTHER")).toBe("problem_OTHER");
    expect(problemMessage("constructor")).toBe("problem_OTHER");
  });

  it("explains each reason a sample can be rejected for", () => {
    expect(rejectionMessage("NOT_THIS_PATHOGEN")).toBe("reject_NOT_THIS_PATHOGEN");
    expect(rejectionMessage("NOT_GENOME_OR_E")).toBe("reject_NOT_GENOME_OR_E");
    // Mẫu bị từ chối theo ngưỡng cũ (trước Phase 54) vẫn có lời giải thích.
    expect(rejectionMessage("TOO_FEW_VALID_SITES")).toBe("reject_TOO_FEW_VALID_SITES");
    expect(rejectionMessage("SOMETHING_NEW")).toBe("reject_OTHER");
    expect(rejectionMessage(null)).toBe("reject_OTHER");
    const keys: MessageKey[] = [
      "reject_NOT_THIS_PATHOGEN",
      "reject_NOT_GENOME_OR_E",
      "reject_TOO_FEW_VALID_SITES",
      "reject_OTHER",
    ];
    expect(new Set(keys.map((key) => translate("vi", key))).size).toBe(4);
  });

  it("names the kind of an accepted sequence", () => {
    expect(kindLabel("genome")).toEqual({ key: "kind_genome" });
    expect(kindLabel("E")).toEqual({ key: "kind_E" });
    expect(kindLabel("NS1")).toEqual({ key: "kind_gene", gene: "NS1" });
    expect(translate("vi", "kind_E")).toBe("Gen E");
    expect(translate("en", "kind_gene", { gene: "NS1" })).toBe("NS1 gene");
  });

  it("says why the last build left a sample out, and treats a reason it does not know as unknown", () => {
    expect(droppedReasonKey("clock_filter")).toBe("droppedReason_clock_filter");
    expect(droppedReasonKey("no_room")).toBe("droppedReason_no_room");
    expect(droppedReasonKey("something_new")).toBe("droppedReason_unknown");
    expect(droppedReasonKey("constructor")).toBe("droppedReason_unknown");
    const keys = ["no_room", "gene_cut", "filtered", "clock_filter", "unknown"].map(droppedReasonKey);
    expect(new Set(keys.map((key) => translate("vi", key, { title: "x" }))).size).toBe(5);
  });

  it("tells waiting a moment from waiting until tomorrow when the server takes no more samples", () => {
    expect(limitMessage("TOO_MANY_PENDING")).toBe("submitTooMany");
    expect(limitMessage("TOO_MANY_TODAY")).toBe("submitTooManyToday");
    // Một trần mà giao diện chưa biết: lời khuyên chờ rồi nộp lại vẫn đúng.
    expect(limitMessage("SOMETHING_NEW")).toBe("submitTooMany");
    expect(translate("vi", "submitTooManyToday")).not.toBe(translate("vi", "submitTooMany"));
  });

  it("tells an account without a lab that it cannot submit, and why", () => {
    // Phase 58: 403 `NO_LAB` từ chối cả lần nộp như một trần, không vì nội dung của mẫu.
    expect(isLimit(403, "NO_LAB")).toBe(true);
    expect(isLimit(429, "TOO_MANY_TODAY")).toBe(true);
    expect(isLimit(403, "FORBIDDEN")).toBe(false);
    expect(limitMessage("NO_LAB")).toBe("submitNoLab");
    expect(translate("vi", "submitNoLab")).toContain("phòng");
  });

  it("has words for every stage a submitted sample can be in", () => {
    const stages: SubmissionStage[] = [
      "processing",
      "failed",
      "rejected",
      "hidden",
      "accepted",
      "full",
      "placement_failed",
      "placed",
      "in_tree",
    ];
    for (const lang of ["vi", "en"] as const) {
      const words = stages.map((stage) => translate(lang, `stage_${stage}`));
      expect(new Set(words).size).toBe(stages.length);
    }
  });
});

describe("typedDate", () => {
  it("turns a stored collection date back into what the form holds, at the precision the lab gave", () => {
    expect(typedDate("2024-01-15")).toEqual({ precision: "day", text: "2024-01-15" });
    expect(typedDate("2024-01-XX")).toEqual({ precision: "month", text: "2024-01" });
    expect(typedDate("2024-XX-XX")).toEqual({ precision: "year", text: "2024" });
  });

  it("gives back a date the form reads as the same stored value", () => {
    for (const stored of ["2024-02-29", "2023-12-XX", "1999-XX-XX"]) {
      const typed = typedDate(stored);
      expect(typed).not.toBeNull();
      if (typed) expect(readCollectionDate(typed.precision, typed.text)?.value).toBe(typed.text);
    }
  });

  it("gives nothing for a date that is missing or in a shape the form cannot hold", () => {
    for (const stored of [null, "", "XXXX-XX-XX", "2024-XX-15", "15/01/2024", "2024", "2024-01-15T00:00"]) {
      expect(typedDate(stored), String(stored)).toBeNull();
    }
  });
});

describe("canCorrect", () => {
  it("lets a lab correct a sample once it is accepted and nothing is still running for it", () => {
    const yes: SubmissionStage[] = ["accepted", "full", "placement_failed", "placed", "in_tree"];
    const no: SubmissionStage[] = ["processing", "failed", "rejected", "hidden"];
    for (const stage of yes) expect(canCorrect({ status: "accepted", stage }), stage).toBe(true);
    for (const stage of no)
      expect(canCorrect({ status: stage === "processing" ? "accepted" : stage, stage })).toBe(false);
    // Tình trạng mà giao diện chưa biết (server mới hơn): không mời sửa thứ chưa chắc sửa được.
    expect(canCorrect({ status: "accepted", stage: "something_new" as SubmissionStage })).toBe(false);
  });
});

describe("correctionMessage", () => {
  it("says why a correction was not taken, in words of its own for each reason", () => {
    const keys = ["SAMPLE_BEING_CHECKED", "SAMPLE_NOT_EDITABLE", "SUBMISSION_NOT_FOUND", "FORBIDDEN"].map(
      correctionMessage,
    );
    expect(new Set(keys).size).toBe(4);
    expect(keys).not.toContain("editFailed");
    for (const lang of ["vi", "en"] as const) {
      expect(new Set(keys.map((key) => translate(lang, key))).size).toBe(4);
    }
    expect(correctionMessage("SOMETHING_NEW")).toBe("editFailed");
    expect(correctionMessage("constructor")).toBe("editFailed");
  });
});

describe("identicalSamples", () => {
  const mine = { displayName: "Mẫu cũ", source: "submission", mine: true, internalId: "S0000001", accession: null };
  const genbank = { displayName: "DENV1/VN/2019", source: "genbank", mine: false, internalId: null, accession: "OQ1" };
  const refusal = (extra: Record<string, unknown>) => new ApiError(409, "IDENTICAL_SEQUENCE", "Identical", [], extra);

  it("reads the samples a refusal names and how many there are in all", () => {
    expect(identicalSamples(refusal({ matches: [mine, genbank], matchCount: 7 }))).toEqual({
      matches: [mine, genbank],
      total: 7,
    });
  });

  it("is not fooled by another refusal or by an answer it cannot read", () => {
    expect(
      identicalSamples(new ApiError(409, "SOMETHING_ELSE", "x", [], { matches: [mine], matchCount: 1 })),
    ).toBeNull();
    expect(identicalSamples(refusal({}))).toBeNull();
    expect(identicalSamples(refusal({ matches: "nope", matchCount: 1 }))).toBeNull();
    // Một mục không đọc được bị bỏ, các mục khác vẫn được nêu; tổng số không bao giờ nhỏ hơn số mục.
    expect(identicalSamples(refusal({ matches: [mine, { displayName: 3 }], matchCount: "x" }))).toEqual({
      matches: [mine],
      total: 1,
    });
  });
});

describe("identicalSampleNote", () => {
  it("says whose sample it is, in the words a lab would use", () => {
    const vi = (note: ReturnType<typeof identicalSampleNote>) => translate("vi", note.key, note.values);
    expect(
      vi(
        identicalSampleNote({
          displayName: "a",
          source: "submission",
          mine: true,
          internalId: "S0000001",
          accession: null,
        }),
      ),
    ).toBe("mẫu phòng bạn đã nộp, mã S0000001");
    expect(
      vi(identicalSampleNote({ displayName: "a", source: "genbank", mine: false, internalId: null, accession: "OQ1" })),
    ).toBe("bản ghi GenBank OQ1");
    expect(
      vi(
        identicalSampleNote({ displayName: "a", source: "submission", mine: false, internalId: null, accession: null }),
      ),
    ).toBe("mẫu một phòng xét nghiệm khác đã nộp");
  });
});

describe("canPublish", () => {
  it("offers to publish an unpublished sample once it passed the check, even while an administrator hides it", () => {
    expect(canPublish({ publishedAt: null, status: "accepted" })).toBe(true);
    expect(canPublish({ publishedAt: null, status: "hidden" })).toBe(true);
    expect(canPublish({ publishedAt: "2026-10-27T00:00:00Z", status: "accepted" })).toBe(false);
    for (const status of ["received", "rejected", "something_new"])
      expect(canPublish({ publishedAt: null, status }), status).toBe(false);
  });
});

describe("deleting a sample (Phase 59)", () => {
  it("is offered only for a sample neither being checked nor in a tree", () => {
    expect(canDelete({ stage: "placed", inDatasets: [] })).toBe(true);
    expect(canDelete({ stage: "rejected", inDatasets: [] })).toBe(true);
    expect(canDelete({ stage: "processing", inDatasets: [] })).toBe(false);
    expect(canDelete({ stage: "in_tree", inDatasets: [{ dataset: "dengue-denv1", title: "DENV1" }] })).toBe(false);
  });

  it("says why the server refused, and a general message for a code it does not know", () => {
    expect(deleteRefusal("SAMPLE_BEING_CHECKED")).toBe("deleteBeingChecked");
    expect(deleteRefusal("SAMPLE_IN_A_BUILD")).toBe("deleteInABuild");
    expect(deleteRefusal("A_NEW_CODE")).toBe("actionFailed");
  });
});

describe("pages of the sample list (Phase 59, review phase 2)", () => {
  it("keeps the page only for the scope and search it was chosen for", () => {
    const paging = { key: pagingKey("mine", "kh"), offset: 50 };
    expect(offsetOf(paging, pagingKey("mine", "kh"))).toBe(50);
    // Đổi chuỗi tìm hay phạm vi: trang đầu ngay ở lần tải đầu, không tải trang 2 của chuỗi tìm mới trước.
    expect(offsetOf(paging, pagingKey("mine", "kh0"))).toBe(0);
    expect(offsetOf(paging, pagingKey("all", "kh"))).toBe(0);
    expect(pagingKey("mine", "a\nb")).not.toBe(pagingKey("mine\na", "b"));
  });

  it("goes back to the last page that still has samples", () => {
    // Xoá mẫu cuối của trang cuối: 50 mẫu còn lại nằm ở trang đầu.
    expect(lastPageOffset(50, 50)).toBe(0);
    expect(lastPageOffset(51, 50)).toBe(50);
    expect(lastPageOffset(100, 50)).toBe(50);
    expect(lastPageOffset(0, 50)).toBe(0);
  });
});

describe("the reason for hiding (Phase 59, review phase 2)", () => {
  it("is refused before sending when longer than the server takes", () => {
    expect(MAX_HIDE_REASON).toBe(500);
    expect(hideReasonTooLong("x".repeat(500))).toBe(false);
    expect(hideReasonTooLong(`  ${"x".repeat(500)}  `)).toBe(false);
    expect(hideReasonTooLong("x".repeat(501))).toBe(true);
  });
});
