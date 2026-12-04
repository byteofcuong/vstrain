import { expect, test, type Page } from "@playwright/test";

import { TREE } from "./support";

/**
 * Bộ lọc của viewer sau Phase 77 (`specs/SPEC-viewer-bo-loc.md`), trên cây DENV1 thật: hai dải mẫu không nằm trên
 * bản đồ (M1, M2), bộ lọc theo kiểu gen không chết lặng khi đổi cách tô màu (M3), và "Chỉ giữ mẫu này" (M4).
 */

const shown = (page: Page) => page.evaluate(() => window.__vstrain!.stats!.tipsVisible);

async function open(page: Page, query = ""): Promise<void> {
  await page.goto(`${TREE}${query}`);
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
}

/** Số mẫu đang hiện và tổng, của từng địa bàn trên hình. */
function areaNumbers(page: Page): Promise<{ shown: number; total: number }[]> {
  return page.locator(".map__area").evaluateAll((elements) =>
    elements.map((element) => ({
      shown: Number(element.getAttribute("data-shown")),
      total: Number(element.getAttribute("data-total")),
    })),
  );
}

/** Số mẫu đang hiện và tổng, của hai dải. */
async function bandNumbers(page: Page): Promise<Record<string, { shown: number; total: number }>> {
  const rows = await page.locator(".map__band").evaluateAll((elements) =>
    elements.map((element) => ({
      kind: element.getAttribute("data-band")!,
      shown: Number(element.getAttribute("data-shown")),
      total: Number(element.getAttribute("data-total")),
    })),
  );
  return Object.fromEntries(rows.map(({ kind, shown: visible, total }) => [kind, { shown: visible, total }]));
}

test("the areas and the two bands add up to the tips shown, at every level (M1)", async ({ page }) => {
  await open(page);
  const panel = page.locator(".map");
  await expect(page.locator(".map__svg")).toBeVisible();

  for (const [level, button, set] of [
    ["macro", "Miền", null],
    ["region", "Vùng", null],
    ["vn34", "Tỉnh", "34 đơn vị"],
    ["vn63", "Tỉnh", "63 tỉnh"],
  ] as const) {
    await panel.getByText(button, { exact: true }).click();
    if (set) await panel.getByText(set, { exact: true }).click();
    await expect(page.locator(".map__svg")).toHaveAttribute("data-level", level);

    const areas = await areaNumbers(page);
    const bands = await bandNumbers(page);
    const onMap = areas.reduce((sum, area) => sum + area.shown, 0);
    const inBands = Object.values(bands).reduce((sum, band) => sum + band.shown, 0);
    // Mỗi mẫu đang hiện đếm đúng một lần: ở một địa bàn, hay ở một trong hai dải.
    expect(onMap + inBands, `cấp ${level}`).toBe(await shown(page));
    // Cây DENV1 dồn mẫu vào Việt Nam nhưng phần lớn tip là bối cảnh nước khác.
    expect(bands.foreign.total, `cấp ${level}`).toBeGreaterThan(0);
  }
});

test("a band filters the tree, and a band and an area never filter together (M2)", async ({ page }) => {
  await open(page);
  await expect(page.locator(".map__svg")).toBeVisible();
  const everyTip = await shown(page);
  const bands = await bandNumbers(page);

  const outside = page.locator('.map__band[data-band="foreign"]');
  await outside.click();
  await expect(outside).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".chips li").filter({ hasText: "Ngoài Việt Nam" })).toBeVisible();
  await expect.poll(() => shown(page)).toBe(bands.foreign.total);
  await expect.poll(() => page.url()).toContain("place=foreign");

  // Chọn một địa bàn (qua danh sách, nơi mỗi địa bàn là một nút): dải nhường chỗ, vì giao của hai bộ lọc luôn rỗng.
  await page.locator(".map").getByText("Danh sách", { exact: true }).click();
  await page.locator(".map__list .map__row").first().click();
  await expect(page.locator(".chips li").filter({ hasText: "Địa bàn" })).toBeVisible();
  await expect(page.locator(".chips li").filter({ hasText: "Ngoài Việt Nam" })).toHaveCount(0);
  await expect.poll(() => page.url()).not.toContain("place=");

  // Bỏ địa bàn, rồi bật và tắt dải: về đúng số mẫu ban đầu.
  await page.locator(".chips li").filter({ hasText: "Địa bàn" }).getByRole("button").click();
  await outside.click();
  await expect.poll(() => shown(page)).toBe(bands.foreign.total);
  await outside.click();
  await expect(outside).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => shown(page)).toBe(everyTip);
  await expect.poll(() => page.url()).not.toContain("place=");
});

