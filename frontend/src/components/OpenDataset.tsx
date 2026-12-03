import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import type { DatasetInfo } from "../api";
import type { DatasetSession } from "../data/session";
import { useMapData } from "../map/load";
import { homeMask, selectionMask } from "../map/placement";
import { useAuth } from "../state/auth";
import { useT, useUi } from "../state/store";
import type { ViewRequest } from "../state/view";
import { explodeTree } from "../tree/arrange";
import { colorize } from "../tree/colors";
import { NUM_DATE, temporalColoring } from "../tree/temporal";
import { dateExtent } from "../tree/dates";
import { countSet, intersect, tipMask } from "../tree/filter";
import { genotypeKey, parseGenotypeKey, toggleGenotypePosition } from "../tree/genotype";
import type { DetailContext } from "../tree/nodeDetail";
import type { Tree } from "../tree/parse";
import { samplingSummary } from "../tree/sampling";
import { defaultColorKey, explodableKeys, MAP_COLUMNS } from "./datasetKeys";
import { DownloadPanel } from "./DownloadPanel";
import { DroppedMetadataPanel } from "./DroppedMetadata";
import { EntropyPanel } from "./EntropyPanel";
import { FrequencyPanel } from "./FrequencyPanel";
import { MapPanel } from "./MapPanel";
import { NodeDetail } from "./NodeDetail";
import { ProvisionalPanel } from "./ProvisionalPanel";
import { CopyLink } from "./ShareTools";
import { Sidebar } from "./Sidebar";
import type { TreeExport } from "./TreeCanvas";
import { TreeCanvas } from "./TreeCanvas";
import { useAnimation } from "./useAnimation";
import { useColorings } from "./useColorings";
import { useDatasetColumns } from "./useDatasetColumns";
import { useDebounced } from "./useDebounced";
import { useDroppedFiles } from "./useDroppedFiles";
import { SignalsPanel } from "./SignalsPanel";
import { useSignals } from "./useSignals";
import { useProvisionalView, type PlacementsState } from "./useProvisionalView";
import { useRestoreView } from "./useRestoreView";

/**
 * Trang của một cây đã mở (tách khỏi `DatasetView.tsx`, Phase 65): ráp các panel với trạng thái xem. Phần tải và áp
 * trạng thái nằm ở các hook `use*` cùng thư mục.
 */

