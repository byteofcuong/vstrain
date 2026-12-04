import { describe, expect, it } from "vitest";

import { GUIDE_SECTIONS } from "./guide";
import { MESSAGE_KEYS, translate } from "./i18n";
import { parseRoute } from "./route";
import { BATCH_TEMPLATE } from "./submit/batch";
import { TEMPLATE_NAME } from "./submit/template";

describe("GUIDE_SECTIONS (Phase 78, R2)", () => {
  it("has five sections with unique ids, in the order a newcomer reads them", () => {
    expect(GUIDE_SECTIONS.map((section) => section.id)).toEqual(["tree", "filters", "submit", "report", "limits"]);
    expect(new Set(GUIDE_SECTIONS.map((section) => section.id)).size).toBe(GUIDE_SECTIONS.length);
  });

  it("names only messages that exist, so no section shows an empty paragraph", () => {
    const keys = new Set(MESSAGE_KEYS);
    for (const section of GUIDE_SECTIONS) {
      expect(keys.has(section.title)).toBe(true);
      expect(section.body.length).toBeGreaterThan(0);
      for (const key of section.body) {
        expect(keys.has(key)).toBe(true);
        // Cả hai ngôn ngữ phải có chữ thật, không phải ô trống.
        expect(translate("vi", key).length).toBeGreaterThan(20);
        expect(translate("en", key).length).toBeGreaterThan(20);
      }
      if (section.link) expect(keys.has(section.link.label)).toBe(true);
    }
  });

  it("links only to pages this app has, so no section sends the reader to a 404", () => {
    // Mọi địa chỉ một đoạn không dành riêng đều đọc được thành một cây, nên "không phải notFound" là chưa đủ: một
    // link gõ sai (`/bogus`) sẽ mở trang cây rồi mới báo không có bộ dữ liệu đó. Link của hướng dẫn phải tới
    // đúng một trang của ứng dụng.
    const pages = GUIDE_SECTIONS.filter((section) => section.link).map(
      (section) => parseRoute(section.link!.to, "", "").page,
    );
    expect(pages).toEqual(["list", "submit", "report"]);
  });

  it("offers the sample TSV in the section about submitting, and nowhere else", () => {
    const withTemplate = GUIDE_SECTIONS.filter((section) => section.template);
    expect(withTemplate.map((section) => section.id)).toEqual(["submit"]);
    // File mẫu là đúng file của trang nộp nhiều mẫu: một dòng tiêu đề và hai dòng ví dụ.
    const lines = BATCH_TEMPLATE.split("\n").filter((line) => line !== "");
    expect(lines).toHaveLength(3);
    // Tên file phải nói đúng định dạng bên trong: bảng ngăn bằng tab, nên đuôi `.tsv` (bộ nhận lô từ chối file
    // ngăn bằng dấu phẩy, `CSV_NOT_TSV`).
    expect(TEMPLATE_NAME.endsWith(".tsv")).toBe(true);
    expect(lines[0].split("\t").length).toBeGreaterThan(1);
  });
});
