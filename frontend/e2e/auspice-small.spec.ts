import { expect, test, type Page } from "@playwright/test";

import { publishedFiles, TREE } from "./support";

/** Các chức năng Auspice nhỏ (Phase 48, `specs/SPEC-viewer-auspice-nho.md`), trên build DENV1 thật. */

async function open(page: Page, query = ""): Promise<void> {
  await page.goto(`${TREE}${query}`);
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
}

const labelsDrawn = (page: Page) => page.evaluate(() => window.__vstrain!.stats!.branchLabelsDrawn);

test("show all labels draws every label of the visible branches, and is written in the link (N1)", async ({ page }) => {
  await open(page, "?branchLabel=aa");
  await expect.poll(() => labelsDrawn(page)).toBeGreaterThan(0);
  const some = await labelsDrawn(page);

  await page.getByLabel("Hiện mọi nhãn").check();

  await expect.poll(() => labelsDrawn(page)).toBeGreaterThan(some);
  await expect(page).toHaveURL(/[?&]showBranchLabels=all/);
  const all = await labelsDrawn(page);
  await page.reload();
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
  await expect(page.getByLabel("Hiện mọi nhãn")).toBeChecked();
  await expect.poll(() => labelsDrawn(page)).toBe(all);

  await page.getByLabel("Hiện mọi nhãn").uncheck();
  await expect.poll(() => labelsDrawn(page)).toBe(some);
});

test("the genotype entry of the colouring takes a gene and positions, and refuses positions that are not in it (N2)", async ({
  page,
}) => {
  await open(page);
  const colorBy = page.getByLabel("Tô màu theo");
  await colorBy.selectOption({ label: "Kiểu gen…" });
  await page.getByLabel("Gen", { exact: true }).selectOption("E");
  const positions = page.getByLabel("Vị trí", { exact: true });

  await positions.fill("0");
  await expect(page.getByText("Vị trí là số nguyên từ 1 tới 495, cách nhau bằng dấu phẩy.")).toBeVisible();
  await page.waitForTimeout(600);
  await expect(colorBy).toHaveValue("pick:genotype");

  await positions.fill("160");
  await expect(colorBy).toHaveValue("gt-E_160");
  await expect(page).toHaveURL(/[?&]c=gt-E_160(&|$)/);

  await open(page, "?c=gt-E_160,161");
  await expect(page.getByLabel("Gen", { exact: true })).toHaveValue("E");
  await expect(page.getByLabel("Vị trí", { exact: true })).toHaveValue("160,161");
});

interface Saved {
  name: string;
  text: string;
}

type SavingWindow = Window & { __saved?: Promise<Saved>[] };

/** Bắt file mà trang lưu bằng một liên kết `blob:`, như `download.spec.ts`. */
async function captureSaves(page: Page): Promise<void> {
  await page.evaluate(() => {
    const target = window as SavingWindow;
    target.__saved = [];
    const blobs = new Map<string, Blob>();
    const createObjectURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (object: Blob | MediaSource) => {
      const url = createObjectURL(object);
      if (object instanceof Blob) blobs.set(url, object);
      return url;
    };
    const original = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      const blob = blobs.get(this.href);
      if (!this.download || !blob) return original.call(this);
      const name = this.download;
      target.__saved!.push(blob.text().then((text) => ({ name, text })));
    };
  });
}

test("the diversity panel downloads as the TSV of Auspice, one row per bar on show (N3)", async ({ page }) => {
  await open(page, "?d=tree,entropy");
  const bars = page.locator(".entropy__bar");
  await expect.poll(() => bars.count()).toBeGreaterThan(0);
  const shown = await bars.evaluateAll((elements) =>
    elements.map((element) => [
      Number(element.getAttribute("data-position")),
      Number(element.getAttribute("data-value")),
    ]),
  );
  await captureSaves(page);

  await page.getByRole("button", { name: "Tải về" }).click();
  const dialog = page.getByRole("dialog", { name: "Tải về" });
  await dialog.getByRole("button", { name: /Đa dạng di truyền \(TSV\)/ }).click();
  await page.waitForFunction(() => (window as SavingWindow).__saved!.length > 0);
  const saved = await page.evaluate(() => (window as SavingWindow).__saved![0]);

  expect(saved.name).toMatch(/^vstrain_dengue-denv1_\d{4}-\d{2}-\d{2}_diversity\.tsv$/);
  const [header, ...rows] = saved.text
    .trimEnd()
    .split("\n")
    .map((line) => line.split("\t"));
  expect(header).toEqual(["gene", "position", "entropy"]);
  expect(rows.length).toBe(shown.length);
  rows.forEach(([gene, position, value], index) => {
    expect(gene).toBe("E");
    expect(Number(position)).toBe(shown[index][0]);
    expect(value).toMatch(/^\d+\.\d{3}$/);
    // Panel ghi bốn chữ số thập phân, file ghi ba (toFixed(3) như Auspice).
    expect(Number(value)).toBeCloseTo(shown[index][1], 2);
  });
});

test("the panels stack on full and sit in two equal columns on grid, and the choice is in the link (N4)", async ({
  page,
}) => {
  await open(page, "?p=full&d=tree,map,frequencies");
  const box = async (selector: string) => (await page.locator(selector).first().boundingBox())!;
  const [tree, map] = [await box(".tree"), await box(".context")];
  expect(map.y).toBeGreaterThanOrEqual(tree.y + tree.height - 1);
  expect(Math.abs(map.width - tree.width)).toBeLessThan(2);

  await page.getByRole("group", { name: "Bố cục panel" }).getByText("Lưới", { exact: true }).click();
  await expect(page).toHaveURL(/[?&]p=grid/);
  await expect
    .poll(async () => {
      const [left, right] = [await box(".tree"), await box(".context")];
      return Math.abs(left.width - right.width) < 2 && Math.abs(left.y - right.y) < 2;
    })
    .toBe(true);

  await page.getByRole("group", { name: "Bố cục panel" }).getByText("Lai", { exact: true }).click();
  await expect(page).not.toHaveURL(/[?&]p=/);
});

test("the date slider starts at the date of the root, and pulled to the start it hides no tip (N5)", async ({
  page,
  request,
}) => {
  const tree = await (await publishedFiles(request))<{ numDate: number[]; tipNode: number[] }>("tree.json");
  const firstTip = Math.min(...tree.tipNode.map((node) => tree.numDate[node]));
  await open(page);

  // Mốc đầu là năm của ngày gốc trừ 0,01 năm, sớm hơn tip sớm nhất.
  const start = await page.locator(".date-slider__dates span").first().textContent();
  // Nhãn ghi dd/mm/yyyy (P73): năm là bốn chữ số cuối.
  expect(Number(start!.slice(-4))).toBe(Math.floor(tree.numDate[0] - 0.01));
  expect(Number(start!.slice(-4))).toBeLessThan(Math.floor(firstTip));

  // Kéo đầu "từ" về đầu thanh: không tip nào bị lọc.
  await page.getByLabel("Từ ngày", { exact: true }).fill("2015-01-01");
  await expect.poll(() => page.evaluate(() => window.__vstrain!.stats!.tipsVisible)).toBeLessThan(tree.tipNode.length);
  const from = page.getByRole("slider", { name: "Kéo ngày bắt đầu" });
  await from.focus();
  await page.keyboard.press("Home");
  await expect.poll(() => page.evaluate(() => window.__vstrain!.stats!.tipsVisible)).toBe(tree.tipNode.length);
});
