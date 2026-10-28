import type { MapLevel } from "../map/types";
import type { AreaFilter } from "../tree/filter";
import { parseGenotypeKey } from "../tree/genotype";
import type { Axis, Layout } from "../tree/layout";
import type { BranchLabel } from "./store";

/**
 * Trạng thái xem trên URL (`specs/SPEC-viewer-chia-se.md`), sau route hash: `#/d/<slug>?c=country&f_country=…`.
 * Tên tham số theo Auspice (`recomputeReduxState.js`, `changeURL.js`) khi có tương ứng. Bộ lọc ghi theo chuỗi giá
 * trị của cột (không theo mã, vì mã đổi theo bản publish).
 */
export interface ViewState {
  /** Cột tô màu; `null` là không tô. */
  colorKey: string | null;
  /** Bộ lọc theo cột: khoá cột và các giá trị được giữ, theo thứ tự người xem chọn. */
  filters: [string, string[]][];
  dateFrom: string | null;
  dateTo: string | null;
  layout: Layout;
  axis: Axis;
  branchLabel: BranchLabel;
  /** "Show all labels" của Auspice (`showBranchLabels=all`; Phase 48). */
  showAllBranchLabels: boolean;
  /** "Focus on selected" của Auspice (`focus=selected`; Phase 49). */
  focusSelected: boolean;
  /** Cột mà cây được tách theo ("Explode tree by", `ex=<cột>`; Phase 49); `null` là cây nguyên. */
  explodeKey: string | null;
  /** `name` (mặc định), `none`, hoặc khoá cột. */
  tipLabel: string;
  showConfidence: boolean;
  /** Bố cục clock: hiện nhánh, hiện đường hồi quy (tham số `branches`, `regression` của Auspice; Phase 41). */
  showBranches: boolean;
  showRegression: boolean;
  mapOpen: boolean;
  /** Bản đồ biểu đồ tròn theo màu đang tô (như Auspice, mặc định) hay tô theo số mẫu (`mapStyle=density`; Phase 47). */
  mapStyle: MapStyle;
  /** Bố cục panel: "Lai" (P39, mặc định), hay `p=full`, `p=grid` của Auspice (Phase 48). */
  panelLayout: PanelLayout;
  frequenciesOpen: boolean;
  /** Panel entropy (`d=…,entropy`). */
  entropyOpen: boolean;
  /** Khoảng vị trí đang phóng của panel entropy (`gmin`, `gmax`), đếm từ 1; `null` là cả gen. */
  entropyZoom: [number, number] | null;
  /** Nhãn clade đang phóng vào. */
  clade: string | null;
  /** Mã nội bộ của tip đang chọn. */
  selected: string | null;
  area: AreaFilter | null;
  /** Animation đang chạy (tham số `animate` của Auspice, Phase 40); khi đó URL không ghi `dmin`, `dmax`. */
  animate: AnimateState | null;
}

export type MapStyle = "pie" | "density";
export type PanelLayout = "hybrid" | "full" | "grid";

export interface AnimateState {
  /** Điểm đầu và điểm cuối của lượt, dạng YYYY-MM-DD. */
  start: string;
  end: string;
  loop: boolean;
  cumulative: boolean;
  /** Thời lượng một lượt, mili giây. */
  duration: number;
}

/** Thời lượng khi URL ghi một số không dùng được (như Auspice). */
const ANIMATE_DURATION = 30_000;

/** Những gì một URL yêu cầu: trường vắng là URL không nói gì về nó. */
export type ViewRequest = Partial<Omit<ViewState, "filters" | "showConfidence">> &
  Pick<ViewState, "filters" | "showConfidence">;

export const DEFAULT_VIEW: Omit<ViewState, "colorKey"> = {
  filters: [],
  dateFrom: null,
  dateTo: null,
  layout: "rect",
  axis: "time",
  branchLabel: "clade",
  showAllBranchLabels: false,
  focusSelected: false,
  explodeKey: null,
  tipLabel: "name",
  showConfidence: false,
  showBranches: true,
  showRegression: true,
  mapOpen: true,
  mapStyle: "pie",
  panelLayout: "hybrid",
  frequenciesOpen: false,
  entropyOpen: false,
  entropyZoom: null,
  clade: null,
  selected: null,
  area: null,
  animate: null,
};

const NO_COLOR = "none";
const KEY = /^[A-Za-z0-9_.-]{1,100}$/;

