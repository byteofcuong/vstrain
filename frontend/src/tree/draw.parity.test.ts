import { describe, expect, it } from "vitest";

import { branchWidths, TIP_RADIUS, TIP_RADIUS_EMPHASIS, TIP_RADIUS_HOVER } from "./draw";
import { draw, namedPaint, scene, textWidth, type Line } from "./draw.testkit";
import { randomTree, smallTree } from "./fixtures";
import { parseTree } from "./parse";

/**
 * Cỡ tip, độ dày nhánh, thanh CI và nhãn như Auspice (`specs/SPEC-viewer-cum-dich.md`). Cây nhỏ của `fixtures.ts`:
 * 0 gốc → 1 A (a1, a2), 4 B (b1, b2, b3); trong cảnh 100 × 100 pixel, A ở (50, 12,5), B ở (25, 75).
 */
const tree = parseTree(smallTree());
const close = (value: number) => Math.round(value * 1000) / 1000;
const auspiceWidth = (n: number, total: number) => 1 + 9 * Math.sqrt((n + 5) / (total + 5));

describe("độ dày nhánh như Auspice", () => {
  it("theo số tip đang hiện dưới mỗi node, so với cả cây", () => {
    const widths = branchWidths(tree, new Uint8Array(5).fill(1));

    expect(close(widths[0])).toBe(close(auspiceWidth(5, 5))); // gốc: 10 px
    expect(close(widths[1])).toBe(close(auspiceWidth(2, 5))); // A
    expect(close(widths[4])).toBe(close(auspiceWidth(3, 5))); // B
    expect(close(widths[2])).toBe(close(auspiceWidth(1, 5))); // tip
  });

  it("đổi theo bộ lọc; nhánh không dẫn tới tip nào đang hiện dày 0,5 px", () => {
    // Chỉ a2 qua bộ lọc: gốc, A và a2 đều có đúng một tip đang hiện, tức cả cây đang hiện.
    const widths = branchWidths(tree, Uint8Array.from([0, 1, 0, 0, 0]));

    expect([widths[0], widths[1], widths[3]].map(close)).toEqual([10, 10, 10]);
    expect([widths[2], widths[4], widths[5]]).toEqual([0.5, 0.5, 0.5]);
  });

  it("không tip nào đang hiện thì mọi nhánh mỏng", () => {
    expect(Array.from(branchWidths(tree, new Uint8Array(5)))).toEqual(new Array(8).fill(0.5));
  });

  it("nét vẽ mang độ dày của node, làm tròn tới 0,25 px; đoạn nối mang độ dày của node trong", () => {
    const { recorder } = draw(scene(tree, "rect", 100, { paint: namedPaint(tree) }));
    const widthOf = (style: string, tee: boolean) =>
      recorder.lines.find((line) => line.style === style && (line.x0 === line.x1) === tee)?.width;
    const rounded = (n: number) => Math.round(auspiceWidth(n, 5) * 4) / 4;

    expect(widthOf("b1", false)).toBe(rounded(2)); // thân của A
    expect(widthOf("b2", false)).toBe(rounded(1)); // thân của a1
    expect(widthOf("b0", true)).toBe(rounded(5)); // đoạn nối của gốc
    expect(widthOf("b1", true)).toBe(rounded(2)); // đoạn nối của A
  });

  it("nhánh không dẫn tới tip nào đang hiện dày 0,5 px", () => {
    const { recorder } = draw(
      scene(tree, "rect", 100, { paint: namedPaint(tree), tipVisible: Uint8Array.from([0, 1, 0, 0, 0]) }),
    );

    // a1, B, b1, b2, b3 bị lọc ra; gốc, A, a2 thì không.
    const hidden = recorder.lines.filter((line) => ["b2", "b4", "b5", "b6", "b7"].includes(line.style));
    expect(hidden.length).toBeGreaterThan(0);
    expect(new Set(hidden.map((line) => line.width))).toEqual(new Set([0.5]));
  });
});

