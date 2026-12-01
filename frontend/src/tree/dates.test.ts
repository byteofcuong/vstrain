import { describe, expect, it } from "vitest";

import {
  dateExtent,
  dayInputText,
  dayRange,
  decimalYear,
  isoDate,
  niceTicks,
  readDayInput,
  sliderExtent,
} from "./dates";

const DAY = 86_400_000;

/** Mọi ngày của một năm, dạng YYYY-MM-DD. */
function daysOf(year: number): string[] {
  const days: string[] = [];
  for (let time = Date.UTC(year, 0, 1); time < Date.UTC(year + 1, 0, 1); time += DAY) {
    days.push(new Date(time).toISOString().slice(0, 10));
  }
  return days;
}

// Một năm thường và một năm nhuận.
const DAYS = [...daysOf(2019), ...daysOf(2020)];

/**
 * Ngày của một tip như nó nằm trong `tree.json`: TreeTime đặt tip vào giữa ngày lấy mẫu, và `augur export`
 * làm tròn 3 chữ số thập phân (0,001 năm là gần 9 giờ).
 */
function publishedValue(date: string): number {
  const year = Number(date.slice(0, 4));
  const days = daysOf(year);
  return Math.round((year + (days.indexOf(date) + 0.5) / days.length) * 1000) / 1000;
}

describe("dates", () => {
  it("converts calendar dates to decimal years and back", () => {
    expect(decimalYear("2019-01-01")).toBe(2019);
    expect(decimalYear("2019-07-02")).toBeCloseTo(2019.4986, 4);
    expect(isoDate(2019)).toBe("2019-01-01");
    for (const date of DAYS) {
      expect(isoDate(decimalYear(date)!)).toBe(date);
    }
  });

  it("names the day a moment falls in, not the nearest midnight", () => {
    // Giữa năm 2019 là 12 giờ trưa ngày 2 tháng 7.
    expect(isoDate(2019.5)).toBe("2019-07-02");
    expect(isoDate(2019.9999)).toBe("2019-12-31");
    expect(isoDate(2020.0001)).toBe("2020-01-01");
  });

  it("gives a tip of the published tree the day it was collected", () => {
    // Một mẫu của build DENV1 thật: lấy ngày 2017-06-06, nằm trong `tree.json` là 2017.429.
    expect(publishedValue("2017-06-06")).toBe(2017.429);
    expect(isoDate(2017.429)).toBe("2017-06-06");
    for (const date of DAYS) {
      expect(isoDate(publishedValue(date))).toBe(date);
    }
  });

  it("keeps a day when its first moment is off by a floating-point error", () => {
    for (const date of DAYS) {
      expect(isoDate(decimalYear(date)! - 1e-12)).toBe(date);
    }
  });

  it("rejects text that is not a real calendar date", () => {
    for (const text of ["", "2019", "2019-13-01", "2019-02-30", "19-01-01", "2019-1-1", "abcd-ef-gh"]) {
      expect(decimalYear(text)).toBeNull();
    }
  });

  it("picks round tick values that cover the range", () => {
    expect(niceTicks(1840.2, 2024.6, 8)).toEqual([1850, 1900, 1950, 2000]);
    expect(niceTicks(2010.3, 2019.8, 10)).toEqual([2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019]);
    expect(niceTicks(0, 0.11, 5)).toEqual([0, 0.05, 0.1]);
    expect(niceTicks(5, 5, 5)).toEqual([]);
  });
});

