import { describe, expect, it } from "vitest";

import type { Coloring } from "./colors";
import type { Column } from "./columns";
import { smallTree } from "./fixtures";
import { branchColor, brighter, emphasized, paintTree, tipColor } from "./paint";
import { parseTree } from "./parse";

/**
 * Số đối chiếu sinh bằng d3-color 1.4.1, d3-interpolate 1.4.0, d3-scale (bản Auspice dùng) qua
 * `do-dac/scripts/p32-hien-thi/mau_d3.cjs`: màu nhánh (pha 60% với #BBB), lõi tip (`brighter(0.65)`), màu nhấn của
 * nhánh khi rê chuột (`getEmphasizedColor` của màu nhánh), và màu theo entropy (`branchOpacityFunction`,
 * `tipOpacityFunction`).
 */
const D3: [
  string,
  {
    branch: string;
    brighter: string;
    emphasized: string;
    branchEntropy: Record<string, string>;
    tipEntropy: Record<string, string>;
  },
][] = [
  [
    "#4c90c0",
    {
      branch: "rgb(143, 170, 189)",
      brighter: "rgb(96, 182, 242)",
      emphasized: "rgb(84, 148, 193)",
      branchEntropy: {
        "0": "rgb(120, 161, 190)",
        "1": "rgb(164, 178, 188)",
        "0.3": "rgb(142, 169, 189)",
        "2.5": "rgb(187, 187, 187)",
      },
      tipEntropy: {
        "0": "rgb(76, 144, 192)",
        "1": "rgb(142, 170, 189)",
        "0.3": "rgb(108, 156, 191)",
        "2.5": "rgb(176, 183, 188)",
      },
    },
  ],
  [
    "#cbb742",
    {
      branch: "rgb(193, 185, 139)",
      brighter: "rgb(255, 231, 83)",
      emphasized: "rgb(202, 183, 75)",
      branchEntropy: {
        "0": "rgb(197, 185, 114)",
        "1": "rgb(190, 186, 162)",
        "0.3": "rgb(194, 185, 138)",
        "2.5": "rgb(187, 187, 187)",
      },
      tipEntropy: {
        "0": "rgb(203, 183, 66)",
        "1": "rgb(193, 185, 138)",
        "0.3": "rgb(198, 184, 101)",
        "2.5": "rgb(189, 187, 175)",
      },
    },
  ],
  [
    "#e67030",
    {
      branch: "rgb(204, 157, 131)",
      brighter: "rgb(255, 141, 61)",
      emphasized: "rgb(226, 115, 53)",
      branchEntropy: {
        "0": "rgb(213, 142, 104)",
        "1": "rgb(196, 172, 159)",
        "0.3": "rgb(205, 156, 130)",
        "2.5": "rgb(187, 187, 187)",
      },
      tipEntropy: {
        "0": "rgb(230, 112, 48)",
        "1": "rgb(204, 157, 131)",
        "0.3": "rgb(218, 134, 88)",
        "2.5": "rgb(191, 180, 173)",
      },
    },
  ],
  [
    "#adb1b3",
    {
      branch: "rgb(181, 183, 184)",
      brighter: "rgb(218, 223, 226)",
      emphasized: "rgb(148, 153, 156)",
      branchEntropy: {
        "0": "rgb(179, 181, 182)",
        "1": "rgb(184, 185, 185)",
        "0.3": "rgb(181, 183, 184)",
        "2.5": "rgb(187, 187, 187)",
      },
      tipEntropy: {
        "0": "rgb(173, 177, 179)",
        "1": "rgb(181, 183, 184)",
        "0.3": "rgb(177, 180, 181)",
        "2.5": "rgb(186, 186, 186)",
      },
    },
  ],
  [
    "#511ea8",
    {
      branch: "rgb(145, 124, 179)",
      brighter: "rgb(102, 38, 212)",
      emphasized: "rgb(112, 66, 187)",
      branchEntropy: {
        "0": "rgb(123, 93, 176)",
        "1": "rgb(165, 155, 183)",
        "0.3": "rgb(144, 123, 179)",
        "2.5": "rgb(187, 187, 187)",
      },
      tipEntropy: {
        "0": "rgb(81, 30, 168)",
        "1": "rgb(144, 123, 179)",
        "0.3": "rgb(112, 75, 173)",
        "2.5": "rgb(176, 171, 185)",
      },
    },
  ],
  [
    "#dc2f24",
    {
      branch: "rgb(200, 131, 127)",
      brighter: "rgb(255, 59, 45)",
      emphasized: "rgb(222, 60, 51)",
      branchEntropy: {
        "0": "rgb(207, 103, 96)",
        "1": "rgb(194, 158, 156)",
        "0.3": "rgb(200, 130, 125)",
        "2.5": "rgb(187, 187, 187)",
      },
      tipEntropy: {
        "0": "rgb(220, 47, 36)",
        "1": "rgb(200, 130, 126)",
        "0.3": "rgb(210, 87, 80)",
        "2.5": "rgb(190, 173, 172)",
      },
    },
  ],
  [
    "#AAA",
    {
      branch: "rgb(180, 180, 180)",
      brighter: "rgb(214, 214, 214)",
      emphasized: "rgb(150, 150, 150)",
      branchEntropy: {
        "0": "rgb(177, 177, 177)",
        "1": "rgb(184, 184, 184)",
        "0.3": "rgb(180, 180, 180)",
        "2.5": "rgb(187, 187, 187)",
      },
      tipEntropy: {
        "0": "rgb(170, 170, 170)",
        "1": "rgb(180, 180, 180)",
        "0.3": "rgb(175, 175, 175)",
        "2.5": "rgb(185, 185, 185)",
      },
    },
  ],
];

