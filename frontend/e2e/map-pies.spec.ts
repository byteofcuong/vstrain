import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

import { publishedFiles, TREE, type ColumnFile } from "./support";

/**
 * Bản đồ biểu đồ tròn theo màu đang tô (Phase 47, `specs/SPEC-viewer-ban-do-tron.md`) trên build DENV1 thật. Ở cấp
 * 63 tỉnh, địa bàn của một tip là mã tỉnh của nó, nên số mong đợi tính thẳng từ các file cột của bản publish.
 */
interface MapFile {
  levels: Record<"vn63", { code: string }[]>;
}

interface PieOnPage {
  code: string;
  count: number;
  slices: { value: string; count: number }[];
  means: number;
  radius: number;
}

async function open(page: Page, query: string): Promise<MapFile> {
  const asset = page.waitForResponse((response) =>
    /\/assets\/vn-map-[\w-]+\.json$/.test(new URL(response.url()).pathname),
  );
  await page.goto(`${TREE}${query}`);
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
  const map: MapFile = await (await asset).json();
  const panel = page.locator(".map");
  await panel.getByText("Tỉnh", { exact: true }).click();
  await panel.getByText("63 tỉnh", { exact: true }).click();
  await expect(page.locator(".map__svg")).toHaveAttribute("data-level", "vn63");
  return map;
}

/** Giá trị của một cột ở từng tip (cột theo node: giá trị ở node của tip). */
async function valuesOf(request: APIRequestContext, key: string): Promise<(string | null)[]> {
  const file = await publishedFiles(request);
  const tree = await file<{ tipNode: number[] }>("tree.json");
  const column = await file<ColumnFile>(`col.${key}.json`);
  const codes = column.scope === "node" ? tree.tipNode.map((node) => column.codes[node]) : column.codes;
  return codes.map((code) => (code < 0 ? null : column.values[code]));
}

/** Với mỗi tỉnh có mẫu: số tip mang từng giá trị của cột tô màu (`""` là không có giá trị). */
async function expected(
  request: APIRequestContext,
  map: MapFile,
  colorKey: string,
  keep: (tip: number) => boolean = () => true,
): Promise<Record<string, Record<string, number>>> {
  const [unit, color] = [await valuesOf(request, "unit"), await valuesOf(request, colorKey)];
  const provinces = new Set(map.levels.vn63.map((area) => area.code));
  const result: Record<string, Record<string, number>> = {};
  unit.forEach((code, tip) => {
    if (code === null || !provinces.has(code) || !keep(tip)) return;
    const value = color[tip] ?? "";
    result[code] ??= {};
    result[code][value] = (result[code][value] ?? 0) + 1;
  });
  return result;
}

async function piesOnPage(page: Page): Promise<PieOnPage[]> {
  return page.locator(".map__pie").evaluateAll((elements) =>
    elements.map((element) => ({
      code: element.getAttribute("data-code")!,
      count: Number(element.getAttribute("data-count")),
      slices: [...element.querySelectorAll(".map__slice")].map((slice) => ({
        value: slice.getAttribute("data-value")!,
        count: Number(slice.getAttribute("data-count")),
      })),
      means: element.querySelectorAll(".map__mean").length,
      radius: element.getBoundingClientRect().width / 2,
    })),
  );
}

const asCounts = (pies: PieOnPage[]) =>
  Object.fromEntries(
    pies.map((pie) => [pie.code, Object.fromEntries(pie.slices.map((slice) => [slice.value, slice.count]))]),
  );

test("each province with samples is a pie cut by the colouring, as on the published columns (M1, M4)", async ({
  page,
  request,
}) => {
  const map = await open(page, "?c=country");
  const byCountry = await expected(request, map, "country");

  const pies = await piesOnPage(page);
  expect(asCounts(pies)).toEqual(byCountry);
  for (const pie of pies) expect(pie.slices.reduce((sum, slice) => sum + slice.count, 0)).toBe(pie.count);
  // Hình lớn vẽ trước, hình nhỏ nằm trên.
  expect(pies.length).toBeGreaterThan(1);
  expect(pies.map((pie) => pie.count)).toEqual(pies.map((pie) => pie.count).sort((a, b) => b - a));

  // Đổi cách tô: lát theo genotype.
  await page.getByLabel("Tô màu theo").selectOption("clade");
  await expect.poll(async () => asCounts(await piesOnPage(page))).toEqual(await expected(request, map, "clade"));
});

