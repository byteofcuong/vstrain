import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { ApiError, getDataset, getPlacements, listDatasets, type DatasetInfo, type Placements } from "../api";
import {
  acceptsFile,
  DropError,
  MAX_DROP_BYTES,
  readDroppedMetadata,
  tipLookup,
  type DroppedColumn,
} from "../data/dropped";
import type { ColumnInfo, Manifest } from "../data/load";
import { translate } from "../i18n";
import { DatasetSession } from "../data/session";
import { datasetPath, resolveDataset, type DatasetAddress } from "../route";
import { AUTHORS_KEY } from "./FilterPanel";
import { useMapData } from "../map/load";
import { codesSelectionMask, homeMask, selectionMask } from "../map/placement";
import { useAuth } from "../state/auth";
import { useT, useUi } from "../state/store";
import { DEFAULT_VIEW, parseViewQuery, viewQuery, type ViewRequest } from "../state/view";
import { explodeTree } from "../tree/arrange";
import { colorize, UNKNOWN_COLOR } from "../tree/colors";
import { legendCodes, NUM_DATE, temporalColoring, type TemporalColoring } from "../tree/temporal";
import { columnFromValues } from "../tree/columns";
import { dateExtent, isoDate } from "../tree/dates";
import { countSet, intersect, tipMask } from "../tree/filter";
import { genotypeColumn, genotypeKey, parseGenotypeKey, toggleGenotypePosition } from "../tree/genotype";
import type { DetailContext } from "../tree/nodeDetail";
import type { Tree } from "../tree/parse";
import { attachProvisional, provisionalMask, unknownFilterColumns } from "../tree/provisional";
import { samplingSummary } from "../tree/sampling";
import { EntropyPanel } from "./EntropyPanel";
import { FrequencyPanel, type FrequencyCategories } from "./FrequencyPanel";
import { rangeLabel } from "./Legend";
import { MapPanel, type MapColoring } from "./MapPanel";
import { ProvisionalPanel } from "./ProvisionalPanel";
import { NodeDetail } from "./NodeDetail";
import { CopyLink } from "./ShareTools";
import { DownloadPanel } from "./DownloadPanel";
import { DroppedMetadataPanel, type DropReport } from "./DroppedMetadata";
import type { TreeExport } from "./TreeCanvas";
import { Sidebar } from "./Sidebar";
import { TreeCanvas } from "./TreeCanvas";
import { useAnimation } from "./useAnimation";
import { useDebounced } from "./useDebounced";

type Lookup =
  | { state: "loading" }
  | { state: "found"; dataset: DatasetInfo }
  | { state: "missing" }
  | { state: "failed"; message: string };

/** Các tip tạm của dataset: đang tải, đã có, hoặc tải không được (cây vẫn xem được, chỉ thiếu tip tạm). */
type PlacementsState = { state: "loading" } | ({ state: "ready" } & Placements) | { state: "error" };

/** Chờ danh sách tip tạm lâu nhất bấy nhiêu mili giây rồi vẽ cây mà không có chúng. */
const PLACEMENTS_TIMEOUT = 3000;

/** Cột được tô màu khi vừa mở dataset: genotype nếu có, không thì cột đầu tiên. */
const PREFERRED_COLOR = "clade";

function defaultColorKey(manifest: Manifest): string | null {
  const keys = manifest.columns.map((column) => column.key);
  return keys.includes(PREFERRED_COLOR) ? PREFERRED_COLOR : (keys[0] ?? null);
}

/** Các cột mà bản đồ đọc: mã tỉnh, mã vùng hoặc miền, và quốc gia (để biết mẫu nào của Việt Nam). */
const MAP_COLUMNS = ["unit", "vn_region", "country"];

function Message({ children, onRetry }: { children: React.ReactNode; onRetry?: () => void }) {
  const t = useT();
  return (
    <div className="message">
      <p>{children}</p>
      {onRetry && (
        <button type="button" onClick={onRetry}>
          {t("retry")}
        </button>
      )}
    </div>
  );
}

interface OpenProps {
  session: DatasetSession;
  placements: PlacementsState;
  onReloadPlacements(): void;
  /** Mã nội bộ của mẫu mà địa chỉ trang chỉ vào; được chọn sẵn khi cây mở. */
  wantedTip: string | null;
  slug: string;
  /** Đường dẫn của cây (`/dengue/denv1/genome`), phần đầu của địa chỉ khi ghi trạng thái xem. */
  path: string;
  /** Trạng thái xem đọc từ URL lúc mở (`state/view.ts`); `fromLink` khi URL có phần `?…`. */
  request: ViewRequest;
  fromLink: boolean;
  manifestUrl: string;
  /** Cấu hình chọn mẫu của dataset (`GET /api/datasets/{slug}`), để byline nói cây lệch về Việt Nam ra sao. */
  selection: Pick<DatasetInfo, "maxSamples" | "minContextShare" | "homeCountry">;
}

