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

// Link `#/…` cũ (trước Phase 44): slug vẫn đọc được, thứ gì khác về danh sách. Đường dẫn mới ở `route.test.ts`.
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
