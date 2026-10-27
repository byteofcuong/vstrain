/**
 * Hồi quy độ phân kỳ theo ngày của bố cục clock (`specs/SPEC-viewer-clock.md`), như `calculateRegressionThroughRoot`
 * và `makeRegressionText` của Auspice (`auspice/src/components/tree/phyloTree/regression.ts`): đường thẳng đi qua gốc,
 * khớp trên các tip đang hiện. Độ dốc là tốc độ tích luỹ thay thế ước lượng.
 */
import type { Tree } from "./parse";

export interface Regression {
  /** Độ phân kỳ = `intercept + slope × ngày` (năm thập phân). */
  slope: number;
  intercept: number;
}

/**
 * Hồi quy qua gốc trên các tip đang hiện: `slope = Σ div·(ngày − ngày gốc) / Σ (ngày − ngày gốc)²`. Tip không có ngày
 * bị bỏ (Auspice cho ra NaN). `null` khi gốc không có ngày, hay không có tip nào để khớp.
 */
export function clockRegression(tree: Tree, tipVisible: Uint8Array): Regression | null {
  const offset = tree.numDate[0];
  if (Number.isNaN(offset)) return null;
  let xy = 0;
  let xx = 0;
  for (let k = 0; k < tree.tipCount; k++) {
    if (!tipVisible[k]) continue;
    const node = tree.tipNode[k];
    const x = tree.numDate[node] - offset;
    if (Number.isNaN(x)) continue;
    xy += tree.div[node] * x;
    xx += x * x;
  }
  if (!(xx > 0)) return null;
  const slope = xy / xx;
  return { slope, intercept: -offset * slope };
}

/** Như `formatDivergence` của Auspice. */
function formatDivergence(value: number): string {
  if (value > 1) return String(Math.round((value + Number.EPSILON) * 1000) / 1000);
  if (value > 0.01) return String(Math.round((value + Number.EPSILON) * 10000) / 10000);
  return value.toExponential(3);
}

/**
 * Tốc độ để ghi lên nhãn. Độ phân kỳ lớn nhất không quá 5 thì đơn vị là thay thế mỗi vị trí (`guessAreMutationsPerSite`):
 * ghi `toExponential(2)`; lớn hơn thì là số đột biến, ghi như `formatDivergence`.
 */
export function rateText(slope: number, maxDivergence: number): { rate: string; perSite: boolean } {
  const perSite = maxDivergence <= 5;
  return { rate: perSite ? slope.toExponential(2) : formatDivergence(slope), perSite };
}
