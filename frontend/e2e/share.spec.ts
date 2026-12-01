import { expect, test, type Page } from "@playwright/test";

import { type ColumnFile, openTree, publishedFiles, TREE, vi } from "./support";

/**
 * Kịch bản "chia sẻ" của viewer (`specs/SPEC-viewer-chia-se.md`): trạng thái xem nằm trên URL; mở link ở trang khác
 * ra đúng góc nhìn; tham số hỏng bị bỏ qua từng cái.
 */

async function shown(page: Page): Promise<string> {
  return (await page.getByText(/^Đang hiện .* mẫu$/).textContent())!;
}

async function onScreen(page: Page): Promise<number> {
  return page.evaluate(() => {
    const hook = window.__vstrain!;
    let count = 0;
    for (let tip = 0; tip < hook.tipCount; tip++) if (hook.tipPoint(tip) !== null) count++;
    return count;
  });
}

test("a copied link opens the same view in another page", async ({ page, context, request }) => {
  const read = await publishedFiles(request);
  const tree = await read<{ tipNode: number[]; branchLabels: { clade: [number, string][] } }>("tree.json");
  const tips = await read<{ accession: (string | null)[] }>("tips.json");
  // Hai genotype có nhãn clade trên cây, nhiều mẫu nhất trước; lấy từ bản publish vì cây được dựng lại theo dữ liệu.
  const clade = await read<ColumnFile>("col.clade.json");
  const size = (value: string) =>
    tree.tipNode.filter((node, k) => clade.codes[clade.scope === "node" ? node : k] === clade.values.indexOf(value))
      .length;
  const labelled = new Set(tree.branchLabels.clade.map(([, name]) => name));
  const genotypes = clade.values
    .filter((value) => labelled.has(value) && size(value) > 0)
    .sort((a, b) => size(b) - size(a))
    .slice(0, 2);
  expect(genotypes).toHaveLength(2);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openTree(page);

  // Tô theo quốc gia, lọc hai genotype và một khoảng ngày, bố cục toả tròn, nhãn aa, bật CI, đóng bản đồ, mở tần
  // suất.
  await page.getByLabel("Tô màu theo").selectOption("country");
  const filter = page.getByRole("region", { name: "Lọc theo thuộc tính" });
  await filter.getByLabel("Lọc theo thuộc tính").selectOption("clade");
  for (const genotype of genotypes) {
    await filter.getByPlaceholder("Tìm giá trị…").fill(genotype);
    await filter.getByRole("button", { name: new RegExp(`^${genotype} `) }).click();
  }
  await page.getByLabel("Từ ngày").fill("2005-01-01");
  // Nhãn nhánh và CI chỉ có ở bố cục chữ nhật: chọn trước khi đổi bố cục; chúng vẫn nằm trên URL.
  await page.getByRole("group", { name: "Nhãn nhánh" }).getByLabel("Đột biến aa").check();
  await page.getByRole("group", { name: "Khoảng tin cậy của ngày" }).getByLabel("Hiện").check();
  await page.getByRole("group", { name: "Bố cục" }).getByLabel("Toả tròn").check();
  await page.getByRole("group", { name: "Bản đồ" }).getByLabel("Ẩn").check();
  await page.getByRole("group", { name: "Tần suất", exact: true }).getByLabel("Hiện").check();
  // Chọn một mẫu đang hiện, tìm theo accession của nó.
  const visible = await page.evaluate(() => {
    const hook = window.__vstrain!;
    return Array.from({ length: hook.tipCount }, (_, k) => hook.isTipVisible(k));
  });
  const tip = visible.findIndex((shownTip, k) => shownTip && tips.accession[k] !== null);
  const name = await page.evaluate((k) => window.__vstrain!.tipName(k), tip);
  await page.getByLabel("Tìm mẫu").fill(tips.accession[tip]!);
  await page
    .getByRole("button", { name: new RegExp(tips.accession[tip]!) })
    .first()
    .click();
  const before = await shown(page);

  await page.getByRole("button", { name: "Sao chép liên kết" }).click();
  await expect(page.getByText("Đã chép liên kết")).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  // Địa chỉ được ghi có giới hạn tần suất (Phase 61): link chép ra là trạng thái hiện tại, thanh địa chỉ theo kịp ngay sau.
  await expect.poll(() => page.url()).toBe(link);
  const query = new URL(link).search.slice(1);
  expect(query).toContain("c=country");
  expect(query).toContain(`f_clade=${genotypes.map(encodeURIComponent).join(",")}`);
  expect(query).toContain("dmin=2005-01-01");
  expect(query).toContain("l=radial");
  expect(query).toContain("branchLabel=aa");
  expect(query).toContain("&ci");
  expect(query).toContain("d=tree,frequencies");
  expect(query).toContain(`s=${name}`);

  const other = await context.newPage();
  await other.goto(link);
  await other.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
  await expect(other.getByLabel("Tô màu theo")).toHaveValue("country");
  await expect.poll(() => shown(other)).toBe(before);
  await expect(other.getByLabel("Từ ngày")).toHaveValue("01/01/2005");
  await expect(other.getByRole("group", { name: "Bố cục" }).getByLabel("Toả tròn")).toBeChecked();
  await expect(other.getByRole("region", { name: "Tần suất theo thời gian" })).toBeVisible();
  await expect(other.getByRole("region", { name: "Mẫu theo địa bàn" })).toHaveCount(0);
  await expect(other.getByRole("dialog")).toBeVisible();
  // Trang mới ghi lại đúng địa chỉ đã mở.
  expect(other.url()).toBe(link);

  // Đóng bảng chi tiết thì mẫu thôi được chọn: URL bỏ `s` (A11).
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => page.url()).not.toContain("s=");

  // Phóng vào một clade có nhãn và đang hiện (nằm trong bộ lọc): URL mang `label`, link mở ra đã phóng.
  const [node, label] = tree.branchLabels.clade.find(([, name]) => name === genotypes[1])!;
  await page.getByRole("group", { name: "Bố cục" }).getByLabel("Chữ nhật").check();
  await expect(page.getByRole("group", { name: "Nhãn nhánh" }).getByLabel("Đột biến aa")).toBeChecked();
  await expect(page.getByRole("group", { name: "Khoảng tin cậy của ngày" }).getByLabel("Hiện")).toBeChecked();
  await page.getByRole("button", { name: "Xem cả cây" }).click();
  const point = await page.evaluate((at) => window.__vstrain!.branchPoint(at), node);
  expect(point, "the clade is on screen").not.toBeNull();
  await page.mouse.click(point!.x, point!.y);
  await expect.poll(() => page.url()).toContain(`label=clade:${encodeURIComponent(label)}`);
  const zoomed = await context.newPage();
  await zoomed.goto(page.url());
  await zoomed.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
  await expect.poll(() => onScreen(zoomed)).toBeLessThan(tree.tipNode.length);
});