describe("cỡ tip như Auspice", () => {
  it("mọi tip bán kính 4 px, ở bất kỳ mức phóng nào", () => {
    for (const size of [100, 400, 4000]) {
      const { recorder } = draw(scene(tree, "rect", size));
      const tips = recorder.arcs.filter((arc) => arc.kind === "fill");
      expect(tips).toHaveLength(5);
      expect(new Set(tips.map((arc) => arc.radius))).toEqual(new Set([TIP_RADIUS]));
    }
    expect(TIP_RADIUS).toBe(4);
  });

  it("tip được rê chuột vẽ lại với bán kính 4 + 4 px; tip khớp legend 7 px", () => {
    const { recorder } = draw(scene(tree, "rect", 400, { paint: namedPaint(tree), hoverTip: 3 }));

    const big = recorder.arcs.filter((arc) => arc.radius === TIP_RADIUS_HOVER);
    expect(big.map((arc) => [arc.kind, arc.style])).toEqual([
      ["fill", "f3"],
      ["stroke", "s3"],
    ]);
    expect([TIP_RADIUS_HOVER, TIP_RADIUS_EMPHASIS]).toEqual([8, 7]);
  });

  it("tip trùng ô 2 × 2 pixel chỉ vẽ một lần, nên cây lớn không vẽ quá số ô", () => {
    const big = parseTree(randomTree(20000, 5));
    const { stats } = draw(scene(big, "rect", 300));

    expect(stats.tipsVisible).toBe(20000);
    expect(stats.tipsDrawn).toBeLessThanOrEqual(151 * 151);
    expect(stats.tipsDrawn).toBeGreaterThan(0);
  });
});

describe("rê chuột vào legend", () => {
  it("mọi tip đang hiện mang giá trị đó được vẽ to 7 px, trong màu của chúng", () => {
    const tipCodes = Int32Array.from([0, 1, 1, -1, 1]);
    const { recorder } = draw(
      scene(tree, "rect", 400, {
        tipCodes,
        paint: namedPaint(tree),
        emphasisCode: 1,
        tipVisible: Uint8Array.from([1, 1, 1, 1, 0]),
      }),
    );

    const big = recorder.arcs.filter((arc) => arc.radius === TIP_RADIUS_EMPHASIS);
    // a2, b1 mang mã 1 và đang hiện; b3 mang mã 1 nhưng bị lọc ra. Mỗi tip lõi rồi viền, màu của nó.
    expect(big.map((arc) => arc.style)).toEqual(["f1", "s1", "f2", "s2"]);
  });

  it("rê một địa bàn trên bản đồ: tip đang hiện của nó được vẽ to, và được đếm (Phase 47, M6)", () => {
    const { recorder, stats } = draw(
      scene(tree, "rect", 400, {
        paint: namedPaint(tree),
        emphasisTips: Uint8Array.from([0, 1, 0, 1, 1]),
        tipVisible: Uint8Array.from([1, 1, 1, 1, 0]),
      }),
    );

    const big = recorder.arcs.filter((arc) => arc.radius === TIP_RADIUS_EMPHASIS);
    // Tip 1 và 3 nằm trong mặt nạ và đang hiện; tip 4 nằm trong mặt nạ nhưng bị lọc ra.
    expect(big.map((arc) => arc.style)).toEqual(["f1", "s1", "f3", "s3"]);
    expect(stats.tipsEmphasized).toBe(2);
  });

  it("không có giá trị nào được rê chuột thì không tip nào to", () => {
    const { recorder } = draw(scene(tree, "rect", 400, { tipCodes: Int32Array.from([0, 1, 1, -1, 1]) }));

    expect(recorder.arcs.filter((arc) => arc.radius === TIP_RADIUS_EMPHASIS)).toEqual([]);
  });
});

describe("thanh CI", () => {
  const ci = (lines: Line[]) => lines.filter((line) => line.alpha === 0.5);

  it("đoạn ngang từ cận dưới tới cận trên của ngày, ở hàng của node, độ mờ 0,5, dày như Auspice", () => {
    const { recorder } = draw(scene(tree, "rect", 100, { showConfidence: true }));

    // Trục thời gian 2000–2020 trên 100 px: một năm là 5 px. Tip có cận dưới bằng cận trên nên không có thanh.
    const bars = ci(recorder.lines).map((line) => [
      close(Math.min(line.x0, line.x1)),
      close(Math.max(line.x0, line.x1)),
      close(line.y0),
      line.width,
    ]);
    const confidenceWidth = (n: number) => {
      const width = Math.round(auspiceWidth(n, 5) * 4) / 4;
      return width === 1 ? 0 : width > 6 ? width + 6 : width * 2;
    };
    expect(bars.sort((a, b) => a[2] - b[2])).toEqual([
      [45, 55, 12.5, confidenceWidth(2)], // A: 2009–2011
      [-10, 10, 43.75, confidenceWidth(5)], // gốc: 1998–2002
      [20, 30, 75, confidenceWidth(3)], // B: 2004–2006
    ]);
  });

  it("không vẽ khi tắt, ở bố cục toả tròn, hay ở trục phân kỳ", () => {
    expect(ci(draw(scene(tree, "rect", 100)).recorder.lines)).toEqual([]);
    expect(ci(draw(scene(tree, "radial", 100, { showConfidence: true })).recorder.lines)).toEqual([]);
    const divergence = scene(tree, "rect", 100, { showConfidence: true });
    divergence.positions = { ...divergence.positions, axis: "div" };
    expect(ci(draw(divergence).recorder.lines)).toEqual([]);
  });

  it("node bị lọc ra vẫn có thanh, mảnh theo nhánh 0,5 px (Auspice vẽ thanh cho mọi node)", () => {
    const { recorder } = draw(
      scene(tree, "rect", 100, { showConfidence: true, tipVisible: Uint8Array.from([1, 1, 0, 0, 0]) }),
    );

    const b = ci(recorder.lines).find((line) => close(line.y0) === 75);
    expect(b?.width).toBe(1);
  });
});

