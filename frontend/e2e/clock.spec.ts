import { expect, test, type Page } from "@playwright/test";

import { openTree, publishedFiles, TREE, vi } from "./support";

/**
 * Bố cục clock (`specs/SPEC-viewer-clock.md`, K1–K5) trên build DENV1 thật: ngày theo trục ngang, độ phân kỳ theo
 * trục dọc, đường hồi quy qua gốc trên tip đang hiện. Giá trị kiểm được tính lại từ `tree.json` của bản publish.
 */

interface TreeFile {
  parent: number[];
  div: number[];
  numDate: (number | null)[];
  tipNode: number[];
  descendants: number[];
}

const query = (page: Page) => new URL(page.url()).search.slice(1);

/** Độ dốc của hồi quy qua gốc trên các tip được giữ, tính độc lập với mã của trang. */
function slopeOf(tree: TreeFile, kept: (tip: number) => boolean): number {
  const root = tree.numDate[0]!;
  let xy = 0;
  let xx = 0;
  tree.tipNode.forEach((node, tip) => {
    const date = tree.numDate[node];
    if (date === null || !kept(tip)) return;
    xy += tree.div[node] * (date - root);
    xx += (date - root) ** 2;
  });
  return xy / xx;
}

async function openClock(page: Page, extra = ""): Promise<void> {
  await page.goto("about:blank");
  await page.goto(`${TREE}?l=clock${extra}`);
  await page.waitForFunction(
    () => window.__vstrain?.layout === "clock" && window.__vstrain.frames > 0 && window.__vstrain.stats !== null,
  );
}

