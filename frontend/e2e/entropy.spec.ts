import { expect, test, type Page } from "@playwright/test";

import { openTree, publishedFiles, TREE } from "./support";

/**
 * Kịch bản "theo dõi đột biến" của viewer (`specs/SPEC-viewer-du-nhap-dot-bien.md`, D2, D3): panel đa dạng theo vị
 * trí khớp `entropy.json`; bấm một vị trí thì tô cây theo kiểu gen ở đó (`c=gt-<gen>_<vị trí>`), legend là các
 * allele; `gmin`, `gmax` và bộ lọc theo allele nằm trên URL.
 */

type TreeFile = { parent: number[]; tipNode: number[] };
type MutationFile = { nodes: [number, Record<string, string[]>][]; rootSequence: Record<string, string> };
type EntropyFile = { genes: Record<string, [number, number, number][]> };

/** Số tip mang mỗi allele ở một vị trí, tính độc lập từ `mutations.json` (đi từ gốc xuống theo `parent`). */
function alleleCounts(tree: TreeFile, mutations: MutationFile, gene: string, position: number): Map<string, number> {
  const own = new Map(mutations.nodes);
  const state: string[] = [];
  tree.parent.forEach((parent, node) => {
    let value = parent < 0 ? mutations.rootSequence[gene][position - 1] : state[parent];
    for (const mutation of own.get(node)?.[gene] ?? []) {
      const match = /^(.)(\d+)(.)$/.exec(mutation);
      if (match && Number(match[2]) === position) value = match[3];
    }
    state.push(value);
  });
  const counts = new Map<string, number>();
  for (const node of tree.tipNode) counts.set(state[node], (counts.get(state[node]) ?? 0) + 1);
  return counts;
}

async function shown(page: Page): Promise<string> {
  return (await page.getByText(/^Đang hiện .* mẫu$/).textContent())!;
}

test("the diversity panel matches entropy.json, and a click on a bar colours the tree by the genotype there (D2)", async ({
  page,
  request,
}) => {
  const read = await publishedFiles(request);
  const entropy = await read<EntropyFile>("entropy.json");
  const tree = await read<TreeFile>("tree.json");
  const mutations = await read<MutationFile>("mutations.json");
  const rows = entropy.genes.E;
  expect(rows?.length, "the build has mutations in gene E").toBeGreaterThan(0);
  const [position] = [...rows].sort((a, b) => b[1] - a[1])[0];

  await openTree(page);
  await page.getByRole("group", { name: "Đa dạng theo vị trí" }).getByLabel("Hiện").check();
  const panel = page.getByRole("region", { name: "Đa dạng theo vị trí" });
  // Mặc định là gen E (dengue), và có đúng một thanh cho mỗi vị trí có đột biến của gen đó.
  await expect(panel.getByLabel("Gen", { exact: true })).toHaveValue("E");
  await expect(panel.locator("rect.entropy__bar")).toHaveCount(rows.length);
  await expect(panel.getByRole("img")).toHaveAttribute("aria-label", new RegExp(`${rows.length} vị trí có đột biến`));
  await expect(page).toHaveURL(/d=tree,map,entropy/);

  await panel.locator(`rect[data-position="${position}"]`).click();

  const key = `gt-E_${position}`;
  await expect(page.getByLabel("Tô màu theo")).toHaveValue(key);
  await expect(page).toHaveURL(new RegExp(`c=${key}`));
  await expect(panel.locator("rect.is-selected")).toHaveAttribute("data-position", String(position));
  const counts = alleleCounts(tree, mutations, "E", position);
  const legend = page.locator(".legend");
  for (const [allele, count] of counts) {
    await expect(legend.getByRole("button", { name: new RegExp(`^${allele}\\s`) })).toContainText(String(count));
  }

  // Chế độ "số sự kiện" giữ nguyên các vị trí.
  await panel.getByRole("tab", { name: "Số sự kiện" }).click();
  await expect(panel.locator("rect.entropy__bar")).toHaveCount(rows.length);
});

