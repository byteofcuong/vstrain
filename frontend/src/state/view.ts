import type { MapLevel } from "../map/types";
import type { AreaFilter, PlaceFilter } from "../tree/filter";
import { parseGenotypeKey } from "../tree/genotype";
import type { Axis, Layout } from "../tree/layout";
import type { BranchLabel } from "./store";

/**
 * Trạng thái xem trên URL (`specs/SPEC-viewer-chia-se.md`, `specs/SPEC-viewer-url.md`), sau đường dẫn của cây:
 * `/dengue/denv1/genome?c=country&f_country=…`. Hai chiều đi qua một bảng tham số (`PARAMS`). Tên tham số theo
 * Auspice (`recomputeReduxState.js`, `changeURL.js`) khi có tương ứng. Bộ lọc ghi theo chuỗi giá trị của cột (không
 * theo mã, vì mã đổi theo bản publish).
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
  /**
   * Gen người xem chọn ở panel entropy (`gene`; P67). Auspice không có tham số này mà bỏ `gmin`, `gmax` khi gen của
   * panel khác gen của màu; VStrain ghi gen để link mở đúng khoảng đang xem. `null` là gen mặc định.
   */
  entropyGene: string | null;
  /** Khoảng vị trí đang phóng của panel entropy (`gmin`, `gmax`), đếm từ 1; `null` là cả gen. */
  entropyZoom: [number, number] | null;
  /** Nhãn clade đang phóng vào. */
  clade: string | null;
  /** Mã nội bộ của tip đang chọn. */
  selected: string | null;
  area: AreaFilter | null;
  /** Dải của bảng bản đồ: mẫu ngoài nước nhà, hay mẫu không rõ nơi (Phase 77). */
  place: PlaceFilter | null;
  /** "Chỉ giữ mẫu này": mã nội bộ của các mẫu được giữ (Phase 77). */
  names: string[];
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
  entropyGene: null,
  entropyZoom: null,
  clade: null,
  selected: null,
  area: null,
  place: null,
  names: [],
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

const PLACE_KINDS: readonly PlaceFilter["kind"][] = ["foreign", "unplaced"];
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

/**
 * Giá trị của một bộ lọc: như `decodeList`, nhưng ô rỗng là giá trị thiếu (mã -1 của cột, Phase 61): `f_country=` lọc
 * mẫu không có quốc gia, `f_country=Vietnam,` lọc Việt Nam cùng mẫu không có quốc gia. Ô lặp lại tính một lần.
 */
function decodeFilterValues(text: string): string[] | null {
  const values = text.split(",").map(decode);
  return values.every((value): value is string => value !== null) ? [...new Set(values)] : null;
}

function validDate(text: string): string | null {
  const match = DATE.exec(text);
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === text ? text : null;
}

/** Những gì một lần đọc gom lại: yêu cầu, và hai đầu của khoảng phóng entropy (chỉ có nghĩa khi đủ cả hai). */
interface Reading {
  request: ViewRequest;
  positions: { gmin?: number; gmax?: number };
}

/**
 * Một tham số của URL: cách ghi từ trạng thái xem (`null` là không ghi), và cách đọc vào yêu cầu. Thêm một trường vào
 * `ViewState` là thêm một dòng ở đây; test round-trip ở `view.test.ts` đi qua từng trường.
 */
interface Param {
  /** Tên tham số; với `prefix`, là tiền tố của tên (`f_<cột>`). */
  name: string;
  prefix?: boolean;
  write(state: ViewState, defaults: ViewDefaults): string | null;
  /** `raw` là giá trị chưa giải mã, `value` là giá trị đã giải mã (`null` khi hỏng), `key` là tên đã giải mã. */
  read(reading: Reading, raw: string, value: string | null, key: string): void;
}

const flag = (on: boolean, text: string) => (on ? text : null);

/** Cách xem khi vừa mở cây: URL không ghi những gì trùng với nó. */
interface ViewDefaults {
  colorKey: string | null;
  /** Trục ngang của cây khi mở (`defaultAxis` của dataset, Phase 62b). */
  axis: Axis;
}

const AXIS_PARAM: Record<Axis, string> = { time: "num_date", div: "div" };