describe("nhãn nhánh", () => {
  const labels: [number, string][] = [
    [0, "gốc"],
    [1, "1I"],
    [5, "nhỏ"],
  ];

  it("căn phải, cách đầu cuối của nhánh 5 px về trái và 5 px lên trên; clade 14 px đậm", () => {
    const { recorder } = draw(scene(tree, "rect", 100, { branchLabels: labels }));
    const a = recorder.texts.find((text) => text.text === "1I");

    expect(a).toMatchObject({ x: 45, y: 7.5, align: "right" });
    expect(a!.font).toMatch(/^700 14px /);
  });

  it("chỉ hiện ở nhánh có hơn 3% số tip đang hiện trong khung nhìn; gốc chứa mọi tip nên nhãn của nó luôn hiện", () => {
    // 40 tip, một nhãn trên một tip (1 tip = 2,5% < 3%) và một trên cụm hai tip (5%).
    const big = parseTree(randomTree(40, 2));
    const tip = big.tipNode[0];
    // Cụm hai tip đầu tiên; cha của tip 0 ở cây này là gốc, nên không dùng được.
    const pair = big.descendants.findIndex((count, node) => count === 2 && big.tipOfNode[node] < 0);
    // Lề 20 px như canvas thật, để nhãn của các nhánh gần gốc không rơi ra ngoài mép.
    const padded = { view: { scaleX: 400, scaleY: 400, offsetX: 20, offsetY: 20 }, width: 440, height: 440 };
    const shown = (kind: "clade" | "aa") =>
      draw(
        scene(big, "rect", 400, {
          ...padded,
          branchLabelKind: kind,
          branchLabels: [
            [0, "R"],
            [tip, "T"],
            [pair, "P"],
          ],
        }),
      ).recorder.texts.map((text) => text.text);

    expect(shown("clade").sort()).toEqual(["P", "R"]);
    // Nhãn aa không có ngoại lệ cho gốc; gốc có mọi tip nên vẫn hiện theo quy tắc 3%.
    expect(shown("aa").sort()).toEqual(["P", "R"]);
    const aa = draw(scene(big, "rect", 400, { ...padded, branchLabelKind: "aa", branchLabels: [[pair, "E: K5R"]] }))
      .recorder.texts[0];
    expect(aa.font).toMatch(/^500 10px /);
  });

  it("không tip nào trong khung nhìn: ngưỡng 3% của 0 là 0, nên nhãn của nhánh đang hiện vẫn hiện (như Auspice)", () => {
    // Gốc ở x = 30 trong khung rộng 40 px; mọi tip ở x ≥ 55, ngoài khung.
    const aside = { view: { scaleX: 100, scaleY: 100, offsetX: 30, offsetY: 0 }, width: 40, height: 101 };
    for (const kind of ["clade", "aa"] as const) {
      const { recorder } = draw(
        scene(tree, "rect", 100, { ...aside, branchLabelKind: kind, branchLabels: [[0, "gốc"]] }),
      );
      expect(
        recorder.texts.map((text) => text.text),
        kind,
      ).toEqual(["gốc"]);
    }
  });

  it("ngưỡng 3% tính trên số tip đang hiện trong khung nhìn, không trên cả cây", () => {
    // 400 tip; phóng để khung nhìn cao khoảng 20 hàng, quanh cụm hai tip nằm cao nhất trong cây: cụm đó là 0,5% của
    // cây nhưng khoảng 10% của khung nhìn.
    const big = parseTree(randomTree(400, 2));
    let pair = -1;
    for (let i = 1; i < big.nodeCount; i++) {
      if (big.descendants[i] === 2 && (pair < 0 || big.order[i] < big.order[pair])) pair = i;
    }
    const y = big.order[pair] / (big.tipCount - 1);
    const zoomed = {
      view: { scaleX: 400, scaleY: 4000, offsetX: 20, offsetY: 100 - y * 4000 },
      width: 440,
      height: 200,
    };

    const { recorder, stats } = draw(scene(big, "rect", 400, { ...zoomed, branchLabels: [[pair, "P"]] }));

    expect(stats.tipsDrawn).toBeLessThan(30);
    expect(recorder.texts.map((text) => text.text)).toEqual(["P"]);
  });

  it("mọi tip bị lọc ra thì không còn nhãn nào, kể cả ở gốc", () => {
    const { recorder } = draw(scene(tree, "rect", 100, { branchLabels: labels, tipVisible: new Uint8Array(5) }));

    expect(recorder.texts).toEqual([]);
  });

  it("nhánh bị lọc ra không có nhãn; bố cục toả tròn không vẽ nhãn nhánh", () => {
    const filtered = draw(
      scene(tree, "rect", 100, { branchLabels: labels, tipVisible: Uint8Array.from([0, 0, 1, 1, 1]) }),
    );
    expect(filtered.recorder.texts.map((text) => text.text)).not.toContain("1I");
    expect(draw(scene(tree, "radial", 100, { branchLabels: labels })).recorder.texts).toEqual([]);
  });
});