describe("màu như Auspice (khớp d3)", () => {
  it.each(D3)("%s: nhánh, lõi tip, màu nhấn", (color, expected) => {
    expect(branchColor(color, NaN)).toBe(expected.branch);
    expect(brighter(color)).toBe(expected.brighter);
    expect(emphasized(branchColor(color, NaN))).toBe(expected.emphasized);
  });

  it.each(D3)("%s: theo entropy của trait", (color, expected) => {
    for (const entropy of ["0.3", "1", "2.5"]) {
      expect(branchColor(color, Number(entropy)), entropy).toBe(expected.branchEntropy[entropy]);
      expect(tipColor(color, Number(entropy)), entropy).toBe(expected.tipEntropy[entropy]);
    }
  });

  it("entropy 0 hay thiếu thì dùng màu mặc định, như `if (!entropy)` của Auspice", () => {
    const [color, expected] = D3[0];
    for (const entropy of [0, -0, NaN]) {
      expect(branchColor(color, entropy)).toBe(expected.branch);
      expect(tipColor(color, entropy)).toBe("rgb(76, 144, 192)");
    }
  });
});

describe("paintTree", () => {
  // 0 gốc → 1 A (tip 0 a1, tip 1 a2), 4 B (tip 2 b1, tip 3 b2, tip 4 b3).
  const tree = parseTree(smallTree());
  const coloring = (overrides: Partial<Coloring>): Coloring => ({
    key: "k",
    colors: ["#4c90c0", "#e67030"],
    slotOfValue: Int32Array.from([0, 1]),
    tipSlots: Int32Array.from([0, 0, 1, 1, -1]),
    nodeSlots: Int32Array.from([0, 0, 0, 0, 1, 1, 1, -1]),
    order: [0, 1],
    ...overrides,
  });
  const column = (entropy: Float32Array | null): Pick<Column, "confidence" | "entropy"> => ({
    confidence: entropy ? new Float32Array(8) : null,
    entropy,
  });

  it("không tô màu: nhánh #AAA, tip lõi #CCC viền #AAA", () => {
    const paint = paintTree(tree, null, null);
    expect(new Set(paint.branch)).toEqual(new Set(["#AAA"]));
    expect(new Set(paint.tipStroke)).toEqual(new Set(["#AAA"]));
    expect(new Set(paint.tipFill)).toEqual(new Set(["#CCC"]));
  });

  it("theo màu của node; giá trị thiếu là #ADB1B3; lõi tip sáng hơn viền", () => {
    const paint = paintTree(tree, coloring({}), column(null));
    expect(paint.branch[1]).toBe(D3[0][1].branch);
    expect(paint.branch[5]).toBe(D3[2][1].branch);
    expect(paint.branch[7]).toBe(D3[3][1].branch);
    expect(paint.tipStroke[2]).toBe("rgb(230, 112, 48)");
    expect(paint.tipFill[2]).toBe(D3[2][1].brighter);
    expect(paint.tipStroke[4]).toBe("rgb(173, 177, 179)");
  });

  it("cột chỉ có ở tip: nhánh trong mang màu thiếu, nhánh tận cùng mang màu của tip", () => {
    const paint = paintTree(tree, coloring({ nodeSlots: null }), column(null));
    expect(paint.branch[0]).toBe(D3[3][1].branch);
    expect(paint.branch[4]).toBe(D3[3][1].branch);
    expect(paint.branch[2]).toBe(D3[0][1].branch);
    expect(paint.branch[6]).toBe(D3[2][1].branch);
  });

  it("cột có độ tin cậy: màu pha theo entropy của từng node", () => {
    const entropy = Float32Array.from([0.3, 1, 0, 0, 2.5, 0.3, 0, 0]);
    const paint = paintTree(tree, coloring({}), column(entropy));
    expect(paint.branch[0]).toBe(D3[0][1].branchEntropy["0.3"]);
    expect(paint.branch[4]).toBe(D3[2][1].branchEntropy["2.5"]);
    expect(paint.tipStroke[2]).toBe(D3[2][1].tipEntropy["0.3"]);
    // Tip có entropy 0: viền là màu gốc.
    expect(paint.tipStroke[0]).toBe("rgb(76, 144, 192)");
  });

  it("cột có entropy nhưng không có độ tin cậy: không pha theo entropy", () => {
    const entropy = Float32Array.from([0.3, 1, 0, 0, 2.5, 0.3, 0, 0]);
    const paint = paintTree(tree, coloring({}), { confidence: null, entropy });
    expect(paint.branch[0]).toBe(D3[0][1].branch);
  });
});
