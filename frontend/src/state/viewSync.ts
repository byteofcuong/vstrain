import type { Column } from "../tree/columns";
import { isoDate } from "../tree/dates";
import { MISSING } from "../tree/filter";
import { parseGenotypeKey } from "../tree/genotype";
import type { Axis } from "../tree/layout";
import type { Tree } from "../tree/parse";
import { NUM_DATE } from "../tree/temporal";
import { useUi, type UiState } from "./store";
import { DEFAULT_VIEW, type ViewRequest, type ViewState } from "./view";

/**
 * Store ↔ URL (`specs/SPEC-viewer-url.md`, Phase 61): gom trạng thái của store thành trạng thái xem (`viewOfStore`),
 * đổi mã của bộ lọc thành chuỗi trên URL và ngược lại, và ghi địa chỉ có giới hạn tần suất. Tách khỏi `DatasetView`
 * để mỗi phần test được riêng; tên tham số và cách ghi ở `state/view.ts`.
 */

export interface SyncContext {
  tree: Tree;
  columns: ReadonlyMap<string, Column>;
  /** Cách tô khi vừa mở dataset: URL không ghi `c` khi đang tô như vậy. */
  defaultColor: string | null;
  /** Trục ngang khi vừa mở dataset (Phase 62b): URL không ghi `m` khi đang ở trục đó. */
  defaultAxis: Axis;
  /** Cột không được lên URL: cột từ file người xem thả vào trang chỉ có trong trình duyệt của họ (C9). */
  privateKeys: ReadonlySet<string>;
}

/** Chuỗi trên URL của các mã đang lọc; giá trị thiếu (mã -1) là chuỗi rỗng (C3). Mã ngoài cột bị bỏ. */
export function filterStrings(column: Column, codes: readonly number[]): string[] {
  return codes.flatMap((code) =>
    code === MISSING ? [""] : code >= 0 && code < column.values.length ? [column.values[code]] : [],
  );
}

/** Mã của các chuỗi trên URL; chuỗi rỗng là giá trị thiếu, chuỗi cột không có bị bỏ. */
export function filterCodes(column: Column, values: readonly string[]): number[] {
  return values.flatMap((value) => {
    if (value === "") return [MISSING];
    const code = column.values.indexOf(value);
    return code >= 0 ? [code] : [];
  });
}

/** Trạng thái xem của store, như sẽ lên URL. */
export function viewOfStore(state: UiState, context: SyncContext): ViewState {
  const { tree, columns, defaultColor, privateKeys } = context;
  const open = (key: string | null) => key !== null && !privateKeys.has(key);
  const filters = [...state.filters.values].flatMap(([key, codes]): [string, string[]][] => {
    const column = columns.get(key);
    return column && open(key) ? [[key, filterStrings(column, codes)]] : [];
  });
  const { animation, animationBounds } = state;
  return {
    colorKey: state.colorKey === null || open(state.colorKey) ? state.colorKey : defaultColor,
    filters,
    dateFrom: state.filters.dateFrom,
    dateTo: state.filters.dateTo,
    layout: state.layout,
    axis: state.axis,
    branchLabel: state.branchLabel,
    showAllBranchLabels: state.showAllBranchLabels,
    focusSelected: state.focusSelected,
    explodeKey: open(state.explodeKey) ? state.explodeKey : null,
    tipLabel: state.tipLabel === "name" || state.tipLabel === "none" || open(state.tipLabel) ? state.tipLabel : "name",
    showConfidence: state.showConfidence,
    showBranches: state.showBranches,
    showRegression: state.showRegression,
    mapOpen: state.mapOpen,
    mapStyle: state.mapStyle,
    panelLayout: state.panelLayout,
    frequenciesOpen: state.frequenciesOpen,
    entropyOpen: state.entropyOpen,
    entropyGene: state.entropyGene,
    entropyZoom: state.entropyZoom,
    clade: state.zoomClade,
    selected: state.selectedTip >= 0 && state.selectedTip < tree.tipCount ? tree.tipNames[state.selectedTip] : null,
    area: state.filters.area,
    place: state.filters.place,
    names: [...state.filters.names],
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
  };
}

/** Trường của store đổi theo từng lần rê chuột: thanh bên và thanh trượt ngày không cần chúng (C10). */
const VOLATILE = new Set<keyof UiState>(["mapEmphasis", "legendHover"]);

/**
 * Phần state mà thanh bên và thanh trượt ngày đọc: cả store trừ các trường đổi theo chuột. Dùng với `useShallow`, nên
 * rê chuột trên bản đồ không vẽ lại thanh bên.
 */
export function sidebarSlice(state: UiState): Omit<UiState, "mapEmphasis" | "legendHover"> {
  return Object.fromEntries(Object.entries(state).filter(([key]) => !VOLATILE.has(key as keyof UiState))) as Omit<
    UiState,
    "mapEmphasis" | "legendHover"
  >;
}

/**
 * Ghi địa chỉ nhiều nhất một lần mỗi `interval` ms, lần cuối luôn được ghi (C8): kéo thanh trượt ngày gọi nó mỗi
 * nhịp, mà Safari từ chối `replaceState` quá 100 lần trong 30 giây.
 */
