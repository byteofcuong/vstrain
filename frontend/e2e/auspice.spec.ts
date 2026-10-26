import { expect, test, type Page } from "@playwright/test";

import { detailValue, openTree, publishedFiles, SLUG, vi, type ColumnFile } from "./support";

/**
 * Cây hiển thị và thao tác như Auspice (`specs/SPEC-viewer-hien-thi-auspice.md`, A5, A7–A10), trên build DENV1 thật.
 * Node và tip được chọn từ chính các file publish, không chép cứng.
 */

interface TreeFile {
  parent: number[];
  tipNode: number[];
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
    tips: await read<{ displayName: string[]; accession: (string | null)[] }>("tips.json"),
    manifest: await read<{ columns: { key: string; title: { vi: string } }[] }>("manifest.json"),
    region: await read<ColumnFile>("col.region.json"),
  };
}

type Point = { x: number; y: number };

/** Màu (r, g, b) của canvas cây tại một điểm của trang. Canvas vẽ ở worker nên đọc qua hook debug. */
async function pixelAt(page: Page, point: Point): Promise<number[]> {
  return page.evaluate(({ x, y }) => window.__vietstrain!.pixelAt(x, y), point);
}

const lightness = ([r, g, b]: number[]) => r + g + b;

async function nextFrame(page: Page, action: () => Promise<void>): Promise<void> {
  const frames = await page.evaluate(() => window.__vietstrain!.frames);
  await action();
  await page.waitForFunction((before) => window.__vietstrain!.frames > before, frames);
}

async function onScreen(page: Page, tips: number[]): Promise<number> {
  return page.evaluate((list) => list.filter((tip) => window.__vietstrain!.tipPoint(tip) !== null).length, tips);
}

/** Node trong có đúng hai con, `min`–`max` tip, cả thân nhánh lẫn đoạn nối đang hiện; to trước. */
async function twoChildClades(page: Page, tree: TreeFile, min: number, max: number): Promise<number[]> {
  const children = new Map<number, number>();
  tree.parent.forEach((parent, node) => node > 0 && children.set(parent, (children.get(parent) ?? 0) + 1));
  const found = [...children]
    .filter(([node, count]) => node > 0 && count === 2)
    .map(([node]) => node)
    .filter((node) => tree.descendants[node] >= min && tree.descendants[node] <= max)
    .sort((a, b) => tree.descendants[b] - tree.descendants[a]);
  const shown: number[] = [];
  for (const node of found) {
    const both = await page.evaluate(
      (at) => window.__vietstrain!.branchPoint(at) !== null && window.__vietstrain!.teePoint(at) !== null,
      node,
    );
    if (both) shown.push(node);
    if (shown.length === 3) break;
  }
  return shown;
}

test("hovering a branch, or its vertical connector, redraws it in the emphasised colour (A5, A7)", async ({
  page,
  request,
}) => {
  const { tree } = await published(request);
  await openTree(page);
  // Màu "thường" của nhánh là màu khi đã tô theo cách tô mặc định: chờ chú giải của nó hiện ra.
  await page.locator(".legend__row").first().waitFor();
  const [node] = await twoChildClades(page, tree, 20, tree.tipNode.length / 2);
  expect(node, "a clade of a useful size is on screen").toBeDefined();
  const stem = (await page.evaluate((at) => window.__vietstrain!.branchPoint(at), node))!;
  const tee = (await page.evaluate((at) => window.__vietstrain!.teePoint(at), node))!;
  await page.mouse.move(0, 0);
  const plainStem = await pixelAt(page, stem);
  const plainTee = await pixelAt(page, tee);

  // Thân nhánh: bảng của đúng nhánh đó, màu nhấn (đậm hơn: bão hoà × 1,8, sáng ÷ 1,2).
  const panel = page.locator(".hover-panel");
  await nextFrame(page, () => page.mouse.move(stem.x, stem.y));
  await expect(panel).toContainText(`Số con cháu: ${vi(tree.descendants[node])}`);
  const hotStem = await pixelAt(page, stem);
  expect(hotStem).not.toEqual(plainStem);
  expect(lightness(hotStem)).toBeLessThan(lightness(plainStem));

  // Bảng neo ở điểm cuối của node (đầu đoạn nối), cách 10 px về phía giữa khung (`hover.js`).
  const box = (await panel.boundingBox())!;
  const frame = (await page.locator(".tree").boundingBox())!;
  if (tee.x < frame.x + frame.width / 2) expect(Math.abs(box.x - (tee.x + 10))).toBeLessThanOrEqual(1.5);
  else expect(Math.abs(box.x + box.width - (tee.x - 10))).toBeLessThanOrEqual(1.5);

  // Rời nhánh: màu cũ.
  await nextFrame(page, () => page.mouse.move(0, 0));
  await expect(panel).toHaveCount(0);
  expect(await pixelAt(page, stem)).toEqual(plainStem);

  // Đoạn nối dọc cũng là nhánh của node đó.
  await nextFrame(page, () => page.mouse.move(tee.x, tee.y));
  await expect(panel).toContainText(`Số con cháu: ${vi(tree.descendants[node])}`);
  expect(lightness(await pixelAt(page, tee))).toBeLessThan(lightness(plainTee));
  expect(lightness(await pixelAt(page, stem))).toBeLessThan(lightness(plainStem));
});

