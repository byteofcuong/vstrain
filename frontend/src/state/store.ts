import { create } from "zustand";

import { translate, type Lang, type MessageKey } from "../i18n";
import type { MapLevel } from "../map/types";
import { NO_FILTERS, toggleArea, type AreaFilter, type Filters, type PlaceFilter } from "../tree/filter";
import type { Axis, Layout } from "../tree/layout";
import { DEFAULT_DURATION, type AnimationSettings } from "./animation";
import type { EntropyMode } from "../tree/entropy";
import type { MapStyle, PanelLayout } from "./view";

/**
 * Trạng thái giao diện: những lựa chọn của người xem. Dữ liệu cây KHÔNG nằm ở đây (xem `data/session.ts`):
 * store chỉ giữ vài giá trị nhỏ, nên một lần đổi màu hay lọc không kéo theo việc sao chép hay so sánh cây.
 */
/** Cấp địa bàn như người xem chọn: miền, vùng hoặc tỉnh (bộ tỉnh nào thì chọn riêng). */
export type MapGrain = "macro" | "region" | "province";
export type ProvinceSet = "vn34" | "vn63";
/** Nhãn nhánh như tham số `label` của Auspice: nhãn clade, nhãn đột biến aa, hoặc tắt. */
export type BranchLabel = "clade" | "aa" | "none";
/** Panel tần suất tính trên tip Việt Nam hay trên mọi tip đang hiện. */
export type FrequencyScope = "home" | "all";

export interface UiState {
  lang: Lang;
  layout: Layout;
  axis: Axis;
  /** Cột đang dùng để tô màu; `null` là không tô. */
  colorKey: string | null;
  filters: Filters;
  /** Tip đang được chọn (chỉ số tip), -1 là không chọn. */
  selectedTip: number;
  /** Lần gần nhất có yêu cầu đưa một tip vào giữa khung nhìn (chọn từ ô tìm kiếm); `version` tăng mỗi lần. */
  focus: { tip: number; version: number } | null;
  /** Giá trị của cột đang tô màu mà người xem đang rê chuột trong legend (mã của cột; -1 là thiếu). */
  legendHover: number | null;
  /** Tip tạm đang được chọn (mã nội bộ của mẫu); chọn một tip của build thì bỏ chọn tip tạm, và ngược lại. */
  selectedProvisional: string | null;
  /** Có vẽ các tip tạm (mẫu vừa nộp, chưa qua build) lên cây không. */
  showProvisional: boolean;
  /** Bảng bản đồ có đang mở không. */
  mapOpen: boolean;
  /** Thanh bên đang mở hay thu gọn; nhớ theo trình duyệt. */
  sidebarOpen: boolean;
  /** Panel tần suất có đang mở không; `frequencies.json` chỉ được tải khi panel mở lần đầu. */
  frequenciesOpen: boolean;
  /** Panel entropy có đang mở không; `entropy.json` chỉ được tải khi panel mở lần đầu. */
  entropyOpen: boolean;
  /** Gen người xem chọn trong panel entropy; `null` là mặc định (gen của màu kiểu gen, gen E, hay nt). */
  entropyGene: string | null;
  /** Panel đa dạng vẽ entropy hay số lần đổi; ở store để file TSV tải về theo đúng cái đang xem (Phase 48). */
  entropyMode: EntropyMode;
  /** Khoảng vị trí đang phóng của panel entropy; `null` là cả gen. */
  entropyZoom: [number, number] | null;
  /** Panel tần suất tính trên tip Việt Nam (`home`) hay trên mọi tip đang hiện. */
  frequencyScope: FrequencyScope;
  /** Chuẩn hoá tần suất về 100% ở mỗi mốc ("Normalize frequencies" của Auspice); không lên URL, như Auspice. */
  frequencyNormalized: boolean;
  /** Cấp địa bàn người xem đã chọn cho bản đồ; `null` là chưa chọn, bản đồ tự lấy cấp hợp với dữ liệu. */
  mapGrain: MapGrain | null;
  /** Bộ đơn vị cấp tỉnh dùng khi xem theo tỉnh: 34 đơn vị hiện hành hoặc 63 tỉnh trước 1/7/2025. */
  provinceSet: ProvinceSet;
  /** Bản đồ biểu đồ tròn (mặc định) hay tô theo số mẫu (Phase 47). */
  mapStyle: MapStyle;
  panelLayout: PanelLayout;
  /** Tip của địa bàn đang được rê chuột trên bản đồ, để cây vẽ chúng to lên; `null` khi không rê. */
  mapEmphasis: Uint8Array | null;
  branchLabel: BranchLabel;
  showAllBranchLabels: boolean;
  /** "Focus on selected" (Phase 49): tip đang hiện chiếm phần lớn chiều dọc của cây. */
  focusSelected: boolean;
  /** Cột mà cây được tách theo ("Explode tree by", Phase 49); `null` là cây nguyên. */
  explodeKey: string | null;
  /** Nhãn tip: `name` là tên hiển thị của mẫu, `none` là tắt, còn lại là khoá của một cột. */
  tipLabel: string;
  /** Vẽ thanh khoảng tin cậy của ngày ở các node (tham số `ci` của Auspice). */
  showConfidence: boolean;
  /** Bố cục clock: hiện nhánh, hiện đường hồi quy (Phase 41). */
  showBranches: boolean;
  showRegression: boolean;
  /** Nhãn clade mà cây đang phóng vào (tham số `label=clade:…` của URL); `null` khi không phóng vào clade có nhãn. */
  zoomClade: string | null;
  /** Lần gần nhất có yêu cầu phóng vào một clade theo nhãn (từ URL); `version` tăng mỗi lần. */
  cladeRequest: { label: string; version: number } | null;
  /** Animation theo thời gian (Phase 40): đang chạy không, và các lựa chọn của nó. */
  animation: AnimationSettings & { playing: boolean };
  /** Điểm đầu và điểm cuối (năm thập phân) của lượt đang chạy hay vừa dừng giữa chừng; `null` khi chưa có lượt nào. */
  animationBounds: [number, number] | null;

