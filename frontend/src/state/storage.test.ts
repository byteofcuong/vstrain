import { describe, expect, it } from "vitest";

import { readStored } from "./store";

const storage = (entries: Record<string, string>) => ({ getItem: (key: string) => entries[key] ?? null });

describe("readStored (R3)", () => {
  it("reads the value saved under the product's key", () => {
    expect(readStored(storage({ "vstrain.lang": "en" }), "lang")).toBe("en");
  });

  it("falls back to the key saved before the product was renamed", () => {
    expect(readStored(storage({ ["viet" + "strain.lang"]: "en" }), "lang")).toBe("en");
    expect(readStored(storage({ ["viet" + "strain.sidebar"]: "closed" }), "sidebar")).toBe("closed");
  });

  it("prefers the new key over the old one", () => {
    expect(readStored(storage({ "vstrain.lang": "vi", ["viet" + "strain.lang"]: "en" }), "lang")).toBe("vi");
  });

  it("gives null without a storage or a saved value", () => {
    expect(readStored(undefined, "lang")).toBeNull();
    expect(readStored(storage({}), "sidebar")).toBeNull();
  });
});
