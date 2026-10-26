import { expect, test, type Page } from "@playwright/test";

import { openTree, publishedFiles, vi } from "./support";

/**
 * Kịch bản "ngang Nextstrain" của viewer (`specs/SPEC-viewer-cum-dich.md`, việc 1: cụm dịch), trên build DENV1
 * thật: rê chuột vào nhánh thấy số mẫu, ngày và khoảng tin cậy, đột biến; bấm để phóng vào clade; Esc để lùi.
 */

interface TreeFile {
  tipNode: number[];
  numDate: (number | null)[];
  branchLabels: { clade: [number, string][]; aa: [number, string][] };
  descendants: number[];
}

interface MutationFile {
  nodes: [number, Record<string, string[]>][];
}

async function published(request: Parameters<typeof publishedFiles>[0]) {
  const read = await publishedFiles(request);
  return {
    tree: await read<TreeFile>("tree.json"),
    mutations: await read<MutationFile>("mutations.json"),
    tips: await read<{ accession: (string | null)[] }>("tips.json"),
  };
}

/** Các tip (chỉ số tip) của một clade đang nằm trong khung nhìn. */
async function tipsOnScreen(page: Page, tips: number[]): Promise<number> {
  return page.evaluate((list) => list.filter((tip) => window.__vietstrain!.tipPoint(tip) !== null).length, tips);
}

async function nextFrame(page: Page, action: () => Promise<void>): Promise<void> {
  const frames = await page.evaluate(() => window.__vietstrain!.frames);
  await action();
  await page.waitForFunction((before) => window.__vietstrain!.frames > before, frames);
}

test("hovering a branch shows its samples, inferred date with confidence and mutations; a click zooms into it", async ({
  page,
  request,
}) => {
  const data = await published(request);
  const tipCount = data.tree.tipNode.length;
  // Một clade có nhãn, đủ lớn để thấy rõ, nhưng không phải cả cây.
  const candidates = data.tree.branchLabels.clade.filter(
    ([node]) => node > 0 && data.tree.descendants[node] >= 20 && data.tree.descendants[node] < tipCount / 2,
  );
  expect(candidates.length, "the build has a labelled clade of a useful size").toBeGreaterThan(0);
  const [node] = candidates[0];
  const ownMutations = data.mutations.nodes.find(([at]) => at === node)?.[1] ?? {};
  const named = (ownMutations.nuc ?? []).filter((one) => /^[ACGT]\d+[ACGT]$/.test(one));

  const mutationRequests: string[] = [];
  page.on("request", (sent) => {
    if (sent.url().endsWith("/mutations.json")) mutationRequests.push(sent.url());
  });
  await openTree(page);
  expect(mutationRequests, "mutations are not loaded with the tree").toEqual([]);

  const point = await page.evaluate((at) => window.__vietstrain!.branchPoint(at), node);
  expect(point, "the branch is on screen in the fitted view").not.toBeNull();
  await page.mouse.move(point!.x, point!.y);
  // Bảng như `hover.js` của Auspice: số con cháu, đột biến, ngày suy luận và khoảng tin cậy của nó.
  const tooltip = page.getByRole("status");
  await expect(tooltip).toContainText(`Số con cháu: ${vi(data.tree.descendants[node])}`);
  await expect(tooltip).toContainText(/Ngày suy luận: \d{4}-\d{2}-\d{2}/);
  await expect(tooltip).toContainText(/Khoảng tin cậy của ngày: \(\d{4}-\d{2}-\d{2}, \d{4}-\d{2}-\d{2}\)/);
  await expect(tooltip).toContainText("Bấm để phóng vào clade");
  if (named.length > 0) {
    // Bảng liệt kê tối đa 5 đột biến mỗi loại, nên chỉ chắc chắn có ít nhất một trong số đó.
    await expect.poll(async () => (await tooltip.textContent()) ?? "").toMatch(new RegExp(named.join("|")));
  } else {
    await expect(tooltip).not.toContainText("Đang tải đột biến");
  }

  // Rê sang nhánh khác: mutations.json không bị tải lại.
  const other = await page.evaluate(() => window.__vietstrain!.branchPoint(1));
  if (other) await page.mouse.move(other.x, other.y);
  expect(mutationRequests).toHaveLength(1);

  // Bấm nhánh: mọi tip của clade nằm trong khung nhìn, phần còn lại của cây thì không còn đủ.
  const clade = await page.evaluate((at) => window.__vietstrain!.tipsBelow(at), node);
  expect(clade).toHaveLength(data.tree.descendants[node]);
  const everyTip = Array.from({ length: tipCount }, (_, tip) => tip);
  await nextFrame(page, () => page.mouse.click(point!.x, point!.y));
  expect(await tipsOnScreen(page, clade)).toBe(clade.length);
  expect(await tipsOnScreen(page, everyTip)).toBeLessThan(tipCount);

  // Esc quay lại khung nhìn cả cây.
  await nextFrame(page, () => page.keyboard.press("Escape"));
  expect(await tipsOnScreen(page, everyTip)).toBe(tipCount);

  // Phóng vào một clade rồi "Xem cả cây" cũng về khung nhìn cả cây; Esc sau đó không còn gì để lùi.
  await nextFrame(page, () => page.mouse.click(point!.x, point!.y));
  await nextFrame(page, () => page.getByRole("button", { name: "Xem cả cây" }).click());
  expect(await tipsOnScreen(page, everyTip)).toBe(tipCount);
});

