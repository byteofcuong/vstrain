import { describe, expect, it } from "vitest";

import { formatNumber, MESSAGE_KEYS, type MessageKey, translate } from "./i18n";
import { parseRoute } from "./route";

describe("translate", () => {
  it("has a non-empty text in both languages for every message", () => {
    for (const key of MESSAGE_KEYS) {
      expect(translate("vi", key).trim(), key).not.toBe("");
      expect(translate("en", key).trim(), key).not.toBe("");
    }
  });

  it("uses the same placeholders in both languages of a message", () => {
    const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
    for (const key of MESSAGE_KEYS) {
      expect(placeholders(translate("en", key)), key).toEqual(placeholders(translate("vi", key)));
    }
  });

  it("fills in values and writes numbers the way each language does", () => {
    expect(translate("vi", "showing", { shown: 1489, total: 1964 })).toBe("Đang hiện 1.489 trong 1.964 mẫu");
    expect(translate("en", "showing", { shown: 1489, total: 1964 })).toBe("Showing 1,489 of 1,964 samples");
    expect(formatNumber("vi", 35000)).toBe("35.000");
  });

  it("inserts text values as they are, without interpreting them", () => {
    expect(translate("en", "removeFilter", { column: "{count} <b>$&" })).toBe("Remove the {count} <b>$& filter");
  });

  it("leaves a placeholder in place when no value is given for it", () => {
    expect(translate("en", "samplesInTree")).toBe("{count} samples in the tree");
  });
});

// Phase 52: lời hứa "vào lần dựng kế tiếp" không đúng khi mẫu không được chọn hay bị workflow bỏ; câu nào nói về
// lần dựng sau phải nói điều kiện của nó, và "Mẫu của tôi" nói lý do của lần dựng gần nhất.
describe("what the pages say about the next build", () => {
  it("never promises that a sample goes into the next build", () => {
    for (const key of MESSAGE_KEYS) {
      expect(translate("vi", key), key).not.toMatch(/lần dựng (cây )?kế tiếp/i);
      expect(translate("en", key), key).not.toMatch(/next (tree )?build/i);
    }
  });

  it.each(["no_room", "gene_cut", "filtered", "clock_filter", "unknown"] as const)(
    "says why the last build left a sample out (%s)",
    (reason) => {
      const key = `droppedReason_${reason}` as MessageKey;
      expect(MESSAGE_KEYS).toContain(key);
      expect(translate("vi", key, { title: "DENV1" })).toContain("DENV1");
      expect(translate("en", key, { title: "DENV1" })).toContain("DENV1");
    },
  );

  it("asks the lab to check the collection date when the clock filter left the sample out", () => {
    expect(translate("vi", "droppedReason_clock_filter", { title: "x" })).toMatch(/ngày lấy mẫu/);
    expect(translate("en", "droppedReason_clock_filter", { title: "x" })).toMatch(/collection date/);
  });
});

// Phase 54: cửa nộp nhận chuỗi từ 1.000 nt (genome từ 5.000, hay chỉ gen E); ngưỡng riêng 10 nghìn nt đã bỏ.
describe("what the pages say about the sequences a lab can submit", () => {
  it("no longer asks for ten thousand nucleotides", () => {
    for (const key of MESSAGE_KEYS) {
      expect(translate("vi", key), key).not.toMatch(/10[.,]000|10 000|10000/);
      expect(translate("en", key), key).not.toMatch(/10[.,]000|10 000|10000/);
    }
  });

  it("names both kinds of sequence, with the thresholds of the trees", () => {
    for (const lang of ["vi", "en"] as const) {
      const intro = translate(lang, "submitIntro");
      expect(intro).toMatch(lang === "vi" ? /gen E/ : /E gene/);
      expect(intro).toContain(lang === "vi" ? "5.000" : "5,000");
      expect(intro).toContain(lang === "vi" ? "1.000" : "1,000");
      expect(intro).toContain("90%");
      expect(translate(lang, "problem_SEQUENCE_TOO_SHORT")).toContain(lang === "vi" ? "1.000" : "1,000");
      expect(translate(lang, "problem_TOO_FEW_KNOWN_BASES")).toContain(lang === "vi" ? "1.000" : "1,000");
    }
  });

  it("explains a sequence that is neither a genome nor the E gene", () => {
    expect(MESSAGE_KEYS).toContain("reject_NOT_GENOME_OR_E");
    expect(translate("vi", "reject_NOT_GENOME_OR_E")).toMatch(/5\.000.*gen E/);
    expect(translate("en", "reject_NOT_GENOME_OR_E")).toMatch(/5,000.*E gene/);
  });

  it("says the tree of all serotypes takes no provisional samples", () => {
    expect(translate("vi", "placedNote")).toMatch(/cây gộp bốn serotype không nhận mẫu tạm/);
    expect(translate("en", "placedNote")).toMatch(/all four serotypes takes no provisional samples/);
  });
});

