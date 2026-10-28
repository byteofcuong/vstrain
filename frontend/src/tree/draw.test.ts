import { describe, expect, it } from "vitest";

import { arrangeRows, explodeTree } from "./arrange";
import { branchWidths, claimBits, createScratch, drawTree } from "./draw";
import { draw, namedPaint, Recorder, scene, type Line } from "./draw.testkit";
import { randomTree, smallTree } from "./fixtures";
import { computePositions } from "./layout";
import { parseTree } from "./parse";

const close = (value: number) => Math.round(value * 1000) / 1000;
const horizontal = (lines: Line[]) => lines.filter((line) => line.y0 === line.y1);
const vertical = (lines: Line[]) => lines.filter((line) => line.x0 === line.x1 && line.y0 !== line.y1);
const span = (line: Line) => [Math.min(line.x0, line.x1), Math.max(line.x0, line.x1), line.y0].map(close);
const rise = (line: Line) => [line.x0, Math.min(line.y0, line.y1), Math.max(line.y0, line.y1)].map(close);
/** Xếp các bộ số theo thứ tự từ điển: thứ tự vẽ (nét dày trước) không phải điều các test này kiểm. */
const sorted = (rows: number[][]) => [...rows].sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);

/** Các pixel mà một tập đoạn đi qua, dạng "hàng:vị trí"; mỗi đoạn là [from, to, hàng], tính cả hai đầu. */
function pixels(segments: [number, number, number][]): Set<string> {
  const covered = new Set<string>();
  for (const [from, to, line] of segments) {
    for (let at = Math.floor(from); at <= Math.floor(to); at++) covered.add(`${Math.floor(line)}:${at}`);
  }
  return covered;
}

describe("drawTree, rectangular layout", () => {
  const tree = parseTree(smallTree());
  /** Độ dày như bộ vẽ (làm tròn tới 0,25 px) khi mọi tip đang hiện; n là số tip dưới node. */
  const w = (n: number) => Math.round((1 + 9 * Math.sqrt((n + 5) / 10)) * 4) / 4;

  it("draws one stem per node and one connector per inner node", () => {
    const { recorder, stats } = draw(scene(tree, "rect", 100));

    // Thân nhánh: từ vị trí của cha, lùi nửa phần chênh độ dày, tới vị trí của node, ở hàng của node. b3 không có
    // ngày nên nằm ở vị trí của B: thân của nó chỉ còn phần lùi.
    expect(sorted(horizontal(recorder.lines).map(span))).toEqual(
      sorted([
        [close(-0.5 * (w(5) - w(2))), 50, 12.5], // A
        [close(50 - 0.5 * (w(2) - w(1))), 75, 0], // a1
        [close(50 - 0.5 * (w(2) - w(1))), 100, 25], // a2
        [close(-0.5 * (w(5) - w(3))), 25, 75], // B
        [close(25 - 0.5 * (w(3) - w(1))), 60, 50], // b1
        [close(25 - 0.5 * (w(3) - w(1))), 90, 75], // b2
        [close(25 - 0.5 * (w(3) - w(1))), 25, 100], // b3
      ]),
    );
    // Đoạn nối: ở vị trí của node trong, phủ từ con trên cùng tới con dưới cùng.
    expect(sorted(vertical(recorder.lines).map(rise))).toEqual(
      sorted([
        [0, 12.5, 75], // gốc: từ A tới B
        [50, 0, 25], // A: từ a1 tới a2
        [25, 50, 100], // B: từ b1 tới b3
      ]),
    );
    expect(stats.branchesDrawn).toBe(10);
    expect(new Set(recorder.lines.map((line) => line.style))).toEqual(new Set(["#AAA"]));
  });

  it("gives a stem the colour of its node and a connector the colour of the inner node", () => {
    const { recorder } = draw(scene(tree, "rect", 100, { paint: namedPaint(tree) }));
    const styleOf = (key: number[]) =>
      recorder.lines.find(
        (line) =>
          JSON.stringify(line.y0 === line.y1 ? [close(line.x1), close(line.y0)] : rise(line)) === JSON.stringify(key),
      )?.style;

    expect(styleOf([50, 12.5])).toBe("b1"); // thân của A
    expect(styleOf([25, 75])).toBe("b4"); // thân của B
    expect(styleOf([90, 75])).toBe("b6"); // thân của b2
    expect(styleOf([0, 12.5, 75])).toBe("b0"); // đoạn nối của gốc
    expect(styleOf([50, 0, 25])).toBe("b1"); // đoạn nối của A
    expect(styleOf([25, 50, 100])).toBe("b4"); // đoạn nối của B
    expect(recorder.lines).toHaveLength(10);
  });

  it("draws each tip once, filled and outlined in its own colours", () => {
    const { recorder, stats } = draw(scene(tree, "rect", 400, { paint: namedPaint(tree) }));

    // Tip cách nhau 100 pixel nên được vẽ thành hình tròn.
    const fills = recorder.arcs.filter((arc) => arc.kind === "fill");
    expect(fills.map((arc) => arc.style).sort()).toEqual(["f0", "f1", "f2", "f3", "f4"]);
    expect([stats.tipsVisible, stats.tipsDrawn]).toEqual([5, 5]);
  });

  it("skips what lies outside the canvas", () => {
    const zoomed = scene(tree, "rect", 100);
    // Phóng 3 lần vào góc trên bên trái của cây; khung nhìn vẫn là 101 × 101 pixel.
    zoomed.view = { scaleX: 300, scaleY: 300, offsetX: 0, offsetY: 0 };

    const { recorder, stats } = draw(zoomed);

    // Chỉ còn hai đoạn chạm vào khung nhìn: thân của A (bắt đầu trong khung) và đoạn nối của gốc.
    expect(horizontal(recorder.lines).map(span)).toEqual([[close(-0.5 * (w(5) - w(2))), 150, 37.5]]);
    expect(vertical(recorder.lines).map(rise)).toEqual([[0, 37.5, 225]]);
    expect(stats.tipsDrawn).toBe(0); // tip gần nhất (a1) ở x = 225, ngoài khung
    expect(stats.tipsVisible).toBe(5);
  });
});

