import { afterEach, describe, expect, it, vi } from "vitest";
import { shallow } from "zustand/shallow";

import type { Column } from "../tree/columns";
import type { Tree } from "../tree/parse";
import { useUi, type UiState } from "./store";
import { parseViewQuery, viewQuery } from "./view";
import {
  applyRequest,
  filterCodes,
  filterStrings,
  sidebarSlice,
  throttledReplace,
  viewOfStore,
  type SyncContext,
} from "./viewSync";

/** Cột giả: chỉ các trường mà phần đồng bộ URL đọc. */
const column = (key: string, values: string[]): Column =>
  ({ key, values, tipCodes: new Int32Array(0) }) as unknown as Column;

const TREE = { tipNames: ["S0000001", "S0000002", "S0000003"], tipCount: 3 } as unknown as Tree;

const context = (patch: Partial<SyncContext> = {}): SyncContext => ({
  tree: TREE,
  columns: new Map([
    ["country", column("country", ["Vietnam", "Laos"])],
    ["drop_ward", column("drop_ward", ["Phường 1", "Phường 2"])],
  ]),
  defaultColor: "clade",
  defaultAxis: "time",
  privateKeys: new Set(["drop_ward"]),
  ...patch,
});

const store = (patch: Partial<UiState>): UiState => ({ ...useUi.getState(), ...patch });

describe("bộ lọc: mã ↔ chuỗi trên URL", () => {
  it("giá trị thiếu (mã -1) là ô rỗng, không bao giờ là undefined (C3)", () => {
    const country = column("country", ["Vietnam", "Laos"]);
    expect(filterStrings(country, [-1, 0])).toEqual(["", "Vietnam"]);
    expect(filterCodes(country, ["", "Vietnam", "Thailand"])).toEqual([-1, 0]);
  });

  it("mã ngoài cột bị bỏ", () => {
    expect(filterStrings(column("country", ["Vietnam"]), [0, 7])).toEqual(["Vietnam"]);
  });
});

describe("viewOfStore: trạng thái của store thành trạng thái trên URL", () => {
  it("đọc bộ lọc, tip đang chọn và clade đang phóng", () => {
    const view = viewOfStore(
      store({
        colorKey: "country",
        filters: {
          dateFrom: "2015-01-01",
          dateTo: null,
          values: new Map([["country", [1, -1]]]),
          area: null,
          place: null,
          names: [],
        },
        selectedTip: 1,
        zoomClade: "DENV1/III",
      }),
      context(),
    );
    expect(view.filters).toEqual([["country", ["Laos", ""]]]);
    expect(view.dateFrom).toBe("2015-01-01");
    expect(view.selected).toBe("S0000002");
    expect(view.clade).toBe("DENV1/III");
    expect(view.colorKey).toBe("country");
  });

  it("cột từ file người xem thả vào không lên URL: tô màu, lọc, nhãn tip (C9, V8)", () => {
    const view = viewOfStore(
      store({
        colorKey: "drop_ward",
        tipLabel: "drop_ward",
        explodeKey: "drop_ward",
        filters: {
          dateFrom: null,
          dateTo: null,
          values: new Map([
            ["drop_ward", [0]],
            ["country", [0]],
          ]),
          place: null,
          names: [],
          area: null,
        },
      }),
      context(),
    );
    expect(view.colorKey).toBe("clade");
    expect(view.tipLabel).toBe("name");
    expect(view.explodeKey).toBeNull();
    expect(view.filters).toEqual([["country", ["Vietnam"]]]);
    expect(JSON.stringify(view)).not.toContain("Phường");
  });
});

describe("thanh bên không vẽ lại khi rê chuột trên bản đồ (C10, V10)", () => {
  it("đổi mapEmphasis không đổi phần state mà thanh bên chọn", () => {
    const before = store({});
    const after = store({ mapEmphasis: new Uint8Array([1, 0, 1]) });
    expect(shallow(sidebarSlice(before), sidebarSlice(after))).toBe(true);
  });

  it("đổi một lựa chọn của thanh bên thì có đổi", () => {
    expect(shallow(sidebarSlice(store({})), sidebarSlice(store({ layout: "radial" })))).toBe(false);
  });
});

describe("ghi URL có giới hạn tần suất (C8, V7)", () => {
  afterEach(() => vi.useRealTimers());

  it("nhiều nhất một lần mỗi 250 ms, và lần cuối luôn được ghi", () => {
    vi.useFakeTimers();
    const written: string[] = [];
    const replace = throttledReplace((address) => written.push(address), 250);

    replace("/a?x=1");
    replace("/a?x=2");
    replace("/a?x=3");
    expect(written).toEqual(["/a?x=1"]);
    vi.advanceTimersByTime(249);
    expect(written).toEqual(["/a?x=1"]);
    vi.advanceTimersByTime(1);
    expect(written).toEqual(["/a?x=1", "/a?x=3"]);

    // Kéo liên tục 3 giây, mỗi 16 ms một nhịp: không quá 13 lần ghi.
    for (let ms = 0; ms < 3000; ms += 16) {
      replace(`/a?x=${ms}`);
      vi.advanceTimersByTime(16);
    }
    vi.advanceTimersByTime(250);
    expect(written.length).toBeLessThanOrEqual(2 + 13);
    expect(written.at(-1)).toBe("/a?x=2992");
  });

  it("flush ghi ngay lần đang chờ, và không ghi lại nó lần nữa", () => {
    vi.useFakeTimers();
    const written: string[] = [];
    const replace = throttledReplace((address) => written.push(address), 250);
    replace("/a");
    replace("/b");
    replace.flush();
    expect(written).toEqual(["/a", "/b"]);
    vi.advanceTimersByTime(1000);
    expect(written).toEqual(["/a", "/b"]);
  });

  it("huỷ thì không ghi lần đang chờ", () => {
    vi.useFakeTimers();
    const written: string[] = [];
    const replace = throttledReplace((address) => written.push(address), 250);
    replace("/a");
    replace("/b");
    replace.cancel();
    vi.advanceTimersByTime(1000);
    expect(written).toEqual(["/a"]);
  });
});

