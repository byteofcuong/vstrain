import { expect, test, type Page } from "@playwright/test";

import { TREE } from "./support";

/**
 * Cột số (`continuous`, Phase 73, `specs/SPEC-viewer-tinh-hinh.md`, C1–C3) trên cây DENV1 thật. Cây dengue không có cột
 * số, nên trang nhận thêm một cột số tổng hợp theo tip (`score`): tip thứ i mang i / 10, cứ 13 tip có một tip thiếu số.
 */
const TITLE = "Điểm thử";

async function withScore(page: Page): Promise<void> {
  let tipCount = 0;
  await page.route("**/manifest.json", async (route) => {
    const response = await route.fetch();
    const manifest = await response.json();
    tipCount = manifest.counts.tips;
    manifest.columns.push({
      key: "score",
      scope: "tip",
      type: "continuous",
      source: "workflow",
      title: { vi: TITLE, en: "Test score" },
      valueCount: null,
      hasConfidence: false,
      file: { path: "col.score.json", bytes: 1, sha256: "0".repeat(64) },
    });
    await route.fulfill({ response, json: manifest });
  });
  await page.route("**/col.score.json", (route) =>
    route.fulfill({
      json: {
        key: "score",
        scope: "tip",
        type: "continuous",
        numbers: Array.from({ length: tipCount }, (_, tip) => (tip % 13 === 0 ? null : tip / 10)),
      },
    }),
  );
}

const shown = (page: Page) => page.evaluate(() => window.__vstrain!.stats!.tipsVisible);

async function open(page: Page, query: string): Promise<void> {
  await page.goto(`${TREE}${query}`);
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
}

test("a continuous column colours on a scale, its legend is ranges, and a range filters the tree (C1, C3)", async ({
  page,
}) => {
  await withScore(page);
  await open(page, "?c=score");
  const total = await shown(page);

  await expect(page.getByLabel("Tô màu theo")).toHaveValue("score");
  const rows = page.locator(".sidebar .legend__row");
  // Mười mốc như Auspice, cộng dòng "không có giá trị".
  await expect(rows).toHaveCount(11);
  await expect(rows.nth(0).locator(".legend__label")).toHaveText(/^≤ \d+(,\d+)?$/);
  await expect(rows.nth(1).locator(".legend__label")).toHaveText(/^\d+(,\d+)? – \d+(,\d+)?$/);
  await expect(rows.nth(9).locator(".legend__label")).toHaveText(/^> \d+(,\d+)?$/);

  const third = rows.nth(2);
  const count = Number((await third.locator(".legend__count").innerText()).replace(/\./g, ""));
  expect(count).toBeGreaterThan(0);
  await third.click();
  await expect.poll(() => shown(page)).toBe(count);
  await expect.poll(() => page.url()).toMatch(/[?&]f_score=[\d.]+/);

  // Địa chỉ giữ cách tô và khoảng đang lọc.
  const link = page.url();
  await page.goto("about:blank");
  await withScore(page);
  await page.goto(link);
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
  await expect(page.getByLabel("Tô màu theo")).toHaveValue("score");
  await expect.poll(() => shown(page)).toBe(count);

  await page.locator(".sidebar .legend__row").nth(2).click();
  await expect.poll(() => shown(page)).toBe(total);
  await expect.poll(() => page.url()).not.toMatch(/f_score=/);
});

test("coloured by a continuous column, each province on the map is one circle in the mean colour (C2)", async ({
  page,
}) => {
  await withScore(page);
  await open(page, "?c=score");

  const pies = page.locator(".map__pie");
  await expect(pies.first()).toBeVisible();
  const shapes = await pies.evaluateAll((elements) =>
    elements.map((element) => [
      element.querySelectorAll(".map__slice").length,
      element.querySelectorAll(".map__mean").length,
    ]),
  );
  for (const shape of shapes) expect(shape).toEqual([0, 1]);
});
