import { useEffect, useMemo, useRef, useState } from "react";

import type { DroppedColumn } from "../data/dropped";
import type { Manifest } from "../data/load";
import type { DatasetSession } from "../data/session";
import { useUi } from "../state/store";
import type { ViewRequest } from "../state/view";
import { applyRequest, filterCodes } from "../state/viewSync";
import type { Column } from "../tree/columns";
import type { Filters } from "../tree/filter";
import { parseGenotypeKey } from "../tree/genotype";
import type { Axis } from "../tree/layout";
import type { Tree } from "../tree/parse";
import { defaultColorKey, explodableKeys, MAP_COLUMNS } from "./datasetKeys";
import { AUTHORS_KEY } from "./FilterPanel";
import { useViewUrl } from "./useViewUrl";

export interface RestoreInput {
  session: DatasetSession;
  manifest: Manifest | null;
  tree: Tree | null;
  /** Trạng thái xem đọc từ URL lúc mở (`state/view.ts`); `fromLink` khi URL có phần `?…`. */
  request: ViewRequest;
  fromLink: boolean;
  defaultColor: string | null;
  defaultAxis: Axis;
  columns: ReadonlyMap<string, Column>;
  columnErrors: ReadonlyMap<string, string>;
  mutations: unknown;
  mutationsError: string | null;
  genotype: ReturnType<typeof parseGenotypeKey>;
  genotypeCol: Column | null;
  colorKey: string | null;
  tipLabel: string;
  explodeKey: string | null;
  filters: Filters;
  /** Bản đồ, hay bộ lọc theo địa bàn, cần hình học và các cột của bản đồ. */
  placesNeeded: boolean;
  frequenciesOpen: boolean;
  entropyOpen: boolean;
  droppedColumns: DroppedColumn[];
  /** Đường dẫn của cây (`/dengue/denv1/genome`), phần đầu của địa chỉ khi ghi trạng thái xem. */
  path: string;
}

/**
 * Trạng thái xem của trang cây và URL (tách khỏi `OpenDataset`, Phase 65): áp yêu cầu của URL khi manifest về, xin các
 * cột đang cần, áp bộ lọc khi cột của nó tải xong, chọn mẫu và clade của URL, rồi từ đó ghi trạng thái xem lên URL.
 */
export function useRestoreView(input: RestoreInput): void {
  const { session, manifest, tree, request, fromLink, defaultColor, defaultAxis, columns, columnErrors } = input;
  const { mutations, mutationsError, genotype, genotypeCol, colorKey, tipLabel, explodeKey, filters } = input;
  const { placesNeeded, frequenciesOpen, entropyOpen, droppedColumns, path } = input;
  const setColorKey = useUi((state) => state.setColorKey);

  // Vừa có manifest: áp trạng thái xem của URL, kiểm theo manifest; phần nào không khớp thì dùng mặc định. Bộ lọc
  // của một cột chờ cột đó tải xong (`pendingFilters`).
  const pendingFilters = useRef<[string, string[]][] | null>(null);
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    if (!manifest) return;
    pendingFilters.current = applyRequest(request, {
      keys: new Set(manifest.columns.map((column) => column.key)),
      explodable: explodableKeys(manifest),
      defaultColor: defaultColorKey(manifest),
      defaultAxis,
      extraFilterKeys: [AUTHORS_KEY],
      fromLink,
    });
  }, [manifest, request, fromLink, defaultAxis]);

  // Tải những cột đang cần: cột tô màu, các cột đang lọc, cột tỉnh cho bảng chi tiết mẫu, và các cột của bản đồ.
  useEffect(() => {
    if (!manifest || !tree) return;
    const known = new Set(manifest.columns.map((column) => column.key));
    // Cột `role` cho byline: cây dồn mẫu vào Việt Nam bao nhiêu.
    const wanted = [
      colorKey,
      tipLabel,
      explodeKey,
      ...filters.values.keys(),
      "unit",
      "role",
      ...(placesNeeded ? MAP_COLUMNS : []),
    ];
    // Panel tần suất mặc định chỉ tính tip Việt Nam, nên cần cột quốc gia.
    if (frequenciesOpen) wanted.push("country");
    for (const key of wanted) {
      if (key && known.has(key)) session.requestColumn(key);
    }
    if (frequenciesOpen) session.requestFrequencies();
    if (entropyOpen) session.requestEntropy();
    // Tô theo kiểu gen cần đột biến của cây; panel entropy cần độ dài của gen (chuỗi gốc). Lọc theo kiểu gen cũng
    // cần chúng, kể cả khi cây đang tô theo cột khác (Phase 77, #11).
    const filteringGenotype = [...filters.values.keys(), ...request.filters.map(([key]) => key)].some(
      (key) => parseGenotypeKey(key) !== null,
    );
    if (entropyOpen || genotype || filteringGenotype) session.requestMutations();
  }, [
    session,
    manifest,
    tree,
    colorKey,
    tipLabel,
    explodeKey,
    filters.values,
    request.filters,
    placesNeeded,
    frequenciesOpen,
    entropyOpen,
    genotype,
  ]);

  // Khoá kiểu gen của URL chỉ ra gen hay vị trí cây không có: về cách tô mặc định.
  useEffect(() => {
    if (genotype && mutations && tree && !genotypeCol) setColorKey(defaultColor);
  }, [genotype, mutations, tree, genotypeCol, defaultColor, setColorKey]);

  useEffect(() => {
    const pending = pendingFilters.current;
    if (!pending || !tree) return;
    // Worker chỉ dựng được cột khi đã có cây, nên các cột của bộ lọc chờ được xin từ lúc này.
    for (const [key] of pending) if (key !== AUTHORS_KEY && !parseGenotypeKey(key)) session.requestColumn(key);
    const left = pending.filter(([key, values]) => {
      const column = columns.get(key);
      if (column) {
        useUi.getState().setColumnFilter(key, filterCodes(column, values));
        return false;
      }
      // Bộ lọc theo kiểu gen chờ đột biến của cây; không cần cây đang tô theo đúng kiểu gen đó (Phase 77, #11).
      if (parseGenotypeKey(key)) return mutationsError === null;
      return !columnErrors.has(key);
    });
    pendingFilters.current = left;
    if (left.length === 0) setRestored(true);
  }, [columns, columnErrors, tree, session, colorKey, mutationsError]);

  // Mẫu đang chọn và clade đang phóng của URL: áp khi cây đã về.
  useEffect(() => {
    if (!tree) return;
    const ui = useUi.getState();
    if (request.selected && tree.tipNames.includes(request.selected)) {
      ui.selectTip(tree.tipNames.indexOf(request.selected));
    }
    if (request.clade) ui.requestClade(request.clade);
  }, [tree, request]);

  // Ghi trạng thái xem lên URL, sau khi đã áp xong URL lúc mở (`useViewUrl`). Cột từ file thả không lên URL (C9).
  const privateKeys = useMemo(() => new Set(droppedColumns.map((entry) => entry.key)), [droppedColumns]);
  const syncContext = useMemo(
    () => (tree ? { tree, columns, defaultColor, defaultAxis, privateKeys } : null),
    [tree, columns, defaultColor, defaultAxis, privateKeys],
  );
  useViewUrl(restored, syncContext, path);
}