test("a filter on the tree changes the pies (M3)", async ({ page, request }) => {
  const clade = await valuesOf(request, "clade");
  const map = await open(page, "?c=country");
  // Genotype có nhiều mẫu nhất trong các tỉnh.
  const inProvinces = await expected(request, map, "clade");
  const totals = new Map<string, number>();
  for (const counts of Object.values(inProvinces)) {
    for (const [value, count] of Object.entries(counts)) totals.set(value, (totals.get(value) ?? 0) + count);
  }
  const [top] = [...totals].sort((a, b) => b[1] - a[1])[0];

  await page.goto(`${TREE}?c=country&f_clade=${encodeURIComponent(top)}`);
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
  const panel = page.locator(".map");
  await panel.getByText("Tỉnh", { exact: true }).click();
  await panel.getByText("63 tỉnh", { exact: true }).click();

  await expect
    .poll(async () => asCounts(await piesOnPage(page)))
    .toEqual(await expected(request, map, "country", (tip) => clade[tip] === top));
});

test("pies are sized as on Auspice, in screen pixels, whatever the size of the map (M2)", async ({ page, request }) => {
  const tree = await (await publishedFiles(request))<{ nodeCount: number; tipNode: number[] }>("tree.json");
  await open(page, "?c=country");
  const radius = (count: number) =>
    (150 / Math.sqrt(Math.max(Math.sqrt(tree.tipNode.length * tree.nodeCount), 500))) * Math.sqrt(count);

  const check = async () => {
    const pies = await piesOnPage(page);
    expect(pies.length).toBeGreaterThan(0);
    for (const pie of pies) expect(pie.radius).toBeCloseTo(radius(pie.count), 0);
  };
  await check();
  await page.setViewportSize({ width: 1100, height: 700 });
  await expect(page.locator(".map__svg")).toBeVisible();
  await check();
});

test("coloured by date, each province is one circle in the mean colour (M5)", async ({ page }) => {
  await open(page, "?c=num_date");

  const pies = await piesOnPage(page);
  expect(pies.length).toBeGreaterThan(0);
  for (const pie of pies) expect([pie.slices.length, pie.means]).toEqual([0, 1]);
});

test("pointing at a pie makes the tips of that province bigger on the tree, and leaving it undoes it (M6)", async ({
  page,
}) => {
  await open(page, "?c=country");
  const [largest] = (await piesOnPage(page)).sort((a, b) => b.count - a.count);
  const emphasized = () => page.evaluate(() => window.__vstrain!.stats!.tipsEmphasized);

  await page.locator(`.map__pie[data-code="${largest.code}"]`).hover();
  await expect.poll(emphasized).toBe(largest.count);
  await expect(page.locator(".map__figure .tooltip")).toContainText("Vietnam");

  await page.mouse.move(5, 5);
  await expect.poll(emphasized).toBe(0);
});

test("the density map is still there, is written in the link, and survives a reload (M7)", async ({ page }) => {
  await open(page, "?c=country");
  await expect(page.locator(".map__scale")).toHaveCount(0);

  await page.getByRole("group", { name: "Kiểu bản đồ" }).getByText("Mật độ", { exact: true }).click();

  await expect(page).toHaveURL(/[?&]mapStyle=density/);
  await expect(page.locator(".map__pie")).toHaveCount(0);
  await expect(page.locator(".map__scale")).toBeVisible();
  await page.reload();
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0);
  await expect(page.locator(".map__scale")).toBeVisible();
  await expect(page.locator(".map__pie")).toHaveCount(0);
});