/** Khoá của một cột, hay khoá kiểu gen nhiều vị trí `gt-E_12,345` (có dấu phẩy; Phase 39). */
function validKey(text: string): boolean {
  return KEY.test(text) || (text.length <= 100 && parseGenotypeKey(text) !== null);
}
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const SAMPLE = /^S[0-9]{7,18}$/;
const POSITION = /^[1-9][0-9]{0,5}$/;
const LEVELS: readonly MapLevel[] = ["macro", "region", "vn63", "vn34"];
const LAYOUTS: Record<string, Layout> = { rect: "rect", radial: "radial", clock: "clock" };
/** `branches`, `regression` của Auspice. */
const SHOW_HIDE: Record<string, boolean> = { show: true, hide: false };
const AXES: Record<string, Axis> = { num_date: "time", div: "div" };
const BRANCH_LABELS: readonly BranchLabel[] = ["clade", "aa", "none"];
const MAP_STYLES: readonly MapStyle[] = ["pie", "density"];

const encode = encodeURIComponent;

function encodeList(values: readonly string[]): string {
  return values.map(encode).join(",");
}

/** Chuỗi tham số (không có dấu `?`) của một trạng thái xem; `defaultColor` là cách tô khi vừa mở dataset. */
export function viewQuery(state: ViewState, defaultColor: string | null): string {
  const parts: string[] = [];
  if (state.colorKey !== defaultColor) parts.push(`c=${encode(state.colorKey ?? NO_COLOR)}`);
  for (const [key, values] of state.filters) {
    if (values.length > 0) parts.push(`f_${encode(key)}=${encodeList(values)}`);
  }
  if (state.animate) {
    // Như Auspice: khi chạy, khoảng ngày đổi mỗi nhịp nên không lên URL; tham số này không đổi giữa các nhịp.
    const { start, end, loop, cumulative, duration } = state.animate;
    parts.push(`animate=${start},${end},${loop ? 1 : 0},${cumulative ? 1 : 0},${duration}`);
  } else {
    if (state.dateFrom) parts.push(`dmin=${state.dateFrom}`);
    if (state.dateTo) parts.push(`dmax=${state.dateTo}`);
  }
  if (state.layout !== DEFAULT_VIEW.layout) parts.push(`l=${state.layout}`);
  // Như Auspice: hai lựa chọn của bố cục clock chỉ lên URL khi đang xem bố cục đó.
  if (state.layout === "clock") {
    if (!state.showBranches) parts.push("branches=hide");
    if (!state.showRegression) parts.push("regression=hide");
  }
  if (state.axis !== DEFAULT_VIEW.axis) parts.push("m=div");
  if (state.focusSelected) parts.push("focus=selected");
  // Auspice không ghi Explode lên URL; viewer ghi để link chia sẻ giữ góc nhìn.
  if (state.explodeKey) parts.push(`ex=${encode(state.explodeKey)}`);
  if (state.branchLabel !== DEFAULT_VIEW.branchLabel) parts.push(`branchLabel=${state.branchLabel}`);
  if (state.showAllBranchLabels) parts.push("showBranchLabels=all");
  if (state.tipLabel !== DEFAULT_VIEW.tipLabel) parts.push(`tl=${encode(state.tipLabel)}`);
  if (state.showConfidence) parts.push("ci");
  if (state.mapStyle !== DEFAULT_VIEW.mapStyle) parts.push(`mapStyle=${state.mapStyle}`);
  if (state.panelLayout !== DEFAULT_VIEW.panelLayout) parts.push(`p=${state.panelLayout}`);
  if (
    state.mapOpen !== DEFAULT_VIEW.mapOpen ||
    state.frequenciesOpen !== DEFAULT_VIEW.frequenciesOpen ||
    state.entropyOpen !== DEFAULT_VIEW.entropyOpen
  ) {
    const panels = [
      "tree",
      ...(state.mapOpen ? ["map"] : []),
      ...(state.frequenciesOpen ? ["frequencies"] : []),
      ...(state.entropyOpen ? ["entropy"] : []),
    ];
    parts.push(`d=${panels.join(",")}`);
  }
  if (state.entropyZoom) parts.push(`gmin=${state.entropyZoom[0]}&gmax=${state.entropyZoom[1]}`);
  if (state.clade) parts.push(`label=clade:${encode(state.clade)}`);
  if (state.selected) parts.push(`s=${state.selected}`);
  if (state.area && state.area.codes.length > 0) parts.push(`area=${state.area.level}:${encodeList(state.area.codes)}`);
  return parts.join("&");
}

function decode(text: string): string | null {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
}

/** Danh sách giá trị cách nhau bằng dấu phẩy (dấu phẩy trong một giá trị đã được mã hoá); rỗng hay hỏng là `null`. */
function decodeList(text: string): string[] | null {
  if (text === "") return null;
  const values = text.split(",").map(decode);
  return values.every((value): value is string => value !== null && value !== "") ? values : null;
}