test("choosing the clock layout draws straight branches and a root-to-tip regression over every tip (K1, K2, K5)", async ({
  page,
  request,
}) => {
  const tree = await (await publishedFiles(request))<TreeFile>("tree.json");
  await openTree(page);
  await page.getByRole("group", { name: "Bố cục" }).getByLabel("Đồng hồ").check();

  await expect(page).toHaveURL(/[?&]l=clock(&|$)/);
  await page.waitForFunction(() => window.__vstrain?.layout === "clock");
  // Trục do bố cục quyết định: không còn lựa chọn trục; hai lựa chọn của clock hiện ra.
  await expect(page.getByRole("group", { name: "Trục", exact: true })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Nhánh", exact: true })).toBeVisible();
  await expect(page.getByRole("group", { name: "Đường hồi quy" })).toBeVisible();
  await expect(page.locator(".tree__unit")).toHaveText("Trục ngang: ngày lấy mẫu. Trục dọc: độ phân kỳ.");

  const fit = await page.evaluate(() => window.__vstrain!.regression());
  const slope = slopeOf(tree, () => true);
  expect(Math.abs(fit!.slope - slope) / slope).toBeLessThan(1e-5);
  expect(Math.abs(fit!.intercept + tree.numDate[0]! * slope) / (tree.numDate[0]! * slope)).toBeLessThan(1e-5);
  // Mỗi node trừ gốc một đoạn thẳng: không có đoạn nối dọc nào trong số đoạn đã vẽ.
  const stats = await page.evaluate(() => window.__vstrain!.stats!);
  expect(stats.branchesDrawn).toBeGreaterThan(0);
  expect(stats.branchesDrawn).toBeLessThanOrEqual(tree.parent.length - 1);
  expect(stats.tipsDrawn).toBeGreaterThan(0);
});

test("the regression is fitted again on the tips that pass the filter (K2)", async ({ page, request }) => {
  const tree = await (await publishedFiles(request))<TreeFile>("tree.json");
  await openClock(page, "&dmin=2010-01-01");

  const shown = await page.evaluate((count) => {
    const hook = window.__vstrain!;
    return Array.from({ length: count }, (_, tip) => hook.isTipVisible(tip));
  }, tree.tipNode.length);
  expect(shown.filter(Boolean).length).toBeLessThan(tree.tipNode.length);
  const fit = await page.evaluate(() => window.__vstrain!.regression());
  const slope = slopeOf(tree, (tip) => shown[tip]);
  expect(Math.abs(fit!.slope - slope) / slope).toBeLessThan(1e-5);
  expect(Math.abs(fit!.slope - slopeOf(tree, () => true))).toBeGreaterThan(1e-7);
});

test("hiding branches and the regression goes on the link, only in the clock layout (K2, K5)", async ({
  page,
  request,
}) => {
  const tree = await (await publishedFiles(request))<TreeFile>("tree.json");
  await openClock(page);
  const frames = await page.evaluate(() => window.__vstrain!.frames);
  await page.getByRole("group", { name: "Nhánh", exact: true }).getByLabel("Ẩn").check();
  await expect(page).toHaveURL(/l=clock&branches=hide/);
  await page.waitForFunction((before) => window.__vstrain!.frames > before, frames);
  await expect.poll(() => page.evaluate(() => window.__vstrain!.stats!.branchesDrawn)).toBe(0);
  expect(await page.evaluate(() => window.__vstrain!.stats!.tipsDrawn)).toBeGreaterThan(0);
  // Nhánh không vẽ thì không chọn được: rê vào giữa các nhánh lớn không ra bảng của nhánh nào.
  const big = tree.descendants
    .map((count, node) => [node, count])
    .filter(([node, count]) => node > 0 && count >= 20)
    .slice(0, 15)
    .map(([node]) => node);
  for (const node of big) {
    const at = await page.evaluate((one) => window.__vstrain!.branchPoint(one), node);
    if (!at) continue;
    await page.mouse.move(at.x, at.y);
    await expect(page.locator(".hover-panel", { hasText: "Số con cháu" })).toHaveCount(0);
  }
  await page.mouse.move(0, 0);

  await page.getByRole("group", { name: "Đường hồi quy" }).getByLabel("Ẩn").check();
  await expect(page).toHaveURL(/l=clock&branches=hide&regression=hide/);
  await expect.poll(() => page.evaluate(() => window.__vstrain!.regression())).toBeNull();

  // Bố cục khác không ghi hai tham số này, nhưng vẫn nhớ chúng.
  await page.getByRole("group", { name: "Bố cục" }).getByLabel("Chữ nhật").check();
  await expect.poll(() => query(page)).not.toMatch(/l=|branches|regression/);
  await page.getByRole("group", { name: "Bố cục" }).getByLabel("Đồng hồ").check();
  await expect(page).toHaveURL(/l=clock&branches=hide&regression=hide/);

  // Link mang hai tham số đó mở ra đúng như vậy.
  await openClock(page, "&branches=hide&regression=hide");
  await expect(page.getByRole("group", { name: "Nhánh", exact: true }).getByLabel("Ẩn")).toBeChecked();
  expect(await page.evaluate(() => window.__vstrain!.regression())).toBeNull();
});

test("a slanted branch shows its panel on hover, zooms on click, and opens its details on shift + click (K4)", async ({
  page,
  request,
}) => {
  const tree = await (await publishedFiles(request))<TreeFile>("tree.json");
  await openClock(page);
  const panel = page.locator(".hover-panel");
  const candidates = tree.descendants
    .map((count, node) => [node, count])
    .filter(([node, count]) => node > 0 && count >= 20 && count <= tree.tipNode.length / 4)
    .sort((a, b) => b[1] - a[1])
    .map(([node]) => node);

  const everyTip = Array.from({ length: tree.tipNode.length }, (_, tip) => tip);
  // Rộng cộng cao của khung bao các tip (đang trên màn hình) trong danh sách.
  const extent = (tips: number[]) =>
    page.evaluate((list) => {
      const points = list.map((tip) => window.__vstrain!.tipPoint(tip)).filter((point) => point !== null);
      const xs = points.map((point) => point.x);
      const ys = points.map((point) => point.y);
      return Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys);
    }, tips);
  const whole = await extent(everyTip);

  // Ở bố cục clock các nhánh chéo cắt nhau: lấy nhánh đầu tiên mà điểm giữa của nó chỉ thuộc về nó, và clade của nó
  // chưa chiếm gần hết khung (phóng tới khung bao của clade thì mới thấy khác).
  let node = -1;
  let point = { x: 0, y: 0 };
  for (const candidate of candidates.slice(0, 15)) {
    const at = await page.evaluate((one) => window.__vstrain!.branchPoint(one), candidate);
    if (!at) continue;
    const below = await page.evaluate((one) => window.__vstrain!.tipsBelow(one), candidate);
    if ((await extent(below)) > 0.7 * whole) continue;
    await page.mouse.move(at.x, at.y);
    const text = await panel.textContent({ timeout: 1000 }).catch(() => null);
    if (text?.includes(`Số con cháu: ${vi(tree.descendants[candidate])}`)) {
      node = candidate;
      point = at;
      break;
    }
  }
  expect(node, "a branch of a useful size can be pointed at").toBeGreaterThan(0);

  const onScreen = (tips: number[]) =>
    page.evaluate((list) => list.filter((tip) => window.__vstrain!.tipPoint(tip) !== null).length, tips);
  const clade = await page.evaluate((one) => window.__vstrain!.tipsBelow(one), node);
  // Bấm thì phóng tới clade theo cả hai chiều: clade to ra và vẫn trọn trên màn hình. Tip ngoài clade mà nằm trong
  // khung bao của nó vẫn hiện, nên không đếm tip của cả cây.
  const before = await extent(clade);
  await page.mouse.click(point.x, point.y);
  await expect.poll(() => extent(clade)).toBeGreaterThan(1.2 * before);
  expect(await onScreen(clade)).toBe(clade.length);

  const again = (await page.evaluate((one) => window.__vstrain!.branchPoint(one), node))!;
  await page.keyboard.down("Shift");
  await page.mouse.click(again.x, again.y);
  await page.keyboard.up("Shift");
  await expect(page.getByRole("dialog", { name: "Nhánh trong" })).toBeVisible();
});