test("genotype colour, the zoomed positions and an allele filter travel in a link (D3)", async ({
  page,
  context,
  request,
}) => {
  const read = await publishedFiles(request);
  const entropy = await read<EntropyFile>("entropy.json");
  const tree = await read<TreeFile>("tree.json");
  const mutations = await read<MutationFile>("mutations.json");
  const rows = entropy.genes.E;
  const [position] = [...rows].sort((a, b) => b[1] - a[1])[0];
  const from = Math.max(1, position - 50);
  const to = position + 50;
  const inside = rows.filter(([at]) => at >= from && at <= to).length;
  const [allele] = [...alleleCounts(tree, mutations, "E", position)].sort((a, b) => a[1] - b[1])[0];

  await page.goto(`${TREE}?c=gt-E_${position}&d=tree,entropy&gmin=${from}&gmax=${to}`);
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
  const panel = page.getByRole("region", { name: "Đa dạng theo vị trí" });
  await expect(page.getByLabel("Tô màu theo")).toHaveValue(`gt-E_${position}`);
  await expect(panel.getByLabel("Từ vị trí")).toHaveValue(String(from));
  await expect(panel.getByLabel("Đến vị trí")).toHaveValue(String(to));
  await expect(panel.locator("rect.entropy__bar")).toHaveCount(inside);

  // Lọc theo allele hiếm nhất: bộ lọc lên URL, và link mở ra đúng phần đang hiện.
  await page
    .locator(".legend")
    .getByRole("button", { name: new RegExp(`^${allele}\\s`) })
    .click();
  await expect(page).toHaveURL(new RegExp(`f_gt-E_${position}=${encodeURIComponent(allele)}`));
  await expect(page).toHaveURL(new RegExp(`gmin=${from}&gmax=${to}`));
  const before = await shown(page);
  const other = await context.newPage();
  await other.goto(page.url());
  await other.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
  await expect.poll(() => shown(other)).toBe(before);

  // Bỏ phóng: về cả gen, URL không còn gmin, gmax. Đang lọc theo allele nên panel tính trên các tip đang hiện
  // (Phase 39): có thanh, nhưng không hơn số vị trí của entropy.json.
  await panel.getByRole("button", { name: "Cả gen", exact: true }).click();
  await expect(page).not.toHaveURL(/gmin=/);
  await expect(panel).not.toHaveAttribute("aria-busy", "true");
  await expect.poll(() => panel.locator("rect.entropy__bar").count()).toBeGreaterThan(0);
  expect(await panel.locator("rect.entropy__bar").count()).toBeLessThanOrEqual(rows.length);
});

test("a genotype colour for a gene or position the tree does not have falls back to the default colouring", async ({
  page,
}) => {
  await page.goto(`${TREE}?c=gt-E_999999`);
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
  await expect(page.getByLabel("Tô màu theo")).toHaveValue("clade");
  await expect(page).not.toHaveURL(/gt-E_999999/);
});

/** Tip đang hiện, theo hook của trang. */
async function visibleTips(page: Page, tipCount: number): Promise<boolean[]> {
  return page.evaluate(
    (count) => Array.from({ length: count }, (_, tip) => window.__vstrain!.isTipVisible(tip)),
    tipCount,
  );
}

/** Số đột biến hợp lệ ở một vị trí trên các nhánh có tip đang hiện bên dưới, tính độc lập từ `mutations.json`. */
function visibleEvents(tree: TreeFile, mutations: MutationFile, visible: boolean[], gene: string, position: number) {
  const below = new Array<number>(tree.parent.length).fill(0);
  tree.tipNode.forEach((node, tip) => (below[node] = visible[tip] ? 1 : 0));
  for (let node = tree.parent.length - 1; node > 0; node--) below[tree.parent[node]] += below[node];
  const unknown = gene === "nuc" ? "N-" : "X";
  let count = 0;
  for (const [node, table] of mutations.nodes) {
    for (const mutation of table[gene] ?? []) {
      const match = /^(.)(\d+)(.)$/.exec(mutation);
      if (!match || Number(match[2]) !== position || unknown.includes(match[1]) || unknown.includes(match[3])) continue;
      if (below[node] > 0) count++;
    }
  }
  return count;
}

test("the diversity panel counts again over the samples on show once a filter settles, in the loader worker (E1)", async ({
  page,
  request,
}) => {
  const read = await publishedFiles(request);
  const tree = await read<TreeFile>("tree.json");
  const mutations = await read<MutationFile>("mutations.json");
  const entropy = await read<EntropyFile>("entropy.json");
  const [position] = [...entropy.genes.E].sort((a, b) => b[2] - a[2])[0];

  await page.goto(`${TREE}?d=tree,entropy`);
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
  const panel = page.getByRole("region", { name: "Đa dạng theo vị trí" });
  await panel.getByRole("tab", { name: "Số sự kiện" }).click();
  const bar = panel.locator(`rect[data-position="${position}"]`);
  await expect(bar).toHaveAttribute("data-value", String(entropy.genes.E.find(([at]) => at === position)![2]));

  // Chỉ mẫu của Việt Nam.
  const filter = page.getByRole("region", { name: "Lọc theo thuộc tính" });
  await filter.getByLabel("Lọc theo thuộc tính").selectOption({ label: "Country" });
  await filter.getByPlaceholder("Tìm giá trị…").fill("Vietnam");
  await filter.getByRole("button", { name: /^Vietnam\s/ }).click();
  await expect(panel).not.toHaveAttribute("aria-busy", "true");
  const visible = await visibleTips(page, tree.tipNode.length);
  const expected = visibleEvents(tree, mutations, visible, "E", position);
  if (expected === 0) await expect(bar).toHaveCount(0);
  else await expect(bar).toHaveAttribute("data-value", String(expected));
  await expect(panel).not.toContainText("trên mọi tip");
});