test("a pixel read right after a change shows the change, before the next frame would have drawn it (S6)", async ({
  page,
  request,
}) => {
  const { tree } = await published(request);
  await openTree(page);
  await page.locator(".legend__row").first().waitFor();
  const [node] = await twoChildClades(page, tree, 20, tree.tipNode.length / 2);
  expect(node, "a clade of a useful size is on screen").toBeDefined();
  const stem = (await page.evaluate((at) => window.__vietstrain!.branchPoint(at), node))!;
  await page.mouse.move(0, 0);
  const plain = await pixelAt(page, stem);

  // Rê chuột rồi đọc pixel trong cùng một tác vụ của trang: không khung hình nào của main thread chen vào giữa, nên
  // màu nhấn chỉ có mặt nếu hook debug vẽ ngay lần vẽ đang chờ trước khi hỏi worker.
  const hot = await page.evaluate(async ({ x, y }) => {
    const canvas = document.querySelector<HTMLCanvasElement>(".tree__canvas")!;
    const init = { clientX: x, clientY: y, bubbles: true, pointerId: 1, pointerType: "mouse", isPrimary: true };
    canvas.dispatchEvent(new PointerEvent("pointermove", init));
    return window.__vietstrain!.pixelAt(x, y);
  }, stem);

  expect(lightness(hot)).toBeLessThan(lightness(plain));
});

test("a click on the branch at the root of the view zooms out; shift + click opens its details (A8)", async ({
  page,
  request,
}) => {
  const { tree } = await published(request);
  const everyTip = Array.from({ length: tree.tipNode.length }, (_, tip) => tip);
  await openTree(page);
  const [node] = await twoChildClades(page, tree, 20, tree.tipNode.length / 4);
  expect(node, "a clade of a useful size is on screen").toBeDefined();
  const clade = await page.evaluate((at) => window.__vietstrain!.tipsBelow(at), node);

  // Bấm: phóng vào clade.
  const point = (await page.evaluate((at) => window.__vietstrain!.branchPoint(at), node))!;
  await nextFrame(page, () => page.mouse.click(point.x, point.y));
  expect(await onScreen(page, clade)).toBe(clade.length);
  const zoomed = await onScreen(page, everyTip);
  expect(zoomed).toBeLessThan(everyTip.length);

  // Nhánh đó giờ là gốc của khung nhìn: bảng nói bấm để lùi ra, và bấm thì khung nhìn rộng ra.
  const root = await page.evaluate((at) => window.__vietstrain!.branchPoint(at), node);
  expect(root, "the branch at the root of the view is on screen").not.toBeNull();
  await page.mouse.move(root!.x, root!.y);
  await expect(page.locator(".hover-panel")).toContainText("Bấm để lùi ra clade cha");
  await nextFrame(page, () => page.mouse.click(root!.x, root!.y));
  expect(await onScreen(page, everyTip)).toBeGreaterThan(zoomed);
  expect(await onScreen(page, clade)).toBe(clade.length);

  // Shift + bấm: bảng chi tiết của nhánh, khung nhìn không đổi.
  const before = await onScreen(page, everyTip);
  const again = (await page.evaluate((at) => window.__vietstrain!.branchPoint(at), node))!;
  await page.keyboard.down("Shift");
  await page.mouse.click(again.x, again.y);
  await page.keyboard.up("Shift");
  const dialog = page.getByRole("dialog", { name: "Nhánh trong" });
  await expect(dialog).toBeVisible();
  await expect(detailValue(page, "Số tip")).toHaveText(vi(tree.descendants[node]));
  await expect(detailValue(page, "Ngày suy luận")).toHaveText(/^\d{4}-\d{2}-\d{2}$/);
  await expect(dialog).toContainText(/Đột biến trên nhánh|Không có đột biến trên nhánh/);
  expect(await onScreen(page, everyTip)).toBe(before);

  // Bấm ra ngoài bảng thì đóng.
  const cover = page.locator(".node-detail");
  const size = (await cover.boundingBox())!;
  await cover.click({ position: { x: 5, y: size.height - 5 } });
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("clicking a tip opens its details over the tree, which keeps only that tip until closed (A9)", async ({
  page,
  request,
}) => {
  const { tree, tips, manifest, region } = await published(request);
  const total = tree.tipNode.length;
  const everyTip = Array.from({ length: total }, (_, k) => k);
  await openTree(page);
  // Phóng vào một clade nhỏ để các tip tách nhau ra, rồi bấm vào tip đầu tiên của nó.
  const [node] = await twoChildClades(page, tree, 4, 30);
  expect(node, "a small clade is on screen").toBeDefined();
  const point = (await page.evaluate((at) => window.__vietstrain!.branchPoint(at), node))!;
  await nextFrame(page, () => page.mouse.click(point.x, point.y));
  const tip = (await page.evaluate((at) => window.__vietstrain!.tipsBelow(at), node))[0];
  const at = (await page.evaluate((k) => window.__vietstrain!.tipPoint(k), tip))!;
  await page.mouse.move(at.x, at.y);
  await expect(page.locator(".hover-panel__heading")).toHaveText(tips.displayName[tip]);
  await expect(page.locator(".hover-panel")).toContainText("Bấm vào tip để xem thêm");

  await page.mouse.click(at.x, at.y);
  const dialog = page.getByRole("dialog", { name: tips.displayName[tip] });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Bấm ra ngoài bảng này để quay lại cây");
  await expect(dialog).toContainText(/Thay đổi so với gốc|Không có thay đổi so với gốc/);
  // Mọi trait của build có giá trị ở tip được liệt kê, kể cả cột không dùng để tô (cây đang tô theo genotype).
  // `region` không được bản đồ hay cách tô mặc định tải sẵn: chỉ có khi bảng xin mọi cột.
  const code = region.codes[region.scope === "node" ? tree.tipNode[tip] : tip];
  if (code >= 0) {
    const title = manifest.columns.find((column) => column.key === "region")!.title.vi;
    await expect(detailValue(page, title)).toContainText((region.labels ?? region.values)[code]);
  }
  // Cây chỉ còn tip đó; số đếm của trang giữ bộ lọc của trang.
  await expect.poll(() => page.evaluate(() => window.__vietstrain!.stats!.tipsVisible)).toBe(1);
  await expect(page.getByText(`Đang hiện ${vi(total)} trong ${vi(total)} mẫu`)).toBeVisible();

  // Esc đóng bảng, không lùi khung nhìn đang phóng, kể cả khi người dùng bàn phím đã đưa tiêu điểm về canvas.
  await expect(dialog).toBeFocused();
  const zoomed = await onScreen(page, everyTip);
  await page.getByRole("img", { name: /Cây phát sinh loài/ }).focus();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__vietstrain!.stats!.tipsVisible)).toBe(total);
  expect(await onScreen(page, everyTip)).toBe(zoomed);
});

