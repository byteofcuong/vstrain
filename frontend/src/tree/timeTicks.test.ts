import { describe, expect, it } from "vitest";

import { timeTicks } from "./timeTicks";
import { decimalYear } from "./dates";

const year = (iso: string) => decimalYear(iso)!;

describe("timeTicks, như computeTemporalGridPoints của Auspice", () => {
  it("chọn bước 5 năm cho 20 năm trên 600 px (cách nhau ít nhất 130 px, không bước 4 năm)", () => {
    const { major } = timeTicks(year("2000-01-01"), year("2020-01-01"), 600);

    expect(major.map((tick) => tick.label)).toEqual(["2000", "2005", "2010", "2015", "2020"]);
    expect(major[1].value).toBeCloseTo(year("2005-01-01"));
  });

  it("chọn tháng cho khoảng nửa năm, và ghi nhãn dạng 2021-Mar", () => {
    // floor(400 / 130) = 3 khoảng cho 0,496 năm: 0,165 năm mỗi khoảng, tức 1,98 tháng, làm tròn xuống 1 tháng.
    const { major } = timeTicks(year("2021-01-01"), year("2021-07-01"), 400);

    expect(major.map((tick) => tick.label)).toEqual([
      "2021-Jan",
      "2021-Feb",
      "2021-Mar",
      "2021-Apr",
      "2021-May",
      "2021-Jun",
      "2021-Jul",
    ]);
  });

  it("dùng 180 px khi trục rộng từ 1.000 px", () => {
    const { major } = timeTicks(year("1990-01-01"), year("2020-01-01"), 1000);

    // floor(1000 / 180) = 5 khoảng cho 30 năm: 6 năm, quá 3 bước năm, nên thành bước 5 năm.
    expect(major.map((tick) => tick.label)).toEqual(["1990", "1995", "2000", "2005", "2010", "2015", "2020"]);
    // floor(1200 / 180) = 6 khoảng cho 20 năm: bước 3 năm (với 130 px sẽ là 9 khoảng, bước 2 năm).
    const wide = timeTicks(year("2000-01-01"), year("2020-01-01"), 1200);
    expect(wide.major.map((tick) => tick.label)).toEqual(["2000", "2003", "2006", "2009", "2012", "2015", "2018"]);
  });

  it("có mốc phụ giữa hai mốc chính", () => {
    const { major, minor } = timeTicks(year("2000-01-01"), year("2020-01-01"), 600);

    expect(minor.length).toBeGreaterThan(major.length);
    expect(minor.every((value) => !major.some((tick) => Math.abs(tick.value - value) < 1e-9))).toBe(true);
  });

  it("trục hẹp hơn khoảng cách tối thiểu vẫn cho một số hữu hạn mốc (không lặp mãi)", () => {
    for (const pixels of [1, 40, 129]) {
      const { major } = timeTicks(year("1970-01-01"), year("2025-01-01"), pixels);
      expect(major.length, String(pixels)).toBeGreaterThan(0);
      expect(major.length, String(pixels)).toBeLessThan(10);
    }
  });
});
