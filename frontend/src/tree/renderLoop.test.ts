import { describe, expect, it } from "vitest";

import { scene } from "./draw.testkit";
import { smallTree } from "./fixtures";
import { parseTree } from "./parse";
import { RenderLoop } from "./renderLoop";
import { SceneSender, type FrameInput, type RenderReply } from "./renderProtocol";

const tree = parseTree(smallTree());

/** Canvas giả: ngữ cảnh ghi nhận mọi lời gọi; pixel đọc ra mang số lần cây đã được vẽ (mỗi lần vẽ tô nền một lần). */
function fakeCanvas() {
  let backgrounds = 0;
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get: (_target, name) => {
      if (name === "measureText") return (text: string) => ({ width: text.length * 6 });
      if (name === "fillRect") return () => void backgrounds++;
      if (name === "getImageData") return () => ({ data: Uint8ClampedArray.of(backgrounds, 0, 0, 255) });
      return () => {};
    },
    set: () => true,
  });
  const canvas = { width: 0, height: 0, getContext: () => ctx };
  return { canvas: canvas as unknown as OffscreenCanvas, plain: canvas };
}

function setup() {
  const replies: RenderReply[] = [];
  const queue: (() => void)[] = [];
  const loop = new RenderLoop(
    (reply) => replies.push(reply),
    (callback) => queue.push(callback),
  );
  const { canvas, plain } = fakeCanvas();
  loop.handle({ type: "init", canvas });
  const runFrames = () => queue.splice(0).forEach((callback) => callback());
  return { loop, replies, runFrames, canvas: plain, sender: new SceneSender() };
}

const input = (hoverTip = -1): FrameInput => ({
  scene: { ...scene(tree, "rect", 100), hoverTip },
  layer: null,
  bottom: 76,
  ratio: 2,
});

describe("RenderLoop", () => {
  it("draws the latest scene once for several messages that arrive before the next frame", () => {
    const { loop, replies, runFrames, sender } = setup();
    for (const hover of [-1, 0, 1]) loop.handle(sender.message(input(hover)));

    expect(replies).toEqual([]);
    runFrames();

    expect(replies.map((reply) => reply.type)).toEqual(["drawn"]);
    expect(replies[0]).toMatchObject({ type: "drawn", sequence: 3 });
  });

  it("draws a scene that is still waiting before it reads a pixel, and does not draw it twice", () => {
    const { loop, replies, runFrames, sender } = setup();
    loop.handle(sender.message(input()));

    loop.handle({ type: "pixel", id: 7, x: 10, y: 10 });
    runFrames();

    expect(replies.map((reply) => reply.type)).toEqual(["drawn", "pixel"]);
    expect(replies[1]).toEqual({ type: "pixel", id: 7, rgb: [1, 0, 0] });
  });

  it("sizes the canvas in device pixels", () => {
    const { loop, runFrames, canvas, sender } = setup();
    loop.handle(sender.message(input()));
    runFrames();

    expect([canvas.width, canvas.height]).toEqual([202, 202]);
  });
});