function validDate(text: string): string | null {
  const match = DATE.exec(text);
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === text ? text : null;
}

/**
 * Đọc chuỗi tham số. Tham số hỏng, lạ, hay lặp lại (lần sau) đều bị bỏ qua từng cái; việc đối chiếu với dữ liệu
 * (cột có không, giá trị có không) để cho nơi áp yêu cầu.
 */
export function parseViewQuery(query: string): ViewRequest {
  const request: ViewRequest = { filters: [], showConfidence: false };
  const positions: { gmin?: number; gmax?: number } = {};
  const seen = new Set<string>();
  for (const part of query.split("&")) {
    if (part === "") continue;
    const at = part.indexOf("=");
    const key = decode(at < 0 ? part : part.slice(0, at));
    const raw = at < 0 ? "" : part.slice(at + 1);
    if (key === null || seen.has(key)) continue;
    seen.add(key);
    const value = decode(raw);

    if (key.startsWith("f_")) {
      const column = key.slice(2);
      const values = decodeList(raw);
      if (validKey(column) && values) request.filters.push([column, values]);
      continue;
    }
    switch (key) {
      case "c":
        if (value === NO_COLOR) request.colorKey = null;
        else if (value && validKey(value)) request.colorKey = value;
        break;
      case "dmin":
      case "dmax": {
        const date = validDate(raw);
        if (date) request[key === "dmin" ? "dateFrom" : "dateTo"] = date;
        break;
      }
      case "l":
        if (Object.hasOwn(LAYOUTS, raw)) request.layout = LAYOUTS[raw];
        break;
      case "m":
        if (Object.hasOwn(AXES, raw)) request.axis = AXES[raw];
        break;
      case "branches":
        if (Object.hasOwn(SHOW_HIDE, raw)) request.showBranches = SHOW_HIDE[raw];
        break;
      case "regression":
        if (Object.hasOwn(SHOW_HIDE, raw)) request.showRegression = SHOW_HIDE[raw];
        break;
      case "p":
        if (raw === "full" || raw === "grid") request.panelLayout = raw;
        break;
      case "mapStyle":
        if (MAP_STYLES.includes(raw as MapStyle)) request.mapStyle = raw as MapStyle;
        break;
      case "showBranchLabels":
        if (raw === "all") request.showAllBranchLabels = true;
        break;
      case "focus":
        if (raw === "selected") request.focusSelected = true;
        break;
      case "ex":
        if (value && KEY.test(value)) request.explodeKey = value;
        break;
      case "branchLabel":
        if (BRANCH_LABELS.includes(raw as BranchLabel)) request.branchLabel = raw as BranchLabel;
        break;
      case "tl":
        if (value && (value === "none" || KEY.test(value))) request.tipLabel = value;
        break;
      case "ci":
        request.showConfidence = true;
        break;
      case "d": {
        // Panel lạ bị bỏ qua (như Auspice), cây luôn hiện.
        const panels = raw.split(",");
        request.mapOpen = panels.includes("map");
        request.frequenciesOpen = panels.includes("frequencies");
        request.entropyOpen = panels.includes("entropy");
        break;
      }
      case "label": {
        const clade = value?.startsWith("clade:") ? value.slice("clade:".length) : "";
        if (clade) request.clade = clade;
        break;
      }
      case "s":
        if (SAMPLE.test(raw)) request.selected = raw;
        break;
      case "area": {
        const split = raw.indexOf(":");
        const level = raw.slice(0, split) as MapLevel;
        const codes = split > 0 ? decodeList(raw.slice(split + 1)) : null;
        if (LEVELS.includes(level) && codes) request.area = { level, codes };
        break;
      }
      case "gmin":
      case "gmax":
        if (POSITION.test(raw)) positions[key] = Number(raw);
        break;
      case "animate": {
        const fields = raw.split(",");
        if (fields.length !== 5) break;
        const [start, end] = [validDate(fields[0]), validDate(fields[1])];
        if (!start || !end || start >= end) break;
        const duration = /^[1-9][0-9]{0,6}$/.test(fields[4]) ? Number(fields[4]) : ANIMATE_DURATION;
        request.animate = { start, end, loop: fields[2] === "1", cumulative: fields[3] === "1", duration };
        break;
      }
    }
  }
  // Khoảng phóng chỉ có nghĩa khi đủ hai đầu và đúng chiều.
  if (positions.gmin !== undefined && positions.gmax !== undefined && positions.gmin < positions.gmax) {
    request.entropyZoom = [positions.gmin, positions.gmax];
  }
  return request;
}