  setLang(lang: Lang): void;
  setLayout(layout: Layout): void;
  setAxis(axis: Axis): void;
  setColorKey(key: string | null): void;
  /** Hai ngày dạng YYYY-MM-DD, tính cả hai; `null` là không giới hạn ở đầu đó. */
  setDateRange(dateFrom: string | null, dateTo: string | null): void;
  /** Bật hoặc tắt một giá trị trong bộ lọc của một cột. */
  toggleValue(key: string, code: number): void;
  clearColumnFilter(key: string): void;
  /** Đặt cả bộ lọc của một cột (khôi phục từ URL); danh sách rỗng là bỏ lọc cột đó. */
  setColumnFilter(key: string, codes: number[]): void;
  setArea(area: AreaFilter | null): void;
  /** Bật hoặc tắt một dải của bảng bản đồ (Phase 77); dải và địa bàn loại nhau. */
  togglePlace(kind: PlaceFilter["kind"], level: MapLevel): void;
  setPlace(place: PlaceFilter | null): void;
  /** Thêm hoặc bỏ một mẫu khỏi bộ lọc "Chỉ giữ mẫu này" (Phase 77); mã là mã nội bộ của tip. */
  toggleName(name: string): void;
  setNames(names: string[]): void;
  setZoomClade(label: string | null): void;
  requestClade(label: string): void;
  /** Bật hoặc tắt một địa bàn trong bộ lọc của bản đồ. */
  toggleArea(level: MapLevel, code: string): void;
  clearArea(): void;
  clearFilters(): void;
  setMapOpen(open: boolean): void;
  setSidebarOpen(open: boolean): void;
  setFrequenciesOpen(open: boolean): void;
  setEntropyOpen(open: boolean): void;
  setEntropyGene(gene: string | null): void;
  setEntropyMode(mode: EntropyMode): void;
  setEntropyZoom(zoom: [number, number] | null): void;
  setFrequencyScope(scope: FrequencyScope): void;
  setFrequencyNormalized(normalized: boolean): void;
  setMapGrain(grain: MapGrain): void;
  setProvinceSet(set: ProvinceSet): void;
  setMapStyle(style: MapStyle): void;
  setPanelLayout(layout: PanelLayout): void;
  setMapEmphasis(tips: Uint8Array | null): void;
  setBranchLabel(label: BranchLabel): void;
  setShowAllBranchLabels(showAll: boolean): void;
  setFocusSelected(focus: boolean): void;
  setExplodeKey(key: string | null): void;
  setTipLabel(label: string): void;
  setShowConfidence(show: boolean): void;
  setShowBranches(showBranches: boolean): void;
  setShowRegression(showRegression: boolean): void;
  selectTip(tip: number): void;
  /** Chọn một tip và phóng tới nó. */
  focusTip(tip: number): void;
  setLegendHover(code: number | null): void;
  selectProvisional(internalId: string | null): void;
  setShowProvisional(show: boolean): void;
  setAnimation(settings: Partial<AnimationSettings>): void;
  setAnimationBounds(bounds: [number, number] | null): void;
  playAnimation(): void;
  /** Dừng giữa chừng: khoảng ngày giữ ở cửa sổ đang hiện, lần chạy sau đi tiếp tới điểm cuối cũ. */
  pauseAnimation(): void;
  /** Lượt chạy hết (không lặp): dừng, quên điểm đầu và điểm cuối, đặt lại khoảng ngày. */
  finishAnimation(dateFrom: string | null, dateTo: string | null): void;
  /** "Đặt lại": dừng và bỏ khoảng ngày. */
  resetAnimation(): void;
  /** Về trạng thái ban đầu khi mở một dataset khác (giữ ngôn ngữ). */
  resetForDataset(): void;
}

