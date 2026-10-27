import { expect, test } from "@playwright/test";

import { openTree, publishedFiles, SLUG, vi, type ColumnFile } from "./support";

/**
 * Khung trang của viewer (`specs/SPEC-viewer-chia-se.md`, V3.5, V3.6): byline, tóm tắt, ghi công, banner cảnh báo,
 * đơn vị trục, hướng dẫn, thanh bên thu gọn, chọn dataset.
 */

test("the side panel names the workflow, the build and the data, sums up the tree and thanks the authors", async ({
  page,
  request,
}) => {
  const read = await publishedFiles(request);
  const tree = await read<{ tipNode: number[] }>("tree.json");
  const tips = await read<{ authors: (string | null)[] }>("tips.json");
  const country = await read<ColumnFile>("col.country.json");
  const vietnam = country.values.indexOf("Vietnam");
  const home = tree.tipNode.filter((node, tip) => country.codes[country.scope === "node" ? node : tip] === vietnam);
  const groups = new Set(tips.authors.filter((one) => one !== null)).size;
  await openTree(page);

  // Một dòng tóm tắt luôn hiện dưới tên dataset (Phase 43): số mẫu, số và tỉ lệ mẫu Việt Nam, khoảng năm.
  const facts = page.locator(".sidebar__facts");
  const share = Math.round((100 * home.length) / tree.tipNode.length);
  await expect(facts).toContainText(`${vi(tree.tipNode.length)} mẫu · ${vi(home.length)} Việt Nam (${share}%)`);
  await expect(facts).toContainText(/ · \d{4}–\d{4}$/);

  await page.getByTitle("Giải thích: Bộ dữ liệu").click();
  const byline = page.locator(".byline");
  await expect(byline.getByRole("link", { name: "nextstrain/dengue" })).toHaveAttribute(
    "href",
    "https://github.com/nextstrain/dengue",
  );
  await expect(byline).toContainText("cây dựng ngày");
  await expect(byline.getByRole("link", { name: "GenBank" })).toBeVisible();
  await expect(byline).toContainText(`${vi(tree.tipNode.length)} mẫu trên cây`);
  await expect(byline).toContainText(`${vi(home.length)} mẫu Việt Nam`);
  await expect(byline).toContainText(/lấy mẫu \d{4}-\d{2}-\d{2} – \d{4}-\d{2}-\d{2}/);
  await expect(page.locator(".credits")).toContainText(`dữ liệu của ${vi(groups)} nhóm tác giả`);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("the side panel says the tree favours Vietnam, and colouring by an inferred place says what that does", async ({
  page,
  request,
}) => {
  // Phase 35 (`specs/SPEC-viewer-chia-se.md`, L4): số lấy từ cột `role` của bản publish và cấu hình của API.
  const read = await publishedFiles(request);
  const tree = await read<{ tipNode: number[] }>("tree.json");
  const role = await read<ColumnFile>("col.role.json");
  const roleOf = (tip: number) => role.values[role.codes[role.scope === "node" ? tree.tipNode[tip] : tip]];
  const home = tree.tipNode.filter((_, tip) => roleOf(tip) === "home").length;
  const context = tree.tipNode.filter((_, tip) => roleOf(tip) === "context").length;
  const datasets = await (await request.get("/api/datasets?limit=500")).json();
  const dataset = datasets.items.find((item: { slug: string }) => item.slug === SLUG);
  const homeCap = Math.floor(dataset.maxSamples * (1 - dataset.minContextShare));
  await openTree(page);

  await page.getByTitle("Giải thích: Bộ dữ liệu").click();
  const note = page.getByTestId("sampling-note");
  await expect(note).toContainText(`${Math.round((100 * home) / (home + context))}% mẫu trên cây là mẫu Việt Nam`);
  await expect(note).toContainText(`${vi(context)} mẫu còn lại là bối cảnh của nước khác`);
  await expect(note).toContainText(`tối đa ${vi(homeCap)} mẫu Việt Nam trong trần ${vi(dataset.maxSamples)} mẫu`);

  const colorBy = page.getByLabel("Tô màu theo");
  const warning = page.getByTestId("inferred-trait-bias");
  await colorBy.selectOption("country");
  // Dòng ngắn luôn hiện; câu đầy đủ trong hộp ⓘ của nó.
  await expect(warning).toContainText("Country ở các nhánh trong là suy luận");
  await warning.getByRole("button", { name: "Giải thích" }).click();
  const full = page.locator(".info-tip__box");
  await expect(full).toContainText("Country ở các nhánh trong (tổ tiên) là suy luận từ cây");
  await expect(full).toContainText("nghiêng về Việt Nam");
  await page.keyboard.press("Escape");
  await colorBy.selectOption("clade");
  await expect(page.locator(".legend__row").first()).toBeVisible();
  await expect(warning).toHaveCount(0);
});

test("a warning from the workflow is shown above the tree", async ({ page }) => {
  await page.route("**/meta.json", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), warning: "Dữ liệu sơ bộ" } });
  });
  await openTree(page);
  await expect(page.getByRole("alert")).toHaveText("Dữ liệu sơ bộ");
});

