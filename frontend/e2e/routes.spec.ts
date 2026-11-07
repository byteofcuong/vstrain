import { expect, test, type Page } from "@playwright/test";

import { TREE } from "./support";

/**
 * Đường dẫn của các trang (`specs/SPEC-duong-dan.md`, D2–D6): mở thẳng, tải lại, link cũ, đường dẫn ngắn, chuyển
 * trang không tải lại, trang không có.
 */

const drawn = (page: Page) =>
  page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);

const where = (page: Page) => {
  const url = new URL(page.url());
  return url.pathname + url.search + url.hash;
};

test("a tree opens straight from its path, and again after a reload, with its view (D2)", async ({ page }) => {
  await page.goto(`${TREE}?c=country&f_country=Vietnam`);
  await drawn(page);
  await expect(page.getByLabel("Tô màu theo")).toHaveValue("country");
  await expect(page.locator(".chips")).toContainText("Vietnam");
  await page.reload();
  await drawn(page);
  await expect(page.getByLabel("Tô màu theo")).toHaveValue("country");
  await expect(page.locator(".chips")).toContainText("Vietnam");
  expect(where(page)).toBe(`${TREE}?c=country&f_country=Vietnam`);
});

test("an old address after # moves to its path and keeps the view (D3)", async ({ page }) => {
  await page.goto("/#/d/dengue-denv1?c=country&f_country=Vietnam");
  await drawn(page);
  await expect.poll(() => where(page)).toBe(`${TREE}?c=country&f_country=Vietnam`);
  await expect(page.locator(".chips")).toContainText("Vietnam");

  await page.goto("about:blank");
  await page.goto("/#/mine");
  await expect.poll(() => where(page)).toBe("/mine");
  await page.goto("about:blank");
  await page.goto("/#/admin/jobs");
  await expect.poll(() => where(page)).toBe("/admin/jobs");
});

test("a shorter path opens the first matching tree and puts the full path in its place (D4)", async ({ page }) => {
  await page.goto("/");
  await page.goto("/dengue/denv1");
  await drawn(page);
  await expect.poll(() => where(page)).toBe(TREE);
  await page.goto("/measles?c=country");
  await drawn(page);
  await expect.poll(() => where(page)).toBe("/measles/n450?c=country");
  // Đường dẫn ngắn đã được thay, không thêm: lùi lại là về cây trước.
  await page.goBack();
  await expect.poll(() => where(page)).toBe(TREE);
});

test("the old path of a tree whose path moved opens it at its new path, keeping the view (L6)", async ({ page }) => {
  // Đến Phase 59 sởi ở `/measles/global/n450`, SARS-CoV-2 ở `/sars-cov-2/vietnam/genome` (specs/SPEC-duong-dan-mam-benh.md).
  await page.goto("/");
  await page.goto("/measles/global/n450?c=country");
  await drawn(page);
  await expect.poll(() => where(page)).toBe("/measles/n450?c=country");
  await expect(page.getByLabel("Tô màu theo")).toHaveValue("country");
  // Thay, không thêm: lùi lại là về trang danh sách, không về đường dẫn cũ.
  await page.goBack();
  await expect.poll(() => where(page)).toBe("/");

  await page.goto("/sars-cov-2/vietnam/genome");
  await expect.poll(() => where(page)).toBe("/sars-cov-2/vietnam");
  await page.goto("about:blank");
  await page.goto("/#/d/measles-n450?c=country");
  await expect.poll(() => where(page)).toBe("/measles/n450?c=country");
});

test("links inside the app change the page without reloading it, and Back and Forward work (D5)", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".catalogue__list").first()).toBeVisible();
  await page.evaluate(() => Object.assign(window, { __sameDocument: true }));

  await page.locator(`.catalogue a[href="${TREE}"]`).click();
  await drawn(page);
  expect(where(page)).toBe(TREE);
  await page.locator(".masthead").getByRole("link", { name: "Bộ dữ liệu" }).click();
  await expect(page.locator(".catalogue")).toBeVisible();
  expect(where(page)).toBe("/");

  await page.goBack();
  await drawn(page);
  expect(where(page)).toBe(TREE);
  await page.goForward();
  await expect(page.locator(".catalogue")).toBeVisible();
  expect(await page.evaluate(() => (window as { __sameDocument?: boolean }).__sameDocument)).toBe(true);
});

test("an address with no page says so, and a tree that does not exist says so (D6)", async ({ page }) => {
  // Mở thẳng một đường dẫn sai dạng thì nginx trả 404 trước khi tới trang (`deploy.spec.ts`); trang tự báo khi đường
  // dẫn đó tới từ bên trong ứng dụng.
  await page.goto("/");
  await page.evaluate(() => {
    window.history.pushState(null, "", "/dengue/denv1/genome/extra");
    window.dispatchEvent(new Event("vstrain:navigate"));
  });
  await expect(page.getByText("Không có trang này")).toBeVisible();
  await page.goto("/dengue/denv9/genome");
  await expect(page.getByText("Không có bộ dữ liệu này")).toBeVisible();
});