function OpenDataset({
  session,
  placements,
  onReloadPlacements,
  wantedTip,
  slug,
  path,
  request,
  fromLink,
  manifestUrl,
  selection,
}: OpenProps) {
  const t = useT();
  const lang = useUi((state) => state.lang);
  const colorKey = useUi((state) => state.colorKey);
  const filters = useUi((state) => state.filters);
  const selectedTip = useUi((state) => state.selectedTip);
  const selectedProvisional = useUi((state) => state.selectedProvisional);
  const showProvisional = useUi((state) => state.showProvisional);
  const selectProvisional = useUi((state) => state.selectProvisional);
  const mapWanted = useUi((state) => state.mapOpen);
  const frequenciesOpen = useUi((state) => state.frequenciesOpen);
  const entropyOpen = useUi((state) => state.entropyOpen);
  const entropyGene = useUi((state) => state.entropyGene);
  const entropyZoom = useUi((state) => state.entropyZoom);
  const setEntropyGene = useUi((state) => state.setEntropyGene);
  const setEntropyZoom = useUi((state) => state.setEntropyZoom);
  const branchLabel = useUi((state) => state.branchLabel);
  const showAllBranchLabels = useUi((state) => state.showAllBranchLabels);
  const focusSelected = useUi((state) => state.focusSelected);
  const explodeKey = useUi((state) => state.explodeKey);
  const entropyMode = useUi((state) => state.entropyMode);
  const tipLabel = useUi((state) => state.tipLabel);
  const showConfidence = useUi((state) => state.showConfidence);
  const showBranches = useUi((state) => state.showBranches);
  const showRegression = useUi((state) => state.showRegression);
  const mapStyle = useUi((state) => state.mapStyle);
  const panelLayout = useUi((state) => state.panelLayout);
  const setColorKey = useUi((state) => state.setColorKey);
  const selectTip = useUi((state) => state.selectTip);
  const data = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const { manifest, tree, tips, columns: published, columnErrors, mutations, mutationsError } = data;
  const { frequencies, frequenciesError, meta, entropy, entropyError } = data;
  const sidebarOpen = useUi((state) => state.sidebarOpen);
  const setSidebarOpen = useUi((state) => state.setSidebarOpen);
  // Các cột của bản publish cộng cột "Tác giả" dựng từ `tips.json`, để lọc và tìm theo tác giả như theo một cột.
  const authors = useMemo(() => (tips ? columnFromValues(AUTHORS_KEY, tips.authors) : null), [tips]);
  // Tô theo kiểu gen tại một vị trí (`gt-<gen>_<vị trí>`): cột dựng từ đột biến của cây, không từ bản publish.
  const genotype = useMemo(() => (colorKey ? parseGenotypeKey(colorKey) : null), [colorKey]);
  const genotypeCol = useMemo(
    () => (genotype && mutations && tree ? genotypeColumn(tree, mutations, genotype.gene, genotype.positions) : null),
    [genotype, mutations, tree],
  );
  // Cột từ file người xem thả vào trang (Phase 49): gắn với cây của chúng, như bảng chi tiết của nhánh; cây khác (bản
  // publish mới, dataset khác) thì không còn.
  const [dropped, setDropped] = useState<{ tree: Tree; columns: DroppedColumn[]; reports: DropReport[] } | null>(null);
  const droppedHere = dropped && dropped.tree === tree ? dropped : null;
  const droppedColumns = droppedHere?.columns ?? NO_DROPPED;
  const columns = useMemo(() => {
    const all = authors ? new Map([...published, [AUTHORS_KEY, authors]]) : new Map(published);
    if (genotypeCol) all.set(genotypeCol.key, genotypeCol);
    for (const { key, column } of droppedColumns) all.set(key, column);
    return all;
  }, [published, authors, genotypeCol, droppedColumns]);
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

  // Vừa có manifest: áp trạng thái xem của URL, kiểm theo manifest; phần nào không khớp thì dùng mặc định. Bộ lọc
  // của một cột chờ cột đó tải xong (`pendingFilters`).
  const defaultColor = manifest ? defaultColorKey(manifest) : null;
  const pendingFilters = useRef<[string, string[]][] | null>(null);
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    if (!manifest) return;
    const keys = new Set(manifest.columns.map((column) => column.key));
    const ui = useUi.getState();
    const color = request.colorKey;
    // Khoá kiểu gen chỉ kiểm được gen và vị trí khi đột biến đã tải; sai thì về cách tô mặc định (xem dưới).
    const known =
      color === undefined
        ? false
        : color === null || color === NUM_DATE || keys.has(color) || parseGenotypeKey(color) !== null;
    setColorKey(known ? (color ?? null) : defaultColorKey(manifest));
    if (request.layout) ui.setLayout(request.layout);
    if (request.axis) ui.setAxis(request.axis);
    if (request.branchLabel) ui.setBranchLabel(request.branchLabel);
    if (request.showAllBranchLabels) ui.setShowAllBranchLabels(true);
    if (request.focusSelected) ui.setFocusSelected(true);
    if (request.explodeKey && explodableKeys(manifest).includes(request.explodeKey))
      ui.setExplodeKey(request.explodeKey);
    if (request.tipLabel && (request.tipLabel === "none" || keys.has(request.tipLabel)))
      ui.setTipLabel(request.tipLabel);
    if (request.showConfidence) ui.setShowConfidence(true);
    if (request.showBranches !== undefined) ui.setShowBranches(request.showBranches);
    if (request.showRegression !== undefined) ui.setShowRegression(request.showRegression);
    if (request.mapStyle !== undefined) ui.setMapStyle(request.mapStyle);
    if (request.panelLayout !== undefined) ui.setPanelLayout(request.panelLayout);
    // Link chia sẻ mang đủ góc nhìn: không có `d` là người gửi để các panel mặc định. Link trần giữ thói quen.
    if (fromLink) {
      ui.setMapOpen(request.mapOpen ?? DEFAULT_VIEW.mapOpen);
      ui.setFrequenciesOpen(request.frequenciesOpen ?? DEFAULT_VIEW.frequenciesOpen);
      ui.setEntropyOpen(request.entropyOpen ?? DEFAULT_VIEW.entropyOpen);
    }
    if (request.entropyZoom) ui.setEntropyZoom(request.entropyZoom);
    if (request.dateFrom || request.dateTo) ui.setDateRange(request.dateFrom ?? null, request.dateTo ?? null);
    // Link mở giữa lúc animation chạy: chạy lại lượt đó (Phase 40).
    if (request.animate) {
      const { start, end, loop, cumulative, duration } = request.animate;
      ui.setAnimation({ loop, cumulative, duration });
      ui.setDateRange(start, end);
      ui.playAnimation();
    }
    if (request.area) ui.setArea(request.area);
    pendingFilters.current = request.filters.filter(
      ([key]) => key === AUTHORS_KEY || keys.has(key) || parseGenotypeKey(key) !== null,
    );
  }, [manifest, request, fromLink, setColorKey]);

  // Bản đồ chỉ có nghĩa với dataset có cột địa bàn. Bộ lọc theo địa bàn chỉ đặt được từ bản đồ đã tải xong, nên
  // hình học và các cột của nó luôn đã có sẵn khi bộ lọc đó tồn tại, kể cả sau khi bảng bản đồ bị ẩn đi.
  const hasGeo = manifest?.columns.some((column) => column.key === "unit" || column.key === "vn_region") ?? false;
  const mapOpen = mapWanted && hasGeo;
  // Hình học chỉ bắt đầu tải khi cây đã về: bản đồ không tranh mạng và main thread với khung hình đầu của cây.
  const map = useMapData(mapOpen && tree !== null);

  // Tải những cột đang cần: cột tô màu, các cột đang lọc, cột tỉnh cho bảng chi tiết mẫu, và các cột của bản đồ.
  useEffect(() => {
    if (!manifest || !tree) return;
    const known = new Set(manifest.columns.map((column) => column.key));
    // Cột `role` cho byline: cây dồn mẫu vào Việt Nam bao nhiêu.
    const wanted = [
      colorKey,
      tipLabel,
      explodeKey,
      ...Object.keys(filters.values),
      "unit",
      "role",
      ...(mapOpen ? MAP_COLUMNS : []),
    ];
    // Panel tần suất mặc định chỉ tính tip Việt Nam, nên cần cột quốc gia.
    if (frequenciesOpen) wanted.push("country");
    for (const key of wanted) {
      if (key && known.has(key)) session.requestColumn(key);
    }
    if (frequenciesOpen) session.requestFrequencies();
    if (entropyOpen) session.requestEntropy();
    // Tô theo kiểu gen cần đột biến của cây; panel entropy cần độ dài của gen (chuỗi gốc).
    if (entropyOpen || genotype) session.requestMutations();
  }, [
    session,
    manifest,
    tree,
    colorKey,
    tipLabel,
    explodeKey,
    filters.values,
    mapOpen,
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
        const codes = values.map((value) => column.values.indexOf(value)).filter((code) => code >= 0);
        useUi.getState().setColumnFilter(key, codes);
        return false;
      }
      // Bộ lọc theo kiểu gen chỉ áp được khi cây đang tô theo đúng kiểu gen đó và đột biến tải được.
      if (parseGenotypeKey(key)) return key === colorKey && mutationsError === null;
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

  // Ghi trạng thái xem lên URL (thay địa chỉ hiện tại, không thêm bước vào lịch sử), sau khi đã áp xong URL lúc mở.
  const layout = useUi((state) => state.layout);
  const axis = useUi((state) => state.axis);
  const zoomClade = useUi((state) => state.zoomClade);
  const animation = useUi((state) => state.animation);
  const animationBounds = useUi((state) => state.animationBounds);
  useEffect(() => {
    if (!restored || !tree) return;
    const chosen = Object.entries(filters.values).flatMap(([key, codes]): [string, string[]][] => {
      const column = columns.get(key);
      return column ? [[key, codes.map((code) => column.values[code])]] : [];
    });
    const query = viewQuery(
      {
        colorKey,
        filters: chosen,
        dateFrom: filters.dateFrom,
        dateTo: filters.dateTo,
        layout,
        axis,
        branchLabel,
        showAllBranchLabels,
        focusSelected,
        explodeKey,
        tipLabel,
        showConfidence,
        showBranches,
        showRegression,
        mapOpen: mapWanted,
        mapStyle,
        panelLayout,
        frequenciesOpen,
        entropyOpen,
        entropyZoom,
        clade: zoomClade,
        selected: selectedTip >= 0 && selectedTip < tree.tipCount ? tree.tipNames[selectedTip] : null,
        area: filters.area,
        animate:
          animation.playing && animationBounds
            ? {
                start: isoDate(animationBounds[0]),
                end: isoDate(animationBounds[1]),
                loop: animation.loop,
                cumulative: animation.cumulative,
                duration: animation.duration,
              }
            : null,
      },
      defaultColor,
    );
    const provisionalPart = selectedProvisional ? `/t/${selectedProvisional}` : "";
    const address = `${path}${provisionalPart}${query ? `?${query}` : ""}`;
    if (window.location.pathname + window.location.search + window.location.hash !== address) {
      window.history.replaceState(window.history.state, "", address);
    }
  }, [
    restored,
    tree,
    columns,
    colorKey,
    defaultColor,
    filters,
    layout,
    axis,
    branchLabel,
    showAllBranchLabels,
    focusSelected,
    explodeKey,
    tipLabel,
    showConfidence,
    showBranches,
    showRegression,
    mapWanted,
    mapStyle,
    panelLayout,
    frequenciesOpen,
    entropyOpen,
    entropyZoom,
    zoomClade,
    selectedTip,
    selectedProvisional,
    slug,
    animation,
    animationBounds,
  ]);

  const colorColumn = colorKey ? (columns.get(colorKey) ?? null) : null;
  // Ngày trên cây là một cách tô màu như của Auspice, dựng từ cây chứ không từ một cột của bản publish.
  const coloring = useMemo(
    () => (colorKey === NUM_DATE && tree ? temporalColoring(tree) : colorColumn ? colorize(colorColumn) : null),
    [colorKey, tree, colorColumn],
  );
  // Cây tách theo một cột có giá trị ở node trong (Phase 49): cây con theo thứ tự legend của cột. Cột không đổi giá trị
  // trên cây thì cây giữ nguyên và thanh bên báo.
  const explodeColumn = explodeKey ? (columns.get(explodeKey) ?? null) : null;
  const explosion = useMemo(
    () =>
      tree && explodeColumn?.nodeCodes
        ? explodeTree(tree, explodeColumn.nodeCodes, colorize(explodeColumn).order)
        : null,
    [tree, explodeColumn],
  );
  const unitColumn = columns.get("unit") ?? null;
  const regionColumn = columns.get("vn_region") ?? null;
  // Bản đồ đọc mẫu nằm ở đâu từ các cột này. Thiếu một cột thì mọi con số của nó đều sai, nên nó chờ đủ cột.
  const mapKeys = MAP_COLUMNS.filter((key) => manifest?.columns.some((column) => column.key === key));
  const failedMapKeys = mapKeys.filter((key) => columnErrors.has(key));
  const placesState =
    failedMapKeys.length > 0 ? "error" : mapKeys.every((key) => columns.has(key)) ? "ready" : "loading";
  // Mặt nạ của bộ lọc theo địa bàn; `null` khi không lọc, hoặc khi hình học hay các cột của bản đồ chưa tải xong.
  const areaTips = useMemo(
    () =>
      filters.area && map.data && placesState === "ready"
        ? selectionMask(map.data, filters.area, unitColumn, regionColumn)
        : null,
    [filters.area, map.data, placesState, unitColumn, regionColumn],
  );
  const tipVisible = useMemo(() => {
    if (!tree) return new Uint8Array(0);
    const mask = tipMask(tree, columns, filters);
    return areaTips && areaTips.length === mask.length ? intersect(mask, areaTips) : mask;
  }, [tree, columns, filters, areaTips]);
  const visibleCount = useMemo(() => countSet(tipVisible), [tipVisible]);

  // Nhãn tip: tên hiển thị, hoặc giá trị của một cột (khi cột đã tải).
  const labelColumn = tipLabel === "name" || tipLabel === "none" ? null : (columns.get(tipLabel) ?? null);
  const tipLabels = useMemo(() => {
    if (!tree || tipLabel === "none") return null;
    if (tipLabel === "name") return tips?.displayName ?? tree.tipNames;
    if (!labelColumn) return null;
    return Array.from(labelColumn.tipCodes, (code) => (code >= 0 ? labelColumn.labels[code] : null));
  }, [tree, tips, tipLabel, labelColumn]);
  const branchLabels =
    tree && branchLabel !== "none" && tree.branchLabels[branchLabel].length > 0 ? tree.branchLabels[branchLabel] : null;
  const needMutations = useCallback(() => session.requestMutations(), [session]);

  // Bảng chi tiết: của tip đang chọn (`s=` trên URL), hay của nhánh được shift + bấm. Nhánh gắn với cây của nó: cây
  // khác (bản publish mới) thì chỉ số node không còn nghĩa.
  const [branchDetail, setBranchDetail] = useState<{ tree: Tree; node: number } | null>(null);
  const detailTip = tree && selectedTip >= 0 && selectedTip < tree.tipCount ? selectedTip : -1;
  const detailBranch = detailTip < 0 && branchDetail && branchDetail.tree === tree ? branchDetail.node : -1;
  const detailOpen = detailTip >= 0 || detailBranch >= 0;
  const openBranchDetail = useCallback(
    (node: number) => {
      if (!tree) return;
      selectTip(-1);
      setBranchDetail({ tree, node });
    },
    [tree, selectTip],
  );
  const closeDetail = useCallback(() => {
    selectTip(-1);
    setBranchDetail(null);
  }, [selectTip]);
  // Bảng liệt kê mọi trait của node, như Auspice: xin mọi cột của manifest, và đột biến cho bảng đột biến.
  useEffect(() => {
    if (!detailOpen || !manifest || !tree) return;
    for (const column of manifest.columns) session.requestColumn(column.key);
    session.requestMutations();
  }, [detailOpen, manifest, tree, session]);
  // Khi bảng của một tip đang mở, cây chỉ còn tip đó (Auspice lọc theo `strain`); bản đồ, tần suất, số đếm giữ bộ
  // lọc của trang.
  const treeTipVisible = useMemo(() => {
    if (detailTip < 0) return tipVisible;
    const only = new Uint8Array(tipVisible.length);
    only[detailTip] = 1;
    return only;
  }, [tipVisible, detailTip]);
  // Đọc các file được thả vào hay được chọn: mỗi file một bảng báo; cột trùng khoá với lần thả trước thì thay.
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
      for (const { key } of added) if (ui.filters.values[key]) ui.clearColumnFilter(key);
      setDropped((previous) => {
        const kept =
          previous && previous.tree === tree
            ? previous.columns.filter((entry) => !added.some((one) => one.key === entry.key))
            : [];
        return { tree, columns: [...kept, ...added], reports };
      });
    },
    [tree, tips, manifest, lang],
  );
  const clearDropped = useCallback(() => {
    const ui = useUi.getState();
    for (const { key } of droppedColumns) {
      if (ui.filters.values[key]) ui.clearColumnFilter(key);
      if (ui.colorKey === key) ui.setColorKey(defaultColor);
      if (ui.tipLabel === key) ui.setTipLabel("name");
    }
    setDropped(null);
  }, [droppedColumns, defaultColor]);
  const traits = useMemo(
    () =>
      (viewManifest?.columns ?? []).map((column) => ({
        key: column.key,
        title: column.title[lang],
        column: columns.get(column.key) ?? null,
      })),
    [viewManifest, columns, lang],
  );
  const detailContext = useMemo(
    (): DetailContext | null => (tree ? { tree, tips, traits, mutations, t } : null),
    [tree, tips, traits, mutations, t],
  );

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
      label: (code) => colorColumn.labels[code],
      color: (code) => coloring.colors[coloring.slotOfValue[code]],
    };
  }, [tree, coloring, colorKey, colorColumn, lang]);
  const countryColumn = columns.get("country") ?? null;
  const exportRef = useRef<TreeExport | null>(null);
  // Legend vẽ vào ảnh tải về: các giá trị có mẫu đang hiện, theo thứ tự legend.
  const pictureLegend = useMemo(() => {
    if (!frequencyCategories) return [];
    const shown = new Set<number>();
    tipVisible.forEach((visible, tip) => visible && shown.add(frequencyCategories.tipCodes[tip]));
    return frequencyCategories.order
      .filter((code) => shown.has(code))
      .map((code) => ({ label: frequencyCategories.label(code), color: frequencyCategories.color(code) }));
  }, [frequencyCategories, tipVisible]);
  const homeCountry = selection.homeCountry;
  const home = useMemo(() => homeMask(countryColumn, homeCountry), [countryColumn, homeCountry]);
  const roleColumn = columns.get("role") ?? null;
  const sampling = useMemo(
    () => samplingSummary(roleColumn, selection.maxSamples, selection.minContextShare),
    [roleColumn, selection.maxSamples, selection.minContextShare],
  );

  // Tip tạm chỉ có nghĩa với cây của đúng build mà chúng được gắn vào: build của trang khác đi thì bỏ qua.
  const provisional = useMemo(() => {
    if (!tree || !manifest || placements.state !== "ready" || placements.buildId !== manifest.build.id) return null;
    const attached = attachProvisional(tree, placements.items);
    return attached.tips.length > 0 ? attached : null;
  }, [tree, manifest, placements]);
  // Bộ lọc địa bàn cho tip tạm: xếp từ mã tỉnh, mã vùng của chúng, cùng luật và cùng lúc với tip của build (bản đồ
  // và danh mục địa bàn đã tải xong; trước đó tip của build cũng chưa bị lọc theo địa bàn).
  const provisionalInArea = useMemo(() => {
    if (!provisional || !filters.area || !map.data || placesState !== "ready") return null;
    const units = provisional.tips.map((tip) => tip.unitCode);
    const regions = provisional.tips.map((tip) => tip.regionCode);
    return codesSelectionMask(map.data, filters.area, units, regions);
  }, [provisional, filters.area, map.data, placesState]);
  const provisionalVisible = useMemo(() => {
    if (!provisional) return null;
    return showProvisional
      ? provisionalMask(provisional, filters, columns, provisionalInArea)
      : new Uint8Array(provisional.tips.length);
  }, [provisional, showProvisional, filters, columns, provisionalInArea]);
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
          }
        : null,
    [provisional, provisionalVisible, showProvisional, homeCountry],
  );
  // Cách tô của biểu đồ tròn trên bản đồ (Phase 47): như panel tần suất, cộng mã của từng tip tạm, và màu của từng
  // tip khi tô theo ngày (hình tròn màu trung bình).
  const mapColoring = useMemo((): MapColoring | null => {
    if (!frequencyCategories || !coloring) return null;
    const legend = colorKey === NUM_DATE ? (coloring as TemporalColoring).legend : null;
    const provisionalCodes = provisional
      ? Int32Array.from(provisional.tips, (tip, index) => {
          // Ngày không có (NaN) không nằm trong khoảng nào: -1.
          if (legend) return legend.findIndex((range) => provisional.date[index] <= range.to);
          const value = colorKey && colorColumn ? tip.attributes[colorKey] : null;
          return value === null || value === undefined || !colorColumn ? -1 : colorColumn.values.indexOf(value);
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
  const provisionalIndex = provisional
    ? provisional.tips.findIndex((one) => one.internalId === selectedProvisional)
    : -1;

  // Địa chỉ trang chỉ vào một mẫu: chọn nó khi cây và các tip tạm đã về. Mẫu đã thành tip chính thức thì chọn
  // tip đó.
  useEffect(() => {
    if (!wantedTip || !tree || placements.state === "loading") return;
    if (provisional?.tips.some((one) => one.internalId === wantedTip)) selectProvisional(wantedTip);
    else if (tree.tipNames.includes(wantedTip)) selectTip(tree.tipNames.indexOf(wantedTip));
  }, [wantedTip, tree, placements.state, provisional, selectProvisional, selectTip]);

  // Gen của panel đa dạng: gen người xem chọn, gen đang tô theo kiểu gen, gen E (dengue), rồi cả genome.
  const entropyGenes = mutations ? mutations.genes : entropy ? [...entropy.keys()] : [];
  const shownGene =
    [entropyGene, genotype?.gene, "E", "nuc"].find((gene): gene is string => !!gene && entropyGenes.includes(gene)) ??
    entropyGenes[0] ??
    "nuc";
  // Đa dạng tính lại trên các tip đang hiện, trong worker, 500 ms sau khi bộ lọc đứng yên (Phase 39).
  // Khi animation chạy, panel đa dạng giữ số cũ và chỉ tính lại sau khi dừng (Phase 40).
  const [settledVisible, diversityPending] = useDebounced(tipVisible, 500, animation.playing);
  useEffect(() => {
    if (entropyOpen && mutations && tree) session.requestDiversity(shownGene, settledVisible);
  }, [session, entropyOpen, mutations, tree, shownGene, settledVisible]);
  const diversity = data.diversity?.gene === shownGene ? data.diversity.data : null;
  // Animation theo thời gian (Phase 40): khoảng ngày của các tip, và vòng nhịp đổi khoảng ngày mỗi 50 ms.
  // Animation chạy trong khoảng ngày của các tip (P40), không từ ngày của gốc như thanh trượt: lượt chạy không có một
  // quãng dài không tip nào.
  const dateSpan = useMemo(() => (tree ? dateExtent(tree.numDate, tree.tipNode) : null), [tree]);
  useAnimation(dateSpan);
  // Các gen của mục "Kiểu gen…" (Phase 48): theo chú thích genome như Auspice; độ dài từ chuỗi gốc khi đã tải đột
  // biến, không thì từ chú thích (số nucleotide với `nuc`, số codon với một gen). Hook này phải đứng trước mọi
  // `return` sớm: trước Phase 51 nó nằm sau lời báo lỗi, nên tải lỗi làm React ném lỗi và trắng trang.
  const genotypeGenes = useMemo(
    () =>
      Object.entries(meta?.genomeAnnotations ?? {}).map(([name, span]) => ({
        name,
        length:
          mutations?.rootSequence[name]?.length ??
          (name === "nuc" ? span.end : Math.floor((span.end - span.start + 1) / 3)),
      })),
    [meta, mutations],
  );

  if (data.status === "error") {
    return (
      <Message>
        {t("loadFailed")}: {data.error}
      </Message>
    );
  }
  // Khung hình đầu được vẽ khi đã biết các tip tạm, để trục không co giãn ngay sau khi cây hiện ra.
  if (!manifest || !tree || placements.state === "loading") return <Message>{t("loadingTree")}</Message>;

  const colorTitle =
    colorKey === NUM_DATE
      ? t("dateColoring")
      : genotype
        ? t("genotypeAt", { gene: genotype.gene, position: genotype.positions.join(", ") })
        : ((viewManifest ?? manifest).columns.find((column) => column.key === colorKey)?.title[lang] ?? null);
  const shownEntropy = diversity ?? entropy?.get(shownGene) ?? null;
  const annotations = meta?.genomeAnnotations ?? {};
  // Chọn vị trí ở cả genome (bấm hay Shift + bấm): phóng tới các vị trí đó nếu vùng đang xem chưa chứa chúng, lề 5%
  // genome và không quá 1.000 nt, như Auspice.
  const pickPosition = (position: number, add: boolean) => {
    const key = add ? toggleGenotypePosition(colorKey, shownGene, position) : genotypeKey(shownGene, position);
    setColorKey(key);
    const positions = parseGenotypeKey(key)?.positions ?? [];
    if (shownGene !== "nuc" || positions.length === 0) return;
    const low = positions[0];
    const high = positions[positions.length - 1];
    if (entropyZoom && low >= entropyZoom[0] && high <= entropyZoom[1]) return;
    const pad = Math.min(1000, Math.round(geneLength * 0.05));
    setEntropyZoom([Math.max(1, low - pad), Math.min(geneLength, high + pad)]);
  };
  const geneLength =
    mutations?.rootSequence[shownGene]?.length ??
    (shownEntropy && shownEntropy.positions.length > 0 ? shownEntropy.positions[shownEntropy.positions.length - 1] : 1);

  return (
    <div
      className={sidebarOpen ? "workspace" : "workspace workspace--collapsed"}
      // Kéo thả file metadata vào bất cứ đâu trên trang (Phase 49, như Auspice).
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        if (event.dataTransfer.files.length === 0) return;
        event.preventDefault();
        setDragging(false);
        void addFiles([...event.dataTransfer.files]);
      }}
    >
      {dragging && (
        <div className="drop-overlay" aria-hidden="true">
          {t("dropHint")}
        </div>
      )}
      {!sidebarOpen && (
        <button type="button" className="sidebar-expand" onClick={() => setSidebarOpen(true)}>
          {t("sidebarExpand")}
        </button>
      )}
      {sidebarOpen && (
        <Sidebar
          manifest={viewManifest ?? manifest}
          tree={tree}
          tips={tips}
          columns={columns}
          colorColumn={colorColumn}
          coloring={coloring}
          colorError={colorKey !== null && columnErrors.has(colorKey)}
          onRetryColor={() => colorKey !== null && session.requestColumn(colorKey)}
          tipVisible={tipVisible}
          visibleCount={visibleCount}
          map={map.data}
          mapAvailable={hasGeo}
          provisional={{
            failed: placements.state === "error",
            total: provisional?.tips.length ?? 0,
            unpublished: provisional
              ? provisional.published.length - provisional.published.reduce((a, b) => a + b, 0)
              : 0,
            hiddenBy: provisionalHiddenBy.map(
              (key) => manifest.columns.find((column) => column.key === key)?.title[lang] ?? key,
            ),
            onRetry: onReloadPlacements,
          }}
          onNeedColumn={needColumn}
          slug={slug}
          meta={meta}
          homeCount={home ? home.reduce((sum, value) => sum + value, 0) : null}
          sampling={sampling}
          genotypeGenes={genotypeGenes}
          explodeKeys={explodableKeys(manifest)}
          explodeFailed={explodeColumn !== null && explosion === null}
          droppedPanel={
            <DroppedMetadataPanel
              reports={droppedHere?.reports ?? []}
              added={droppedColumns.length}
              onFiles={(files) => void addFiles(files)}
              onClear={clearDropped}
            />
          }
        />
      )}
      <main
        className={`stage${provisionalIndex >= 0 || mapOpen ? " stage--side" : ""}${
          frequenciesOpen || entropyOpen ? " stage--bottom" : ""
        }${panelLayout === "hybrid" ? "" : ` stage--${panelLayout}`}`}
      >
        <TreeCanvas
          title={manifest.dataset.title}
          tree={tree}
          tips={tips}
          tipVisible={treeTipVisible}
          explosion={explosion}
          visibleCount={detailTip >= 0 ? 1 : visibleCount}
          coloring={coloring}
          colorColumn={colorColumn}
          colorTitle={colorTitle}
          provisional={provisional}
          provisionalVisible={provisionalVisible}
          selectedProvisional={provisionalIndex}
          onSelectProvisional={(index) => selectProvisional(provisional?.tips[index]?.internalId ?? null)}
          branchLabels={branchLabels}
          branchLabelKind={branchLabel === "aa" ? "aa" : "clade"}
          tipLabels={tipLabels}
          showConfidence={showConfidence}
          mutations={mutations}
          mutationsFailed={mutationsError !== null}
          onNeedMutations={needMutations}
          exportRef={exportRef}
          onBranchDetail={openBranchDetail}
          overlay={
            detailOpen &&
            detailContext && (
              <NodeDetail
                context={detailContext}
                node={detailTip >= 0 ? tree.tipNode[detailTip] : detailBranch}
                isTip={detailTip >= 0}
                unitColumn={unitColumn}
                mutationsFailed={mutationsError !== null}
                onPickMutation={(gene, position) => setColorKey(genotypeKey(gene, position))}
                onClose={closeDetail}
              />
            )
          }
          tools={
            <>
              <CopyLink />
              <DownloadPanel
                session={session}
                manifest={manifest}
                manifestUrl={manifestUrl}
                tree={tree}
                tips={tips}
                tipVisible={tipVisible}
                visibleCount={visibleCount}
                legend={pictureLegend}
                colorTitle={colorTitle}
                workflowRepository={meta?.workflowRepository ?? null}
                exportRef={exportRef}
                diversity={
                  entropyOpen && shownEntropy ? { gene: shownGene, data: shownEntropy, mode: entropyMode } : null
                }
              />
            </>
          }
        />
        {(provisionalIndex >= 0 || mapOpen) && (
          // Cột bên phải: tip tạm đang chọn nằm trên, rồi bản đồ.
          <div className="context">
            {provisional && provisionalIndex >= 0 && (
              <ProvisionalPanel
                tip={provisional.tips[provisionalIndex]}
                onClose={() => selectProvisional(null)}
                onHidden={() => {
                  selectProvisional(null);
                  onReloadPlacements();
                }}
                onPublished={onReloadPlacements}
              />
            )}
            {mapOpen && (
              <MapPanel
                state={map}
                onRetry={map.retry}
                places={placesState}
                onRetryPlaces={() => failedMapKeys.forEach((key) => session.requestColumn(key))}
                unit={unitColumn}
                region={regionColumn}
                country={countryColumn}
                homeCountry={homeCountry}
                tipVisible={tipVisible}
                provisional={mapProvisional}
                coloring={mapColoring}
                nodeCount={tree?.nodeCount ?? 0}
              />
            )}
          </div>
        )}
        {(frequenciesOpen || entropyOpen) && (
          // Hàng dưới: tần suất và đa dạng cạnh nhau (bố cục "Lai", Phase 39).
          <div className="bottom">
            {frequenciesOpen && (
              <FrequencyPanel
                frequencies={frequencies}
                failed={frequenciesError !== null}
                onRetry={() => session.requestFrequencies()}
                categories={frequencyCategories}
                colorTitle={colorTitle}
                tipVisible={tipVisible}
                home={home}
                holding={animation.playing}
              />
            )}
            {entropyOpen && (
              <EntropyPanel
                data={shownEntropy}
                overAll={diversity === null}
                pending={diversityPending}
                failed={entropyError !== null && diversity === null}
                onRetry={() => session.requestEntropy()}
                genes={entropyGenes}
                annotations={annotations}
                gene={shownGene}
                length={geneLength}
                zoom={entropyZoom}
                onZoom={setEntropyZoom}
                onGene={setEntropyGene}
                selected={genotype && genotype.gene === shownGene ? genotype.positions : []}
                onPick={pickPosition}
              />
            )}
          </div>
        )}
      </main>
    </div>
  );
}

const NO_DROPPED: DroppedColumn[] = [];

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

/** Cột tách cây được (Phase 49): có giá trị ở cả node trong, không phải kiểu gen (như Auspice bỏ `gt`). */
function explodableKeys(manifest: Manifest): string[] {
  return manifest.columns
    .filter((column) => column.scope === "node" && parseGenotypeKey(column.key) === null)
    .map((column) => column.key);
}

/** Dataset mà các đoạn của đường dẫn chỉ tới; không có thì báo như API báo một slug không có. */
async function findDataset(by: DatasetAddress, signal: AbortSignal): Promise<DatasetInfo> {
  if ("slug" in by) return getDataset(by.slug, signal);
  const found = resolveDataset(by.segments, await listDatasets(signal));
  if (!found) throw new ApiError(404, "DATASET_NOT_FOUND", "No such dataset");
  return found;
}

export function DatasetView({ by, tip, query }: { by: DatasetAddress; tip: string | null; query: string }) {
  const t = useT();
  const resetForDataset = useUi((state) => state.resetForDataset);
  const [lookup, setLookup] = useState<Lookup>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [session, setSession] = useState<DatasetSession | null>(null);
  const [placements, setPlacements] = useState<PlacementsState>({ state: "loading" });
  const [placementsAttempt, setPlacementsAttempt] = useState(0);
  const askedFor = useRef<string | null>(null);
  const request = useMemo(() => parseViewQuery(query), [query]);

  useEffect(() => {
    const controller = new AbortController();
    setLookup({ state: "loading" });
    resetForDataset();
    findDataset(by, controller.signal)
      .then((dataset) => {
        if (controller.signal.aborted) return;
        // Link cũ (`#/d/<slug>`) hay đường dẫn ngắn (`/dengue`): thay bằng đường dẫn đầy đủ, giữ trạng thái xem.
        const address = `${datasetPath(dataset)}${tip ? `/t/${tip}` : ""}${query ? `?${query}` : ""}`;
        if (window.location.pathname + window.location.search + window.location.hash !== address) {
          window.history.replaceState(window.history.state, "", address);
        }
        setLookup({ state: "found", dataset });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 404) setLookup({ state: "missing" });
        else setLookup({ state: "failed", message: error instanceof Error ? error.message : String(error) });
      });
    return () => controller.abort();
  }, [by, tip, query, attempt, resetForDataset]);

  const slug = lookup.state === "found" ? lookup.dataset.slug : "";

  const manifestUrl = lookup.state === "found" ? (lookup.dataset.currentBuild?.manifestUrl ?? null) : null;

  // Mỗi bản publish một phiên (một worker); đóng phiên cũ khi rời trang hoặc khi có bản publish khác.
  useEffect(() => {
    if (!manifestUrl) {
      setSession(null);
      return;
    }
    const opened = new DatasetSession(manifestUrl);
    setSession(opened);
    return () => opened.dispose();
  }, [manifestUrl]);

  // Người đã đăng nhập thấy thêm mẫu chưa công bố của mình (admin: của mọi người). Đăng nhập hay đăng xuất thì hỏi
  // lại, nên mẫu chưa công bố không còn trên trang sau khi đăng xuất.
  const mine = Boolean(useAuth((state) => state.user));

  // Các tip tạm được hỏi song song với việc tải cây. Hỏi không được, hoặc quá lâu, thì cây vẫn được vẽ.
  useEffect(() => {
    if (!manifestUrl) return;
    const controller = new AbortController();
    let current = true;
    const timer = window.setTimeout(() => controller.abort(), PLACEMENTS_TIMEOUT);
    // Chỉ lần hỏi đầu của một bản publish mới giữ cây lại chờ. Hỏi lại (sau khi ẩn một mẫu, hay bấm thử lại) thì cây
    // đang xem vẫn đứng yên cho tới khi có câu trả lời mới.
    if (askedFor.current !== manifestUrl) setPlacements({ state: "loading" });
    askedFor.current = manifestUrl;
    getPlacements(slug, mine, controller.signal)
      .catch((error: unknown) => {
        // Phiên đã hết hạn: cây vẫn có các tip tạm công khai, như với khách, và trang hỏi lại server xem ai đang dùng.
        if (!(mine && error instanceof ApiError && error.status === 401)) throw error;
        void useAuth.getState().refresh();
        return getPlacements(slug, false, controller.signal);
      })
      .then((found) => current && setPlacements({ state: "ready", ...found }))
      .catch((error: unknown) => {
        if (!current) return;
        console.error(error);
        setPlacements({ state: "error" });
      })
      .finally(() => window.clearTimeout(timer));
    return () => {
      current = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [slug, manifestUrl, placementsAttempt, mine]);

  if (lookup.state === "loading") return <Message>{t("loading")}</Message>;
  if (lookup.state === "missing") return <Message>{t("datasetNotFound")}</Message>;
  if (lookup.state === "failed") {
    return (
      <Message onRetry={() => setAttempt((count) => count + 1)}>
        {t("loadFailed")}: {lookup.message}
      </Message>
    );
  }
  if (!manifestUrl) return <Message>{t("datasetNotBuilt")}</Message>;
  if (!session) return <Message>{t("loadingTree")}</Message>;
  return (
    <OpenDataset
      session={session}
      placements={placements}
      onReloadPlacements={() => setPlacementsAttempt((count) => count + 1)}
      wantedTip={tip}
      slug={slug}
      path={datasetPath(lookup.dataset)}
      request={request}
      fromLink={query !== ""}
      manifestUrl={manifestUrl}
      selection={lookup.dataset}
    />
  );
}
