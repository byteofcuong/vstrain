import { useCallback, useState, type Dispatch, type SetStateAction } from "react";

import {
  acceptsFile,
  DropError,
  MAX_DROP_BYTES,
  readDroppedMetadata,
  tipLookup,
  type DroppedColumn,
} from "../data/dropped";
import type { Manifest, TipInfo } from "../data/load";
import { translate, type Lang } from "../i18n";
import { useUi } from "../state/store";
import type { Tree } from "../tree/parse";
import { NUM_DATE } from "../tree/temporal";
import type { DropReport } from "./DroppedMetadata";
import { AUTHORS_KEY } from "./FilterPanel";
import type { Dropped } from "./useDatasetColumns";

export interface DroppedFiles {
  /** Đang kéo một file trên trang: hiện lớp phủ "thả vào đây". */
  dragging: boolean;
  setDragging(dragging: boolean): void;
  addFiles(files: File[]): Promise<void>;
  clearDropped(): void;
}

/**
 * Đọc các file metadata được thả vào hay được chọn (Phase 49; tách khỏi `OpenDataset`, Phase 65): mỗi file một bảng
 * báo; cột trùng khoá với lần thả trước thì thay.
 */
export function useDroppedFiles({
  tree,
  tips,
  manifest,
  lang,
  droppedColumns,
  defaultColor,
  setDropped,
}: {
  tree: Tree | null;
  tips: TipInfo | null;
  manifest: Manifest | null;
  lang: Lang;
  droppedColumns: DroppedColumn[];
  defaultColor: string | null;
  setDropped: Dispatch<SetStateAction<Dropped | null>>;
}): DroppedFiles {
  const [dragging, setDragging] = useState(false);
  const addFiles = useCallback(
    async (files: File[]) => {
      if (!tree || !manifest) return;
      const lookup = tipLookup(tree.tipNames, tips?.displayName ?? null, tips?.accession ?? null);
      const reserved = new Set([...manifest.columns.map((column) => column.key), AUTHORS_KEY, NUM_DATE]);
      const reports: DropReport[] = [];
      const added: DroppedColumn[] = [];
      for (const file of files) {
        if (!acceptsFile(file.name, file.type)) {
          reports.push({ fileName: file.name, result: null, error: "type" });
          continue;
        }
        if (file.size > MAX_DROP_BYTES) {
          reports.push({ fileName: file.name, result: null, error: "tooLarge" });
          continue;
        }
        let text: string;
        try {
          text = await file.text();
        } catch {
          reports.push({ fileName: file.name, result: null, error: "read" });
          continue;
        }
        try {
          const label = translate(lang, "droppedPresent", { file: file.name });
          const result = readDroppedMetadata({ name: file.name, text }, lookup, tree.tipCount, reserved, label);
          added.push(...result.columns);
          reports.push({ fileName: file.name, result, error: null });
        } catch (error) {
          if (!(error instanceof DropError)) throw error;
          reports.push({ fileName: file.name, result: null, error: error.code });
        }
      }
      // Bộ lọc theo một cột vừa được thay ghi mã của cột cũ.
      const ui = useUi.getState();
      for (const { key } of added) if (ui.filters.values.has(key)) ui.clearColumnFilter(key);
      setDropped((previous) => {
        const kept =
          previous && previous.tree === tree
            ? previous.columns.filter((entry) => !added.some((one) => one.key === entry.key))
            : [];
        return { tree, columns: [...kept, ...added], reports };
      });
    },
    [tree, tips, manifest, lang, setDropped],
  );
  const clearDropped = useCallback(() => {
    const ui = useUi.getState();
    for (const { key } of droppedColumns) {
      if (ui.filters.values.has(key)) ui.clearColumnFilter(key);
      if (ui.colorKey === key) ui.setColorKey(defaultColor);
      if (ui.tipLabel === key) ui.setTipLabel("name");
    }
    setDropped(null);
  }, [droppedColumns, defaultColor, setDropped]);
  return { dragging, setDragging, addFiles, clearDropped };
}