describe("nhãn nhánh không chồng nhau", () => {
  // Nhãn của A (2 tip) neo ở (45; 7,5); nhãn của tip a2 (1 tip) neo ở (95; 20). Cao 14 px, nên hai hộp giao nhau theo
  // chiều dọc; theo chiều ngang thì giao khi nhãn của a2 dài hơn 50 px.
  const long = "xxxxxxxx";
  const texts = (overrides: Parameters<typeof scene>[3]) =>
    draw(scene(tree, "rect", 100, overrides)).recorder.texts.map((text) => text.text);

  it("hai nhãn giao nhau: chỉ nhãn của nhánh nhiều tip đang hiện hơn, ở thứ tự nào cũng vậy", () => {
    expect(
      texts({
        branchLabels: [
          [3, long],
          [1, "A"],
        ],
      }),
    ).toEqual(["A"]);
    expect(
      texts({
        branchLabels: [
          [1, "A"],
          [3, long],
        ],
      }),
    ).toEqual(["A"]);
  });

  it("hiện mọi nhãn (Phase 48, N1): vẽ cả nhãn đè nhau và nhãn dưới ngưỡng 3%, như showAllBranchLabels của Auspice", () => {
    const big = parseTree(randomTree(40, 2));
    const padded = { view: { scaleX: 400, scaleY: 400, offsetX: 20, offsetY: 20 }, width: 440, height: 440 };
    // Tip 0 chỉ là 2,5% số tip: dưới ngưỡng.
    expect(
      draw(
        scene(big, "rect", 400, { ...padded, branchLabels: [[big.tipNode[0], "T"]], showAllBranchLabels: true }),
      ).recorder.texts.map((text) => text.text),
    ).toEqual(["T"]);
    expect(
      texts({
        branchLabels: [
          [3, long],
          [1, "A"],
        ],
        showAllBranchLabels: true,
      }).sort(),
    ).toEqual(["A", long].sort());
    // Node bị lọc ra vẫn không có nhãn.
    expect(texts({ branchLabels: [[3, long]], showAllBranchLabels: true, tipVisible: new Uint8Array(5) })).toEqual([]);
  });

  it("nhãn không giao nhau vẫn vẽ đủ; phóng to cho hai nhãn rời nhau thì cả hai hiện", () => {
    expect(
      texts({
        branchLabels: [
          [3, "x"],
          [1, "A"],
        ],
      }).sort(),
    ).toEqual(["A", "x"]);
    const taller = { view: { scaleX: 100, scaleY: 400, offsetX: 0, offsetY: 0 }, height: 401 };
    expect(
      texts({
        ...taller,
        branchLabels: [
          [3, long],
          [1, "A"],
        ],
      }).sort(),
    ).toEqual(["A", long]);
    // Nhãn của B (3 tip, neo ở (20; 70)) vẽ trước; nhãn dài của A nằm trên nó, cùng khoảng ngang, không giao.
    expect(
      texts({
        branchLabels: [
          [4, "B"],
          [1, long],
        ],
      }).sort(),
    ).toEqual(["B", long]);
  });

  it("hai nhánh cùng số tip: giữ nhãn của node gần gốc hơn", () => {
    // Cảnh thấp 40 px: tip b1 (node 5) neo ở (55; 15), b2 (node 6) ở (85; 25).
    const low = { view: { scaleX: 100, scaleY: 40, offsetX: 0, offsetY: 0 }, height: 41 };
    expect(
      texts({
        ...low,
        branchLabels: [
          [6, "b2 dài dài"],
          [5, "b1 dài dài"],
        ],
      }),
    ).toEqual(["b1 dài dài"]);
    // Tip a2 (node 3) neo ở (95; 5) nên vẽ trước; nhãn ngắn của b1 nằm hẳn bên trái nó, cùng khoảng dọc.
    expect(
      texts({
        ...low,
        branchLabels: [
          [5, "y"],
          [3, "x"],
        ],
      }),
    ).toEqual(["x", "y"]);
  });

  it("chữ tràn mép trái được dời vào, cách mép 2 px; điểm neo ngoài canvas vẫn không vẽ", () => {
    // Nhãn của B neo ở x = 20, rộng hơn 20 px; gốc neo ở x = -5.
    const label = "B dài dài";
    const { recorder } = draw(
      scene(tree, "rect", 100, {
        branchLabels: [
          [0, "gốc"],
          [4, label],
        ],
      }),
    );

    expect(recorder.texts.map((text) => text.text)).toEqual([label]);
    const [b] = recorder.texts;
    expect(close(b.x - textWidth(label, b.font))).toBe(2);
    expect(b.y).toBe(70);
  });
});

