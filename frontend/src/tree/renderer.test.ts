import { describe, expect, it } from "vitest";

import { scene } from "./draw.testkit";
import { smallTree } from "./fixtures";
import { parseTree } from "./parse";
import { countsAsDrawn, WorkerRenderer, type DrawnReport } from "./renderer";
import type { RenderReply } from "./renderProtocol";

const tree = parseTree(smallTree());
const STATS = {
  tipsVisible: 5,
  tipsDrawn: 5,
  branchesDrawn: 10,
  branchMilliseconds: 1,
  tipMilliseconds: 1,
  tipsEmphasized: 0,
  branchLabelsDrawn: 0,
  tipLabelsDrawn: 0,
};

function setup() {
  const posted: { type: string; sequence?: number; id?: number }[] = [];
  const worker = {
    postMessage: (message: { type: string }) => posted.push(message),
    onmessage: null as ((event: { data: RenderReply }) => void) | null,
    onerror: null as ((event: { message: string }) => void) | null,
    terminate: () => {},
  };
  const reports: DrawnReport[] = [];
  const failures: string[] = [];
  const renderer = new WorkerRenderer(
    worker as unknown as Worker,
    {} as OffscreenCanvas,
    () => (report) => reports.push(report),
    () => (message) => failures.push(message),
  );
  const reply = (data: RenderReply) => worker.onmessage!({ data });
  return { renderer, posted, reports, reply, failures, worker };
}

const frame = () => ({ scene: scene(tree, "rect", 100), layer: null, bottom: 76, ratio: 1 });
const drawn = (sequence: number, drawnAt = performance.timeOrigin + 500): RenderReply => ({
  type: "drawn",
  sequence,
  stats: STATS,
  provisionalDrawn: 0,
  milliseconds: 3,
  drawnAt,
});

describe("WorkerRenderer", () => {
  it("hands the canvas to the worker, then sends one numbered message per frame", () => {
    const { renderer, posted } = setup();
    renderer.render(frame());
    renderer.render(frame());

    expect(posted.map((message) => [message.type, message.sequence])).toEqual([
      ["init", undefined],
      ["frame", 1],
      ["frame", 2],
    ]);
  });

  it("marks a drawn frame current only when it shows the latest scene sent", () => {
    const { renderer, reports, reply } = setup();
    renderer.render(frame());
    renderer.render(frame());

    reply(drawn(1));
    reply(drawn(2));

    expect(reports.map((report) => report.current)).toEqual([false, true]);
  });

  it("gives the drawing time on the main thread's clock", () => {
    const { renderer, reports, reply } = setup();
    renderer.render(frame());

    reply(drawn(1, performance.timeOrigin + 1234.5));

    expect(reports[0].drawnAt).toBeCloseTo(1234.5, 3);
  });

  it("answers a pixel request with the worker's reply for that request", async () => {
    const { renderer, posted, reply } = setup();
    const first = renderer.pixelAt(1, 2);
    const second = renderer.pixelAt(3, 4);
    const [, a, b] = posted;

    reply({ type: "pixel", id: b.id!, rgb: [9, 9, 9] });
    reply({ type: "pixel", id: a.id!, rgb: [1, 2, 3] });

    await expect(first).resolves.toEqual([1, 2, 3]);
    await expect(second).resolves.toEqual([9, 9, 9]);
  });

  // Review 2026-11-23, C8: trước P67 worker vẽ hỏng chỉ ghi `console.error`; giao diện không biết, và lời hỏi màu đang
  // chờ treo mãi.
  it("reports a failed frame and rejects the pixel requests still waiting, and later ones", async () => {
    const { renderer, reply, failures } = setup();
    const waiting = renderer.pixelAt(1, 2);

    reply({ type: "error", message: "boom" });

    expect(failures).toEqual(["boom"]);
    await expect(waiting).rejects.toThrow("boom");
    await expect(renderer.pixelAt(3, 4)).rejects.toThrow("boom");
  });

  it("reports a worker that crashed", async () => {
    const { renderer, worker, failures } = setup();
    const waiting = renderer.pixelAt(1, 2);

    worker.onerror!({ message: "out of memory" });

    expect(failures).toEqual(["out of memory"]);
    await expect(waiting).rejects.toThrow("out of memory");
  });
});

describe("countsAsDrawn", () => {
  it("counts a frame only when it shows the latest scene and no draw is still waiting on the main thread", () => {
    expect(countsAsDrawn({ current: true }, 0)).toBe(true);
    expect(countsAsDrawn({ current: false }, 0)).toBe(false);
    // Một thay đổi đang chờ khung hình kế tiếp của main thread để được gửi (mã của requestAnimationFrame).
    expect(countsAsDrawn({ current: true }, 17)).toBe(false);
  });
});
