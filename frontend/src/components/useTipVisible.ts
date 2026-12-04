import { useMemo } from "react";

import type { Manifest } from "../data/load";
import { foreignMask, placeMask, selectionMask } from "../map/placement";
import type { MapData } from "../map/types";
import type { Column } from "../tree/columns";
import { countSet, intersect, tipMask, type Filters } from "../tree/filter";
import type { Tree } from "../tree/parse";
import { MAP_COLUMNS } from "./datasetKeys";

export interface TipVisibility {
  /** Mặt nạ theo tip: 1 là tip qua mọi bộ lọc (cột, ngày, địa bàn, dải của bản đồ, mẫu lẻ). */
  tipVisible: Uint8Array;
  visibleCount: number;
  unitColumn: Column | null;
  regionColumn: Column | null;
  /** Các cột địa bàn của dataset đã tải xong chưa; bản đồ chỉ vẽ khi đủ cả hình học lẫn chúng. */
  placesState: "loading" | "ready" | "error";
  /** Các cột địa bàn tải hỏng (nút "Thử lại" của bảng bản đồ xin lại đúng chúng). */
  failedMapKeys: string[];
}

/**
 * Tip nào còn hiện sau mọi bộ lọc (tách khỏi `OpenDataset`, Phase 77).
 *
 * Bộ lọc theo địa bàn và bộ lọc theo dải của bảng bản đồ cần hình học của bản đồ, nên mặt nạ của chúng tính ở
 * `map/placement` rồi giao với mặt nạ của `tipMask`; chúng loại nhau, nên nhiều nhất một trong hai có mặt.
 */
export function useTipVisible({
  tree,
  manifest,
  columns,
  columnErrors,
  filters,
  mapData,
  homeCountry,
}: {
  tree: Tree | null;
  manifest: Manifest | null;
  columns: ReadonlyMap<string, Column>;
  columnErrors: ReadonlyMap<string, string>;
  filters: Filters;
  mapData: MapData | null;
  homeCountry: string;
}): TipVisibility {
  const unitColumn = columns.get("unit") ?? null;
  const regionColumn = columns.get("vn_region") ?? null;
  // Bản đồ đọc mẫu nằm ở đâu từ các cột này. Thiếu một cột thì mọi con số của nó đều sai, nên nó chờ đủ cột.
  const mapKeys = MAP_COLUMNS.filter((key) => manifest?.columns.some((column) => column.key === key));
  const failedMapKeys = mapKeys.filter((key) => columnErrors.has(key));
  const placesState =
    failedMapKeys.length > 0 ? "error" : mapKeys.every((key) => columns.has(key)) ? "ready" : "loading";

  const areaTips = useMemo(
    () =>
      filters.area && mapData && placesState === "ready"
        ? selectionMask(mapData, filters.area, unitColumn, regionColumn)
        : null,
    [filters.area, mapData, placesState, unitColumn, regionColumn],
  );
  const placeTips = useMemo(
    () =>
      filters.place && mapData && placesState === "ready"
        ? placeMask(
            mapData,
            filters.place,
            unitColumn,
            regionColumn,
            foreignMask(columns.get("country") ?? null, homeCountry),
          )
        : null,
    [filters.place, mapData, placesState, unitColumn, regionColumn, columns, homeCountry],
  );
  const tipVisible = useMemo(() => {
    if (!tree) return new Uint8Array(0);
    let mask = tipMask(tree, columns, filters);
    if (areaTips && areaTips.length === mask.length) mask = intersect(mask, areaTips);
    if (placeTips && placeTips.length === mask.length) mask = intersect(mask, placeTips);
    return mask;
  }, [tree, columns, filters, areaTips, placeTips]);
  const visibleCount = useMemo(() => countSet(tipVisible), [tipVisible]);

  return { tipVisible, visibleCount, unitColumn, regionColumn, placesState, failedMapKeys };
}
