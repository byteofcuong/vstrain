import { describe, expect, it } from "vitest";

import { DEFAULT_VIEW, parseViewQuery, requestedView, viewQuery, type ViewState } from "./view";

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
      // `f_country=` không còn ở đây: từ Phase 61 nó là bộ lọc "chỉ giá trị thiếu" (V3).
      "c=&f_=x&f_country=%E0%A4&dmin=2015-13-01&dmax=hôm-qua&l=unrooted&m=clock&branchLabel=all&d=tree,globe" +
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

  it("dải của bản đồ và danh sách mẫu lẻ đi và về qua URL (Phase 77, M2, M4)", () => {
    const query = viewQuery(
      view({ place: { kind: "unplaced", level: "vn63" }, names: ["S0000042", "S0000043"] }),
      "clade",
    );

    expect(query).toBe("place=unplaced:vn63&only=S0000042,S0000043");
    expect(parseViewQuery(query)).toEqual({
      filters: [],
      showConfidence: false,
      place: { kind: "unplaced", level: "vn63" },
      names: ["S0000042", "S0000043"],
    });
    // Dải "ngoài nước nhà" không phụ thuộc cấp đang xem, nhưng vẫn ghi cấp để link mở lại đúng bản đồ.
    expect(viewQuery(view({ place: { kind: "foreign", level: "macro" } }), "clade")).toBe("place=foreign:macro");
  });

  it("bỏ dải và danh sách mẫu lẻ khi tham số hỏng (Phase 77)", () => {
    expect(parseViewQuery("place=nowhere:vn63").place).toBeUndefined();
    expect(parseViewQuery("place=unplaced:planet").place).toBeUndefined();
    expect(parseViewQuery("place=unplaced").place).toBeUndefined();
    expect(parseViewQuery("only=").names).toBeUndefined();
    // Chỉ nhận mã nội bộ của mẫu: phần còn lại của link bị bỏ, không thành bộ lọc theo tên lạ.
    expect(parseViewQuery("only=khongphaima,S0000042").names).toEqual(["S0000042"]);
    expect(parseViewQuery("only=khongphaima").names).toBeUndefined();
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

// Phase 61 (`specs/SPEC-viewer-url.md`, V1): một bảng tham số, hai chiều khớp nhau.
describe("một bảng tham số: mọi trạng thái đi qua URL rồi trở về y hệt", () => {
  // Một giá trị khác mặc định cho mỗi trường; trường mới của ViewState mà không có ở đây thì test hỏng.
  const VARIANTS: { [K in keyof ViewState]: Partial<ViewState> } = {
    colorKey: { colorKey: null },
    filters: { filters: [["country", ["Vietnam", "Lao, PDR", "Việt Nam"]]] },
    dateFrom: { dateFrom: "2015-01-01" },
    dateTo: { dateTo: "2024-12-31" },
    layout: { layout: "radial" },
    axis: { axis: "div" },
    branchLabel: { branchLabel: "aa" },
    showAllBranchLabels: { showAllBranchLabels: true },
    focusSelected: { focusSelected: true },
    explodeKey: { explodeKey: "country" },
    tipLabel: { tipLabel: "none" },
    showConfidence: { showConfidence: true },
    // Hai lựa chọn của clock chỉ lên URL khi bố cục là clock, như Auspice.
    showBranches: { layout: "clock", showBranches: false },
    showRegression: { layout: "clock", showRegression: false },
    mapOpen: { mapOpen: false },
    mapStyle: { mapStyle: "density" },
    panelLayout: { panelLayout: "grid" },
    frequenciesOpen: { frequenciesOpen: true },
    entropyOpen: { entropyOpen: true },
    // Gen của panel đa dạng (P67, #5): thiếu nó thì `gmin`, `gmax` mở ra ở một gen khác.
    entropyGene: { entropyGene: "nuc" },
    entropyZoom: { entropyZoom: [12, 345] },
    clade: { clade: "DENV1/III" },
    selected: { selected: "S0000042" },
    area: { area: { level: "vn63", codes: ["vn63:khanh-hoa", "vn63:ha-noi"] } },
    place: { place: { kind: "unplaced", level: "vn63" } },
    names: { names: ["S0000042", "S0000043"] },
    // Đang chạy thì khoảng ngày là lượt của animation, không lên URL riêng.
    animate: {
      animate: { start: "2016-01-01", end: "2020-06-30", loop: true, cumulative: false, duration: 12_000 },
      dateFrom: "2016-01-01",
      dateTo: "2020-06-30",
    },
  };

  it("có một biến thể cho mỗi trường của trạng thái xem", () => {
    expect(Object.keys(VARIANTS).sort()).toEqual([...Object.keys(DEFAULT_VIEW), "colorKey"].sort());
  });

  for (const [field, patch] of Object.entries(VARIANTS)) {
    it(`trường ${field} đi và về`, () => {
      const state = view(patch);
      expect(requestedView(parseViewQuery(viewQuery(state, "clade")), "clade")).toEqual(state);
    });
  }

  it("mọi trường cùng lúc, kể cả khoá kiểu gen và giá trị thiếu", () => {
    const state = view({
      ...Object.assign({}, ...Object.values(VARIANTS)),
      colorKey: "gt-E_12,345",
      filters: [
        ["gt-E_12,345", ["A,T", "C,G"]],
        ["country", ["", "Vietnam"]],
        ["authors", ["Nguyễn Văn A et al."]],
      ],
      animate: null,
      dateFrom: "2015-01-01",
      dateTo: "2024-12-31",
    });
    expect(requestedView(parseViewQuery(viewQuery(state, "clade")), "clade")).toEqual(state);
  });

  it("URL trống là trạng thái mặc định với cách tô mặc định", () => {
    expect(requestedView(parseViewQuery(""), "clade")).toEqual(view({}));
  });
});

describe("giá trị thiếu trong bộ lọc (C3, V3)", () => {
  it("là một ô rỗng: f_country= khi chỉ lọc giá trị thiếu, f_country=Vietnam, khi lọc cả hai", () => {
    expect(viewQuery(view({ filters: [["country", [""]]] }), "clade")).toBe("f_country=");
    expect(viewQuery(view({ filters: [["country", ["Vietnam", ""]]] }), "clade")).toBe("f_country=Vietnam,");
    expect(parseViewQuery("f_country=").filters).toEqual([["country", [""]]]);
    expect(parseViewQuery("f_country=,Vietnam").filters).toEqual([["country", ["", "Vietnam"]]]);
  });

  it("không bao giờ ghi chữ undefined", () => {
    expect(viewQuery(view({ filters: [["country", [""]]] }), "clade")).not.toContain("undefined");
  });
});

describe("trục mặc định theo cây (Phase 62b, W4)", () => {
  // Cây gộp bốn serotype và cây sởi N450 mở ở trục khoảng cách: `m` ghi theo mặc định của cây, như Auspice.
  it("cây mặc định khoảng cách: trục khoảng cách không ghi gì, trục thời gian ghi m=num_date", () => {
    expect(viewQuery(view({ axis: "div" }), "clade", "div")).toBe("");
    expect(viewQuery(view({ axis: "time" }), "clade", "div")).toBe("m=num_date");
  });

  it("cây mặc định thời gian giữ cách ghi cũ", () => {
    expect(viewQuery(view({ axis: "time" }), "clade", "time")).toBe("");
    expect(viewQuery(view({ axis: "div" }), "clade", "time")).toBe("m=div");
    expect(viewQuery(view({ axis: "div" }), "clade")).toBe("m=div");
  });

  it("link không có m mở ở trục mặc định của cây", () => {
    expect(requestedView(parseViewQuery(""), "clade", "div").axis).toBe("div");
    expect(requestedView(parseViewQuery(""), "clade", "time").axis).toBe("time");
    expect(requestedView(parseViewQuery("m=num_date"), "clade", "div").axis).toBe("time");
    expect(requestedView(parseViewQuery("m=div"), "clade", "time").axis).toBe("div");
  });

  for (const fallback of ["time", "div"] as const) {
    for (const axis of ["time", "div"] as const) {
      it(`trục ${axis} trên cây mặc định ${fallback} đi và về`, () => {
        const state = view({ axis, layout: "radial", dateFrom: "2015-01-01" });
        expect(requestedView(parseViewQuery(viewQuery(state, "clade", fallback)), "clade", fallback)).toEqual(state);
      });
    }
  }
});