// Link `#/…` cũ (trước Phase 44): slug vẫn đọc được, thứ gì khác về danh sách. Đường dẫn mới ở `route.test.ts`.
describe("what the pages say about who sees a sample (Phase 58)", () => {
  it("speaks of the samples of the lab in both languages, never of the samples of one person", () => {
    for (const key of MESSAGE_KEYS) {
      expect(translate("en", key, {}), key).not.toMatch(/My samples|only you and/);
      expect(translate("vi", key, {}), key).not.toMatch(/Mẫu của tôi|chỉ bạn và/);
    }
  });
});

describe("what the viewer says about frequencies and dates (Phase 62b)", () => {
  it("says frequencies are shares of the samples shown, not prevalence (W8)", () => {
    expect(translate("vi", "frequenciesBy", { title: "Genotype" })).toBe("Theo Genotype, trong các mẫu đang hiện");
    expect(translate("en", "frequenciesBy", { title: "Genotype" })).toBe("By Genotype, among the samples shown");
    expect(translate("vi", "frequenciesNote", { count: 10 })).toContain("không phải tỉ lệ lưu hành");
    expect(translate("en", "frequenciesNote", { count: 10 })).toContain("not prevalence");
  });

  it("gives the measured spread of the root date between rebuilds (W6)", () => {
    expect(translate("vi", "dateNoteRepeat")).toMatch(/2,6 năm.*6,6 năm/);
    expect(translate("en", "dateNoteRepeat")).toMatch(/2\.6 years.*6\.6 years/);
    expect(translate("vi", "dateNoteRootYear", { year: "1372" })).toBe("Gốc của cây rơi vào năm 1372.");
  });
});

describe("parseRoute, old addresses", () => {
  it("reads the dataset slug from the fragment of the URL", () => {
    const tree = (slug: string) => ({ page: "dataset", by: { slug }, tip: null, query: "" });
    expect(parseRoute("/", "", "#/d/dengue-denv1")).toEqual(tree("dengue-denv1"));
    expect(parseRoute("/", "", "#/d/synth-35000")).toEqual(tree("synth-35000"));
  });

  it.each([
    "",
    "#",
    "#/",
    "#/d/",
    "#/d/Dengue",
    "#/d/-denv1",
    "#/d/a/b",
    "#/d/a%2Fb",
    "#/d/../api",
    "#/d/a%3Fx=1",
    "#/x/denv1",
    `#/d/${"a".repeat(101)}`,
  ])("shows the dataset list for %j", (hash) => {
    expect(parseRoute("/", "", hash)).toEqual({ page: "list" });
  });
});

describe("what the pages say after the second review (Phase 68)", () => {
  it("speaks of unpublished samples as the lab's, never of one submitter's (#14)", () => {
    for (const key of MESSAGE_KEYS) {
      expect(translate("vi", key, {}), key).not.toMatch(/người nộp và quản trị viên|Chỉ tôi và|tài khoản đã nộp mẫu/);
      expect(translate("en", key, {}), key).not.toMatch(
        /submitters? and administrators|Only me and|account that submitted/,
      );
    }
    expect(translate("vi", "unpublishedNote")).toMatch(/phòng đã nộp/);
    expect(translate("en", "visibility_private")).toMatch(/my lab/);
  });

  it("says the combined dengue trees use one fixed clock rate, not an estimated one (#13)", () => {
    expect(translate("vi", "dateNoteSharedClock")).toMatch(/tốc độ đồng hồ cố định chung/);
    expect(translate("en", "dateNoteSharedClock")).toMatch(/one fixed clock rate/);
    for (const lang of ["vi", "en"] as const) {
      expect(translate(lang, "dateNoteSharedClock")).not.toMatch(/ước lượng|estimates/);
    }
  });

  it("says one sample in five, not once a year, for uncertain positions (F4)", () => {
    expect(translate("vi", "uncertainNote")).toMatch(/cứ khoảng năm mẫu thì có một mẫu/);
    expect(translate("vi", "uncertainNote")).not.toMatch(/một lần trong năm/);
  });

  it("does not promise fifteen minutes on a failed login and points to the administrator (G8)", () => {
    expect(translate("vi", "loginWrong")).not.toMatch(/15 phút/);
    expect(translate("vi", "loginWrong")).toMatch(/liên hệ quản trị viên/);
    expect(translate("en", "loginWrong")).toMatch(/contact an administrator/);
  });

  it("names the three encodings a metadata file may use, and the dashed date (G10)", () => {
    expect(translate("vi", "metadataHint")).toMatch(/UTF-8.*UTF-16.*Windows-1258/);
    expect(translate("vi", "problem_INVALID_DATE")).toMatch(/DD-MM-YYYY/);
    expect(translate("vi", "batch_CSV_NOT_TSV")).toMatch(/dấu phẩy/);
  });

  it("says the newest published samples come first when the share is full (G12)", () => {
    expect(translate("vi", "droppedReason_no_room", { title: "X" })).toMatch(/mẫu công bố mới hơn được ưu tiên/);
    expect(translate("en", "droppedReason_no_room", { title: "X" })).toMatch(/published later come first/);
  });
});
