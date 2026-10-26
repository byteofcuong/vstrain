import { expect, test, type Page } from "@playwright/test";

import { openTree, publishedFiles, SLUG } from "./support";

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
  await expect(panel.getByLabel("Gen")).toHaveValue("E");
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
  await panel.getByLabel("Số sự kiện").check();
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

  await page.goto(`/#/d/${SLUG}?c=gt-E_${position}&d=tree,entropy&gmin=${from}&gmax=${to}`);
  await page.waitForFunction(() => (window.__vietstrain?.frames ?? 0) > 0 && window.__vietstrain!.stats !== null);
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
  await other.waitForFunction(() => (window.__vietstrain?.frames ?? 0) > 0 && window.__vietstrain!.stats !== null);
  await expect.poll(() => shown(other)).toBe(before);

  // Bỏ phóng: về cả gen, URL không còn gmin, gmax.
  await panel.getByRole("button", { name: "Cả gen" }).click();
  await expect(page).not.toHaveURL(/gmin=/);
  await expect(panel.locator("rect.entropy__bar")).toHaveCount(rows.length);
});

test("a genotype colour for a gene or position the tree does not have falls back to the default colouring", async ({
  page,
}) => {
  await page.goto(`/#/d/${SLUG}?c=gt-E_999999`);
  await page.waitForFunction(() => (window.__vietstrain?.frames ?? 0) > 0 && window.__vietstrain!.stats !== null);
  await expect(page.getByLabel("Tô màu theo")).toHaveValue("clade");
  await expect(page).not.toHaveURL(/gt-E_999999/);
});
