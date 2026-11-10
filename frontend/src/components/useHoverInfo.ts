import { useMemo, type MutableRefObject } from "react";

import type { TipInfo } from "../data/load";
import { useT } from "../state/store";
import type { Coloring } from "../tree/colors";
import type { Column } from "../tree/columns";
import { branchInfo, tipInfo, type HoverContext, type HoverInfo } from "../tree/hoverInfo";
import type { Mutations } from "../tree/mutations";
import type { Tree } from "../tree/parse";
import type { Provisional } from "../tree/provisional";
import type { Hover } from "./treeCanvasModel";

/** Nội dung của bảng rê chuột: tip, tip tạm hay nhánh (tách khỏi `TreeCanvas`, Phase 65). */
export function useHoverInfo({
  hover,
  tree,
  tips,
  mutations,
  mutationsFailed,
  coloring,
  colorColumn,
  colorTitle,
  provisional,
  zoomNodeRef,
}: {
  hover: Hover | null;
  tree: Tree;
  tips: TipInfo | null;
  mutations: Mutations | null;
  mutationsFailed: boolean;
  coloring: Coloring | null;
  colorColumn: Column | null;
  colorTitle: string | null;
  provisional: Provisional | null;
  zoomNodeRef: MutableRefObject<number>;
}): { info: HoverInfo; tag: string | null } | null {
  const t = useT();
  const hoverContext = useMemo(
    (): HoverContext => ({
      tree,
      tips,
      mutations,
      mutationsFailed,
      colorKey: coloring?.key ?? null,
      colorColumn,
      colorTitle,
      t,
    }),
    [tree, tips, mutations, mutationsFailed, coloring, colorColumn, colorTitle, t],
  );

  const hoverInfo = useMemo((): { info: HoverInfo; tag: string | null } | null => {
    if (!hover) return null;
    if (hover.provisional >= 0) {
      const one = provisional?.tips[hover.provisional];
      if (!one) return null;
      const lines = [
        ...(one.collectionDate ? [{ name: t("hoverDate"), value: one.collectionDate }] : []),
        { name: t("privateMutationsValue", { count: one.privateMutations }), value: null },
        ...(one.uncertain ? [{ name: t("uncertainTag"), value: null }] : []),
        ...(one.published === false ? [{ name: t("unpublishedNote"), value: null }] : []),
      ];
      return { info: { heading: one.displayName, lines, comments: [] }, tag: t("provisionalTag") };
    }
    if (hover.branch >= 0)
      return { info: branchInfo(hoverContext, hover.branch, hover.branch === zoomNodeRef.current), tag: null };
    return { info: tipInfo(hoverContext, hover.tip), tag: null };
  }, [hover, provisional, hoverContext, t, zoomNodeRef]);
  return hoverInfo;
}
