import type { MessageKey } from "../i18n";
import type { Axis, Layout } from "./layout";

/**
 * Ghi chú về ngày trên cây (`specs/SPEC-canh-bao-khoa-hoc.md`, Phase 62b): ngày của nút trong là ước lượng, và độ bất
 * định thật lớn hơn khoảng tin cậy mà một lần dựng báo. Ở đây chỉ chọn câu chữ; `Sidebar.tsx` hiện nó.
 */

/** Lý do riêng khiến ngày của một cây yếu (`date_caveat` của `pathogen.toml`). */
export type DateCaveat = "shared_clock" | "short_segment";

export interface DateNoteInput {
  caveat: DateCaveat | null;
  axis: Axis;
  layout: Layout;
  /** Trục ngang khi mở cây: cây có lý do riêng thường mở ở trục khoảng cách, và ghi chú nói vì sao. */
  defaultAxis: Axis;
  /** Năm của gốc cây; `null` khi gốc không có ngày. */
  rootYear: number | null;
  /** Cây toàn cầu của Nextstrain; `null` khi không có. */
  globalTreeUrl: string | null;
}

export interface DateNoteLine {
  key: MessageKey;
  /** Năm ghi dạng chuỗi: `translate` định dạng số theo ngôn ngữ ("1.372"). */
  values?: Record<string, string>;
}

export interface DateNote {
  /** Câu ngắn hiện trên thanh bên. */
  short: MessageKey;
  /** Các câu của hộp ⓘ, theo thứ tự. */
  lines: DateNoteLine[];
  link: string | null;
}

const SHORT: Record<DateCaveat, MessageKey> = {
  shared_clock: "dateNoteSharedClockShort",
  short_segment: "dateNoteShortSegmentShort",
};

const REASON: Record<DateCaveat, MessageKey> = {
  shared_clock: "dateNoteSharedClock",
  short_segment: "dateNoteShortSegment",
};

/**
 * Cây có lý do riêng: luôn có ghi chú, ở cả hai trục. Cây khác: chỉ khi trục ngang là thời gian (trục `time`, hay bố
 * cục clock, vốn luôn đặt ngày trên trục ngang). `null` là không hiện gì.
 */
export function dateNote(input: DateNoteInput): DateNote | null {
  const { caveat } = input;
  const datesShown = input.layout === "clock" || input.axis === "time";
  if (caveat === null && !datesShown) return null;
  const lines: DateNoteLine[] = [];
  if (caveat !== null) {
    lines.push({ key: REASON[caveat] });
    if (caveat === "shared_clock" && input.rootYear !== null) {
      lines.push({ key: "dateNoteRootYear", values: { year: String(input.rootYear) } });
    }
    if (input.defaultAxis === "div") lines.push({ key: "dateNoteOpensOnDivergence" });
  }
  lines.push({ key: "dateNoteRepeat" }, { key: "dateNoteFocal" });
  return { short: caveat === null ? "dateNoteShort" : SHORT[caveat], lines, link: input.globalTreeUrl };
}

/** Năm của gốc cây (node không có cha), làm tròn xuống; `null` khi gốc không có ngày. */
export function rootYear(tree: { parent: Int32Array; numDate: Float64Array }): number | null {
  const root = tree.parent.indexOf(-1);
  if (root < 0) return null;
  const date = tree.numDate[root];
  return Number.isNaN(date) ? null : Math.floor(date);
}