describe("nhãn tip", () => {
  const names = ["a1", "a2", "b1", "b2", null];

  it("khi ít hơn 75 tip đang hiện trong khung nhìn: chữ cách tip 8 px, cỡ theo số tip trong khung nhìn", () => {
    const { recorder } = draw(scene(tree, "rect", 100, { tipLabels: names }));

    // a1 ở (75, 0). Tip không có nhãn (b3) không có chữ.
    expect(recorder.texts.map((text) => text.text).sort()).toEqual(["a1", "a2", "b1", "b2"]);
    expect(recorder.texts.find((text) => text.text === "a1")).toMatchObject({ x: 83, y: 0, align: "left" });
    expect(recorder.texts[0].font).toMatch(/^12px /); // dưới 25 tip
  });

  it("cỡ 10 px dưới 50 tip, 8 px dưới 75, không vẽ từ 75 tip", () => {
    const fontWith = (tipCount: number) => {
      const big = parseTree(randomTree(tipCount, 4));
      const texts = draw(scene(big, "rect", 4000, { tipLabels: big.tipNames })).recorder.texts;
      return texts.length === 0 ? null : texts[0].font.split(" ")[0];
    };

    expect(fontWith(30)).toBe("10px");
    expect(fontWith(60)).toBe("8px");
    expect(fontWith(80)).toBeNull();
  });

  it("nhãn tràn mép phải thì sang bên trái tip, không ra ngoài canvas (P73, #12)", () => {
    const { recorder, stats } = draw(scene(tree, "rect", 100, { tipLabels: names }));

    // a2 (2020) ở mép phải x = 100, canvas rộng 101.
    const a2 = recorder.texts.find((text) => text.text === "a2")!;
    expect(a2.x).toBeCloseTo(100 - 8 - textWidth("a2", a2.font));
    for (const text of recorder.texts) expect(text.x + textWidth(text.text, text.font)).toBeLessThanOrEqual(101);
    expect(stats.tipLabelsDrawn).toBe(4);
  });

  it("nhãn đè lên nhãn đã vẽ thì bỏ (P73, #12)", () => {
    // Cây nén theo chiều dọc: tip cách nhau vài pixel, chữ 12 px.
    const squeezed = { view: { scaleX: 100, scaleY: 12, offsetX: 0, offsetY: 0 } };
    const { recorder, stats } = draw(scene(tree, "rect", 100, { tipLabels: names, ...squeezed }));

    expect(stats.tipLabelsDrawn).toBe(recorder.texts.length);
    expect(recorder.texts.length).toBeLessThan(4);
    const boxes = recorder.texts.map((text) => ({
      left: text.x,
      right: text.x + textWidth(text.text, text.font),
      top: text.y - 6,
      bottom: text.y + 6,
    }));
    boxes.forEach((box, i) =>
      boxes.slice(i + 1).forEach((other) => {
        const apart =
          box.right <= other.left || other.right <= box.left || box.bottom <= other.top || other.bottom <= box.top;
        expect(apart).toBe(true);
      }),
    );
  });

  it("chỉ tip đang hiện và nằm trong khung nhìn", () => {
    const { recorder } = draw(
      scene(tree, "rect", 100, { tipLabels: names, tipVisible: Uint8Array.from([1, 0, 1, 1, 1]) }),
    );

    expect(recorder.texts.map((text) => text.text)).not.toContain("a2");
  });
});
