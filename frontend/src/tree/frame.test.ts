import { describe, expect, it } from "vitest";

import { createScratch, drawTree } from "./draw";
import { namedPaint, scene } from "./draw.testkit";
import { smallTree } from "./fixtures";
import { renderFrame, type FrameSurface } from "./frame";
import { parseTree } from "./parse";
import { attachProvisional, drawProvisional, placeProvisional, type ProvisionalLayer } from "./provisional";

const tree = parseTree(smallTree());

/** Bề mặt ghi lại mọi lời gọi và mọi lần gán thuộc tính, theo thứ tự. */
function logging(): { surface: FrameSurface; calls: unknown[][] } {
  const calls: unknown[][] = [];
  const surface = new Proxy({} as Record<string | symbol, unknown>, {
    get: (_target, name) =>
      name === "measureText"
        ? (text: string) => ({ width: text.length * 6 })
        : (...args: unknown[]) => calls.push([name, ...args]),
    set: (_target, name, value) => {
      calls.push(["set", name, value]);
      return true;
    },
  });
  return { surface: surface as unknown as FrameSurface, calls };
}

function layerFor(frame: ReturnType<typeof scene>): ProvisionalLayer {
  const provisional = attachProvisional(tree, [
    {
      internalId: "S9000001",
      displayName: "Mẫu nộp",
      published: true,
      collectionDate: "2024-03-01",
      dateMin: "2024-03-01",
      dateMax: "2024-03-01",
      unitCode: null,
      regionCode: null,
      host: null,
      attributes: {},
      parentIndex: 4,
      branchIndex: 5,
      attachDiv: 0,
      div: 0,
      privateMutations: 0,
      qcStatus: null,
      branchSubstitutions: 0,
      uncertain: false,
      clade: null,
    },
  ]);
  return {
    positions: placeProvisional(tree, frame.positions, provisional),
    visible: Uint8Array.of(1),
    hover: -1,
    selected: -1,
  };
}

describe("renderFrame", () => {
  it.each([
    ["without provisional tips", false],
    ["with provisional tips", true],
  ])("issues the same drawing calls as drawing the tree and then the provisional tips (%s)", (_, withLayer) => {
    const frame = scene(tree, "rect", 100, { paint: namedPaint(tree) });
    const layer = withLayer ? layerFor(frame) : null;
    const expected = logging();
    drawTree(expected.surface, frame, createScratch());
    const colors = { ink: frame.theme.highlight, background: frame.theme.background };
    if (layer) drawProvisional(expected.surface, frame.view, layer, colors, 80);
    const actual = logging();

    const result = renderFrame(actual.surface, frame, layer, 80, createScratch());

    expect(actual.calls).toEqual(expected.calls);
    expect(result.provisionalDrawn).toBe(withLayer ? 1 : 0);
    expect(result.stats.tipsVisible).toBe(tree.tipCount);
    expect(result.milliseconds).toBeGreaterThanOrEqual(0);
  });

  it("leaves out provisional tips below the axis band", () => {
    const frame = scene(tree, "rect", 100, { paint: namedPaint(tree) });
    const { surface } = logging();

    expect(renderFrame(surface, frame, layerFor(frame), -1, createScratch()).provisionalDrawn).toBe(0);
  });
});
