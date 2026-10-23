import type { Column } from "../tree/columns";
import type { TipInfo } from "./load";

/** Chuỗi tìm ngắn hơn mức này khớp gần như mọi mẫu, nên chưa tìm. */
export const MIN_QUERY_LENGTH = 2;

/**
 * Các tip có tên hoặc accession chứa chuỗi tìm, không phân biệt hoa thường.
 * `matches` giữ tối đa `limit` tip đầu tiên theo thứ tự trong cây; `total` là tổng số tip khớp.
 */
export function searchTips(tips: TipInfo, query: string, limit: number): { matches: number[]; total: number } {
  const needle = query.trim().toLocaleLowerCase();
  const matches: number[] = [];
  let total = 0;
  if (needle.length < MIN_QUERY_LENGTH) return { matches, total };
  for (let tip = 0; tip < tips.displayName.length; tip++) {
    const accession = tips.accession[tip];
    if (
      tips.displayName[tip].toLocaleLowerCase().includes(needle) ||
      (accession !== null && accession.toLocaleLowerCase().includes(needle))
    ) {
      if (matches.length < limit) matches.push(tip);
      total++;
    }
  }
  return { matches, total };
}

export interface TraitMatch {
  tip: number;
  /** Cột có giá trị khớp, và giá trị đó (tên để hiển thị). */
  key: string;
  label: string;
}

/**
 * Các tip có giá trị chứa chuỗi tìm ở một trong các cột, không phân biệt hoa thường. Mỗi tip một lần, theo cột đầu
 * tiên khớp; `matches` giữ tối đa `limit` tip đầu tiên theo thứ tự trong cây, `total` là tổng số tip khớp.
 */
export function searchTraits(
  columns: readonly Column[],
  query: string,
  limit: number,
): { matches: TraitMatch[]; total: number } {
  const needle = query.trim().toLocaleLowerCase();
  const matches: TraitMatch[] = [];
  if (needle.length < MIN_QUERY_LENGTH || columns.length === 0) return { matches, total: 0 };
  // Với mỗi cột: giá trị nào khớp (tra một lần theo mã, không so chuỗi cho từng tip).
  const hits = columns.map((column) => column.labels.map((label) => label.toLocaleLowerCase().includes(needle)));
  let total = 0;
  const tipCount = columns[0].tipCodes.length;
  for (let tip = 0; tip < tipCount; tip++) {
    for (let c = 0; c < columns.length; c++) {
      const code = columns[c].tipCodes[tip];
      if (code < 0 || !hits[c][code]) continue;
      if (matches.length < limit) matches.push({ tip, key: columns[c].key, label: columns[c].labels[code] });
      total++;
      break;
    }
  }
  return { matches, total };
}