test("a mutation in the details colours the tree by that position; the copy button writes TSV (A10)", async ({
  page,
  context,
  request,
}) => {
  const { tree, mutations, tips } = await published(request);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // Tip có nhiều đột biến nt nhất trên nhánh của nó, và có accession để tìm.
  const tipOfNode = new Map(tree.tipNode.map((node, tip) => [node, tip]));
  const [node] = mutations.nodes
    .filter(([at]) => tipOfNode.has(at) && tips.accession[tipOfNode.get(at)!] !== null)
    .sort((a, b) => (b[1].nuc?.length ?? 0) - (a[1].nuc?.length ?? 0))[0];
  const tip = tipOfNode.get(node)!;
  await openTree(page);
  await page.getByLabel("Tìm mẫu").fill(tips.accession[tip]!);
  await page.getByRole("button", { name: new RegExp(tips.accession[tip]!) }).click();
  const dialog = page.getByRole("dialog", { name: tips.displayName[tip] });
  await expect(dialog).toContainText("Thay đổi so với gốc");

  const copy = dialog.getByRole("button", { name: "Bấm để chép mọi thay đổi dạng TSV" });
  await copy.click();
  const tsv = await page.evaluate(() => navigator.clipboard.readText());
  // Clipboard của Windows trả về dòng kết thúc bằng CRLF.
  const lines = tsv.split(/\r?\n/);
  expect(lines[0]).toMatch(/^nuc\t(changes|reversionsToRoot|gaps|ns)\t/);
  for (const line of lines) expect(line).toMatch(/^[^\t]+\t[A-Za-z]+\t.+$/);

  const first = dialog.getByRole("button", { name: /^[A-Z*-]\d+[A-Z*-]$/ }).first();
  const text = (await first.textContent())!;
  expect(tsv).toContain(text);
  await first.click();
  // Nt là gen đầu: đột biến đầu tiên là của chuỗi nucleotide.
  const position = Number(/\d+/.exec(text)![0]);
  await expect(page.getByLabel("Tô màu theo")).toHaveValue(`gt-nuc_${position}`);
  await expect(page).toHaveURL(new RegExp(`c=gt-nuc_${position}`));
});

test("on a narrow screen the details start below the tree buttons, which stay usable", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openTree(page);
  const name = await page.evaluate(() => window.__vietstrain!.tipName(0));
  await page.goto(`/#/d/${SLUG}?s=${encodeURIComponent(name)}`);
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const bar = (await page.locator(".tree__bar").boundingBox())!;
  const panel = (await dialog.boundingBox())!;
  expect(panel.y).toBeGreaterThanOrEqual(bar.y + bar.height);
  await expect(page.getByRole("button", { name: "Sao chép liên kết" })).toBeEnabled();
});
