import { describe, expect, it } from "vitest";

import { DEFAULT_VIEW, parseViewQuery, viewQuery, type ViewState } from "./view";

const view = (patch: Partial<ViewState>): ViewState => ({ ...DEFAULT_VIEW, colorKey: "clade", ...patch });

describe("viewQuery: trạng thái xem thành tham số URL như của Auspice", () => {
  it("không ghi gì khi mọi thứ là mặc định", () => {
    expect(viewQuery(view({}), "clade")).toBe("");
  });

  it("ghi mọi tham số khác mặc định, theo thứ tự cố định", () => {
    const query = viewQuery(
      view({
        colorKey: "country",
        filters: [
          ["country", ["Vietnam", "Lao, PDR"]],
          ["authors", ["Henn et al."]],
        ],
        dateFrom: "2015-01-01",
        dateTo: "2024-12-31",
        layout: "radial",
        axis: "div",
        branchLabel: "aa",
        tipLabel: "country",
        showConfidence: true,
        mapOpen: false,
        frequenciesOpen: true,
        clade: "DENV1/III",
        selected: "S0000042",
        area: { level: "region", codes: ["vnm:south", "vnm:north"] },
      }),
      "clade",
    );

    expect(query).toBe(
      "c=country&f_country=Vietnam,Lao%2C%20PDR&f_authors=Henn%20et%20al.&dmin=2015-01-01&dmax=2024-12-31" +
        "&l=radial&m=div&branchLabel=aa&tl=country&ci&d=tree,frequencies&label=clade:DENV1%2FIII&s=S0000042" +
        "&area=region:vnm%3Asouth,vnm%3Anorth",
    );
  });

  it("không tô màu là c=none; bản đồ đóng, tần suất đóng là d=tree", () => {
    expect(viewQuery(view({ colorKey: null, mapOpen: false }), "clade")).toBe("c=none&d=tree");
  });

  it("bộ lọc rỗng không được ghi", () => {
    expect(viewQuery(view({ filters: [["country", []]] }), "clade")).toBe("");
  });
});

describe("parseViewQuery", () => {
  it("đọc lại đúng những gì viewQuery ghi", () => {
    const state = view({
      colorKey: "country",
      filters: [["country", ["Vietnam", "Lao, PDR"]]],
      dateFrom: "2015-01-01",
      layout: "radial",
      axis: "div",
      branchLabel: "none",
      tipLabel: "none",
      showConfidence: true,
      mapOpen: false,
      frequenciesOpen: true,
      clade: "DENV1/III",
      selected: "S0000042",
      area: { level: "vn34", codes: ["79"] },
    });
    const parsed = parseViewQuery(viewQuery(state, "clade"));

    expect(parsed).toEqual({
      colorKey: "country",
      filters: [["country", ["Vietnam", "Lao, PDR"]]],
      dateFrom: "2015-01-01",
      layout: "radial",
      axis: "div",
      branchLabel: "none",
      tipLabel: "none",
      showConfidence: true,
      mapOpen: false,
      frequenciesOpen: true,
      entropyOpen: false,
      clade: "DENV1/III",
      selected: "S0000042",
      area: { level: "vn34", codes: ["79"] },
    });
  });

  it("không có tham số nào thì mọi thứ là không chỉ định (undefined), không phải mặc định", () => {
    expect(parseViewQuery("")).toEqual({ filters: [], showConfidence: false });
  });

  it("bỏ qua từng tham số hỏng, giữ các tham số đúng", () => {
    const parsed = parseViewQuery(
      "c=&f_=x&f_country=&dmin=2015-13-01&dmax=hôm-qua&l=unrooted&m=clock&branchLabel=all&d=tree,globe" +
        "&label=lineage:X&s=../etc&area=planet:x&area2=1&tl=&%E0%A4%A=1&c2=country",
    );
    expect(parsed).toEqual({
      filters: [],
      showConfidence: false,
      mapOpen: false,
      frequenciesOpen: false,
      entropyOpen: false,
    });
  });

  it("tham số lặp lại thì lấy lần đầu", () => {
    expect(parseViewQuery("c=country&c=region").colorKey).toBe("country");
  });

  it("c=none là không tô màu", () => {
    expect(parseViewQuery("c=none").colorKey).toBeNull();
  });

  it("panel entropy, khoảng vị trí đang phóng (gmin, gmax) và tô theo kiểu gen đi và về qua URL", () => {
    const query = viewQuery(view({ colorKey: "gt-E_123", entropyOpen: true, entropyZoom: [100, 200] }), "clade");

    expect(query).toBe("c=gt-E_123&d=tree,map,entropy&gmin=100&gmax=200");
    expect(parseViewQuery(query)).toEqual({
      colorKey: "gt-E_123",
      filters: [],
      showConfidence: false,
      mapOpen: true,
      frequenciesOpen: false,
      entropyOpen: true,
      entropyZoom: [100, 200],
    });
  });

  it("tô theo kiểu gen ở nhiều vị trí và lọc theo nó đi và về qua URL (Phase 39)", () => {
    const query = viewQuery(view({ colorKey: "gt-E_12,345", filters: [["gt-E_12,345", ["K / R"]]] }), "clade");

    expect(parseViewQuery(query).colorKey).toBe("gt-E_12,345");
    expect(parseViewQuery(query).filters).toEqual([["gt-E_12,345", ["K / R"]]]);
    // Khoá hỏng vẫn bị bỏ như trước.
    expect(parseViewQuery("c=gt-E_12,,3").colorKey).toBeUndefined();
    expect(parseViewQuery("c=gt-E_12%2Cx").colorKey).toBeUndefined();
  });

  it.each(["gmin=5", "gmax=9", "gmin=5&gmax=3", "gmin=0&gmax=3", "gmin=a&gmax=9", "gmin=1.5&gmax=9"])(
    "bỏ khoảng phóng hỏng: %s",
    (query) => {
      expect(parseViewQuery(query).entropyZoom).toBeUndefined();
    },
  );
});

