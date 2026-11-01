import { expect, test, type Page } from "@playwright/test";

import { TREE } from "./support";

/**
 * Khi file publish không tải được, trang báo lỗi và vẫn dùng được, không trắng trang (`specs/SPEC-e2e-co-lap.md`,
 * E4). Trước Phase 51, một hook nằm sau lệnh `return` sớm của trạng thái lỗi làm React ném lỗi khi render, và ứng
 * dụng không có ErrorBoundary nào bắt lỗi đó.
 */
const FAILURES: Array<{ name: string; file: RegExp; fail: (page: Page, file: RegExp) => Promise<unknown> }> = [
  {
    name: "the manifest is missing",
    file: /\/manifest\.json$/,
    fail: (page, file) => page.route(file, (route) => route.fulfill({ status: 404, body: "not found" })),
  },
  {
    name: "the network drops while the tree loads",
    file: /\/tree\.json$/,
    fail: (page, file) => page.route(file, (route) => route.abort("internetdisconnected")),
  },
  {
    name: "the manifest has an unknown format",
    file: /\/manifest\.json$/,
    fail: (page, file) =>
      page.route(file, async (route) => {
        const response = await route.fetch();
        const manifest = await response.json();
        await route.fulfill({ response, json: { ...manifest, format: 99 } });
      }),
  },
];

for (const failure of FAILURES) {
  test(`the page says the data did not load when ${failure.name} (E4)`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await failure.fail(page, failure.file);

    await page.goto(TREE);

    await expect(page.getByText("Không tải được dữ liệu")).toBeVisible();
    // Thanh trên vẫn còn: người xem đi tiếp được sang trang khác.
    await expect(page.getByRole("banner")).toBeVisible();
    expect(errors.filter((message) => /hooks|Rendered/.test(message))).toEqual([]);
  });
}

test("an error while drawing a page leaves the top bar and offers a reload (E4)", async ({ page }) => {
  // Cột của manifest thiếu tiêu đề: viewer không lường trước, nên lỗi xảy ra lúc render chứ không lúc tải. Lớp bắt
  // lỗi thay trang bằng lời báo; thanh trên vẫn dùng được, và đổi trang thì lỗi mất.
  await page.route(/\/manifest\.json$/, async (route) => {
    const response = await route.fetch();
    const manifest = await response.json();
    const columns = manifest.columns.map((column: Record<string, unknown>) => ({ ...column, title: undefined }));
    await route.fulfill({ response, json: { ...manifest, columns } });
  });

  await page.goto(TREE);

  await expect(page.getByRole("alert")).toContainText("Trang này gặp lỗi");
  await expect(page.getByRole("button", { name: "Tải lại trang" })).toBeVisible();
  await page.getByRole("banner").getByRole("link", { name: "Bộ dữ liệu" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("table").first()).toBeVisible();
});
