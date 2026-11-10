import { describe, expect, it } from "vitest";

// Review 2026-11-17, Đ6: `DatasetView.tsx` và `TreeCanvas.tsx` mỗi file hơn 1.000 dòng. Phase 65 tách chúng thành phần
// ráp nối và các hook `use*` (`specs/SPEC-don-dep.md`, Z6); test này giữ chúng không phình lại.
const LIMIT = 600;

const files = import.meta.glob(["./DatasetView.tsx", "./OpenDataset.tsx", "./TreeCanvas.tsx"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

describe("the tree page stays split (Z6)", () => {
  it("finds the three files", () => {
    expect(Object.keys(files).sort()).toEqual(["./DatasetView.tsx", "./OpenDataset.tsx", "./TreeCanvas.tsx"]);
  });

  for (const [path, text] of Object.entries(files)) {
    it(`${path} is under ${LIMIT} lines`, () => {
      expect(text.split("\n").length).toBeLessThan(LIMIT);
    });
  }
});