const LANG_STORAGE_KEY = "vstrain.lang";
const SIDEBAR_STORAGE_KEY = "vstrain.sidebar";
// Tiền tố của khoá trước khi sản phẩm đổi tên (ADR-014), ghép từ hai nửa như trong `name.test.ts`.
const LEGACY_PREFIX = "viet" + "strain.";

/** Giá trị đã lưu của một khoá; chưa có thì lấy giá trị lưu dưới tên cũ của sản phẩm. */
export function readStored(storage: Pick<Storage, "getItem"> | undefined, name: "lang" | "sidebar"): string | null {
  if (!storage) return null;
  return storage.getItem(`vstrain.${name}`) ?? storage.getItem(LEGACY_PREFIX + name);
}

function initialSidebar(): boolean {
  try {
    return readStored(globalThis.localStorage, "sidebar") !== "closed";
  } catch {
    return true;
  }
}

function initialLang(): Lang {
  try {
    const stored = readStored(globalThis.localStorage, "lang");
    if (stored === "vi" || stored === "en") return stored;
  } catch {
    // Trình duyệt chặn localStorage: dùng mặc định.
  }
  return "vi";
}

/** Bộ lọc mới với các mã của một cột; danh sách rỗng là bỏ lọc cột đó. Map cũ không bị sửa. */
function withFilter(
  values: ReadonlyMap<string, readonly number[]>,
  key: string,
  codes: readonly number[],
): ReadonlyMap<string, readonly number[]> {
  const next = new Map(values);
  if (codes.length > 0) next.set(key, codes);
  else next.delete(key);
  return next;
}