test("the band of the samples with no place filters only them (M2)", async ({ page }) => {
  await open(page);
  await expect(page.locator(".map__svg")).toBeVisible();
  const bands = await bandNumbers(page);
  test.skip(!bands.unplaced, "cấp mở đầu của DENV1 xếp được mọi mẫu Việt Nam");

  await page.locator('.map__band[data-band="unplaced"]').click();
  await expect.poll(() => shown(page)).toBe(bands.unplaced.total);
  await expect.poll(() => page.url()).toContain("place=unplaced");
  // Mẫu còn lại đều không nằm trên hình: mọi địa bàn về 0.
  const areas = await areaNumbers(page);
  expect(areas.reduce((sum, area) => sum + area.shown, 0)).toBe(0);
});

test("a genotype filter still filters after the colouring changes, and comes back from the address (M3)", async ({
  page,
}) => {
  await open(page);
  const colorBy = page.getByLabel("Tô màu theo");
  await colorBy.selectOption({ label: "Kiểu gen…" });
  await page.getByLabel("Gen", { exact: true }).selectOption("E");
  await page.getByLabel("Vị trí", { exact: true }).fill("160");
  await expect(colorBy).toHaveValue("gt-E_160");

  // Lọc theo kiểu gen nhiều tip nhất (dòng đầu của legend).
  const first = page.locator(".sidebar .legend__row").first();
  const count = Number((await first.locator(".legend__count").innerText()).replace(/\./g, ""));
  await first.click();
  await expect.poll(() => shown(page)).toBe(count);
  await expect.poll(() => page.url()).toMatch(/[?&]f_gt-E_160=/);

  // Đổi cách tô màu: bộ lọc vẫn lọc, vẫn ở chip và vẫn trên địa chỉ (trước Phase 77 nó chết lặng).
  await colorBy.selectOption("country");
  await expect.poll(() => shown(page)).toBe(count);
  await expect(page.locator(".chips li").filter({ hasText: "E_160" })).toBeVisible();
  // Chờ địa chỉ ghi xong cách tô mới (ghi trễ nhiều nhất 250 ms), rồi mới đọc nó.
  await expect.poll(() => page.url()).not.toContain("c=gt-E_160");
  await expect.poll(() => page.url()).toMatch(/[?&]f_gt-E_160=/);

  // Mở lại địa chỉ ấy: cùng số mẫu, dù cây tô theo cột khác.
  const url = page.url();
  await page.goto("about:blank");
  await open(page, url.slice(url.indexOf("?")));
  await expect(page.getByLabel("Tô màu theo")).toHaveValue("country");
  await expect.poll(() => shown(page)).toBe(count);
});

test('"keep only this sample" filters to one sample and stays on the address (M4)', async ({ page }) => {
  await open(page);
  const sidebar = page.locator(".sidebar");
  await sidebar.getByLabel("Tìm mẫu").fill("Vietnam");
  // Kết quả thứ hai, không phải thứ nhất: nút phải giữ đúng mẫu của dòng mình, không phải mẫu đầu cây hay đầu danh sách.
  const row = sidebar.locator(".search__results li").nth(1);
  await expect(row).toBeVisible();

  const picked = (await row.locator(".search__name").textContent())!;
  await row.getByRole("button", { name: /Chỉ giữ mẫu/ }).click();
  await expect.poll(() => shown(page)).toBe(1);
  // Chip mang tên của đúng mẫu đã bấm, không phải một mẫu khác (so cả câu: nhiều tên có cùng phần đầu).
  await expect(page.locator(".chips li").filter({ hasText: "Mẫu:" }).locator("span").first()).toHaveText(
    `Mẫu: ${picked}`,
  );
  await expect.poll(() => page.url()).toMatch(/[?&]only=S[0-9]+/);

  // Mở lại địa chỉ: vẫn một mẫu. Bỏ chip: cây về đủ mẫu.
  const url = page.url();
  await page.goto("about:blank");
  await open(page, url.slice(url.indexOf("?")));
  await expect.poll(() => shown(page)).toBe(1);

  await page.locator(".chips li").filter({ hasText: "Mẫu:" }).getByRole("button").click();
  await expect.poll(() => shown(page)).toBeGreaterThan(1);
  await expect.poll(() => page.url()).not.toContain("only=");

  // Cũng từ danh sách kết quả theo tên (danh sách trên), không chỉ từ kết quả theo giá trị cột.
  await sidebar.getByLabel("Tìm mẫu").fill(picked);
  const byName = sidebar.locator(".search__results li").first();
  await expect(byName.locator(".search__name")).toHaveText(picked);
  await byName.getByRole("button", { name: /Chỉ giữ mẫu/ }).click();
  await expect.poll(() => shown(page)).toBe(1);
  await expect(page.locator(".chips li").filter({ hasText: "Mẫu:" }).locator("span").first()).toHaveText(
    `Mẫu: ${picked}`,
  );
});

test("a sample code the tree does not have is dropped, instead of an empty tree (M4)", async ({ page }) => {
  await open(page, "?only=S0000000");

  expect(await shown(page)).toBeGreaterThan(1);
  await expect(page.locator(".chips li").filter({ hasText: "Mẫu:" })).toHaveCount(0);
});