describe("claimBits", () => {
  it("reports whether a range covers a pixel that was not covered before", () => {
    const bits = new Uint32Array(4);

    expect(claimBits(bits, 0, 3, 40)).toBe(true);
    expect(claimBits(bits, 0, 3, 40)).toBe(false);
    expect(claimBits(bits, 0, 10, 35)).toBe(false); // nằm trọn trong đoạn đã có
    expect(claimBits(bits, 0, 41, 41)).toBe(true); // thêm đúng một pixel
    expect(claimBits(bits, 0, 0, 41)).toBe(true); // pixel 0, 1, 2 còn trống
    expect(claimBits(bits, 0, 0, 41)).toBe(false);
  });

  it("handles ranges that end exactly at a word boundary", () => {
    for (const [first, last] of [
      [0, 31],
      [31, 32],
      [32, 63],
      [63, 64],
      [0, 0],
      [95, 95],
      [0, 95],
    ]) {
      const bits = new Uint32Array(3);
      expect(claimBits(bits, 0, first, last), `${first}..${last}`).toBe(true);
      // Đúng các bit trong đoạn được bật, không thừa không thiếu.
      for (let at = 0; at < 96; at++) {
        expect((bits[at >> 5] >>> (at & 31)) & 1, `bit ${at} of ${first}..${last}`).toBe(
          at >= first && at <= last ? 1 : 0,
        );
      }
      expect(claimBits(bits, 0, first, last)).toBe(false);
    }
  });

  it("only touches the row it is given", () => {
    const bits = new Uint32Array(6);

    claimBits(bits, 2, 0, 63);

    expect(Array.from(bits)).toEqual([0, 0, 0xffffffff, 0xffffffff, 0, 0]);
  });

  it("agrees with a plain array of flags on random ranges", () => {
    const bits = new Uint32Array(8);
    const flags = new Array<boolean>(256).fill(false);
    let state = 12345;
    const random = () => (state = (Math.imul(state, 1103515245) + 12345) >>> 0) / 4294967296;
    for (let n = 0; n < 500; n++) {
      const first = Math.floor(random() * 256);
      const last = Math.min(255, first + Math.floor(random() * 40));
      let fresh = false;
      for (let at = first; at <= last; at++) {
        if (!flags[at]) fresh = true;
        flags[at] = true;
      }
      expect(claimBits(bits, 0, first, last), `range ${first}..${last} at step ${n}`).toBe(fresh);
    }
  });
});

