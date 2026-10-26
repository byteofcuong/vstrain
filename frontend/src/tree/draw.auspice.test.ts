import { describe, expect, it } from "vitest";

import { draw, namedPaint, scene, type Line } from "./draw.testkit";
import { smallTree } from "./fixtures";
import { emphasized } from "./paint";
import { parseTree } from "./parse";

/**
 * Vẽ như Auspice (`specs/SPEC-viewer-hien-thi-auspice.md`, A1, A2, A4–A6). Cây nhỏ của `fixtures.ts` trong cảnh 100 ×
 * 100 pixel: gốc ở (0; 43,75), A ở (50; 12,5) với a1 (75; 0), a2 (100; 25); B ở (25; 75) với b1 (60; 50), b2 (90; 75)
 * và b3 (không có ngày, ở hàng 100).
 */
const tree = parseTree(smallTree());
const close = (value: number) => Math.round(value * 1000) / 1000;
/** Độ dày của Auspice cho n trên N tip đang hiện, làm tròn tới 0,25 px như bộ vẽ. */
const width = (n: number, total: number) => Math.round((1 + 9 * Math.sqrt((n + 5) / (total + 5))) * 4) / 4;
const isTee = (line: Line) => line.x0 === line.x1 && line.y0 !== line.y1;
const isStem = (line: Line) => line.y0 === line.y1;
const shape = (line: Line) => [line.x0, line.y0, line.x1, line.y1].map(close);

describe("lớp vẽ như Auspice: đoạn nối, rồi thân nhánh, rồi tip", () => {
  it("mọi đoạn nối trước mọi thân nhánh; mọi nhánh trước tip", () => {
    const { recorder } = draw(scene(tree, "rect", 100, { paint: namedPaint(tree) }));
    const lines = recorder.lines;
    const firstStem = lines.findIndex(isStem);

    expect(lines.slice(0, firstStem).every(isTee)).toBe(true);
    expect(lines.slice(firstStem).every(isStem)).toBe(true);
    expect(lines.filter(isTee)).toHaveLength(3);
    // b3 không có ngày nên trùng vị trí với B; thân của nó chỉ còn phần lùi ½(w(B) − w(b3)), như Auspice.
    expect(lines.filter(isStem)).toHaveLength(7);
    expect(recorder.order.lastIndexOf("line")).toBeLessThan(recorder.order.indexOf("fill"));
  });

  it("thân nhánh bắt đầu ở mép trái của đoạn nối của cha, đầu tròn; đoạn nối đầu bằng, phủ mọi con", () => {
    const { recorder } = draw(scene(tree, "rect", 100, { paint: namedPaint(tree) }));
    const find = (style: string, test: (line: Line) => boolean) =>
      recorder.lines.find((l) => l.style === style && test(l));

    // Thân của A: gốc dày w(5), A dày w(2); bắt đầu lùi ½(w(5) − w(2)) sang trái của x gốc.
    const stemA = find("b1", isStem)!;
    expect(shape(stemA)).toEqual([close(-0.5 * (width(5, 5) - width(2, 5))), 12.5, 50, 12.5]);
    expect([stemA.width, stemA.cap]).toEqual([width(2, 5), "round"]);
    const stemA1 = find("b2", isStem)!;
    expect(shape(stemA1)).toEqual([close(50 - 0.5 * (width(2, 5) - width(1, 5))), 0, 75, 0]);

    // Đoạn nối mang màu và độ dày của node trong, phủ từ con trên cùng tới con dưới cùng (b3 ở hàng 100).
    const teeRoot = find("b0", isTee)!;
    expect(shape(teeRoot)).toEqual([0, 12.5, 0, 75]);
    expect([teeRoot.width, teeRoot.cap]).toEqual([width(5, 5), "butt"]);
    expect(shape(find("b1", isTee)!)).toEqual([50, 0, 50, 25]);
    expect(shape(find("b4", isTee)!)).toEqual([25, 50, 25, 100]);
  });

  it("tip: lõi rồi viền 1 px, màu của tip, bán kính 4", () => {
    const { recorder } = draw(scene(tree, "rect", 400, { paint: namedPaint(tree) }));
    const fills = recorder.arcs.filter((arc) => arc.kind === "fill");
    const strokes = recorder.arcs.filter((arc) => arc.kind === "stroke");

    expect(fills.map((arc) => arc.style).sort()).toEqual(["f0", "f1", "f2", "f3", "f4"]);
    expect(strokes.map((arc) => arc.style).sort()).toEqual(["s0", "s1", "s2", "s3", "s4"]);
    expect(new Set(strokes.map((arc) => [arc.radius, arc.width].join()))).toEqual(new Set(["4,1"]));
    expect(new Set(fills.map((arc) => arc.radius))).toEqual(new Set([4]));
  });
});

describe("lưới của trục như `defaultParams` của Auspice", () => {
  it("đường lưới chính dày 2 px (`majorGridWidth`), màu lưới", () => {
    const guides = { kind: "lines" as const, positions: [20, 60], labels: ["2010", "2015"] };
    const { recorder } = draw(scene(tree, "rect", 100, { guides }));
    const grid = recorder.lines.filter((line) => line.style === "guide");

    expect(grid.map((line) => [line.x0, line.x1])).toEqual([
      [20, 20],
      [60, 60],
    ]);
    expect(new Set(grid.map((line) => line.width))).toEqual(new Set([2]));
  });
});