/** Các tham số, theo thứ tự được ghi. Tên theo Auspice (`recomputeReduxState.js`, `changeURL.js`) khi có tương ứng. */
const PARAMS: readonly Param[] = [
  {
    name: "c",
    write: (state, defaults) =>
      state.colorKey !== defaults.colorKey ? `c=${encode(state.colorKey ?? NO_COLOR)}` : null,
    read: ({ request }, _raw, value) => {
      if (value === NO_COLOR) request.colorKey = null;
      else if (value && validKey(value)) request.colorKey = value;
    },
  },
  {
    // Bộ lọc ghi theo chuỗi giá trị của cột (không theo mã, vì mã đổi theo bản publish).
    name: "f_",
    prefix: true,
    write: (state) =>
      state.filters
        .filter(([, values]) => values.length > 0)
        .map(([key, values]) => `f_${encode(key)}=${encodeList(values)}`)
        .join("&") || null,
    read: ({ request }, raw, _value, key) => {
      const column = key.slice(2);
      const values = decodeFilterValues(raw);
      if (validKey(column) && values) request.filters.push([column, values]);
    },
  },
  {
    // Như Auspice: khi chạy, khoảng ngày đổi mỗi nhịp nên không lên URL; tham số này không đổi giữa các nhịp.
    name: "animate",
    write: ({ animate }) =>
      animate
        ? `animate=${animate.start},${animate.end},${animate.loop ? 1 : 0},${animate.cumulative ? 1 : 0},${animate.duration}`
        : null,
    read: ({ request }, raw) => {
      const fields = raw.split(",");
      if (fields.length !== 5) return;
      const [start, end] = [validDate(fields[0]), validDate(fields[1])];
      if (!start || !end || start >= end) return;
      const duration = /^[1-9][0-9]{0,6}$/.test(fields[4]) ? Number(fields[4]) : ANIMATE_DURATION;
      request.animate = { start, end, loop: fields[2] === "1", cumulative: fields[3] === "1", duration };
    },
  },
  {
    name: "dmin",
    write: (state) => (!state.animate && state.dateFrom ? `dmin=${state.dateFrom}` : null),
    read: ({ request }, raw) => {
      const date = validDate(raw);
      if (date) request.dateFrom = date;
    },
  },
  {
    name: "dmax",
    write: (state) => (!state.animate && state.dateTo ? `dmax=${state.dateTo}` : null),
    read: ({ request }, raw) => {
      const date = validDate(raw);
      if (date) request.dateTo = date;
    },
  },
  {
    name: "l",
    write: (state) => (state.layout !== DEFAULT_VIEW.layout ? `l=${state.layout}` : null),
    read: ({ request }, raw) => {
      if (Object.hasOwn(LAYOUTS, raw)) request.layout = LAYOUTS[raw];
    },
  },
  // Như Auspice: hai lựa chọn của bố cục clock chỉ lên URL khi đang xem bố cục đó.
  {
    name: "branches",
    write: (state) => flag(state.layout === "clock" && !state.showBranches, "branches=hide"),
    read: ({ request }, raw) => {
      if (Object.hasOwn(SHOW_HIDE, raw)) request.showBranches = SHOW_HIDE[raw];
    },
  },
  {
    name: "regression",
    write: (state) => flag(state.layout === "clock" && !state.showRegression, "regression=hide"),
    read: ({ request }, raw) => {
      if (Object.hasOwn(SHOW_HIDE, raw)) request.showRegression = SHOW_HIDE[raw];
    },
  },
  {
    name: "m",
    // Như Auspice: `m` chỉ có khi trục khác trục mặc định của cây (cây mặc định khoảng cách thì `m=num_date`).
    write: (state, defaults) => flag(state.axis !== defaults.axis, `m=${AXIS_PARAM[state.axis]}`),
    read: ({ request }, raw) => {
      if (Object.hasOwn(AXES, raw)) request.axis = AXES[raw];
    },
  },
  {
    name: "focus",
    write: (state) => flag(state.focusSelected, "focus=selected"),
    read: ({ request }, raw) => {
      if (raw === "selected") request.focusSelected = true;
    },
  },
  {
    // Auspice không ghi Explode lên URL; viewer ghi để link chia sẻ giữ góc nhìn.
    name: "ex",
    write: (state) => (state.explodeKey ? `ex=${encode(state.explodeKey)}` : null),
    read: ({ request }, _raw, value) => {
      if (value && KEY.test(value)) request.explodeKey = value;
    },
  },
  {
    name: "branchLabel",
    write: (state) => (state.branchLabel !== DEFAULT_VIEW.branchLabel ? `branchLabel=${state.branchLabel}` : null),
    read: ({ request }, raw) => {
      if (BRANCH_LABELS.includes(raw as BranchLabel)) request.branchLabel = raw as BranchLabel;
    },
  },
  {
    name: "showBranchLabels",
    write: (state) => flag(state.showAllBranchLabels, "showBranchLabels=all"),
    read: ({ request }, raw) => {
      if (raw === "all") request.showAllBranchLabels = true;
    },
  },
  {
    name: "tl",
    write: (state) => (state.tipLabel !== DEFAULT_VIEW.tipLabel ? `tl=${encode(state.tipLabel)}` : null),
    read: ({ request }, _raw, value) => {
      if (value && (value === "none" || KEY.test(value))) request.tipLabel = value;
    },
  },
  {
    name: "ci",
    write: (state) => flag(state.showConfidence, "ci"),
    read: ({ request }) => {
      request.showConfidence = true;
    },
  },
  {
    name: "mapStyle",
    write: (state) => (state.mapStyle !== DEFAULT_VIEW.mapStyle ? `mapStyle=${state.mapStyle}` : null),
    read: ({ request }, raw) => {
      if (MAP_STYLES.includes(raw as MapStyle)) request.mapStyle = raw as MapStyle;
    },
  },
  {
    name: "p",
    write: (state) => (state.panelLayout !== DEFAULT_VIEW.panelLayout ? `p=${state.panelLayout}` : null),
    read: ({ request }, raw) => {
      if (raw === "full" || raw === "grid") request.panelLayout = raw;
    },
  },
  {
    // Panel lạ bị bỏ qua (như Auspice), cây luôn hiện.
    name: "d",
    write: (state) =>
      state.mapOpen !== DEFAULT_VIEW.mapOpen ||
      state.frequenciesOpen !== DEFAULT_VIEW.frequenciesOpen ||
      state.entropyOpen !== DEFAULT_VIEW.entropyOpen
        ? `d=${[
            "tree",
            ...(state.mapOpen ? ["map"] : []),
            ...(state.frequenciesOpen ? ["frequencies"] : []),
            ...(state.entropyOpen ? ["entropy"] : []),
          ].join(",")}`
        : null,
    read: ({ request }, raw) => {
      const panels = raw.split(",");
      request.mapOpen = panels.includes("map");
      request.frequenciesOpen = panels.includes("frequencies");
      request.entropyOpen = panels.includes("entropy");
    },
  },
  {
    // Ghi trước `gmin`: áp gen sau thì khoảng phóng bị xoá (`setEntropyGene` đặt lại nó).
    name: "gene",
    write: (state) => (state.entropyGene ? `gene=${encode(state.entropyGene)}` : null),
    read: ({ request }, _raw, value) => {
      if (value && KEY.test(value)) request.entropyGene = value;
    },
  },
  {
    name: "gmin",
    write: (state) => (state.entropyZoom ? `gmin=${state.entropyZoom[0]}&gmax=${state.entropyZoom[1]}` : null),
    read: ({ positions }, raw) => {
      if (POSITION.test(raw)) positions.gmin = Number(raw);
    },
  },
  {
    // Ghi cùng `gmin`.
    name: "gmax",
    write: () => null,
    read: ({ positions }, raw) => {
      if (POSITION.test(raw)) positions.gmax = Number(raw);
    },
  },
  {
    name: "label",
    write: (state) => (state.clade ? `label=clade:${encode(state.clade)}` : null),
    read: ({ request }, _raw, value) => {
      const clade = value?.startsWith("clade:") ? value.slice("clade:".length) : "";
      if (clade) request.clade = clade;
    },
  },
  {
    name: "s",
    write: (state) => (state.selected ? `s=${state.selected}` : null),
    read: ({ request }, raw) => {
      if (SAMPLE.test(raw)) request.selected = raw;
    },
  },
  {
    name: "area",
    write: ({ area }) => (area && area.codes.length > 0 ? `area=${area.level}:${encodeList(area.codes)}` : null),
    read: ({ request }, raw) => {
      const split = raw.indexOf(":");
      const level = raw.slice(0, split) as MapLevel;
      const codes = split > 0 ? decodeList(raw.slice(split + 1)) : null;
      if (LEVELS.includes(level) && codes) request.area = { level, codes };
    },
  },
  {
    // Dải của bảng bản đồ. Cấp được ghi cả với `foreign` (không phụ thuộc cấp) để link mở lại đúng bản đồ.
    name: "place",
    write: ({ place }) => (place ? `place=${place.kind}:${place.level}` : null),
    read: ({ request }, raw) => {
      const [kind, level] = raw.split(":");
      if (PLACE_KINDS.includes(kind as PlaceFilter["kind"]) && LEVELS.includes(level as MapLevel)) {
        request.place = { kind: kind as PlaceFilter["kind"], level: level as MapLevel };
      }
    },
  },
  {
    name: "only",
    write: ({ names }) => (names.length > 0 ? `only=${encodeList(names)}` : null),
    read: ({ request }, raw) => {
      const names = decodeList(raw)?.filter((name) => SAMPLE.test(name));
      if (names && names.length > 0) request.names = names;
    },
  },
];