describe("drawTree, level of detail on a tree much larger than the canvas", () => {
  const tree = parseTree(randomTree(3000, 21));
  const size = 150;
  const drawn = draw(scene(tree, "rect", size));
  const positions = computePositions(tree, "rect", "time");
  const allVisible = new Uint8Array(tree.tipCount).fill(1);

  type Chooser = (node: number) => boolean;
  const everything: Chooser = () => true;
  /** Độ dày như bộ vẽ cho một bộ lọc (làm tròn tới 0,25 px). */
  const widthsFor = (tipVisible: Uint8Array) => branchWidths(tree, tipVisible).map((w) => Math.round(w * 4) / 4);

  /**
   * Thân nhánh của các node mà `painted` nhận, tính thẳng từ vị trí: từ cha, lùi nửa phần chênh độ dày, tới node; bỏ
   * đoạn ngắn hơn một phần tư pixel.
   */
  const stemsOf = (painted: Chooser = everything, widths = widthsFor(allVisible)): [number, number, number][] => {
    const all: [number, number, number][] = [];
    for (let i = 1; i < tree.nodeCount; i++) {
      if (!painted(i)) continue;
      const up = tree.parent[i];
      const x0 = positions.x[up] * size - 0.5 * (widths[up] - widths[i]);
      const x1 = positions.x[i] * size;
      if (Math.abs(x1 - x0) >= 0.25) all.push([Math.min(x0, x1), Math.max(x0, x1), positions.y[i] * size]);
    }
    return all;
  };
  /** Đoạn nối của từng node trong mà `painted` nhận, phủ mọi con của nó. */
  const connectorsOf = (painted: Chooser = everything): [number, number, number][] => {
    const low = new Float64Array(tree.nodeCount).fill(Infinity);
    const high = new Float64Array(tree.nodeCount).fill(-Infinity);
    for (let i = 1; i < tree.nodeCount; i++) {
      const up = tree.parent[i];
      low[up] = Math.min(low[up], positions.y[i]);
      high[up] = Math.max(high[up], positions.y[i]);
    }
    const all: [number, number, number][] = [];
    for (let p = 0; p < tree.nodeCount; p++) {
      if (!(low[p] <= high[p]) || !painted(p)) continue;
      if ((high[p] - low[p]) * size >= 0.25) all.push([low[p] * size, high[p] * size, positions.x[p] * size]);
    }
    return all;
  };
  const keptStems = (lines: Line[]) =>
    horizontal(lines).map((line): [number, number, number] => [
      Math.min(line.x0, line.x1),
      Math.max(line.x0, line.x1),
      line.y0,
    ]);
  const keptConnectors = (lines: Line[]) =>
    vertical(lines).map((line): [number, number, number] => [
      Math.min(line.y0, line.y1),
      Math.max(line.y0, line.y1),
      line.x0,
    ]);

  it("draws far fewer segments than the tree has branches", () => {
    // 5.998 thân nhánh và 2.999 đoạn nối, trên một canvas 151 × 151 pixel.
    expect(drawn.stats.branchesDrawn).toBeLessThan(tree.nodeCount / 2);
    expect(drawn.stats.branchesDrawn).toBe(drawn.recorder.lines.length);
  });

  it("still covers every pixel that the stems of the whole tree cover", () => {
    const all = stemsOf();
    const kept = keptStems(drawn.recorder.lines);

    expect(kept.length).toBeLessThan(all.length / 2);
    expect(pixels(kept)).toEqual(pixels(all));
  });

  it("still covers every pixel that the connectors of the whole tree cover", () => {
    expect(pixels(keptConnectors(drawn.recorder.lines))).toEqual(pixels(connectorsOf()));
  });

  it("draws the path to the only visible tip thick and every other branch thin, in the same colour", () => {
    // Chỉ một tip qua bộ lọc: đường từ gốc tới tip đó dày 10 px; nhánh còn lại dày 0,5 px. Nét mảnh nằm trên pixel
    // mà nét dày cùng màu đã phủ thì không cần vẽ, nhưng cả hai cộng lại phải phủ đủ cây.
    const tipVisible = new Uint8Array(tree.tipCount);
    tipVisible[1234] = 1;
    const filtered = scene(tree, "rect", size, { tipVisible });
    const widths = widthsFor(tipVisible);
    const { recorder } = draw(filtered);
    const thick = recorder.lines.filter((line) => line.width === 10);
    const visible: Chooser = (node) => filtered.nodeVisible[node] === 1;

    expect(new Set(recorder.lines.map((line) => line.width))).toEqual(new Set([10, 0.5]));
    expect(pixels(keptStems(thick))).toEqual(pixels(stemsOf(visible, widths)));
    expect(pixels(keptConnectors(thick))).toEqual(pixels(connectorsOf(visible)));
    expect(pixels(keptStems(recorder.lines))).toEqual(pixels(stemsOf(everything, widths)));
    expect(stemsOf(visible, widths).length).toBeGreaterThan(5);
  });

  it("draws the branches of every colour completely, each in its own colour", () => {
    // Màu gán theo từng cụm 40 node liền nhau trong cây (gần giống các clade). Một nửa số tip bị lọc đi, để có cả
    // nét dày và nét mảnh trong mỗi màu.
    const colors = ["red", "green", "blue", "gold", "grey"];
    const colorOf = (node: number) => colors[Math.floor(node / 40) % 5];
    const paint = { ...namedPaint(tree), branch: Array.from({ length: tree.nodeCount }, (_, node) => colorOf(node)) };
    const tipVisible = Uint8Array.from({ length: tree.tipCount }, (_, tip) => (tip % 600 < 300 ? 1 : 0));
    const widths = widthsFor(tipVisible);
    const { recorder, stats } = draw(scene(tree, "rect", size, { paint, tipVisible }));

    for (const color of colors) {
      const painted: Chooser = (node) => colorOf(node) === color;
      const lines = recorder.lines.filter((line) => line.style === color);
      expect(stemsOf(painted, widths).length, color).toBeGreaterThan(200);
      expect(pixels(keptStems(lines)), `${color} stems`).toEqual(pixels(stemsOf(painted, widths)));
      expect(pixels(keptConnectors(lines)), `${color} connectors`).toEqual(pixels(connectorsOf(painted)));
    }
    expect(stats.branchesDrawn).toBe(recorder.lines.length);
  });

  it("draws one circle per 2 by 2 pixel cell that holds a tip, at the first tip of the cell, in its colour", () => {
    // Màu xen kẽ theo từng cụm 7 tip liền nhau trong cây, để các ô kề nhau có lúc cùng màu, có lúc khác màu.
    const fillOf = (tip: number) => ["red", "green", "blue"][Math.floor(tip / 7) % 3];
    const paint = {
      ...namedPaint(tree),
      tipFill: Array.from({ length: tree.tipCount }, (_, tip) => fillOf(tip)),
      tipStroke: Array.from({ length: tree.tipCount }, (_, tip) => `dark-${fillOf(tip)}`),
    };
    const coloured = draw(scene(tree, "rect", size, { paint }));
    const expected = new Map<string, string>();
    for (let tip = 0; tip < tree.tipCount; tip++) {
      const node = tree.tipNode[tip];
      const cell = `${Math.floor((positions.y[node] * size) / 2)}:${Math.floor((positions.x[node] * size) / 2)}`;
      if (!expected.has(cell)) expected.set(cell, fillOf(tip));
    }

    const actual = new Map<string, string>();
    const tips = coloured.recorder.arcs.filter((arc) => arc.kind === "fill");
    for (const arc of tips) {
      expect(arc.radius).toBe(4);
      const cell = `${Math.floor(arc.y / 2)}:${Math.floor(arc.x / 2)}`;
      expect(actual.has(cell), `cell ${cell} is drawn once`).toBe(false);
      actual.set(cell, arc.style);
    }

    expect(actual).toEqual(expected);
    expect(coloured.stats.tipsDrawn).toBe(expected.size);
    expect(coloured.stats.tipsVisible).toBe(3000);
    // Nhiều tip chung một ô, nên số hình tròn ít hơn số tip.
    expect(tips.length).toBeLessThan(3000);
    // Viền của mỗi tip mang màu viền của nó.
    const outlines = coloured.recorder.arcs.filter((arc) => arc.kind === "stroke");
    expect(outlines.map((arc) => arc.style.replace("dark-", "")).sort()).toEqual(tips.map((arc) => arc.style).sort());
  });
});

