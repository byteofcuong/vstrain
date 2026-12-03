import type { AdminUnit, SurveillanceSignal } from "../api";
import type { MessageKey } from "../i18n";
import { dayInputText } from "../tree/dates";
import { unitName } from "./provinces";

/** Một tín hiệu như thanh bên đọc nó: một câu, ngày ghi, và mẫu để mở trên cây (Phase 75). */
export interface SignalLine {
  text: string;
  day: string;
  internalId: string;
  unpublished: boolean;
  inTree: boolean;
}

type Translate = (key: MessageKey, values?: Record<string, string | number>) => string;

/**
 * Câu cho một tín hiệu: "<dòng> lần đầu ở <tỉnh> (mẫu <ngày>)" hay "<mẫu> nằm trên cành dài (<n> thay thế)". Tên
 * tỉnh tra trong danh mục theo ngôn ngữ đang dùng (API chỉ trả mã), và mã được dùng thay tên khi danh mục chưa tải
 * hay chưa có mã đó. Ngày lấy mẫu đi kèm vì "lần đầu" là lần đầu trong bản hiện hành của cây, nên một mẫu cũ mới vào
 * cây cũng sinh tín hiệu; không có ngày thì bỏ phần đó. Loại tín hiệu lạ (server mới hơn trang) chỉ hiện tên mẫu,
 * không làm vỡ danh sách.
 */
export function signalLine(
  t: Translate,
  lang: "vi" | "en",
  units: readonly AdminUnit[],
  signal: SurveillanceSignal,
): SignalLine {
  const common = {
    day: dayInputText(lang, signal.createdAt.slice(0, 10)),
    internalId: signal.internalId,
    unpublished: !signal.published,
    inTree: signal.inTree,
  };
  if (signal.kind === "new_lineage" && signal.lineage) {
    const place = unitName(units, signal.unitCode, lang) ?? t("unknown");
    const values = { lineage: signal.lineage, place };
    if (signal.collectionDate === null) return { ...common, text: t("signalNewLineage", values) };
    const day = dayInputText(lang, signal.collectionDate);
    return { ...common, text: t("signalNewLineageDated", { ...values, day }) };
  }
  if (signal.kind === "long_branch") {
    return {
      ...common,
      text: t("signalLongBranch", { name: signal.displayName, count: signal.branchSubstitutions ?? 0 }),
    };
  }
  return { ...common, text: signal.displayName };
}
