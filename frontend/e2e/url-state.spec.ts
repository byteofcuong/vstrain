import { expect, test, type Page } from "@playwright/test";

import { publishedFiles, TREE, type ColumnFile } from "./support";

/**
 * Trạng thái xem trên URL, hai chiều khớp nhau (`specs/SPEC-viewer-url.md`, Phase 61): bộ lọc địa bàn khi bản đồ
 * đóng (V2), bộ lọc "thiếu giá trị" (V3), clade đang phóng khi đổi bố cục (V4).
 */

async function open(page: Page, query: string): Promise<void> {
  await page.goto("about:blank");
  await page.goto(`${TREE}${query}`);
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
}

const visibleCount = (page: Page) => page.evaluate(() => window.__vstrain!.stats!.tipsVisible);

async function onScreen(page: Page): Promise<number> {
  return page.evaluate(() => {
    const hook = window.__vstrain!;
    let count = 0;
    for (let tip = 0; tip < hook.tipCount; tip++) if (hook.tipPoint(tip) !== null) count++;
    return count;
  });
}

test("an area filter in a link applies even with the map closed (C2, V2)", async ({ page }) => {
  // Miền có mẫu nhưng không phải mọi mẫu: đếm khi bản đồ mở (cách đã đúng từ Phase 34).
  let chosen: { code: string; count: number; total: number } | null = null;
  for (const code of ["vnm:north", "vnm:central", "vnm:south"]) {
    await open(page, `?d=tree,map&area=macro:${encodeURIComponent(code)}`);
    const total = await page.evaluate(() => window.__vstrain!.tipCount);
    await expect.poll(() => visibleCount(page)).toBeLessThan(total);
    const count = await visibleCount(page);
    if (count > 0) {
      chosen = { code, count, total };
      break;
    }
  }
  expect(chosen, "a macro region with some samples").not.toBeNull();

  await open(page, `?d=tree&area=macro:${encodeURIComponent(chosen!.code)}`);
  await expect(page.getByRole("region", { name: "Mẫu theo địa bàn" })).toHaveCount(0);
  await expect.poll(() => visibleCount(page)).toBe(chosen!.count);
  // Link vẫn mang bộ lọc đó.
  await expect.poll(() => page.url()).toContain(`area=macro:${encodeURIComponent(chosen!.code)}`);
});

test("a filter on missing values is written as an empty value and survives reopening the link (C3, V3)", async ({
  page,
  request,
}) => {
  const read = await publishedFiles(request);
  const tree = await read<{ tipNode: number[] }>("tree.json");
  const region = await read<ColumnFile>("col.vn_region.json");
  const codeOf = (k: number) => region.codes[region.scope === "node" ? tree.tipNode[k] : k];
  const missing = tree.tipNode.filter((_, k) => codeOf(k) === -1).length;
  expect(missing).toBeGreaterThan(0);
  expect(missing).toBeLessThan(tree.tipNode.length);

  await open(page, "?f_vn_region=");
  await expect.poll(() => visibleCount(page)).toBe(missing);
  await expect.poll(() => page.url()).toMatch(/[?&]f_vn_region=(&|$)/);
  expect(page.url()).not.toContain("undefined");

  await page.reload();
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
  await expect.poll(() => visibleCount(page)).toBe(missing);
});

test("changing the layout while zoomed into a clade keeps that clade in view and in the link (C4, V4)", async ({
  page,
  request,
}) => {
  const read = await publishedFiles(request);
  const tree = await read<{ tipNode: number[]; branchLabels: { clade: [number, string][] } }>("tree.json");
  await open(page, "");
  const total = tree.tipNode.length;
  // Một clade có nhãn, nhỏ hơn hẳn cả cây, đang hiện trên màn hình.
  let picked: [number, string] | null = null;
  for (const [node, label] of tree.branchLabels.clade) {
    await page.getByRole("button", { name: "Xem cả cây" }).click();
    const point = await page.evaluate((at) => window.__vstrain!.branchPoint(at), node);
    if (!point) continue;
    await page.mouse.click(point.x, point.y);
    await expect.poll(() => page.url()).toContain("label=clade:");
    const shown = await onScreen(page);
    if (page.url().includes(`label=clade:${encodeURIComponent(label)}`) && shown < total * 0.8) {
      picked = [node, label];
      break;
    }
  }
  expect(picked, "a labelled clade much smaller than the tree").not.toBeNull();
  const label = picked![1];
  const zoomed = await onScreen(page);

  await page.getByRole("group", { name: "Bố cục" }).getByLabel("Toả tròn").check();
  await expect.poll(() => page.url()).toContain("l=radial");
  expect(page.url()).toContain(`label=clade:${encodeURIComponent(label)}`);
  // Khung nhìn vẫn là clade đó (trước Phase 61 nó về cả cây, mà URL vẫn ghi clade).
  await expect.poll(() => onScreen(page)).toBeLessThan(total);
  expect(await onScreen(page)).toBeLessThanOrEqual(Math.max(zoomed, Math.ceil(total * 0.8)));

  await page.getByRole("group", { name: "Bố cục" }).getByLabel("Chữ nhật").check();
  await expect.poll(() => page.url()).not.toContain("l=radial");
  expect(page.url()).toContain(`label=clade:${encodeURIComponent(label)}`);
  await expect.poll(() => onScreen(page)).toBeLessThan(total);
});
