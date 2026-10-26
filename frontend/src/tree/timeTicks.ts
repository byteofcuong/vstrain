/**
 * Mốc của một trục thời gian như Auspice (`computeTemporalGridPoints` và `calculateTemporalGridSeperation` trong
 * `auspice/src/components/tree/phyloTree/grid.js`): hai mốc chính cách nhau ít nhất 130 px (180 px khi trục rộng từ
 * 1.000 px), đơn vị từ thế kỷ tới ngày; nhãn `2021`, `2021-Mar`, `2021-Mar-15` (`prettifyDate`).
 */
import { decimalYear, isoDate } from "./dates";

type Unit = "CENTURY" | "DECADE" | "FIVEYEAR" | "YEAR" | "MONTH" | "WEEK" | "DAY";

/** Độ dài (năm) và số đơn vị tối đa giữa hai mốc chính trước khi phải lên đơn vị lớn hơn. */
const LEVELS: [Unit, number, number | undefined][] = [
  ["CENTURY", 100, undefined],
  ["DECADE", 10, 5],
  ["FIVEYEAR", 5, 1],
  ["YEAR", 1, 3],
  ["MONTH", 1 / 12, 6],
  ["WEEK", 1 / 52, 1],
  ["DAY", 1 / 365, 3],
];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export interface TimeTicks {
  major: { value: number; label: string }[];
  minor: number[];
}

function steps(range: number, pixels: number): { major: [Unit, number]; minor: [Unit, number] } {
  const gap = pixels < 1000 ? 130 : 180;
  // Trục hẹp hơn một khoảng vẫn là một khoảng: chia cho 0 cho khoảng vô cực và vòng lặp không bao giờ dừng.
  const between = range / Math.max(1, Math.floor(pixels / gap));
  let level = LEVELS.findIndex(([, years], index) => index < LEVELS.length - 1 && between > years);
  if (level < 0) level = LEVELS.length - 1;
  let n = Math.floor(between / LEVELS[level][1]) || 1;
  const most = LEVELS[level][2];
  if (most !== undefined && n > most) {
    level -= 1;
    n = Math.floor(between / LEVELS[level][1]) || 1;
  }
  const minorLevel = n > 1 || LEVELS[level][0] === "DAY" ? level : level + 1;
  const minorN = Math.ceil(LEVELS[minorLevel][1] / (n * LEVELS[level][1]));
  return { major: [LEVELS[level][0], n], minor: [LEVELS[minorLevel][0], minorN] };
}

/** Ngày của một năm thập phân, lúc trưa theo giờ UTC (tránh lệch sang ngày khác). */
function dateOf(value: number): Date {
  const [year, month, day] = isoDate(value).split("-").map(Number);
  const date = new Date(Date.UTC(2000, month - 1, day, 12));
  date.setUTCFullYear(year);
  return date;
}

function make(year: number, month: number, day: number): Date {
  const date = new Date(Date.UTC(2000, month, day, 12));
  date.setUTCFullYear(year);
  return date;
}

function previous(unit: Unit, date: Date): Date {
  const year = date.getUTCFullYear();
  switch (unit) {
    case "DAY":
      return new Date(date.getTime());
    case "WEEK": {
      // Tuần bắt đầu thứ Hai, như `getPreviousDate`.
      const back = (date.getUTCDay() + 6) % 7;
      return make(year, date.getUTCMonth(), date.getUTCDate() - back);
    }
    case "MONTH":
      return make(year, date.getUTCMonth(), 1);
    case "YEAR":
      return make(year, 0, 1);
    case "FIVEYEAR":
    case "DECADE":
      // Auspice bắt đầu cả hai ở bội số của 5.
      return make(Math.floor(year / 5) * 5, 0, 1);
    case "CENTURY":
      return make(Math.floor(year / 100) * 100, 0, 1);
  }
}

function next(unit: Unit, date: Date): Date {
  const copy = new Date(date.getTime());
  const add = { DAY: 0, WEEK: 0, MONTH: 0, YEAR: 1, FIVEYEAR: 5, DECADE: 10, CENTURY: 100 }[unit];
  if (unit === "DAY") copy.setUTCDate(copy.getUTCDate() + 1);
  else if (unit === "WEEK") copy.setUTCDate(copy.getUTCDate() + 7);
  else if (unit === "MONTH") copy.setUTCMonth(copy.getUTCMonth() + 1);
  else copy.setUTCFullYear(copy.getUTCFullYear() + add);
  return copy;
}

function iso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function label(unit: Unit, date: Date): string {
  const [year, month, day] = iso(date).split("-");
  const yearly = unit === "CENTURY" || unit === "DECADE" || unit === "FIVEYEAR" || unit === "YEAR";
  if (yearly && month === "01" && day === "01") return String(Number(year));
  if ((yearly || unit === "MONTH") && day === "01") return `${Number(year)}-${MONTHS[Number(month) - 1]}`;
  return `${Number(year)}-${MONTHS[Number(month) - 1]}-${day}`;
}

/** Mốc chính (có nhãn) và mốc phụ giữa chúng, cho trục từ `first` tới `last` (năm thập phân) dài `pixels`. */
export function timeTicks(first: number, last: number, pixels: number): TimeTicks {
  if (!(last > first) || !(pixels > 0)) return { major: [], minor: [] };
  const {
    major: [unit, n],
    minor: [minorUnit, minorN],
  } = steps(last - first, Math.abs(pixels));
  const stop = next(unit, dateOf(last));
  const dates: Date[] = [];
  for (let date = previous(unit, dateOf(first)); date < stop;) {
    dates.push(date);
    for (let step = 0; step < n; step++) date = next(unit, date);
  }
  const minor: number[] = [];
  dates.forEach((date, index) => {
    let at = next(minorUnit, date);
    for (let step = 0; step < minorN - 1; step++) at = next(minorUnit, at);
    const end = index === dates.length - 1 ? stop : dates[index + 1];
    while (at < end) {
      minor.push(decimalYear(iso(at))!);
      for (let step = 0; step < minorN; step++) at = next(minorUnit, at);
    }
  });
  return { major: dates.map((date) => ({ value: decimalYear(iso(date))!, label: label(unit, date) })), minor };
}
