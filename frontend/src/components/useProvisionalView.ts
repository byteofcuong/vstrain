import { useEffect, useMemo, useRef } from "react";

import type { Placements } from "../api";
import type { Manifest } from "../data/load";
import { codesPlaceMask, codesSelectionMask } from "../map/placement";
import type { MapData } from "../map/types";
import type { Column } from "../tree/columns";
import type { Filters } from "../tree/filter";
import type { Tree } from "../tree/parse";
import {
  attachProvisional,
  provisionalMask,
  unknownFilterColumns,
  type Provisional,
  type ProvisionalTip,
} from "../tree/provisional";

/** Các tip tạm của dataset: đang tải, đã có, hoặc tải không được (cây vẫn xem được, chỉ thiếu tip tạm). */
export type PlacementsState = { state: "loading" } | ({ state: "ready" } & Placements) | { state: "error" };

/** Tip tạm như bản đồ đếm: mã tỉnh, mã vùng, có đang hiện không, có phải mẫu nước nhà không. */
export interface MapProvisional {
  units: (string | null)[];
  regions: (string | null)[];
  visible: Uint8Array;
  home: Uint8Array;
  /** 1 là mẫu biết chắc của một nước khác, cho dải "ngoài nước nhà" của bảng bản đồ (Phase 77). */
  abroad: Uint8Array;
}

export interface ProvisionalView {
  provisional: Provisional | null;
  provisionalVisible: Uint8Array | null;
  /** Các cột đang lọc mà tip tạm không có giá trị (thanh bên nói vì sao tip tạm bị ẩn). */
  provisionalHiddenBy: string[];
  mapProvisional: MapProvisional | null;
  /** Chỉ số của tip tạm đang chọn; -1 khi không có. */
  provisionalIndex: number;
}

/** Mẫu mà địa chỉ `/t/S…` chỉ vào, đã được chọn trên cây nào. */
export interface WantedHandled {
  wanted: string;
  tree: Tree;
}

/**
 * Chọn gì cho địa chỉ `/t/S…`: tip tạm theo mã nội bộ, tip chính thức theo chỉ số, hay không gì cả. Mỗi mẫu chỉ được
 * chọn một lần trên mỗi cây (P67, C6): trước đó, công bố hay ẩn một mẫu tải lại tip tạm và lựa chọn của người xem
 * nhảy về mẫu của địa chỉ. Mẫu chưa thấy (tip tạm chưa về hay tải hỏng) thì chưa tính là đã chọn.
 */
export function wantedSelection(
  wanted: string | null,
  tree: Tree,
  provisional: Provisional | null,
  handled: WantedHandled | null,
): { provisional: string } | { tip: number } | null {
  if (!wanted || (handled?.wanted === wanted && handled.tree === tree)) return null;
  if (provisional?.tips.some((one) => one.internalId === wanted)) return { provisional: wanted };
  const tip = tree.tipNames.indexOf(wanted);
  return tip >= 0 ? { tip } : null;
}

/**
 * Tip tạm trên cây đang mở (Phase 34; tách khỏi `OpenDataset`, Phase 65): gắn vào cây, lọc như tip của build, đếm trên
 * bản đồ, và chọn mẫu mà địa chỉ trang chỉ vào.
 */
