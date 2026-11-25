import { describe, expect, it } from "vitest";

import { isoDate } from "../tree/dates";
import { rangeLabel } from "./Legend";

// Review 2026-11-23, C5: tô theo ngày khi mọi tip cùng một ngày cho legend một dòng, hai đầu đều mở. Trước P67 nhãn của
// dòng đó gọi `isoDate(Infinity)`, ném lỗi, và cả trang rơi vào lớp bắt lỗi.
describe("rangeLabel", () => {
  const row = (value: number, from: number, to: number) => ({ value, color: "#000000", from, to });

  it("names the date of a one-row legend instead of throwing", () => {
    const legend = [row(2020.5, -Infinity, Infinity)];
    expect(rangeLabel("vi", legend, 0)).toBe(isoDate(2020.5));
  });

  it("keeps open ends on the first and last rows of a longer legend", () => {
    const legend = [row(2019, -Infinity, 2019.5), row(2020, 2019.5, 2020.5), row(2021, 2020.5, Infinity)];
    expect(rangeLabel("en", legend, 0)).toContain(isoDate(2019.5));
    expect(rangeLabel("en", legend, 1)).toContain(isoDate(2020.5));
    expect(rangeLabel("en", legend, 2)).toContain(isoDate(2020.5));
  });
});