test("the zoom buttons zoom both ways at once in the clock layout (K1)", async ({ page }) => {
  await openClock(page);
  const frame = (await page.locator(".tree__canvas").boundingBox())!;
  const middle = { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 };
  // Tip đang hiện xa tâm khung theo cả hai chiều nhất mà vẫn còn trên màn hình sau khi phóng 1,6 lần.
  const pick = await page.evaluate(
    ({ x, y, width, height }) => {
      const hook = window.__vstrain!;
      let best = -1;
      let score = 0;
      for (let tip = 0; tip < hook.tipCount; tip++) {
        const at = hook.tipPoint(tip);
        if (!at) continue;
        const dx = Math.abs(at.x - x);
        const dy = Math.abs(at.y - y);
        if (dx > width / 4 || dy > height / 4) continue;
        if (Math.min(dx, dy) > score) {
          score = Math.min(dx, dy);
          best = tip;
        }
      }
      return best;
    },
    { ...middle, width: frame.width, height: frame.height },
  );
  expect(pick).toBeGreaterThanOrEqual(0);
  const before = (await page.evaluate((tip) => window.__vstrain!.tipPoint(tip), pick))!;

  await page.getByRole("button", { name: "Phóng to" }).click();

  await expect
    .poll(async () => {
      const after = await page.evaluate((tip) => window.__vstrain!.tipPoint(tip), pick);
      return after ? Math.abs(after.x - middle.x) / Math.abs(before.x - middle.x) : 0;
    })
    .toBeGreaterThan(1.3);
  const after = (await page.evaluate((tip) => window.__vstrain!.tipPoint(tip), pick))!;
  expect(Math.abs(after.y - middle.y) / Math.abs(before.y - middle.y)).toBeGreaterThan(1.3);
});
