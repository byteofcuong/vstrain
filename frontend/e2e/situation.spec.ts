import { expect, test, type Page } from "@playwright/test";

import { openTree, publishedFiles, vi, type ColumnFile } from "./support";

/**
 * Kịch bản "ngang Nextstrain" của viewer (`specs/SPEC-viewer-tinh-hinh.md`, việc 2: tình hình), trên build DENV1
 * thật: tần suất theo thời gian, lọc theo tác giả, tìm theo thuộc tính, tô theo ngày. Số mong đợi tính thẳng từ các
 * file của bản publish.
 */

interface Manifest {
  columns: { key: string; title: { vi: string } }[];
}

async function published(request: Parameters<typeof publishedFiles>[0]) {
  const read = await publishedFiles(request);
  return {
    manifest: await read<Manifest>("manifest.json"),
    tree: await read<{ tipNode: number[] }>("tree.json"),
    tips: await read<{ displayName: string[]; accession: (string | null)[]; authors: (string | null)[] }>("tips.json"),
    clade: await read<ColumnFile>("col.clade.json"),
    country: await read<ColumnFile>("col.country.json"),
    frequencies: await read<{ pivots: number[]; tips: number[][] }>("frequencies.json"),
  };
}

type Data = Awaited<ReturnType<typeof published>>;

/** Mã của từng tip trong một cột (cột theo node đọc mã ở node của tip). */
function tipCodes(data: Data, column: ColumnFile): number[] {
  return data.tree.tipNode.map((node, tip) => column.codes[column.scope === "node" ? node : tip]);
}

