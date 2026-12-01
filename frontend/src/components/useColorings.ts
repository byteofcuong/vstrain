import { useMemo } from "react";

import type { Lang } from "../i18n";
import { UNKNOWN_COLOR, type Coloring } from "../tree/colors";
import type { Column } from "../tree/columns";
import { codeOfValue, legendIndex, valueLabel } from "../tree/continuous";
import type { Tree } from "../tree/parse";
import type { Provisional } from "../tree/provisional";
import { legendCodes, NUM_DATE, type TemporalColoring } from "../tree/temporal";
import type { FrequencyCategories } from "./FrequencyPanel";
import { rangeLabel } from "./Legend";
import type { MapColoring } from "./MapPanel";

export interface Colorings {
  /** Giá trị của từng tip theo cách tô đang dùng, cho panel tần suất. */
  frequencyCategories: FrequencyCategories | null;
  /** Legend vẽ vào ảnh tải về: các giá trị có mẫu đang hiện, theo thứ tự legend. */
  pictureLegend: { label: string; color: string }[];
  /** Cách tô của biểu đồ tròn trên bản đồ (Phase 47). */
  mapColoring: MapColoring | null;
}

/**
 * Cách tô đang dùng, đọc theo nhu cầu của panel tần suất, ảnh tải về và bản đồ (tách khỏi `OpenDataset`, Phase 65):
 * theo cột, hoặc theo khoảng ngày của legend khi tô theo ngày.
 */
export function useColorings({
  tree,
  coloring,
  colorKey,
  colorColumn,
  lang,
  tipVisible,
  provisional,
}: {
  tree: Tree | null;
  coloring: Coloring | null;
  colorKey: string | null;
  colorColumn: Column | null;
  lang: Lang;
  tipVisible: Uint8Array;
  provisional: Provisional | null;
}): Colorings {
  // Giá trị của từng tip theo cách tô màu đang dùng, để panel tần suất gộp: theo cột, hoặc theo khoảng ngày của
  // legend khi tô theo ngày.
  const frequencyCategories = useMemo((): FrequencyCategories | null => {
    if (!tree || !coloring) return null;
    if (colorKey === NUM_DATE) {
      const { legend } = coloring as TemporalColoring;
      return {
        tipCodes: legendCodes(tree, legend),
        order: legend.map((_, index) => index),
        label: (code) => rangeLabel(lang, legend, code),
        color: (code) => legend[code].color,
      };
    }
    if (!colorColumn) return null;
    return {
      tipCodes: colorColumn.tipCodes,
      order: coloring.order,
      label: (code) => valueLabel(lang, colorColumn, code),
      color: (code) => coloring.colors[coloring.slotOfValue[code]],
    };
  }, [tree, coloring, colorKey, colorColumn, lang]);
  // Legend vẽ vào ảnh tải về: các giá trị có mẫu đang hiện, theo thứ tự legend.
  const pictureLegend = useMemo(() => {
    if (!frequencyCategories) return [];
    const shown = new Set<number>();
    tipVisible.forEach((visible, tip) => visible && shown.add(frequencyCategories.tipCodes[tip]));
    return frequencyCategories.order
      .filter((code) => shown.has(code))
      .map((code) => ({ label: frequencyCategories.label(code), color: frequencyCategories.color(code) }));
  }, [frequencyCategories, tipVisible]);
  // Cách tô của biểu đồ tròn trên bản đồ (Phase 47): như panel tần suất, cộng mã của từng tip tạm, và màu của từng
  // tip khi tô theo thang liên tục (ngày, hay cột số từ Phase 73: hình tròn màu trung bình).
  const mapColoring = useMemo((): MapColoring | null => {
    if (!frequencyCategories || !coloring) return null;
    const byDate = colorKey === NUM_DATE;
    const legend = byDate ? (coloring as TemporalColoring).legend : (colorColumn?.numeric?.legend ?? null);
    const provisionalCodes = provisional
      ? Int32Array.from(provisional.tips, (tip, index) => {
          // Ngày không có (NaN) không nằm trong khoảng nào: -1.
          if (byDate && legend) return legendIndex(legend, provisional.date[index]);
          const value =
            colorKey && colorColumn && Object.hasOwn(tip.attributes, colorKey) ? tip.attributes[colorKey] : null;
          // Cột số: thuộc tính của tip tạm là số dạng chữ, vào dòng legend chứa nó.
          return value === null || value === undefined || !colorColumn ? -1 : codeOfValue(colorColumn, value);
        })
      : null;
    const continuous = legend
      ? {
          tipColor: (tip: number) => {
            const slot = coloring.tipSlots[tip];
            return slot < 0 ? UNKNOWN_COLOR : coloring.colors[slot];
          },
          extraColor: (index: number) => {
            const code = provisionalCodes?.[index] ?? -1;
            return code < 0 ? UNKNOWN_COLOR : legend[code].color;
          },
        }
      : null;
    return { ...frequencyCategories, provisionalCodes, continuous };
  }, [frequencyCategories, coloring, colorKey, colorColumn, provisional]);
  return { frequencyCategories, pictureLegend, mapColoring };
}
