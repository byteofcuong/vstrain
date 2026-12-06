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
  await expect(page.locator(".catalogue__item").first()).toBeVisible();
});

test("a slow answer for the provisional samples releases the tree, and retrying waits longer (P67, C3)", async ({
  page,
}) => {
  // Server trả tip tạm sau 4 giây, mỗi lần hỏi. Lần hỏi đầu chỉ giữ cây lại 3 giây; trước P67 "Thử lại" cũng bị huỷ
  // sau 3 giây nên không bao giờ có tip tạm.
  await page.route(/\/api\/datasets\/[^/]+\/placements/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 4000));
    // Lần hỏi đã bị trang huỷ thì không còn gì để trả.
    await route.continue().catch(() => undefined);
  });

  await page.goto(TREE);
  const failed = page.getByText("Không tải được các mẫu tạm.");
  await expect(failed).toBeVisible({ timeout: 10_000 });
  // Cây vẫn được vẽ.
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0);

  await page.getByRole("alert").filter({ has: failed }).getByRole("button", { name: "Thử lại" }).click();
  await expect(failed).toBeHidden({ timeout: 10_000 });
});

test("a failed tips.json leaves the tree usable and can be retried (P67, C4)", async ({ page }) => {
  // Lần đầu `tips.json` hỏng, lần sau được. Trước P67 lỗi này đổi cả trang thành "Không tải được dữ liệu", không có
  // nút thử lại, dù cây đã về.
  let calls = 0;
  await page.route(/\/tips\.json$/, async (route) => {
    calls += 1;
    if (calls === 1) await route.fulfill({ status: 500, body: "broken" });
    else await route.continue();
  });

  await page.goto(TREE);
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0);
  const failed = page.getByText("Không tải được tên hiển thị và ghi công của các mẫu; cây vẫn dùng được.");
  await expect(failed).toBeVisible();
  await expect(page.getByText("Không tải được dữ liệu")).toHaveCount(0);

  await page.getByRole("alert").filter({ has: failed }).getByRole("button", { name: "Thử lại" }).click();
  await expect(failed).toBeHidden();
  expect(calls).toBe(2);
});

test("a tree renderer that stops says so on the tree (P67, C8)", async ({ page }) => {
  // Worker vẽ cây hỏng ngay khi chạy. Trước P67 lỗi chỉ vào console: khung cây trống mà không nói gì.
  await page.route(/\/render\.worker-[^/]*\.js$/, (route) =>
    route.fulfill({ contentType: "text/javascript", body: 'throw new Error("renderer broken");' }),
  );

  await page.goto(TREE);
  await expect(page.getByRole("alert").filter({ hasText: "Không vẽ được cây nữa" })).toBeVisible();
});
