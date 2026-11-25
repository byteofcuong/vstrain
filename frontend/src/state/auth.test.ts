import { describe, expect, it } from "vitest";

import type { User } from "../api";
import { sessionEnded } from "./auth";

// Review 2026-11-23 (C9 cũ, sót ở Phase 61): đăng xuất bỏ `/t/S…` khỏi địa chỉ, nhưng phiên hết hạn (server trả 401,
// trang hỏi lại và nhận "khách") thì không. Cả hai là cùng một chuyển đổi: từ một tài khoản sang khách.
describe("sessionEnded", () => {
  const user = { id: 1 } as unknown as User;

  it("is true when a signed-in user becomes a guest, however it happened", () => {
    expect(sessionEnded(user, null)).toBe(true);
  });

  it("is false while the page is still asking, for a guest, and when signing in", () => {
    expect(sessionEnded(undefined, null)).toBe(false);
    expect(sessionEnded(null, null)).toBe(false);
    expect(sessionEnded(null, user)).toBe(false);
    expect(sessionEnded(undefined, user)).toBe(false);
    expect(sessionEnded(user, user)).toBe(false);
  });
});