const percent = new Intl.NumberFormat("vi-VN", {
  style: "percent",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** Phần trăm của từng genotype ở một pivot trên các tip được tính, như `computeMatrixFromRawData` của Auspice. */
function shares(data: Data, included: boolean[], pivot: number): Map<string, string> {
  const labels = data.clade.labels ?? data.clade.values;
  const codes = tipCodes(data, data.clade);
  const sums = new Map<string, number>();
  let total = 0;
  included.forEach((counted, tip) => {
    if (!counted) return;
    const value = data.frequencies.tips[tip][pivot];
    const label = codes[tip] < 0 ? "Chưa gán" : labels[codes[tip]];
    sums.set(label, (sums.get(label) ?? 0) + value);
    total += value;
  });
  const result = new Map<string, string>();
  if (total <= 1e-7) return result;
  for (const [label, sum] of sums) if (sum / total > 0) result.set(label, percent.format(sum / total));
  return result;
}

/** Pivot mà các tip được tính có tổng tần suất lớn nhất: nơi panel có nhiều điều để đọc nhất. */
function busiestPivot(data: Data, included: boolean[]): number {
  const totals = data.frequencies.pivots.map((_, pivot) =>
    included.reduce((sum, counted, tip) => sum + (counted ? data.frequencies.tips[tip][pivot] : 0), 0),
  );
  return totals.indexOf(Math.max(...totals));
}

async function visibleTips(page: Page): Promise<boolean[]> {
  return page.evaluate(() => {
    const hook = window.__vietstrain!;
    return Array.from({ length: hook.tipCount }, (_, tip) => hook.isTipVisible(tip));
  });
}

/** Đưa con trỏ của panel tới một pivot bằng bàn phím, rồi đọc chú thích: nhãn → phần trăm. */
async function readAt(page: Page, pivot: number, pivotCount: number): Promise<Map<string, string>> {
  const panel = page.getByRole("region", { name: "Tần suất theo thời gian" });
  const slider = panel.getByRole("slider");
  // Panel tính lại 500 ms sau khi bộ lọc đứng yên (như Auspice): đọc số khi nó đã tính xong.
  await expect(panel).not.toHaveAttribute("aria-busy", "true");
  await slider.focus();
  await slider.press("End");
  for (let step = pivotCount - 1; step > pivot; step--) await slider.press("ArrowLeft");
  await expect(slider).toHaveAttribute("aria-valuenow", String(pivot));
  const readout = panel.getByRole("status");
  await expect(readout.locator("strong")).toHaveText((await slider.getAttribute("aria-valuetext"))!);
  const rows = await readout
    .locator("li")
    .evaluateAll((items) =>
      items.map((item) => [
        item.querySelector(".frequencies__label")!.textContent!,
        item.querySelector(".frequencies__share")!.textContent!,
      ]),
    );
  return new Map(rows as [string, string][]);
}

/** Chú thích liệt kê tối đa 12 giá trị: mọi dòng hiện ra phải khớp, và đủ số dòng. */
function expectReadout(shown: Map<string, string>, expected: Map<string, string>): void {
  expect(expected.size, "the chosen pivot has something to show").toBeGreaterThan(0);
  expect(shown.size).toBe(Math.min(12, expected.size));
  for (const [label, share] of shown) expect([label, share]).toEqual([label, expected.get(label)]);
}

test("the frequency panel shares out the samples of Vietnam by genotype, then every sample, then the filtered ones", async ({
  page,
  request,
}) => {
  const data = await published(request);
  const pivotCount = data.frequencies.pivots.length;
  const countryCodes = tipCodes(data, data.country);
  const vietnam = data.country.values.indexOf("Vietnam");
  const home = countryCodes.map((code) => code === vietnam);

  const asked: string[] = [];
  page.on("request", (sent) => {
    if (sent.url().endsWith("/frequencies.json")) asked.push(sent.url());
  });
  await openTree(page);
  expect(asked, "frequencies are not loaded with the tree").toEqual([]);

  await page.getByRole("group", { name: "Tần suất", exact: true }).getByLabel("Hiện").check();
  const panel = page.getByRole("region", { name: "Tần suất theo thời gian" });
  await expect(panel.getByRole("slider")).toBeVisible();
  expect(asked).toHaveLength(1);

  // Mặc định: chỉ mẫu Việt Nam.
  await expect(panel.getByRole("group", { name: "Tính trên" }).getByLabel("Mẫu Việt Nam")).toBeChecked();
  const atHome = busiestPivot(data, home);
  expectReadout(await readAt(page, atHome, pivotCount), shares(data, home, atHome));

  // Toàn bộ mẫu.
  await panel.getByRole("group", { name: "Tính trên" }).getByLabel("Toàn bộ").check();
  const everyTip = home.map(() => true);
  const anywhere = busiestPivot(data, everyTip);
  expectReadout(await readAt(page, anywhere, pivotCount), shares(data, everyTip, anywhere));

  // Lọc theo quốc gia khác Việt Nam nhiều mẫu nhất: "Toàn bộ" tính đúng các mẫu đang hiện; "Mẫu Việt Nam" không
  // còn mẫu nào.
  const counts = data.country.values.map((_, code) => countryCodes.filter((one) => one === code).length);
  counts[vietnam] = -1;
  const other = counts.indexOf(Math.max(...counts));
  const label = (data.country.labels ?? data.country.values)[other];
  const title = data.manifest.columns.find((column) => column.key === "country")!.title.vi;
  const filter = page.getByRole("region", { name: "Lọc theo thuộc tính" });
  await filter.getByLabel("Lọc theo thuộc tính").selectOption({ label: title });
  await filter.getByPlaceholder("Tìm giá trị…").fill(label);
  await filter.getByRole("button", { name: new RegExp(`^${label}`) }).click();
  await expect(page.getByText(`Đang hiện ${vi(counts[other])} trong`)).toBeVisible();

  const visible = await visibleTips(page);
  const filtered = busiestPivot(data, visible);
  expectReadout(await readAt(page, filtered, pivotCount), shares(data, visible, filtered));

  await panel.getByRole("group", { name: "Tính trên" }).getByLabel("Mẫu Việt Nam").check();
  await expect(panel.getByText("Không có mẫu nào đang hiện trong phạm vi này.")).toBeVisible();
});

test("filtering by two authors shows exactly the samples credited to either of them", async ({ page, request }) => {
  const data = await published(request);
  const byAuthor = new Map<string, number>();
  for (const authors of data.tips.authors) if (authors) byAuthor.set(authors, (byAuthor.get(authors) ?? 0) + 1);
  const [first, second] = [...byAuthor].sort((a, b) => b[1] - a[1]);
  expect(second, "the build credits at least two groups of authors").toBeDefined();
  await openTree(page);

  const filter = page.getByRole("region", { name: "Lọc theo thuộc tính" });
  await filter.getByLabel("Lọc theo thuộc tính").selectOption({ label: "Tác giả" });
  for (const [authors] of [first, second]) {
    await filter.getByPlaceholder("Tìm giá trị…").fill(authors);
    await filter.getByRole("button", { name: authors }).first().click();
  }

  const total = data.tips.authors.length;
  await expect(page.getByText(`Đang hiện ${vi(first[1] + second[1])} trong ${vi(total)} mẫu`)).toBeVisible();
  const visible = await visibleTips(page);
  expect(visible.every((shown, tip) => shown === [first[0], second[0]].includes(data.tips.authors[tip]!))).toBe(true);
});

test("searching for a trait value and picking a result brings that sample into view and opens it", async ({
  page,
  request,
}) => {
  const data = await published(request);
  // Nhóm tác giả ít mẫu nhất mà không nằm trong tên hay accession của mẫu nào (mẫu khớp theo tên được liệt kê
  // riêng), và không nằm trong một nhóm tác giả khác.
  const groups = [...new Set(data.tips.authors.filter((one): one is string => one !== null))];
  const contains = (text: string | null, part: string) => text?.toLowerCase().includes(part.toLowerCase()) ?? false;
  const wanted = groups
    .filter((authors) => groups.filter((other) => contains(other, authors)).length === 1)
    .filter((authors) => !data.tips.displayName.some((name) => contains(name, authors)))
    .filter((authors) => !data.tips.accession.some((accession) => contains(accession, authors)))
    .map((authors) => ({ authors, tips: data.tips.authors.flatMap((one, tip) => (one === authors ? [tip] : [])) }))
    .sort((a, b) => a.tips.length - b.tips.length)[0];
  expect(wanted, "some group of authors can be searched for").toBeDefined();
  await openTree(page);

  await page.getByLabel("Tìm mẫu").fill(wanted.authors);
  // Kết quả theo thứ tự tip: kết quả đầu là tip đầu tiên của nhóm tác giả đó.
  const results = page.getByRole("button", { name: `Tác giả: ${wanted.authors}` });
  await expect(results).toHaveCount(Math.min(12, wanted.tips.length));
  await results.first().click();

  const tip = wanted.tips[0];
  await expect(page.getByRole("dialog", { name: data.tips.displayName[tip] })).toBeVisible();
  await expect.poll(() => page.evaluate((at) => window.__vietstrain!.tipPoint(at) !== null, tip)).toBe(true);
  expect(await page.evaluate((at) => window.__vietstrain!.isTipVisible(at), tip)).toBe(true);
});

test("coloring by date gives a legend of date ranges, open at both ends", async ({ page }) => {
  await openTree(page);
  await page.getByLabel("Tô màu theo").selectOption({ label: "Ngày (trên cây)" });

  const rows = page.locator(".legend__row--static");
  await expect(rows.first()).toBeVisible();
  const texts = await rows.allTextContents();
  expect(texts.length).toBeGreaterThanOrEqual(2);
  expect(texts.length).toBeLessThanOrEqual(10);
  expect(texts[0]).toMatch(/^trước \d{4}-\d{2}-\d{2}$/);
  expect(texts.at(-1)).toMatch(/^từ \d{4}-\d{2}-\d{2}$/);
  for (const middle of texts.slice(1, -1)) expect(middle).toMatch(/^\d{4}-\d{2}-\d{2} – \d{4}-\d{2}-\d{2}$/);
  // Các khoảng nối tiếp nhau: đầu của dòng sau là cuối của dòng trước.
  const bounds = texts.map((text) => text.match(/\d{4}-\d{2}-\d{2}/g)!);
  for (let i = 1; i < bounds.length; i++) expect(bounds[i][0]).toBe(bounds[i - 1].at(-1));
});

test("the frequency chart stacks the streams like Auspice, labels the thick ones, explains a stream on hover, and can show raw shares (F1–F3)", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await openTree(page);
  await page.getByRole("group", { name: "Tần suất", exact: true }).getByLabel("Hiện").check();
  const panel = page.getByRole("region", { name: "Tần suất theo thời gian" });
  await panel.getByRole("group", { name: "Tính trên" }).getByLabel("Toàn bộ").check();
  const streams = panel.locator("path.frequencies__stream");
  // Dải bằng 0 (giá trị của legend không có mẫu nào trong phạm vi) vẫn được vẽ, như Auspice, nhưng không thấy được.
  await expect.poll(() => streams.count()).toBeGreaterThan(1);
  await expect(panel).not.toHaveAttribute("aria-busy", "true");

  // F1: từ dưới lên, theo thứ tự legend đảo ngược: giá trị đầu của legend nằm trên cùng (bỏ "không gán").
  const legend = await page.locator(".legend__label").allTextContents();
  const drawn = (await streams.evaluateAll((paths) => paths.map((path) => path.getAttribute("data-label")!))).filter(
    (label) => label !== "Chưa gán",
  );
  const order = legend.filter((label) => drawn.includes(label)).reverse();
  expect(drawn).toEqual(order);
  // Dải dày có nhãn chữ trắng nằm trên hình.
  const labels = panel.locator("text.frequencies__stream-label");
  expect(await labels.count()).toBeGreaterThan(0);
  expect(await labels.first().evaluate((text) => getComputedStyle(text).fill)).toBe("rgb(255, 255, 255)");

  // F2: rê chuột vào giữa dải dày nhất: đường dọc 4 px và ô chú thích ba dòng.
  const thickest = await labels.first().boundingBox();
  await page.mouse.move(thickest!.x + thickest!.width / 2, thickest!.y + thickest!.height / 2);
  const tooltip = panel.locator(".frequencies__tooltip");
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText("Thời điểm:");
  await expect(tooltip).toContainText("Tần suất:");
  expect(await panel.locator("line.frequencies__hover").getAttribute("stroke-width")).toBe("4");

  // F3: tắt chuẩn hoá khi đang lọc: có mốc mà tổng các dải dưới 100% (phần của mọi mẫu trong phạm vi), và lựa chọn
  // không lên URL.
  const filter = page.getByRole("region", { name: "Lọc theo thuộc tính" });
  await filter.getByLabel("Lọc theo thuộc tính").selectOption({ label: "Genotype (Nextstrain)" });
  await filter.getByPlaceholder("Tìm giá trị…").fill("DENV1/I");
  await filter
    .getByRole("button", { name: /^DENV1\/I\s/ })
    .first()
    .click();
  await page.getByRole("group", { name: "Chuẩn hoá tần suất" }).getByLabel("Tắt").check();
  await expect(panel).not.toHaveAttribute("aria-busy", "true");
  const slider = panel.getByRole("slider");
  const total = async () =>
    (await panel.getByRole("status").locator(".frequencies__share").allTextContents())
      .map((text) => Number(text.replace("%", "").replace(",", ".")))
      .reduce((sum, value) => sum + value, 0);
  await slider.focus();
  await slider.press("End");
  const pivots = Number(await slider.getAttribute("aria-valuemax")) + 1;
  let below = false;
  for (let step = 0; step < pivots && !below; step++) {
    const sum = await total();
    below = sum > 0 && sum < 99.5;
    if (!below) await slider.press("ArrowLeft");
  }
  expect(below, "some time point shows less than 100% once frequencies are not normalised").toBe(true);
  expect(page.url()).not.toContain("norm");
});