describe("dayRange", () => {
  /** Thời điểm `moment` có nằm trong khoảng ngày từ `first` tới `last` theo `dayRange` không. */
  function holds(first: string | null, last: string | null, moment: number): boolean {
    const [from, before] = dayRange(first, last);
    return moment >= from && moment < before;
  }

  it("holds exactly the moments that fall on its days, both ends included", () => {
    // Các thời điểm thử: lưới 0,001 năm của file publish, cộng đầu mỗi ngày và sát hai bên đầu ngày.
    const moments: number[] = [];
    for (let step = 0; step <= 2000; step++) moments.push(2019 + step / 1000);
    for (const date of DAYS) {
      const start = decimalYear(date)!;
      moments.push(start, start - 1e-12, start + 1e-12, start - 1e-4, start + 1e-4);
    }
    const ranges: [string, string][] = [
      ["2019-03-15", "2019-03-15"],
      ["2019-01-01", "2019-12-31"],
      ["2019-12-31", "2020-01-01"],
      ["2020-02-28", "2020-03-01"],
      ["2020-07-02", "2020-12-31"],
    ];

    for (const [first, last] of ranges) {
      for (const moment of moments) {
        const day = isoDate(moment);
        expect(holds(first, last, moment), `${moment} (${day}) in ${first}..${last}`).toBe(first <= day && day <= last);
      }
    }
  });

  it("keeps a tip of the real build that sits at the very end of its day", () => {
    // Một tip của build DENV1 thật có ngày trên cây 2007.463: 23 giờ 53 ngày 18 tháng 6 năm 2007.
    expect(isoDate(2007.463)).toBe("2007-06-18");
    expect(holds("2007-06-18", "2007-06-18", 2007.463)).toBe(true);
    expect(holds(null, "2007-06-17", 2007.463)).toBe(false);
    expect(holds("2007-06-19", null, 2007.463)).toBe(false);
  });

  it("has no limit on a side that is not given or is not a real date", () => {
    expect(dayRange(null, null)).toEqual([-Infinity, Infinity]);
    expect(dayRange("2019-03-15", null)[1]).toBe(Infinity);
    expect(dayRange(null, "2019-03-15")[0]).toBe(-Infinity);
    expect(dayRange("2019-02-30", "not a date")).toEqual([-Infinity, Infinity]);
  });
});

describe("dateExtent", () => {
  it("lấy ngày sớm nhất và muộn nhất của các tip, bỏ tip không có ngày và các node trong", () => {
    const numDate = Float64Array.from([1990, 2001.5, NaN, 2019.25, 1800]);
    const tipNode = Int32Array.from([1, 2, 3]);

    expect(dateExtent(numDate, tipNode)).toEqual([2001.5, 2019.25]);
  });

  it("không tip nào có ngày, hay mọi tip cùng một ngày, thì không có khoảng", () => {
    expect(dateExtent(Float64Array.from([2000, NaN, NaN]), Int32Array.from([1, 2]))).toBeNull();
    expect(dateExtent(Float64Array.from([2000, 2010, 2010]), Int32Array.from([1, 2]))).toBeNull();
  });
});

describe("sliderExtent (Phase 48, N5)", () => {
  it("starts at the date of the root less 0.01 year, as getMinCalDateViaTree of Auspice, and ends at the last tip", () => {
    const numDate = Float64Array.from([1990, 2001.5, 2019.25, 2010]);
    const [from, to] = sliderExtent(numDate, Int32Array.from([1, 2, 3]))!;
    expect(from).toBeCloseTo(1989.99, 10);
    expect(to).toBe(2019.25);
  });

  it("falls back to the tips when the root has no date", () => {
    expect(sliderExtent(Float64Array.from([NaN, 2001.5, 2019.25]), Int32Array.from([1, 2]))).toEqual([2001.5, 2019.25]);
  });
});

describe("ô ngày của viewer (Phase 73, C5)", () => {
  it("đọc dd/mm/yyyy, d/m/yyyy, dd-mm-yyyy và yyyy-mm-dd thành YYYY-MM-DD", () => {
    expect(readDayInput("05/03/2019")).toBe("2019-03-05");
    expect(readDayInput(" 5/3/2019 ")).toBe("2019-03-05");
    expect(readDayInput("05-03-2019")).toBe("2019-03-05");
    expect(readDayInput("2019-03-05")).toBe("2019-03-05");
  });

  it("không ra ngày có thật hay chưa gõ xong thì là null", () => {
    for (const text of ["", "31/02/2019", "05/13/2019", "2019-3", "05/03/19", "hôm qua", "00/01/2019"]) {
      expect(readDayInput(text)).toBeNull();
    }
    expect(readDayInput("29/02/2020")).toBe("2020-02-29");
  });

  it("hiện dd/mm/yyyy ở giao diện tiếng Việt, YYYY-MM-DD ở tiếng Anh; không có ngày thì rỗng", () => {
    expect(dayInputText("vi", "2019-03-05")).toBe("05/03/2019");
    expect(dayInputText("en", "2019-03-05")).toBe("2019-03-05");
    expect(dayInputText("vi", null)).toBe("");
  });
});