describe("drawTree, radial layout", () => {
  const tree = parseTree(smallTree());

  it("draws a radial stem per node and one arc per inner node, spanning its children", () => {
    const { recorder, stats } = draw(scene(tree, "radial", 100));
    const turn = (2 * Math.PI) / 5;

    // Gốc ở tâm nên không có cung. A ở bán kính 25, từ a1 (góc 0) tới a2; B ở bán kính 12,5, từ b1 tới b3.
    // Viền của tip là vòng tròn trọn vẹn; cung nhánh thì không.
    const arcs = recorder.arcs.filter((arc) => arc.kind === "stroke" && arc.to - arc.from < 2 * Math.PI - 1e-9);
    expect(sorted(arcs.map((arc) => [arc.radius, arc.from, arc.to].map(close)))).toEqual(
      sorted([
        [25, 0, close(turn)],
        [12.5, close(2 * turn), close(4 * turn)],
      ]),
    );
    // Thân của a2: từ vòng tròn của A (bán kính 25, lùi nửa phần chênh độ dày) ra tới bán kính 50, cùng một góc.
    const w = (n: number) => Math.round((1 + 9 * Math.sqrt((n + 5) / 10)) * 4) / 4;
    const a2 = recorder.lines.find((line) => close(Math.hypot(line.x1 - 50, line.y1 - 50)) === 50);
    expect(a2).toBeDefined();
    expect(close(Math.hypot(a2!.x0 - 50, a2!.y0 - 50))).toBe(close(25 - 0.5 * (w(2) - w(1))));
    expect(close(Math.atan2(a2!.y0 - 50, a2!.x0 - 50))).toBe(close(Math.atan2(a2!.y1 - 50, a2!.x1 - 50)));
    // 7 thân (b3 trùng vị trí với B: thân của nó chỉ còn phần lùi) và 2 cung.
    expect(recorder.lines).toHaveLength(7);
    expect(stats.branchesDrawn).toBe(9);
  });
});