describe("applyRequest rồi viewOfStore: URL vào store rồi ra lại y hệt (V1)", () => {
  const apply = {
    explodable: ["clade"],
    defaultColor: "clade",
    defaultAxis: "time" as const,
    extraFilterKeys: ["authors"],
    fromLink: true,
  };

  it("mọi lựa chọn không phụ thuộc cột đã tải đi một vòng qua store", () => {
    useUi.getState().resetForDataset();
    const query =
      "c=country&dmin=2015-01-01&dmax=2024-12-31&l=clock&branches=hide&regression=hide&m=div&focus=selected&ex=clade" +
      "&branchLabel=aa&showBranchLabels=all&tl=country&ci&mapStyle=density&p=grid&d=tree,frequencies,entropy" +
      "&gene=nuc&gmin=12&gmax=345&area=vn63:vn63%3Akhanh-hoa";
    const request = parseViewQuery(query);
    const pending = applyRequest(request, { ...apply, keys: new Set(["country", "clade", "unit"]) });

    expect(pending).toEqual([]);
    expect(viewQuery(viewOfStore(useUi.getState(), context()), "clade")).toBe(query);
  });

  // Review 2026-11-23, C9: trước P67 `area=` được áp cả với dataset không có cột địa bàn (sởi, SARS-CoV-2 toàn cầu), và
  // bộ lọc ẩn đó che mọi tip mà thanh bên không có bản đồ để gỡ.
  it("bộ lọc địa bàn chỉ áp khi dataset có cột địa bàn", () => {
    const query = parseViewQuery("area=vn63:vn63%3Akhanh-hoa");
    useUi.getState().resetForDataset();
    applyRequest(query, { ...apply, keys: new Set(["country"]) });
    expect(useUi.getState().filters.area).toBeNull();
    for (const column of ["unit", "vn_region"]) {
      useUi.getState().resetForDataset();
      applyRequest(query, { ...apply, keys: new Set(["country", column]) });
      expect(useUi.getState().filters.area).toEqual({ level: "vn63", codes: ["vn63:khanh-hoa"] });
    }
  });

  // Phase 77, M2: một dải chỉ có nghĩa ở một cấp, nên link mang cấp ấy và bản đồ mở lại đúng cấp.
  it("dải của bảng bản đồ mở lại bản đồ ở đúng cấp của nó", () => {
    for (const [query, grain, set] of [
      ["place=unplaced:vn63", "province", "vn63"],
      ["place=unplaced:vn34", "province", "vn34"],
      ["place=foreign:region", "region", "vn34"],
      ["place=foreign:macro", "macro", "vn34"],
    ] as const) {
      useUi.getState().resetForDataset();
      applyRequest(parseViewQuery(query), { ...apply, keys: new Set(["country", "unit"]) });
      expect(useUi.getState().mapGrain, query).toBe(grain);
      expect(useUi.getState().provinceSet, query).toBe(set);
    }

    // Không có cột địa bàn: không dải, và bản đồ giữ cấp mở đầu.
    useUi.getState().resetForDataset();
    applyRequest(parseViewQuery("place=unplaced:vn63"), { ...apply, keys: new Set(["country"]) });
    expect(useUi.getState().filters.place).toBeNull();
    expect(useUi.getState().mapGrain).toBeNull();
  });

  it("bộ lọc chờ cột tải xong; cột lạ bị bỏ, cột tác giả và kiểu gen được giữ", () => {
    useUi.getState().resetForDataset();
    const request = parseViewQuery("f_country=Vietnam,&f_nothing=x&f_authors=A&f_gt-E_12=T");
    expect(applyRequest(request, { ...apply, keys: new Set(["country"]) })).toEqual([
      ["country", ["Vietnam", ""]],
      ["authors", ["A"]],
      ["gt-E_12", ["T"]],
    ]);
  });
});

describe("trục mặc định của cây (Phase 62b, W4)", () => {
  const apply = {
    keys: new Set<string>(),
    explodable: [],
    defaultColor: "clade",
    extraFilterKeys: [],
    fromLink: false,
  };

  it("link không có m mở ở trục mặc định; m trên link thắng mặc định", () => {
    useUi.getState().resetForDataset();
    applyRequest(parseViewQuery(""), { ...apply, defaultAxis: "div" });
    expect(useUi.getState().axis).toBe("div");

    applyRequest(parseViewQuery("m=num_date"), { ...apply, defaultAxis: "div" });
    expect(useUi.getState().axis).toBe("time");

    useUi.getState().setAxis("div");
    applyRequest(parseViewQuery(""), { ...apply, defaultAxis: "time" });
    expect(useUi.getState().axis).toBe("time");
  });

  it("trục mặc định không lên URL, trục kia thì có", () => {
    useUi.getState().resetForDataset();
    applyRequest(parseViewQuery(""), { ...apply, defaultAxis: "div" });
    const sync = context({ defaultAxis: "div" });
    expect(viewQuery(viewOfStore(useUi.getState(), sync), sync.defaultColor, sync.defaultAxis)).toBe("");
    useUi.getState().setAxis("time");
    expect(viewQuery(viewOfStore(useUi.getState(), sync), sync.defaultColor, sync.defaultAxis)).toBe("m=num_date");
  });
});