test("the diversity panel has a gene track and a navigation track: drag to zoom, click a gene to see its amino acids (E2)", async ({
  page,
  request,
}) => {
  const read = await publishedFiles(request);
  const entropy = await read<EntropyFile>("entropy.json");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${TREE}?d=tree,entropy`);
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
  const panel = page.getByRole("region", { name: "Đa dạng theo vị trí" });
  await panel.getByLabel("Gen", { exact: true }).selectOption("nuc");
  await expect(panel.locator(".entropy__cds")).not.toHaveCount(0);

  // Kéo trên dải điều hướng: vùng phóng lên URL.
  const nav = await panel.locator(".entropy__nav").boundingBox();
  await page.mouse.move(nav!.x + nav!.width * 0.2, nav!.y + nav!.height / 2);
  await page.mouse.down();
  await page.mouse.move(nav!.x + nav!.width * 0.45, nav!.y + nav!.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(page).toHaveURL(/gmin=\d+&gmax=\d+/);
  const [, from, to] = /gmin=(\d+)&gmax=(\d+)/.exec(page.url())!.map(Number);
  expect(to - from).toBeGreaterThan(100);

  // Bấm gen E ở dải gen: panel chuyển sang amino acid của E, phóng vừa gen.
  await panel.getByRole("button", { name: "Về cả genome" }).click();
  await panel.locator('.entropy__cds[data-gene="E"]').click();
  await expect(panel.getByLabel("Gen", { exact: true })).toHaveValue("E");
  await expect(page).not.toHaveURL(/gmin=/);
  await panel.getByRole("button", { name: "Về cả genome" }).click();
  await expect(panel.getByLabel("Gen", { exact: true })).toHaveValue("nuc");

  // Chọn một vị trí ở cả genome: panel tự phóng tới quanh vị trí đó, lề không quá 1.000 nt mỗi bên.
  const [top] = [...entropy.genes.nuc].sort((a, b) => b[1] - a[1]).map(([position]) => position);
  await panel.locator(`rect[data-position="${top}"]`).click();
  await expect(page).toHaveURL(/gmin=\d+&gmax=\d+/);
  const [, low, high] = /gmin=(\d+)&gmax=(\d+)/.exec(page.url())!.map(Number);
  expect(low).toBeLessThan(top);
  expect(high).toBeGreaterThan(top);
  expect(high - low).toBeLessThanOrEqual(2001);
});

test("a click on a bar colours by the genotype there and shift + click adds a second position (E3)", async ({
  page,
  request,
}) => {
  const read = await publishedFiles(request);
  const entropy = await read<EntropyFile>("entropy.json");
  const [first, second] = [...entropy.genes.E].sort((a, b) => b[1] - a[1]).map(([position]) => position);

  await page.goto(`${TREE}?d=tree,entropy`);
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
  const panel = page.getByRole("region", { name: "Đa dạng theo vị trí" });
  await panel.locator(`rect[data-position="${first}"]`).click();
  await expect(page.getByLabel("Tô màu theo")).toHaveValue(`gt-E_${first}`);
  await panel.locator(`rect[data-position="${second}"]`).click({ modifiers: ["Shift"] });
  const both = `gt-E_${Math.min(first, second)},${Math.max(first, second)}`;
  await expect(page).toHaveURL(new RegExp(`c=${both.replace(",", "%2C")}`));
  await expect(panel.locator("rect.is-selected")).toHaveCount(2);
  await expect(page.locator(".legend__label").first()).toContainText(" / ");

  // Mở lại link: vẫn đúng hai vị trí.
  await page.goto("about:blank");
  await page.goto(`${TREE}?d=tree,entropy&c=${both.replace(",", "%2C")}`);
  await expect(page.getByLabel("Tô màu theo")).toHaveValue(both);
});

test("every number on the axis of the diversity panel is inside the panel, at 1280 and 390 px (P73)", async ({
  page,
}) => {
  // Cả genome, và một khoảng phóng có mốc "10.000" nằm đúng mép phải (nửa chữ rộng hơn lề phải 12 px).
  for (const [width, zoom] of [
    [1280, ""],
    [390, ""],
    [1280, "&gene=nuc&gmin=9000&gmax=10000"],
    [390, "&gene=nuc&gmin=9000&gmax=10000"],
  ] as const) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("about:blank");
    await page.goto(`${TREE}?d=tree,entropy${zoom}`);
    await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
    const chart = page.getByRole("region", { name: "Đa dạng theo vị trí" }).locator(".entropy__chart");
    await expect(chart.locator(".entropy__axis-label").first()).toBeVisible();
    if (zoom) await expect(chart.locator(".entropy__axis-label").last()).toHaveText("10.000");
    const outside = await chart.evaluate((svg) => {
      const frame = svg.getBoundingClientRect();
      return [...svg.querySelectorAll(".entropy__axis-label")]
        .map((label) => ({ text: label.textContent, box: label.getBoundingClientRect() }))
        .filter(({ box }) => box.left < frame.left - 0.5 || box.right > frame.right + 0.5)
        .map(({ text }) => text);
    });
    expect(outside, `at ${width} px${zoom}`).toEqual([]);
  }
});