test("a tree not built by a known workflow names no workflow", async ({ page }) => {
  await page.route("**/meta.json", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), workflow: { commit: null, repository: null } },
    });
  });
  await openTree(page);
  await page.getByTitle("Giải thích: Bộ dữ liệu").click();
  const byline = page.locator(".byline");
  // Người duy trì cũng đến từ `meta.json`: khi họ hiện ra thì byline đã dựng theo bản meta đã sửa.
  await expect(byline.getByRole("link", { name: "the Nextstrain team" })).toBeVisible();
  await expect(byline).not.toContainText("Workflow");
  await expect(byline.getByRole("link", { name: "nextstrain/dengue" })).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the divergence axis names its unit, and the help opens on screen", async ({ page }) => {
  await openTree(page);
  await expect(page.getByText("Độ phân kỳ: số thay thế trên mỗi vị trí")).toHaveCount(0);
  await page.getByRole("group", { name: "Trục" }).getByText("Độ phân kỳ").click();
  await expect(page.getByText("Độ phân kỳ: số thay thế trên mỗi vị trí")).toBeVisible();

  const box = page.locator(".info-tip__box");
  await expect(box).toHaveCount(0);
  await page.locator(".tree__bar").getByRole("button", { name: "Cách dùng", exact: true }).click();
  await expect(box).toBeVisible();
  await expect(box).toContainText("Esc");
});

test("the side panel folds away, stays folded after a reload, and opens again", async ({ page }) => {
  await openTree(page);
  const width = await page.evaluate(() => document.querySelector(".stage")!.clientWidth);
  await page.getByRole("button", { name: "Thu gọn thanh bên" }).click();
  await expect(page.locator(".sidebar")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.querySelector(".stage")!.clientWidth)).toBeGreaterThan(width);

  await page.reload();
  await page.waitForFunction(() => (window.__vietstrain?.frames ?? 0) > 0);
  await expect(page.locator(".sidebar")).toHaveCount(0);
  await page.getByRole("button", { name: "Mở thanh bên" }).click();
  await expect(page.locator(".sidebar")).toBeVisible();
});

test("another tree opens from the viewer by serotype and gene, keeping the coloring (D9)", async ({
  page,
  request,
}) => {
  const datasets = (await (await request.get("/api/datasets?limit=500")).json()).items as {
    slug: string;
    pathogen: string;
    serotype: string;
    gene: string;
    currentBuild: unknown;
    pathogenName: { vi: string };
  }[];
  const built = (pathogen: string, serotype: string, gene: string) =>
    datasets.some(
      (one) => one.pathogen === pathogen && one.serotype === serotype && one.gene === gene && one.currentBuild,
    );
  test.skip(!built("dengue", "denv1", "E") || !built("dengue", "denv2", "E"), "the E trees are not built");
  await openTree(page);
  // Mỗi mầm bệnh một nhóm trong ô chọn; mỗi lựa chọn là một serotype (hay một cây, khi mầm bệnh chỉ có một).
  const groups = [...new Set(datasets.map((one) => one.pathogenName.vi))];
  const picker = page.getByLabel("Bộ dữ liệu");
  await expect(picker.locator("optgroup")).toHaveCount(groups.length);
  await expect(picker.locator("optgroup").first()).toHaveAttribute("label", groups[0]);
  await expect(picker).toHaveValue("dengue/denv1");
  await page.getByLabel("Tô màu theo").selectOption("country");

  const gene = page.getByRole("group", { name: "Gen", exact: true });
  await gene.getByText("Gen E", { exact: true }).click();
  await page.waitForURL(/\/dengue\/denv1\/e\?c=country$/);
  await page.waitForFunction(() => (window.__vietstrain?.frames ?? 0) > 0 && window.__vietstrain!.stats !== null);
  await expect(page.getByLabel("Tô màu theo")).toHaveValue("country");

  // Đổi serotype thì giữ gen đang xem.
  await picker.selectOption("dengue/denv2");
  await page.waitForURL(/\/dengue\/denv2\/e\?c=country$/);
  await page.waitForFunction(() => (window.__vietstrain?.frames ?? 0) > 0 && window.__vietstrain!.stats !== null);
  await expect(picker).toHaveValue("dengue/denv2");
  await expect(gene.getByLabel("Gen E", { exact: true })).toBeChecked();
});