export function Message({ children, onRetry }: { children: React.ReactNode; onRetry?: () => void }) {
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

export interface OpenProps {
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
  selection: Pick<
    DatasetInfo,
    "maxSamples" | "minContextShare" | "homeCountry" | "defaultAxis" | "dateCaveat" | "globalTreeUrl"
  >;
}

export function OpenDataset({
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
  const explodeKey = useUi((state) => state.explodeKey);
  const entropyMode = useUi((state) => state.entropyMode);
  const tipLabel = useUi((state) => state.tipLabel);
  const showConfidence = useUi((state) => state.showConfidence);
  const panelLayout = useUi((state) => state.panelLayout);
  const setColorKey = useUi((state) => state.setColorKey);
  const selectTip = useUi((state) => state.selectTip);
  const data = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const { manifest, tree, tips, columnErrors, mutations, mutationsError } = data;
  const { frequencies, frequenciesError, meta, entropy, entropyError } = data;
  const sidebarOpen = useUi((state) => state.sidebarOpen);
  const setSidebarOpen = useUi((state) => state.setSidebarOpen);
  const { columns, viewManifest, genotype, genotypeCol, droppedHere, droppedColumns, setDropped, needColumn } =
    useDatasetColumns(session, data, colorKey);

  const defaultColor = manifest ? defaultColorKey(manifest) : null;

  // Bản đồ chỉ có nghĩa với dataset có cột địa bàn. Bộ lọc theo địa bàn chỉ đặt được từ bản đồ đã tải xong, nên
  // hình học và các cột của nó luôn đã có sẵn khi bộ lọc đó tồn tại, kể cả sau khi bảng bản đồ bị ẩn đi.
  const hasGeo = manifest?.columns.some((column) => column.key === "unit" || column.key === "vn_region") ?? false;
  const mapOpen = mapWanted && hasGeo;
  // Bộ lọc theo địa bàn (từ URL, hay đặt trước khi đóng bảng bản đồ) cần hình học và các cột của bản đồ cả khi bảng
  // đóng, không thì nó hiện ở chip mà không lọc gì (C2).
  const placesNeeded = hasGeo && (mapOpen || filters.area !== null);
  // Hình học chỉ bắt đầu tải khi cây đã về: bản đồ không tranh mạng và main thread với khung hình đầu của cây.
  const map = useMapData(placesNeeded && tree !== null);

  useRestoreView({
    session,
    manifest,
    tree,
    request,
    fromLink,
    defaultColor,
    defaultAxis: selection.defaultAxis,
    columns,
    columnErrors,
    mutations,
    mutationsError,
    genotype,
    genotypeCol,
    colorKey,
    tipLabel,
    explodeKey,
    filters,
    placesNeeded,
    frequenciesOpen,
    entropyOpen,
    droppedColumns,
    path,
  });

  const animation = useUi((state) => state.animation);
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
  const { dragging, setDragging, addFiles, clearDropped } = useDroppedFiles({
    tree,
    tips,
    manifest,
    lang,
    droppedColumns,
    defaultColor,
    setDropped,
  });
  // Tín hiệu giám sát của dataset (Phase 75). Hỏi lại khi các tip tạm được tải lại: công bố hay ẩn một mẫu đổi tập
  // tín hiệu người xem được thấy.
  const signedIn = Boolean(useAuth((state) => state.user));
  const signals = useSignals({ slug, mine: signedIn, reload: placements });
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

  const countryColumn = columns.get("country") ?? null;
  const exportRef = useRef<TreeExport | null>(null);
  const homeCountry = selection.homeCountry;
  const dates = useMemo(
    () => ({
      caveat: selection.dateCaveat,
      defaultAxis: selection.defaultAxis,
      globalTreeUrl: selection.globalTreeUrl,
    }),
    [selection.dateCaveat, selection.defaultAxis, selection.globalTreeUrl],
  );
  const home = useMemo(() => homeMask(countryColumn, homeCountry), [countryColumn, homeCountry]);
  const roleColumn = columns.get("role") ?? null;
  const sampling = useMemo(
    () => samplingSummary(roleColumn, selection.maxSamples, selection.minContextShare),
    [roleColumn, selection.maxSamples, selection.minContextShare],
  );

  const { provisional, provisionalVisible, provisionalHiddenBy, mapProvisional, provisionalIndex } = useProvisionalView(
    {
      tree,
      manifest,
      placements,
      filters,
      mapData: map.data,
      placesState,
      showProvisional,
      columns,
      homeCountry,
      selectedProvisional,
      wantedTip,
      selectProvisional,
      selectTip,
    },
  );
  const { frequencyCategories, pictureLegend, mapColoring } = useColorings({
    tree,
    coloring,
    colorKey,
    colorColumn,
    lang,
    tipVisible,
    provisional,
  });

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
          tipsFailed={data.tipsError === null ? null : { onRetry: () => session.retryTips() }}
          slug={slug}
          meta={meta}
          homeCount={home ? home.reduce((sum, value) => sum + value, 0) : null}
          sampling={sampling}
          dates={dates}
          genotypeGenes={genotypeGenes}
          explodeKeys={explodableKeys(manifest)}
          explodeFailed={explodeColumn !== null && explosion === null}
          signalsPanel={<SignalsPanel signals={signals} path={path} />}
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
          explosionPending={explodeKey !== null && explodeColumn === null && !columnErrors.has(explodeKey)}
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
