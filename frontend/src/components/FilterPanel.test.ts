import { describe, expect, it } from "vitest";

import { AUTHORS_KEY, shownFilterKey } from "./FilterPanel";

// Review 2026-11-23, C10: chọn cột từ file thả trong bảng lọc rồi xoá file. Trước P67 ô chọn giữ khoá của cột đã mất.
describe("shownFilterKey", () => {
  const columns = [{ key: "country" }, { key: "clade" }];

  it("keeps a column that is still there, and the authors column", () => {
    expect(shownFilterKey(columns, "clade")).toBe("clade");
    expect(shownFilterKey(columns, AUTHORS_KEY)).toBe(AUTHORS_KEY);
  });

  it("goes back to the first column when the chosen one is gone", () => {
    expect(shownFilterKey(columns, "drop:lineage")).toBe("country");
    expect(shownFilterKey([], "drop:lineage")).toBe(AUTHORS_KEY);
  });
});