describe("drawTree, with the buffers of an earlier frame", () => {
  const tree = parseTree(randomTree(3000, 21));

  it("draws the same frame again, whatever was drawn in between", () => {
    for (const [layout, other] of [
      ["rect", "radial"],
      ["radial", "rect"],
    ] as const) {
      const scratch = createScratch();
      const first = new Recorder();
      drawTree(first, scene(tree, layout, 150), scratch);
      // Một khung hình ở bố cục khác và kích thước khác chen vào giữa, dùng chung bộ đệm.
      drawTree(new Recorder(), scene(tree, other, 90), scratch);
      const second = new Recorder();
      drawTree(second, scene(tree, layout, 150), scratch);

      expect(first.lines.length, layout).toBeGreaterThan(1000);
      expect(second.lines, layout).toEqual(first.lines);
      expect(second.arcs, layout).toEqual(first.arcs);
      expect(second.rects, layout).toEqual(first.rects);
    }
  });
});

describe("drawTree, exploded tree (Phase 49, X2)", () => {
  // Như `arrange.test.ts`: a2, B và b2 bị cắt khỏi cha. Hàng: a2 0, b1 1, B 1,5, b3 2, a1 = A = gốc 3, b2 4.
  const tree = parseTree(smallTree());
  const explosion = explodeTree(tree, Int32Array.from([0, 0, 0, 1, 1, 1, 0, 1]), [1, 0])!;
  const positions = computePositions(tree, "rect", "time", null, null, {
    order: arrangeRows(tree, explosion, null),
    owner: explosion.owner,
  });

  it("draws no connector from a subtree root to its old parent, and keeps its stem from the parent's position", () => {
    const { recorder } = draw(scene(tree, "rect", 100, { positions }));

    // Chỉ B còn hai con trong cùng cây con; gốc và A chỉ còn một con, nên không có đoạn nối.
    expect(sorted(vertical(recorder.lines).map(rise))).toEqual([[25, 25, 50]]);
    const stems = horizontal(recorder.lines).map((line) => [close(Math.max(line.x0, line.x1)), close(line.y0)]);
    // Thân của a2 vẫn đi từ vị trí của A (x = 50) tới x = 100, ở hàng của nó (y = 0).
    expect(stems).toContainEqual([100, 0]);
    const a2 = horizontal(recorder.lines).find((line) => line.y0 === 0)!;
    expect(Math.round(Math.min(a2.x0, a2.x1))).toBe(50);
  });

  it("counts the tips below a node in its own subtree, out of every visible tip", () => {
    const visible = new Uint8Array(5).fill(1);
    const widths = branchWidths(tree, visible, undefined, undefined, explosion.owner);
    const w = (n: number) => 1 + 9 * Math.sqrt((n + 5) / (5 + 5));

    expect(Array.from(widths)).toEqual(Array.from([1, 1, 1, 1, 2, 1, 1, 1], (n) => Math.fround(w(n))));
  });
});
