import { expect, test, type Page } from "@playwright/test";

import { openTree } from "./support";

/**
 * Bố cục "Lai" (`specs/SPEC-viewer-panel-auspice.md`, L1–L3): cây và bản đồ cạnh nhau ở trên, tần suất và đa dạng
 * cạnh nhau ở hàng dưới, trang không cuộn; màn hẹp xếp chồng như trước.
 */

type Box = { x: number; y: number; width: number; height: number };

async function box(page: Page, selector: string): Promise<Box> {
  const found = await page.locator(selector).first().boundingBox();
  expect(found, selector).not.toBeNull();
  return found!;
}

async function showPanel(page: Page, group: string): Promise<void> {
  await page.getByRole("group", { name: group, exact: true }).getByLabel("Hiện").check();
}

const scrolls = (page: Page) =>
  page.evaluate(() => {
    const root = document.scrollingElement!;
    return { down: root.scrollHeight - root.clientHeight, across: root.scrollWidth - root.clientWidth };
  });

const frames = (page: Page) => page.evaluate(() => window.__vietstrain!.frames);

test("on a wide screen the tree and the map share the top and the two charts share a bottom row (L1–L3)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openTree(page);

  // Bản đồ mở sẵn: cây khoảng 60% chiều ngang của vùng làm việc, bản đồ khoảng 40%; chưa có hàng dưới.
  const tree = await box(page, ".tree");
  const side = await box(page, ".context");
  expect(tree.width / (tree.width + side.width)).toBeGreaterThan(0.55);
  expect(tree.width / (tree.width + side.width)).toBeLessThan(0.65);
  expect(Math.abs(side.y - tree.y)).toBeLessThan(2);
  await expect(page.locator(".bottom")).toHaveCount(0);
  const before = (await box(page, ".tree__canvas")).height;

  // Mở tần suất và đa dạng: chúng nằm cạnh nhau, mỗi cái một nửa, dưới cây và bản đồ.
  await showPanel(page, "Tần suất");
  await showPanel(page, "Đa dạng theo vị trí");
  const bottom = await box(page, ".bottom");
  // Hàng dưới cao 36% vùng làm việc, trong khoảng 220–440 px, như panel tần suất và entropy của Auspice.
  const stage = await box(page, ".stage");
  expect(Math.abs(bottom.height - Math.min(440, Math.max(220, stage.height * 0.36)))).toBeLessThan(3);
  const frequencies = await box(page, ".bottom .frequencies");
  const entropy = await box(page, ".bottom .entropy");
  expect(bottom.y).toBeGreaterThanOrEqual(tree.y + 100);
  expect(Math.abs(frequencies.y - entropy.y)).toBeLessThan(2);
  expect(entropy.x).toBeGreaterThan(frequencies.x + frequencies.width - 2);
  expect(Math.abs(frequencies.width - entropy.width)).toBeLessThan(4);
  expect(frequencies.width).toBeGreaterThan(bottom.width * 0.45);
  // Trang không cuộn; cây thấp lại để chừa chỗ, và được vẽ lại đúng cỡ.
  expect(await scrolls(page)).toEqual({ down: 0, across: 0 });
  const drawn = await frames(page);
  await expect.poll(async () => (await box(page, ".tree__canvas")).height).toBeLessThan(before - 100);
  await expect.poll(() => frames(page)).toBeGreaterThan(drawn - 1);
  const canvas = await box(page, ".tree__canvas");
  const shrunk = await box(page, ".tree");
  expect(Math.abs(canvas.height - shrunk.height)).toBeLessThan(80);

  // Đóng đa dạng: tần suất chiếm cả hàng dưới.
  await page.getByRole("group", { name: "Đa dạng theo vị trí", exact: true }).getByLabel("Ẩn").check();
  await expect.poll(async () => (await box(page, ".bottom .frequencies")).width).toBeGreaterThan(bottom.width * 0.9);

  // Đóng bản đồ: cây chiếm cả chiều ngang ở trên.
  await page.getByRole("group", { name: "Bản đồ", exact: true }).getByLabel("Ẩn").check();
  await expect(page.locator(".context")).toHaveCount(0);
  await expect.poll(async () => (await box(page, ".tree")).width).toBeGreaterThan(bottom.width * 0.95);
});

test("on a narrow screen the tree comes first and the panels stack below it (L2)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await openTree(page);
  await showPanel(page, "Tần suất");
  await showPanel(page, "Đa dạng theo vị trí");

  // Đo mọi phần tử trong cùng một lần, sau khi hai panel tải xong (panel tần suất còn giãn ra khi số liệu về, và trang
  // có thể đang cuộn): cây trước, rồi bản đồ, hai biểu đồ nối nhau, panel đa dạng không tràn khỏi hàng dưới đè lên
  // thanh bên, biểu đồ đủ cao.
  await expect(page.locator(".bottom [aria-busy='true']")).toHaveCount(0);
  await expect(page.locator("text.frequencies__stream-label").first()).toBeVisible();
  const stack = () =>
    page.evaluate(() => {
      const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const [tree, map, frequencies, entropy, bottom, plot] = [
        ".tree",
        ".map",
        ".bottom .frequencies",
        ".bottom .entropy",
        ".bottom",
        ".entropy__plot",
      ].map(rect);
      return {
        mapBelowTree: map.top >= tree.bottom - 2,
        apart: Math.round(entropy.top - frequencies.bottom),
        overflow: Math.round(entropy.bottom - bottom.bottom),
        tallPlot: plot.height >= 200,
      };
    });
  await expect.poll(stack).toEqual({ mapBelowTree: true, apart: 0, overflow: 0, tallPlot: true });
  expect((await scrolls(page)).across).toBe(0);
});
