import { describe, expect, it } from "vitest";

import { namedPaint, scene } from "./draw.testkit";
import { randomTree, smallTree } from "./fixtures";
import { paintTree } from "./paint";
import { parseTree } from "./parse";
import { attachProvisional, placeProvisional, type ProvisionalLayer, type ProvisionalTip } from "./provisional";
import {
  canRenderOffscreen,
  decodePaint,
  encodePaint,
  SceneReceiver,
  SceneSender,
  type FrameInput,
} from "./renderProtocol";

const tree = parseTree(smallTree());

function provisionalTip(): ProvisionalTip {
  return {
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
    parentIndex: 1,
    branchIndex: null,
    attachDiv: 0,
    div: 0,
    privateMutations: 0,
    qcStatus: null,
    branchSubstitutions: 0,
    uncertain: false,
    clade: null,
  };
}

function input(overrides: Partial<FrameInput> = {}): FrameInput {
  return {
    scene: scene(tree, "rect", 100, { paint: namedPaint(tree) }),
    layer: null,
    bottom: 76,
    ratio: 2,
    ...overrides,
  };
}

function layerFor(frame: FrameInput): ProvisionalLayer {
  const provisional = attachProvisional(tree, [provisionalTip()]);
  return {
    positions: placeProvisional(tree, frame.scene.positions, provisional),
    visible: Uint8Array.of(1),
    hover: -1,
    selected: -1,
  };
}

const heavyKeys = (message: { heavy: object }) => Object.keys(message.heavy).sort();

describe("encodePaint", () => {
  it("gives back the same colours after decoding, with each colour listed once", () => {
    const big = parseTree(randomTree(300));
    for (const paint of [namedPaint(big), paintTree(big, null, null)]) {
      const encoded = encodePaint(paint);

      expect(decodePaint(encoded)).toEqual(paint);
      expect(new Set(encoded.palette).size).toBe(encoded.palette.length);
      expect(encoded.palette.length).toBe(new Set([...paint.branch, ...paint.tipStroke, ...paint.tipFill]).size);
    }
  });
});

describe("SceneSender", () => {
  it("sends every heavy part the first time, and only the light parts while nothing heavy changes", () => {
    const sender = new SceneSender();
    const first = input();

    expect(heavyKeys(sender.message(first))).toEqual([
      "branchLabels",
      "emphasisTips",
      "nodeVisible",
      "paint",
      "positions",
      "tipCodes",
      "tipLabels",
      "tipVisible",
      "tree",
    ]);
    const again = sender.message({ ...first, scene: { ...first.scene, hoverTip: 3, view: { ...first.scene.view } } });
    expect(heavyKeys(again)).toEqual([]);
    expect(again.light.hoverTip).toBe(3);
    expect(again.light.ratio).toBe(2);
    expect(again.light.bottom).toBe(76);
  });

  it("sends a heavy part again only when its object changes", () => {
    const sender = new SceneSender();
    const first = input();
    sender.message(first);
    const tipVisible = new Uint8Array(tree.tipCount).fill(1);
    tipVisible[0] = 0;

    expect(heavyKeys(sender.message({ ...first, scene: { ...first.scene, tipVisible } }))).toEqual(["tipVisible"]);
    expect(
      heavyKeys(sender.message({ ...first, scene: { ...first.scene, tipVisible, paint: namedPaint(tree) } })),
    ).toEqual(["paint"]);
  });

  it("sends the provisional tips when they first appear and when they move, not when only the hover changes", () => {
    const sender = new SceneSender();
    const first = input();
    const layer = layerFor(first);
    sender.message(first);

    expect(heavyKeys(sender.message({ ...first, layer }))).toEqual(["provisionalPositions", "provisionalVisible"]);
    expect(heavyKeys(sender.message({ ...first, layer: { ...layer, hover: 0 } }))).toEqual([]);
    expect(heavyKeys(sender.message({ ...first, layer: { ...layer, visible: Uint8Array.of(0) } }))).toEqual([
      "provisionalVisible",
    ]);
  });

  it("numbers its messages in the order they are made, so a drawn frame can be matched to the latest scene", () => {
    const sender = new SceneSender();
    const first = input();

    expect([sender.message(first), sender.message(first), sender.message(first)].map((m) => m.sequence)).toEqual([
      1, 2, 3,
    ]);
    expect(sender.latest).toBe(3);
  });
});

describe("SceneReceiver", () => {
  it("has no frame until every heavy part has arrived", () => {
    expect(new SceneReceiver().frame()).toBeNull();
  });

  it("knows which message its scene came from", () => {
    const sender = new SceneSender();
    const receiver = new SceneReceiver();
    receiver.apply(sender.message(input()));
    receiver.apply(sender.message(input()));

    expect(receiver.sequence).toBe(2);
  });

  it("rebuilds the scene that was sent, after a sequence of messages", () => {
    const sender = new SceneSender();
    const receiver = new SceneReceiver();
    const first = input();
    const tipVisible = new Uint8Array(tree.tipCount).fill(1);
    tipVisible[2] = 0;
    const layer = layerFor(first);
    const steps: FrameInput[] = [
      first,
      { ...first, scene: { ...first.scene, tipVisible, hoverBranch: 4 }, layer },
      {
        ...first,
        scene: { ...first.scene, tipVisible, hoverBranch: -1, emphasisCode: 1 },
        layer: { ...layer, hover: 0 },
      },
      // Rê một địa bàn trên bản đồ, rồi rời ra (Phase 47).
      { ...first, scene: { ...first.scene, tipVisible, emphasisTips: Uint8Array.from([1, 0, 1, 0, 0]) }, layer },
      { ...first, scene: { ...first.scene, tipVisible, emphasisTips: null }, layer },
      // Màu đổi sang một bảng màu khác hẳn: worker phải giải mã màu mới, không giữ màu cũ.
      { ...first, scene: { ...first.scene, tipVisible, paint: paintTree(tree, null, null) }, layer },
    ];

    for (const step of steps) {
      receiver.apply(sender.message(step));
      expect(receiver.frame()).toEqual(step);
    }
  });

  it("drops the provisional layer when the sender stops showing it", () => {
    const sender = new SceneSender();
    const receiver = new SceneReceiver();
    const first = input();
    receiver.apply(sender.message({ ...first, layer: layerFor(first) }));
    receiver.apply(sender.message(first));

    expect(receiver.frame()?.layer).toBeNull();
  });
});

describe("canRenderOffscreen", () => {
  const transferable = { transferControlToOffscreen: () => ({}) };

  it("draws in a worker only when the canvas can be transferred and workers exist", () => {
    expect(canRenderOffscreen(transferable, true)).toBe(true);
    expect(canRenderOffscreen({}, true)).toBe(false);
    expect(canRenderOffscreen(transferable, false)).toBe(false);
  });
});