export function useProvisionalView({
  tree,
  manifest,
  placements,
  filters,
  mapData,
  placesState,
  showProvisional,
  columns,
  homeCountry,
  selectedProvisional,
  wantedTip,
  selectProvisional,
  selectTip,
}: {
  tree: Tree | null;
  manifest: Manifest | null;
  placements: PlacementsState;
  filters: Filters;
  mapData: MapData | null;
  placesState: "loading" | "ready" | "error";
  showProvisional: boolean;
  columns: ReadonlyMap<string, Column>;
  homeCountry: string;
  selectedProvisional: string | null;
  wantedTip: string | null;
  selectProvisional(id: string | null): void;
  selectTip(tip: number): void;
}): ProvisionalView {
  // Tip tạm chỉ có nghĩa với cây của đúng build mà chúng được gắn vào: build của trang khác đi thì bỏ qua.
  const provisional = useMemo(() => {
    if (!tree || !manifest || placements.state !== "ready" || placements.buildId !== manifest.build.id) return null;
    const attached = attachProvisional(tree, placements.items);
    return attached.tips.length > 0 ? attached : null;
  }, [tree, manifest, placements]);
  // Bộ lọc địa bàn cho tip tạm: xếp từ mã tỉnh, mã vùng của chúng, cùng luật và cùng lúc với tip của build (bản đồ
  // và danh mục địa bàn đã tải xong; trước đó tip của build cũng chưa bị lọc theo địa bàn).
  const provisionalInArea = useMemo(() => {
    if (!provisional || !filters.area || !mapData || placesState !== "ready") return null;
    const units = provisional.tips.map((tip) => tip.unitCode);
    const regions = provisional.tips.map((tip) => tip.regionCode);
    return codesSelectionMask(mapData, filters.area, units, regions);
  }, [provisional, filters.area, mapData, placesState]);
  const provisionalInPlace = useMemo(() => {
    if (!provisional || !filters.place || !mapData || placesState !== "ready") return null;
    const units = provisional.tips.map((tip) => tip.unitCode);
    const regions = provisional.tips.map((tip) => tip.regionCode);
    return codesPlaceMask(mapData, filters.place, units, regions, abroadOf(provisional.tips, homeCountry));
  }, [provisional, filters.place, mapData, placesState, homeCountry]);
  const provisionalVisible = useMemo(() => {
    if (!provisional) return null;
    if (!showProvisional) return new Uint8Array(provisional.tips.length);
    const byPlace = provisionalMask(provisional, filters, columns, provisionalInArea);
    if (!provisionalInPlace) return byPlace;
    // Dải và địa bàn loại nhau, nên hai mặt nạ không bao giờ cùng có; giao để chắc chắn.
    return Uint8Array.from(byPlace, (kept, index) => kept & provisionalInPlace[index]);
  }, [provisional, showProvisional, filters, columns, provisionalInArea, provisionalInPlace]);
  const provisionalHiddenBy = useMemo(
    () => (provisional ? unknownFilterColumns(provisional, filters) : []),
    [provisional, filters],
  );
  // Bản đồ đếm tip tạm chỉ khi chúng đang được hiện trên cây (công tắc ở thanh bên).
  const mapProvisional = useMemo(
    () =>
      provisional && provisionalVisible && showProvisional
        ? {
            units: provisional.tips.map((tip) => tip.unitCode),
            regions: provisional.tips.map((tip) => tip.regionCode),
            visible: provisionalVisible,
            home: Uint8Array.from(provisional.tips, (tip) => (tip.attributes.country === homeCountry ? 1 : 0)),
            abroad: abroadOf(provisional.tips, homeCountry),
          }
        : null,
    [provisional, provisionalVisible, showProvisional, homeCountry],
  );
  const provisionalIndex = provisional
    ? provisional.tips.findIndex((one) => one.internalId === selectedProvisional)
    : -1;

  // Địa chỉ trang chỉ vào một mẫu: chọn nó khi cây và các tip tạm đã về. Mẫu đã thành tip chính thức thì chọn
  // tip đó.
  const handledTip = useRef<WantedHandled | null>(null);
  useEffect(() => {
    if (!wantedTip || !tree || placements.state === "loading") return;
    const chosen = wantedSelection(wantedTip, tree, provisional, handledTip.current);
    if (!chosen) return;
    handledTip.current = { wanted: wantedTip, tree };
    if ("provisional" in chosen) selectProvisional(chosen.provisional);
    else selectTip(chosen.tip);
  }, [wantedTip, tree, placements.state, provisional, selectProvisional, selectTip]);

  return { provisional, provisionalVisible, provisionalHiddenBy, mapProvisional, provisionalIndex };
}

/** Mặt nạ "biết chắc của một nước khác" cho tip tạm, như `foreignMask` cho tip của build (Phase 77). */
function abroadOf(tips: readonly ProvisionalTip[], homeCountry: string): Uint8Array {
  return Uint8Array.from(tips, (tip) => {
    const country = tip.attributes.country;
    return country && country !== homeCountry ? 1 : 0;
  });
}
