import { describe, expect, it } from "vitest";

import { checkingIsSlow, nextRefresh, SLOW_AFTER_MS, WATCH_LIMIT_MS } from "./progress";

describe("nextRefresh", () => {
  it("asks every second at first, then every fifteen seconds, then stops after half an hour", () => {
    expect(nextRefresh(0, 0)).toBe(1000);
    expect(nextRefresh(59, 59_000)).toBe(1000);
    expect(nextRefresh(60, 60_000)).toBe(15_000);
    expect(nextRefresh(100, WATCH_LIMIT_MS - 1)).toBe(15_000);
    expect(nextRefresh(100, WATCH_LIMIT_MS)).toBeNull();
  });
});

describe("checkingIsSlow", () => {
  const submitted = "2026-11-04T10:00:00Z";
  const at = (milliseconds: number) => Date.parse(submitted) + milliseconds;

  it("is slow once a sample has been checked for longer than two minutes", () => {
    expect(SLOW_AFTER_MS).toBe(120_000);
    expect(checkingIsSlow({ stage: "processing", submittedAt: submitted }, at(119_999))).toBe(false);
    expect(checkingIsSlow({ stage: "processing", submittedAt: submitted }, at(120_000))).toBe(true);
  });

  it("is never slow for a sample that is no longer being checked", () => {
    expect(checkingIsSlow({ stage: "provisional", submittedAt: submitted }, at(3_600_000))).toBe(false);
  });
});
