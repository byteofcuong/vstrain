import { describe, expect, it } from "vitest";

import { EntropyFormatError, entropyBars, parseEntropy, type EntropyFile } from "./entropy";

const FILE: EntropyFile = {
  genes: {
    nuc: [
      [10, 0.5, 2],
      [20, 0.1, 1],
      [40, 0.693, 3],
    ],
    E: [[5, 0.3, 1]],
  },
};

describe("parseEntropy", () => {
  it("keeps every gene with its positions, entropy and number of events", () => {
    const entropy = parseEntropy(FILE);

    expect([...entropy.keys()]).toEqual(["nuc", "E"]);
    const nuc = entropy.get("nuc")!;
    expect(Array.from(nuc.positions)).toEqual([10, 20, 40]);
    expect(nuc.entropy[2]).toBeCloseTo(0.693);
    expect(Array.from(nuc.events)).toEqual([2, 1, 3]);
  });

  it.each([
    ["no gene table", { genes: [] }],
    ["a row that is not a triple", { genes: { nuc: [[10, 0.5]] } }],
    ["a position below one", { genes: { nuc: [[0, 0.5, 1]] } }],
    [
      "positions out of order",
      {
        genes: {
          nuc: [
            [20, 0.5, 1],
            [10, 0.5, 1],
          ],
        },
      },
    ],
    [
      "a position listed twice",
      {
        genes: {
          nuc: [
            [10, 0.5, 1],
            [10, 0.2, 1],
          ],
        },
      },
    ],
    ["a negative entropy", { genes: { nuc: [[10, -0.5, 1]] } }],
    ["a fractional number of events", { genes: { nuc: [[10, 0.5, 1.5]] } }],
  ])("rejects a file with %s", (_name, file) => {
    expect(() => parseEntropy(file as never)).toThrow(EntropyFormatError);
  });
});

describe("entropyBars", () => {
  it("gives the bars of one gene in a range of positions, by entropy or by events", () => {
    const nuc = parseEntropy(FILE).get("nuc")!;

    expect(entropyBars(nuc, "entropy", 1, 100)).toEqual([
      { position: 10, value: 0.5 },
      { position: 20, value: expect.closeTo(0.1) },
      { position: 40, value: expect.closeTo(0.693) },
    ]);
    expect(entropyBars(nuc, "events", 15, 40)).toEqual([
      { position: 20, value: 1 },
      { position: 40, value: 3 },
    ]);
  });
});