export const useUi = create<UiState>((set) => ({
  lang: initialLang(),
  layout: "rect",
  axis: "time",
  colorKey: null,
  filters: NO_FILTERS,
  selectedTip: -1,
  focus: null,
  legendHover: null,
  selectedProvisional: null,
  showProvisional: true,
  mapOpen: true,
  sidebarOpen: initialSidebar(),
  frequenciesOpen: false,
  entropyOpen: false,
  entropyGene: null,
  entropyMode: "entropy",
  entropyZoom: null,
  frequencyScope: "home",
  frequencyNormalized: true,
  mapGrain: null,
  provinceSet: "vn34",
  mapStyle: "pie",
  panelLayout: "hybrid",
  mapEmphasis: null,
  branchLabel: "clade",
  showAllBranchLabels: false,
  focusSelected: false,
  explodeKey: null,
  tipLabel: "name",
  showConfidence: false,
  showBranches: true,
  showRegression: true,
  zoomClade: null,
  cladeRequest: null,
  animation: { playing: false, loop: false, cumulative: false, duration: DEFAULT_DURATION },
  animationBounds: null,

  setLang(lang) {
    try {
      globalThis.localStorage?.setItem(LANG_STORAGE_KEY, lang);
    } catch {
      // Không lưu được thì lựa chọn chỉ có hiệu lực trong lần mở này.
    }
    set({ lang });
  },
  setLayout: (layout) => set({ layout }),
  setAxis: (axis) => set({ axis }),
  setColorKey: (colorKey) => set({ colorKey, legendHover: null }),
  setLegendHover: (legendHover) => set({ legendHover }),
  setDateRange: (dateFrom, dateTo) => set((state) => ({ filters: { ...state.filters, dateFrom, dateTo } })),
  toggleValue: (key, code) =>
    set((state) => {
      const current = state.filters.values.get(key) ?? [];
      const next = current.includes(code) ? current.filter((other) => other !== code) : [...current, code];
      return { filters: { ...state.filters, values: withFilter(state.filters.values, key, next) } };
    }),
  clearColumnFilter: (key) =>
    set((state) => {
      return { filters: { ...state.filters, values: withFilter(state.filters.values, key, []) } };
    }),
  toggleArea: (level, code) =>
    set((state) => ({
      filters: { ...state.filters, area: toggleArea(state.filters.area, level, code), place: null },
    })),
  clearArea: () => set((state) => ({ filters: { ...state.filters, area: null, place: null } })),
  setColumnFilter: (key, codes) =>
    set((state) => {
      return { filters: { ...state.filters, values: withFilter(state.filters.values, key, codes) } };
    }),
  setArea: (area) => set((state) => ({ filters: { ...state.filters, area, place: null } })),
  togglePlace: (kind, level) =>
    set((state) => {
      const current = state.filters.place;
      const place = current && current.kind === kind ? null : { kind, level };
      // Dải và địa bàn loại nhau: giao của hai bộ lọc này luôn rỗng.
      return { filters: { ...state.filters, place, area: place ? null : state.filters.area } };
    }),
  setPlace: (place) =>
    set((state) => ({ filters: { ...state.filters, place, area: place ? null : state.filters.area } })),
  toggleName: (name) =>
    set((state) => {
      const names = state.filters.names.includes(name)
        ? state.filters.names.filter((other) => other !== name)
        : [...state.filters.names, name];
      return { filters: { ...state.filters, names } };
    }),
  setNames: (names) => set((state) => ({ filters: { ...state.filters, names } })),
  setZoomClade: (zoomClade) => set({ zoomClade }),
  requestClade: (label) =>
    set((state) => ({ cladeRequest: { label, version: (state.cladeRequest?.version ?? 0) + 1 } })),
  clearFilters: () => set({ filters: NO_FILTERS }),
  setMapOpen: (mapOpen) => set({ mapOpen }),
  setSidebarOpen(sidebarOpen) {
    try {
      globalThis.localStorage?.setItem(SIDEBAR_STORAGE_KEY, sidebarOpen ? "open" : "closed");
    } catch {
      // Không lưu được thì lựa chọn chỉ có hiệu lực trong lần mở này.
    }
    set({ sidebarOpen });
  },
  setFrequenciesOpen: (frequenciesOpen) => set({ frequenciesOpen }),
  setEntropyOpen: (entropyOpen) => set({ entropyOpen }),
  // Đổi gen thì khoảng phóng của gen cũ không còn nghĩa.
  setEntropyGene: (entropyGene) => set({ entropyGene, entropyZoom: null }),
  setEntropyMode: (entropyMode) => set({ entropyMode }),
  setEntropyZoom: (entropyZoom) => set({ entropyZoom }),
  setFrequencyScope: (frequencyScope) => set({ frequencyScope }),
  setFrequencyNormalized: (frequencyNormalized) => set({ frequencyNormalized }),
  setMapGrain: (mapGrain) => set({ mapGrain }),
  setProvinceSet: (provinceSet) => set({ provinceSet }),
  setMapStyle: (mapStyle) => set({ mapStyle }),
  setPanelLayout: (panelLayout) => set({ panelLayout }),
  setMapEmphasis: (mapEmphasis) => set({ mapEmphasis }),
  setBranchLabel: (branchLabel) => set({ branchLabel }),
  setShowAllBranchLabels: (showAllBranchLabels) => set({ showAllBranchLabels }),
  setFocusSelected: (focusSelected) => set({ focusSelected }),
  setExplodeKey: (explodeKey) => set({ explodeKey }),
  setTipLabel: (tipLabel) => set({ tipLabel }),
  setShowConfidence: (showConfidence) => set({ showConfidence }),
  setShowBranches: (showBranches) => set({ showBranches }),
  setShowRegression: (showRegression) => set({ showRegression }),
  selectTip: (selectedTip) => set({ selectedTip, selectedProvisional: null }),
  focusTip: (tip) =>
    set((state) => ({
      selectedTip: tip,
      selectedProvisional: null,
      focus: { tip, version: (state.focus?.version ?? 0) + 1 },
    })),
  selectProvisional: (selectedProvisional) =>
    set((state) => ({ selectedProvisional, selectedTip: selectedProvisional === null ? state.selectedTip : -1 })),
  // Ẩn các tip tạm thì tip tạm đang chọn cũng thôi được chọn: không để bảng chi tiết nói về thứ không còn thấy.
  setShowProvisional: (showProvisional) =>
    set((state) => ({ showProvisional, selectedProvisional: showProvisional ? state.selectedProvisional : null })),
  setAnimation: (settings) => set((state) => ({ animation: { ...state.animation, ...settings } })),
  setAnimationBounds: (animationBounds) => set({ animationBounds }),
  playAnimation: () => set((state) => ({ animation: { ...state.animation, playing: true } })),
  pauseAnimation: () => set((state) => ({ animation: { ...state.animation, playing: false } })),
  finishAnimation: (dateFrom, dateTo) =>
    set((state) => ({
      animation: { ...state.animation, playing: false },
      animationBounds: null,
      filters: { ...state.filters, dateFrom, dateTo },
    })),
  resetAnimation: () =>
    set((state) => ({
      animation: { ...state.animation, playing: false },
      animationBounds: null,
      filters: { ...state.filters, dateFrom: null, dateTo: null },
    })),
  // Cấp của bản đồ được chọn lại theo dữ liệu của dataset mới; việc mở hay đóng bảng bản đồ là thói quen, giữ nguyên.
  resetForDataset: () =>
    set({
      layout: "rect",
      axis: "time",
      colorKey: null,
      filters: NO_FILTERS,
      selectedTip: -1,
      focus: null,
      legendHover: null,
      selectedProvisional: null,
      mapGrain: null,
      mapStyle: "pie",
      panelLayout: "hybrid",
      mapEmphasis: null,
      branchLabel: "clade",
      showAllBranchLabels: false,
      focusSelected: false,
      explodeKey: null,
      tipLabel: "name",
      showConfidence: false,
      showBranches: true,
      showRegression: true,
      zoomClade: null,
      cladeRequest: null,
      entropyGene: null,
      entropyMode: "entropy",
      entropyZoom: null,
      animation: { playing: false, loop: false, cumulative: false, duration: DEFAULT_DURATION },
      animationBounds: null,
    }),
}));

/** Hàm dịch theo ngôn ngữ đang chọn. Đổi ngôn ngữ chỉ vẽ lại chữ, không đụng tới dữ liệu cây. */
export function useT(): (key: MessageKey, values?: Record<string, string | number>) => string {
  const lang = useUi((state) => state.lang);
  return (key, values) => translate(lang, key, values);
}
