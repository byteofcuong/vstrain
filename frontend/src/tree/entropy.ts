/**
 * Đa dạng theo vị trí (`entropy.json` của bản publish), cho panel entropy (`specs/SPEC-viewer-du-nhap-dot-bien.md`,
 * D2). Backend tính như Auspice (`auspice/src/util/entropy.js`) trên mọi tip: entropy Shannon và số sự kiện đột biến
 * ở mỗi vị trí có đột biến; vị trí không có trong file là không đổi trên cây.
 */

export interface EntropyFile {
  /** Theo gen: các dòng `[vị trí, entropy, số sự kiện]`, vị trí tăng dần, đếm từ 1. */
  genes: Record<string, [number, number, number][]>;
}

export interface GeneEntropy {
  positions: Int32Array;
  entropy: Float32Array;
  events: Int32Array;
}

/** Theo gen, theo thứ tự của file (`nuc` trước, rồi các gen theo chú thích của workflow). */
export type Entropy = Map<string, GeneEntropy>;

export type EntropyMode = "entropy" | "events";

export class EntropyFormatError extends Error {}

function fail(message: string): never {
  throw new EntropyFormatError(`Invalid entropy file: ${message}`);
}

export function parseEntropy(file: EntropyFile): Entropy {
  const genes = file?.genes;
  if (typeof genes !== "object" || genes === null || Array.isArray(genes)) fail("genes must be a table");
  const entropy: Entropy = new Map();
  for (const [gene, rows] of Object.entries(genes)) {
    if (!Array.isArray(rows)) fail(`rows of ${gene.slice(0, 40)} must be a list`);
    const positions = new Int32Array(rows.length);
    const values = new Float32Array(rows.length);
    const events = new Int32Array(rows.length);
    rows.forEach((row, index) => {
      if (!Array.isArray(row) || row.length !== 3)
        fail(`a row of ${gene.slice(0, 40)} is not [position, entropy, events]`);
      const [position, value, count] = row;
      if (!Number.isInteger(position) || position < 1) fail(`position ${String(position)} is not a position`);
      if (index > 0 && position <= positions[index - 1]) fail(`positions of ${gene.slice(0, 40)} are not in order`);
      if (typeof value !== "number" || !(value >= 0)) fail(`entropy at ${position} is not a number from 0`);
      if (!Number.isInteger(count) || count < 0) fail(`events at ${position} is not a count`);
      positions[index] = position;
      values[index] = value;
      events[index] = count;
    });
    entropy.set(gene, { positions, entropy: values, events });
  }
  return entropy;
}

/** Các thanh của một gen trong khoảng vị trí `[from, to]`, theo entropy hay theo số sự kiện. */
export function entropyBars(
  gene: GeneEntropy,
  mode: EntropyMode,
  from: number,
  to: number,
): { position: number; value: number }[] {
  const bars: { position: number; value: number }[] = [];
  for (let index = 0; index < gene.positions.length; index++) {
    const position = gene.positions[index];
    if (position < from || position > to) continue;
    bars.push({ position, value: mode === "entropy" ? gene.entropy[index] : gene.events[index] });
  }
  return bars;
}