test("a link with broken or unknown parts still opens, ignoring just those parts", async ({ page }) => {
  await page.goto(
    `${TREE}?c=nope&f_country=Atlantis&f_nope=x&dmin=2015-99-01&l=globe&m=clock&branchLabel=all` +
      "&label=clade:none&s=S9999999999&area=planet:x&tl=nope&zzz=1&d=tree,map",
  );
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
  await expect(page.getByLabel("Tô màu theo")).toHaveValue("clade");
  const total = await page.evaluate(() => window.__vstrain!.tipCount);
  await expect(page.getByText(`Đang hiện ${vi(total)} trong ${vi(total)} mẫu`)).toBeVisible();
  await expect(page.getByRole("group", { name: "Bố cục" }).getByLabel("Chữ nhật")).toBeChecked();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // Không còn gì khác mặc định, nên địa chỉ được ghi lại không còn tham số nào.
  await expect.poll(() => new URL(page.url()).pathname + new URL(page.url()).search).toBe(TREE);
});

test("a plain link to the dataset keeps the default view and adds nothing to the address", async ({ page }) => {
  await openTree(page);
  await expect(page.getByLabel("Tô màu theo")).toHaveValue("clade");
  await expect.poll(() => new URL(page.url()).pathname + new URL(page.url()).search).toBe(TREE);
});