describe("animate, như tham số của Auspice (Phase 40)", () => {
  const animate = { start: "2010-01-01", end: "2020-06-30", loop: true, cumulative: false, duration: 15_000 };

  it("đang chạy thì ghi animate và không ghi dmin, dmax", () => {
    const query = viewQuery(view({ dateFrom: "2011-02-03", dateTo: "2012-04-05", animate }), "clade");

    expect(query).toBe("animate=2010-01-01,2020-06-30,1,0,15000");
  });

  it("đi và về qua URL", () => {
    expect(parseViewQuery("animate=2010-01-01,2020-06-30,1,0,15000").animate).toEqual(animate);
    expect(parseViewQuery("animate=2010-01-01,2020-06-30,0,1,x").animate).toEqual({
      ...animate,
      loop: false,
      cumulative: true,
      duration: 30_000,
    });
  });

  it.each([
    "animate=2010-01-01,2020-06-30,1,0",
    "animate=2010-01-01,2020-13-30,1,0,15000",
    "animate=2020-06-30,2010-01-01,1,0,15000",
    "animate=2010-01-01,2010-01-01,1,0,15000",
    "animate=",
  ])("bỏ animate hỏng: %s", (query) => {
    expect(parseViewQuery(query).animate).toBeUndefined();
  });
});

describe("bố cục clock, như tham số của Auspice (Phase 41)", () => {
  it("ghi l=clock, và chỉ ghi branches=hide, regression=hide khi bố cục là clock", () => {
    expect(viewQuery(view({ layout: "clock" }), "clade")).toBe("l=clock");
    expect(viewQuery(view({ layout: "clock", showBranches: false, showRegression: false }), "clade")).toBe(
      "l=clock&branches=hide&regression=hide",
    );
    expect(viewQuery(view({ layout: "rect", showBranches: false, showRegression: false }), "clade")).toBe("");
  });

  it("đi và về qua URL; đọc được cả show", () => {
    const request = parseViewQuery("l=clock&branches=hide&regression=hide");
    expect([request.layout, request.showBranches, request.showRegression]).toEqual(["clock", false, false]);
    const shown = parseViewQuery("l=clock&branches=show&regression=show");
    expect([shown.showBranches, shown.showRegression]).toEqual([true, true]);
  });

  it("bỏ giá trị lạ", () => {
    const request = parseViewQuery("l=scatter&branches=no&regression=");
    expect([request.layout, request.showBranches, request.showRegression]).toEqual([undefined, undefined, undefined]);
  });
});

describe("kiểu bản đồ (Phase 47, M7)", () => {
  it("biểu đồ tròn là mặc định và không lên URL; mật độ thì ghi mapStyle=density", () => {
    expect(DEFAULT_VIEW.mapStyle).toBe("pie");
    expect(viewQuery(view({}), "clade")).toBe("");
    expect(viewQuery(view({ mapStyle: "density" }), "clade")).toBe("mapStyle=density");
  });

  it("đi và về qua URL; bỏ giá trị lạ", () => {
    expect(parseViewQuery("mapStyle=density").mapStyle).toBe("density");
    expect(parseViewQuery("mapStyle=pie").mapStyle).toBe("pie");
    expect(parseViewQuery("mapStyle=bubbles").mapStyle).toBeUndefined();
  });
});

describe("hiện mọi nhãn nhánh (Phase 48, N1)", () => {
  it("ghi showBranchLabels=all khi bật, như Auspice; đi và về qua URL", () => {
    expect(DEFAULT_VIEW.showAllBranchLabels).toBe(false);
    expect(viewQuery(view({ showAllBranchLabels: true }), "clade")).toBe("showBranchLabels=all");
    expect(parseViewQuery("showBranchLabels=all").showAllBranchLabels).toBe(true);
    expect(parseViewQuery("showBranchLabels=some").showAllBranchLabels).toBeUndefined();
  });
});

describe("bố cục panel (Phase 48, N4)", () => {
  it("Lai là mặc định và không lên URL; full và grid ghi p= như Auspice", () => {
    expect(DEFAULT_VIEW.panelLayout).toBe("hybrid");
    expect(viewQuery(view({ panelLayout: "full" }), "clade")).toBe("p=full");
    expect(viewQuery(view({ panelLayout: "grid" }), "clade")).toBe("p=grid");
    expect(parseViewQuery("p=grid").panelLayout).toBe("grid");
    expect(parseViewQuery("p=hybrid").panelLayout).toBeUndefined();
    expect(parseViewQuery("p=columns").panelLayout).toBeUndefined();
  });
});

describe("Focus on selected và Explode tree (Phase 49, X1, X2)", () => {
  it("ghi focus=selected khi bật, như Auspice; đi và về qua URL; bỏ giá trị lạ", () => {
    expect(DEFAULT_VIEW.focusSelected).toBe(false);
    expect(viewQuery(view({ focusSelected: true }), "clade")).toBe("focus=selected");
    expect(parseViewQuery("focus=selected").focusSelected).toBe(true);
    expect(parseViewQuery("focus=all").focusSelected).toBeUndefined();
  });

  it("ghi ex=<cột> khi cây đang tách; đi và về qua URL; bỏ khoá không hợp lệ", () => {
    expect(DEFAULT_VIEW.explodeKey).toBeNull();
    expect(viewQuery(view({ explodeKey: "country" }), "clade")).toBe("ex=country");
    expect(parseViewQuery("ex=country").explodeKey).toBe("country");
    expect(parseViewQuery("ex=a%20b").explodeKey).toBeUndefined();
  });
});
