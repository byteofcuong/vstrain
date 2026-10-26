import type { ColumnInfo } from "../data/load";
import type { Column } from "./columns";

/**
 * Cây lệch về Việt Nam có chủ ý (`specs/SPEC-viewer-chia-se.md`, Phase 35): số mẫu Việt Nam và mẫu bối cảnh theo cột
 * `role` của bản publish, và trần của lần chọn mẫu.
 */
export interface SamplingSummary {
  home: number;
  context: number;
  /** Phần trăm mẫu Việt Nam trên cây, làm tròn tới số nguyên. */
  share: number;
  /** Số mẫu Việt Nam tối đa mỗi lần dựng, tính như `selection.py`. */
  homeCap: number;
  cap: number;
}

/** `null` khi bản publish không có cột `role` hoặc cột không có mẫu nào mang vai trò. */
export function samplingSummary(
  role: Column | null,
  maxSamples: number,
  minContextShare: number,
): SamplingSummary | null {
  if (!role) return null;
  const count = (value: string) => {
    const code = role.values.indexOf(value);
    return code < 0 ? 0 : role.counts[code];
  };
  const home = count("home");
  const context = count("context");
  if (home + context === 0) return null;
  return {
    home,
    context,
    share: Math.round((100 * home) / (home + context)),
    // `int()` của Python cắt phần lẻ; số dương nên bằng `floor`.
    homeCap: Math.floor(maxSamples * (1 - minContextShare)),
    cap: maxSamples,
  };
}

/** Cột địa lý mà `augur traits` có thể suy luận cho tổ tiên. */
const GEOGRAPHIC = new Set(["country", "region", "division"]);

/**
 * Cột đang tô là nơi chốn suy luận trên cây: thiên lệch lấy mẫu về Việt Nam làm suy luận nghiêng về Việt Nam. Trait
 * suy luận không phải nơi chốn (serotype của cây gộp) không bị lệch theo cách đó.
 */
export function biasedTrait(column: Pick<ColumnInfo, "key" | "hasConfidence"> | null): boolean {
  return column !== null && column.hasConfidence && GEOGRAPHIC.has(column.key);
}