test("zooming to the filtered samples brings every visible tip into view", async ({ page }) => {
  await openTree(page);
  const button = page.getByRole("button", { name: "Phóng vào phần đang lọc" });
  await expect(button).toBeDisabled();

  // Một genotype nhỏ (một clade): phóng vào phần đang lọc phải thu khung nhìn lại quanh clade đó.
  await page
    .locator(".legend")
    .getByRole("button", { name: /^DENV1\/III/ })
    .click();
  await expect(button).toBeEnabled();
  await nextFrame(page, () => button.click());

  const result = await page.evaluate(() => {
    const hook = window.__vietstrain!;
    const all = Array.from({ length: hook.tipCount }, (_, tip) => tip);
    const visible = all.filter((tip) => hook.isTipVisible(tip));
    return {
      visible: visible.length,
      onScreen: visible.filter((tip) => hook.tipPoint(tip) !== null).length,
      everyOnScreen: all.filter((tip) => hook.tipPoint(tip) !== null).length,
    };
  });
  expect(result.visible).toBeGreaterThan(0);
  expect(result.onScreen).toBe(result.visible);
  expect(result.everyOnScreen, "the view narrowed to the clade").toBeLessThan(result.visible * 3);
});

test("the details of a sample list its mutations from the root of the tree", async ({ page, request }) => {
  const data = await published(request);
  await openTree(page);
  // Tip có nhiều đột biến nt nhất trên nhánh của nó: chắc chắn có thay đổi so với gốc.
  const tipOfNode = new Map(data.tree.tipNode.map((node, tip) => [node, tip]));
  const [node] = data.mutations.nodes
    .filter(([at]) => tipOfNode.has(at))
    .sort((a, b) => (b[1].nuc?.length ?? 0) - (a[1].nuc?.length ?? 0))[0];
  const tip = tipOfNode.get(node)!;
  const accession = data.tips.accession[tip];
  expect(accession, "the tip is a GenBank record").not.toBeNull();

  // Mở mẫu bằng ô tìm kiếm, không rê chuột lên cây: chỉ bảng chi tiết có thể là thứ yêu cầu tải đột biến.
  await page.getByLabel("Tìm mẫu").fill(accession!);
  await page.getByRole("button", { name: new RegExp(accession!) }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Thay đổi so với gốc");
  await expect(dialog.locator(".node-detail__gene").first()).toHaveText("Nt");
  await expect(dialog.locator(".node-detail__mutation").first()).toHaveText(/^[A-Z-]\d+[A-Z-]$/);
});
