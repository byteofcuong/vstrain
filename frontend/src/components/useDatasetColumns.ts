import { useCallback, useMemo, useState, type Dispatch, type SetStateAction } from "react";

import type { DroppedColumn } from "../data/dropped";
import type { ColumnInfo, Manifest } from "../data/load";
import type { DatasetSession, DatasetSnapshot } from "../data/session";
import { columnFromValues, type Column } from "../tree/columns";
import { genotypeColumn, parseGenotypeKey } from "../tree/genotype";
import type { Tree } from "../tree/parse";
import type { DropReport } from "./DroppedMetadata";
import { AUTHORS_KEY } from "./FilterPanel";

/** Cột từ file người xem thả vào trang (Phase 49): gắn với cây của chúng, như bảng chi tiết của nhánh. */
export interface Dropped {
  tree: Tree;
  columns: DroppedColumn[];
  reports: DropReport[];
}

export interface DatasetColumns {
  /** Cột của bản publish, cột "Tác giả", cột kiểu gen đang tô, và cột từ file thả. */
  columns: ReadonlyMap<string, Column>;
  /** Manifest có thêm các cột từ file: thanh bên, bảng chi tiết và tiêu đề đọc danh sách cột ở đây. */
  viewManifest: Manifest | null;
  genotype: ReturnType<typeof parseGenotypeKey>;
  genotypeCol: Column | null;
  droppedHere: Dropped | null;
  droppedColumns: DroppedColumn[];
  setDropped: Dispatch<SetStateAction<Dropped | null>>;
  /** Xin một cột; cột từ file đã có sẵn trong trang, worker không có chúng. */
  needColumn(key: string): void;
}

const NO_DROPPED: DroppedColumn[] = [];

/** Các cột mà trang cây dùng, ngoài cột của bản publish (tách khỏi `OpenDataset`, Phase 65). */
export function useDatasetColumns(
  session: DatasetSession,
  data: Pick<DatasetSnapshot, "manifest" | "tree" | "tips" | "columns" | "mutations">,
  colorKey: string | null,
  filterKeys: readonly string[],
): DatasetColumns {
  const { manifest, tree, tips, columns: published, mutations } = data;
  // Các cột của bản publish cộng cột "Tác giả" dựng từ `tips.json`, để lọc và tìm theo tác giả như theo một cột.
  const authors = useMemo(() => (tips ? columnFromValues(AUTHORS_KEY, tips.authors) : null), [tips]);
  // Tô theo kiểu gen tại một vị trí (`gt-<gen>_<vị trí>`): cột dựng từ đột biến của cây, không từ bản publish.
  const genotype = useMemo(() => (colorKey ? parseGenotypeKey(colorKey) : null), [colorKey]);
  // Cột kiểu gen cần dựng: khoá đang tô, **cộng** các khoá đang lọc (Phase 77, #11). Trước đó chỉ có khoá đang tô,
  // nên đổi cách tô màu làm cột rời khỏi `columns` và bộ lọc theo kiểu gen hết tác dụng mà không nói gì.
  const genotypeKeys = useMemo(() => {
    const keys = [...new Set([colorKey, ...filterKeys].filter((key): key is string => key !== null))];
    return keys.filter((key) => parseGenotypeKey(key) !== null);
  }, [colorKey, filterKeys]);
  const genotypeCols = useMemo(() => {
    if (!mutations || !tree) return [];
    return genotypeKeys.flatMap((key) => {
      const parsed = parseGenotypeKey(key)!;
      const column = genotypeColumn(tree, mutations, parsed.gene, parsed.positions);
      return column ? [column] : [];
    });
  }, [genotypeKeys, mutations, tree]);
  const genotypeCol = useMemo(
    () => (colorKey ? (genotypeCols.find((column) => column.key === colorKey) ?? null) : null),
    [genotypeCols, colorKey],
  );
  // Cột từ file người xem thả vào trang (Phase 49): gắn với cây của chúng, như bảng chi tiết của nhánh; cây khác (bản
  // publish mới, dataset khác) thì không còn.
  const [dropped, setDropped] = useState<Dropped | null>(null);
  const droppedHere = dropped && dropped.tree === tree ? dropped : null;
  const droppedColumns = droppedHere?.columns ?? NO_DROPPED;
  const columns = useMemo(() => {
    const all = authors ? new Map([...published, [AUTHORS_KEY, authors]]) : new Map(published);
    for (const column of genotypeCols) all.set(column.key, column);
    for (const { key, column } of droppedColumns) all.set(key, column);
    return all;
  }, [published, authors, genotypeCols, droppedColumns]);
  // Thanh bên, bảng chi tiết và tiêu đề đọc danh sách cột ở đây: cột của bản publish cộng cột từ file.
  const viewManifest = useMemo(
    () =>
      manifest && droppedColumns.length > 0
        ? { ...manifest, columns: [...manifest.columns, ...droppedColumns.map(droppedInfo)] }
        : manifest,
    [manifest, droppedColumns],
  );
  // Cột từ file đã có sẵn trong trang; worker không có chúng.
  const needColumn = useCallback(
    (key: string) => {
      if (!droppedColumns.some((entry) => entry.key === key)) session.requestColumn(key);
    },
    [session, droppedColumns],
  );
  return { columns, viewManifest, genotype, genotypeCol, droppedHere, droppedColumns, setDropped, needColumn };
}

/** Mục của danh sách cột cho một cột từ file (không có file publish nào phía sau). */
function droppedInfo({ key, column }: DroppedColumn): ColumnInfo {
  return {
    key,
    scope: "tip",
    type: column.type,
    source: "drop",
    title: { vi: key, en: key },
    valueCount: column.values.length,
    hasConfidence: false,
    file: { path: "", bytes: 0, sha256: "" },
  };
}