const BY_NAME = new Map(PARAMS.filter((param) => !param.prefix).map((param) => [param.name, param]));
const PREFIXED = PARAMS.filter((param) => param.prefix);

/**
 * Chuỗi tham số (không có dấu `?`) của một trạng thái xem; `defaultColor` là cách tô khi vừa mở dataset, `defaultAxis`
 * là trục ngang của nó.
 */
export function viewQuery(state: ViewState, defaultColor: string | null, defaultAxis: Axis = "time"): string {
  const defaults: ViewDefaults = { colorKey: defaultColor, axis: defaultAxis };
  return PARAMS.map((param) => param.write(state, defaults))
    .filter((part): part is string => part !== null)
    .join("&");
}

/**
 * Đọc chuỗi tham số. Tham số hỏng, lạ, hay lặp lại (lần sau) đều bị bỏ qua từng cái; việc đối chiếu với dữ liệu
 * (cột có không, giá trị có không) để cho nơi áp yêu cầu.
 */
export function parseViewQuery(query: string): ViewRequest {
  const reading: Reading = { request: { filters: [], showConfidence: false }, positions: {} };
  const seen = new Set<string>();
  for (const part of query.split("&")) {
    if (part === "") continue;
    const at = part.indexOf("=");
    const key = decode(at < 0 ? part : part.slice(0, at));
    const raw = at < 0 ? "" : part.slice(at + 1);
    if (key === null || seen.has(key)) continue;
    seen.add(key);
    const param = BY_NAME.get(key) ?? PREFIXED.find((one) => key.startsWith(one.name));
    param?.read(reading, raw, decode(raw), key);
  }
  // Khoảng phóng chỉ có nghĩa khi đủ hai đầu và đúng chiều.
  const { gmin, gmax } = reading.positions;
  if (gmin !== undefined && gmax !== undefined && gmin < gmax) reading.request.entropyZoom = [gmin, gmax];
  return reading.request;
}

/**
 * Trạng thái mà một URL yêu cầu: trường URL không nói tới lấy mặc định, cách tô mặc định là `defaultColor`, trục ngang
 * mặc định là `defaultAxis`. Animation
 * đang chạy thì khoảng ngày là lượt của nó. Chưa đối chiếu với dữ liệu (`state/viewSync.ts` làm việc đó khi áp).
 */
export function requestedView(
  request: ViewRequest,
  defaultColor: string | null,
  defaultAxis: Axis = "time",
): ViewState {
  const state: ViewState = { ...DEFAULT_VIEW, colorKey: defaultColor, axis: defaultAxis, ...request };
  if (request.animate) {
    state.dateFrom = request.animate.start;
    state.dateTo = request.animate.end;
  }
  return state;
}
