import type { Manifest } from "../data/load";
import { parseGenotypeKey } from "../tree/genotype";

/** Cột được tô màu khi vừa mở dataset: genotype nếu có, không thì cột đầu tiên. */
const PREFERRED_COLOR = "clade";

export function defaultColorKey(manifest: Manifest): string | null {
  const keys = manifest.columns.map((column) => column.key);
  return keys.includes(PREFERRED_COLOR) ? PREFERRED_COLOR : (keys[0] ?? null);
}

/** Các cột mà bản đồ đọc: mã tỉnh, mã vùng hoặc miền, và quốc gia (để biết mẫu nào của Việt Nam). */
export const MAP_COLUMNS = ["unit", "vn_region", "country"];

/**
 * Cột tách cây được (Phase 49): có giá trị ở cả node trong, không phải kiểu gen (như Auspice bỏ `gt`), không phải cột
 * số (Phase 73: tách theo khoảng của thang không có nghĩa sinh học).
 */
export function explodableKeys(manifest: Manifest): string[] {
  return manifest.columns
    .filter(
      (column) => column.scope === "node" && column.type !== "continuous" && parseGenotypeKey(column.key) === null,
    )
    .map((column) => column.key);
}
