import { describe, expect, it } from "vitest";

import { brushMove, brushStart } from "./brush";

describe("brush of the navigation track", () => {
  it("draws a new range from where the drag starts, whichever way it goes", () => {
    const drag = brushStart(null, 300, 5);

    expect(brushMove(drag, 120, 1000)).toEqual([120, 300]);
    expect(brushMove(drag, 700, 1000)).toEqual([300, 700]);
  });

  it("moves one end when the drag starts on it, and moves the whole range from inside", () => {
    expect(brushMove(brushStart([200, 400], 402, 5), 600, 1000)).toEqual([200, 600]);
    expect(brushMove(brushStart([200, 400], 198, 5), 100, 1000)).toEqual([100, 400]);
    expect(brushMove(brushStart([200, 400], 300, 5), 350, 1000)).toEqual([250, 450]);
  });

  it("keeps the range inside the gene and at least one position wide", () => {
    expect(brushMove(brushStart([200, 400], 300, 5), 2000, 1000)).toEqual([800, 1000]);
    expect(brushMove(brushStart(null, 50, 5), -40, 1000)).toEqual([1, 50]);
    expect(brushMove(brushStart(null, 50, 5), 50, 1000)).toEqual([50, 51]);
    expect(brushMove(brushStart(null, 1000, 5), 1000, 1000)).toEqual([999, 1000]);
  });
});