describe("node bị lọc ra", () => {
  // Chỉ a2 (tip 1) qua bộ lọc.
  const filtered = scene(tree, "rect", 100, { paint: namedPaint(tree), tipVisible: Uint8Array.from([0, 1, 0, 0, 0]) });

  it("dày 0,5 px và giữ màu của nó; đoạn nối của gốc vẫn phủ mọi con", () => {
    const { recorder } = draw(filtered);
    const stem = (style: string) => recorder.lines.find((line) => line.style === style && isStem(line))!;

    expect([stem("b2").width, stem("b4").width, stem("b5").width]).toEqual([0.5, 0.5, 0.5]);
    expect(shape(stem("b4"))).toEqual([close(-0.5 * (width(1, 1) - 0.5)), 75, 25, 75]);
    expect(stem("b1").width).toBe(width(1, 1));
    const teeRoot = recorder.lines.find((line) => line.style === "b0" && isTee(line))!;
    expect(shape(teeRoot)).toEqual([0, 12.5, 0, 75]);
  });

  it("tip bị lọc ra không được vẽ", () => {
    const { recorder } = draw(filtered);
    expect(recorder.arcs.map((arc) => arc.style).sort()).toEqual(["f1", "s1"]);
  });
});

describe("rê chuột", () => {
  const blue = "rgb(143, 170, 189)";
  const paint = { ...namedPaint(tree), branch: new Array<string>(tree.nodeCount).fill(blue) };

  it("vào nhánh: đoạn nối và thân của node đó vẽ lại bằng màu nhấn, sau các nhánh, trước tip", () => {
    const { recorder } = draw(scene(tree, "rect", 100, { paint, hoverBranch: 1, showConfidence: true }));
    const strong = emphasized(blue);
    const lines = recorder.lines;
    const again = lines.filter((line) => line.style === strong);

    expect(again.map(shape)).toEqual([
      [50, 0, 50, 25], // đoạn nối của A
      [close(-0.5 * (width(5, 5) - width(2, 5))), 12.5, 50, 12.5], // thân của A
    ]);
    expect(again.map((line) => line.cap)).toEqual(["butt", "round"]);
    // 3 đoạn nối và 7 thân, rồi hai nét nhấn, rồi tip; thanh CI (mờ một nửa) vẽ sau tip.
    expect([lines.indexOf(again[0]), lines.indexOf(again[1])]).toEqual([10, 11]);
    const linesBeforeTips = recorder.order.slice(0, recorder.order.indexOf("fill")).filter((kind) => kind === "line");
    expect(linesBeforeTips).toHaveLength(12);
    expect(lines.slice(12).every((line) => line.alpha === 0.5)).toBe(true);
  });

  it("vào nhánh khi thanh CI tắt: hiện thanh CI của riêng node đó, mờ một nửa", () => {
    const off = draw(scene(tree, "rect", 100, { paint, hoverBranch: 1 })).recorder;
    // A: ngày 2010, CI 2009–2011; trục 2000–2020 trên 100 pixel.
    const bars = off.lines.filter((line) => line.alpha === 0.5);
    expect(bars.map(shape)).toEqual([[45, 12.5, 55, 12.5]]);
    expect(bars[0].style).toBe(blue);
    // Không rê chuột thì không có thanh nào.
    expect(draw(scene(tree, "rect", 100, { paint })).recorder.lines.filter((line) => line.alpha === 0.5)).toEqual([]);
  });

  it("vào tip: vẽ lại tip đó bán kính 8, cùng màu, không có vòng viền", () => {
    const { recorder } = draw(scene(tree, "rect", 400, { paint, hoverTip: 1 }));
    const big = recorder.arcs.filter((arc) => arc.radius === 8);

    expect(big.map((arc) => [arc.kind, arc.style])).toEqual([
      ["fill", "f1"],
      ["stroke", "s1"],
    ]);
    expect(recorder.arcs.filter((arc) => arc.style === "highlight")).toEqual([]);
  });
});

describe("thanh CI khi bật", () => {
  it("vẽ sau tip, cho mọi node có CI, kể cả node bị lọc ra", () => {
    const { recorder } = draw(
      scene(tree, "rect", 100, {
        paint: namedPaint(tree),
        showConfidence: true,
        tipVisible: Uint8Array.from([0, 1, 0, 0, 0]),
      }),
    );
    const bars = recorder.lines.filter((line) => line.alpha === 0.5);
    // Gốc (1998–2002), A (2009–2011), B (2004–2006); tip có ngày chắc chắn thì không có thanh.
    expect(bars.map((line) => line.style).sort()).toEqual(["b0", "b1", "b4"]);
    const firstBar = recorder.lines.indexOf(bars[0]);
    const lineIndexInOrder = recorder.order.map((kind, at) => [kind, at] as const).filter(([kind]) => kind === "line");
    expect(lineIndexInOrder[firstBar][1]).toBeGreaterThan(recorder.order.lastIndexOf("fill"));
  });
});
