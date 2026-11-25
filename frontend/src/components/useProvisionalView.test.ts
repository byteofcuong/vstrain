import { describe, expect, it } from "vitest";

import type { Tree } from "../tree/parse";
import type { Provisional } from "../tree/provisional";
import { wantedSelection } from "./useProvisionalView";

// Review 2026-11-23, C6: mở `/t/S…`, chọn một tip tạm khác rồi công bố nó. Lần tải lại tip tạm sau khi công bố chạy lại
// effect chọn mẫu của địa chỉ, và lựa chọn của người xem nhảy về mẫu đó. Mỗi mẫu chỉ được chọn một lần trên mỗi cây.
describe("wantedSelection", () => {
  const tree = { tipNames: ["S0000001", "S0000002"] } as unknown as Tree;
  const provisional = { tips: [{ internalId: "S0000009" }, { internalId: "S0000010" }] } as unknown as Provisional;

  it("picks a provisional tip first, then a tip of the build", () => {
    expect(wantedSelection("S0000009", tree, provisional, null)).toEqual({ provisional: "S0000009" });
    expect(wantedSelection("S0000002", tree, provisional, null)).toEqual({ tip: 1 });
    expect(wantedSelection("S0000077", tree, provisional, null)).toBeNull();
    expect(wantedSelection(null, tree, provisional, null)).toBeNull();
  });

  it("does not pick the same sample again on the same tree, after the provisional tips reload", () => {
    const reloaded = { tips: [{ internalId: "S0000009" }] } as unknown as Provisional;
    expect(wantedSelection("S0000009", tree, reloaded, { wanted: "S0000009", tree })).toBeNull();
    expect(wantedSelection("S0000002", tree, reloaded, { wanted: "S0000002", tree })).toBeNull();
  });

  it("picks it again on another tree, or when the address points at another sample", () => {
    const rebuilt = { tipNames: ["S0000009"] } as unknown as Tree;
    expect(wantedSelection("S0000009", rebuilt, null, { wanted: "S0000009", tree })).toEqual({ tip: 0 });
    expect(wantedSelection("S0000010", tree, provisional, { wanted: "S0000009", tree })).toEqual({
      provisional: "S0000010",
    });
  });
});
