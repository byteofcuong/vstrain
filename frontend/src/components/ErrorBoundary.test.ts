import { describe, expect, it } from "vitest";

import { ErrorBoundary } from "./ErrorBoundary";

// Lớp bắt lỗi render của các trang (Phase 51, E4): giữ lỗi để hiện lời báo, và xoá lỗi khi người xem sang trang khác.
describe("ErrorBoundary", () => {
  it("keeps the error that broke the page", () => {
    const error = new Error("hỏng");
    expect(ErrorBoundary.getDerivedStateFromError(error)).toEqual({ error });
  });

  it("forgets the error when the page changes, and only then", () => {
    const broken = { error: new Error("hỏng"), key: "/dengue/denv1/genome" };
    const props = { lang: "vi" as const, children: null };
    expect(ErrorBoundary.getDerivedStateFromProps({ ...props, resetKey: "/dengue/denv1/genome" }, broken)).toBeNull();
    expect(ErrorBoundary.getDerivedStateFromProps({ ...props, resetKey: "/submit" }, broken)).toEqual({
      error: null,
      key: "/submit",
    });
  });
});
