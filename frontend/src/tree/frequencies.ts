/**
 * Tần suất theo thời gian (`frequencies.json` của bản publish), gộp theo giá trị của cách tô màu như
 * `computeMatrixFromRawData` của Auspice (`auspice/src/util/processFrequencies.js`).
 */

/** `frequencies.json`: các mốc thời gian (năm thập phân) và tần suất của từng tip ở mỗi mốc, theo thứ tự tip. */
export interface FrequencyFile {
  pivots: number[];
  tips: number[][];
}

export interface Frequencies {
  pivots: Float64Array;
  /** Tần suất của tip t ở mốc p nằm ở `values[t * pivots.length + p]`. */
  values: Float64Array;
}

export interface FrequencyMatrix {
  /** Mã màu của từng dòng theo thứ tự xếp chồng; `MISSING_SLOT` là dòng "unassigned", chỉ có khi khác 0. */
  categories: number[];
  values: Float64Array[];
}

export const MISSING_SLOT = -1;
/** Pivot có tổng không quá ngưỡng này thì mọi giá trị là 0 (như `minVal` của Auspice). */
const MIN_TOTAL = 1e-7;

export class FrequencyFormatError extends Error {}

function fail(message: string): never {
  throw new FrequencyFormatError(`Invalid frequency file: ${message}`);
}

export function parseFrequencies(file: FrequencyFile, tipCount: number): Frequencies {
  if (!Array.isArray(file?.pivots) || !Array.isArray(file.tips)) fail("pivots and tips must be lists");
  const pivots = Float64Array.from(file.pivots);
  pivots.forEach((pivot, i) => {
    if (!Number.isFinite(pivot)) fail(`pivot ${i} is not a number`);
    if (i > 0 && pivot <= pivots[i - 1]) fail("pivots must increase");
  });
  if (file.tips.length !== tipCount) fail(`expected ${tipCount} tips, got ${file.tips.length}`);
  const count = pivots.length;
  const values = new Float64Array(tipCount * count);
  file.tips.forEach((row, tip) => {
    if (!Array.isArray(row) || row.length !== count) fail(`tip ${tip} must have ${count} values`);
    row.forEach((value, pivot) => {
      if (typeof value !== "number" || !Number.isFinite(value)) fail(`tip ${tip} has a value that is not a number`);
      values[tip * count + pivot] = value;
    });
  });
  return { pivots, values };
}

/**
 * Cộng tần suất của các tip được tính (`included[tip]` khác 0) theo mã màu của tip, rồi chuẩn hoá để tổng ở mỗi
 * pivot là 1. Dòng theo thứ tự `order` (thứ tự legend); tip có mã ngoài `order` (kể cả thiếu) vào dòng "unassigned".
 */
export function frequencyMatrix(
  frequencies: Frequencies,
  tipSlots: Int32Array,
  included: Uint8Array,
  order: readonly number[],
): FrequencyMatrix {
  const count = frequencies.pivots.length;
  const rowOf = new Map(order.map((slot, row) => [slot, row]));
  const rows = Array.from({ length: order.length + 1 }, () => new Float64Array(count));
  const missing = rows[order.length];
  const totals = new Float64Array(count);
  for (let tip = 0; tip < tipSlots.length; tip++) {
    if (!included[tip]) continue;
    const row = rows[rowOf.get(tipSlots[tip]) ?? order.length];
    const base = tip * count;
    for (let pivot = 0; pivot < count; pivot++) {
      const value = frequencies.values[base + pivot];
      row[pivot] += value;
      totals[pivot] += value;
    }
  }
  for (const row of rows) {
    for (let pivot = 0; pivot < count; pivot++) {
      row[pivot] = totals[pivot] > MIN_TOTAL ? row[pivot] / totals[pivot] : 0;
    }
  }
  const categories = [...order];
  if (missing.some((value) => value !== 0)) categories.push(MISSING_SLOT);
  else rows.pop();
  return { categories, values: rows };
}

/** Cận dưới và cận trên của từng dòng khi xếp chồng: dòng đầu nằm dưới cùng. */
export function stackRows(matrix: FrequencyMatrix): { lower: Float64Array; upper: Float64Array }[] {
  let below = new Float64Array(matrix.values[0]?.length ?? 0);
  return matrix.values.map((row) => {
    const upper = below.map((value, pivot) => value + row[pivot]);
    const stacked = { lower: below, upper };
    below = upper;
    return stacked;
  });
}