export function throttledReplace(
  write: (address: string) => void,
  interval: number,
): ((address: string) => void) & { cancel(): void; flush(): void } {
  let last = -Infinity;
  let pending: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    timer = null;
    if (pending === null) return;
    last = Date.now();
    const address = pending;
    pending = null;
    write(address);
  };
  const replace = (address: string) => {
    pending = address;
    const wait = last + interval - Date.now();
    if (wait <= 0 && timer === null) flush();
    else if (timer === null) timer = setTimeout(flush, Math.max(0, wait));
  };
  return Object.assign(replace, {
    /** Ghi ngay lần đang chờ, nếu có (chép link phải lấy đúng trạng thái hiện tại). */
    flush() {
      if (timer !== null) clearTimeout(timer);
      flush();
    },
    cancel() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      pending = null;
    },
  });
}

/** Những gì `applyRequest` cần biết về dataset để kiểm yêu cầu của URL. */
export interface ApplyContext {
  /** Khoá các cột của bản publish. */
  keys: ReadonlySet<string>;
  /** Cột tách cây được (cột có giá trị ở node trong). */
  explodable: readonly string[];
  defaultColor: string | null;
  /** Trục ngang của dataset khi URL không nói (Phase 62b). */
  defaultAxis: Axis;
  /** Lọc được dù không phải cột của bản publish (cột "Tác giả" dựng từ `tips.json`). */
  extraFilterKeys: readonly string[];
  /** Mở từ một link (có `?…`): link chia sẻ mang đủ góc nhìn, kể cả panel nào đóng. */
  fromLink: boolean;
}

/**
 * Áp yêu cầu của URL vào store, kiểm theo dataset; phần nào không khớp thì dùng mặc định. Trả bộ lọc theo cột, vì
 * chúng chỉ áp được khi cột đã tải (`filterCodes`). Tip đang chọn và clade đang phóng áp khi cây đã về.
 */
export function applyRequest(request: ViewRequest, context: ApplyContext): [string, string[]][] {
  const { keys, explodable, defaultColor, defaultAxis, extraFilterKeys, fromLink } = context;
  const ui = useUi.getState();
  const color = request.colorKey;
  // Khoá kiểu gen chỉ kiểm được gen và vị trí khi đột biến đã tải; sai thì về cách tô mặc định (ở DatasetView).
  const known =
    color === undefined
      ? false
      : color === null || color === NUM_DATE || keys.has(color) || parseGenotypeKey(color) !== null;
  ui.setColorKey(known ? (color ?? null) : defaultColor);
  if (request.layout) ui.setLayout(request.layout);
  ui.setAxis(request.axis ?? defaultAxis);
  if (request.branchLabel) ui.setBranchLabel(request.branchLabel);
  if (request.showAllBranchLabels) ui.setShowAllBranchLabels(true);
  if (request.focusSelected) ui.setFocusSelected(true);
  if (request.explodeKey && explodable.includes(request.explodeKey)) ui.setExplodeKey(request.explodeKey);
  if (request.tipLabel && (request.tipLabel === "none" || keys.has(request.tipLabel))) ui.setTipLabel(request.tipLabel);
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
  // Gen trước khoảng phóng: đổi gen thì khoảng phóng về cả gen. Gen không có trong dữ liệu thì panel dùng gen mặc
  // định (`OpenDataset`).
  if (request.entropyGene) ui.setEntropyGene(request.entropyGene);
  if (request.entropyZoom) ui.setEntropyZoom(request.entropyZoom);
  if (request.dateFrom || request.dateTo) ui.setDateRange(request.dateFrom ?? null, request.dateTo ?? null);
  // Link mở giữa lúc animation chạy: chạy lại lượt đó (Phase 40).
  if (request.animate) {
    const { start, end, loop, cumulative, duration } = request.animate;
    ui.setAnimation({ loop, cumulative, duration });
    ui.setDateRange(start, end);
    ui.playAnimation();
  }
  // Bộ lọc địa bàn chỉ có nghĩa với dataset có cột địa bàn (bản đồ đọc chúng); không thì bỏ qua (P67, C9).
  if (request.area && (keys.has("unit") || keys.has("vn_region"))) ui.setArea(request.area);
  // Dải của bảng bản đồ cũng cần cột địa bàn; đặt sau `setArea` vì hai bộ lọc này loại nhau.
  if (request.place && (keys.has("unit") || keys.has("vn_region"))) {
    ui.setPlace(request.place);
    // Một dải chỉ có nghĩa ở một cấp, nên link mở lại bản đồ ở đúng cấp ấy: không thì bảng bản đồ và cây đang lọc
    // nói hai chuyện khác nhau.
    const level = request.place.level;
    ui.setMapGrain(level === "macro" || level === "region" ? level : "province");
    if (level === "vn34" || level === "vn63") ui.setProvinceSet(level);
  }
  // Mã nội bộ cây không có bị bỏ ở `tipMask`; danh sách rỗng hẳn thì không đặt bộ lọc nào.
  if (request.names && request.names.length > 0) ui.setNames([...request.names]);
  return request.filters.filter(
    ([key]) => extraFilterKeys.includes(key) || keys.has(key) || parseGenotypeKey(key) !== null,
  );
}
