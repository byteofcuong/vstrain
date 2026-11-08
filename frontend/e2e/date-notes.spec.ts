import { expect, test, type Page } from "@playwright/test";

import { TREE } from "./support";

/**
 * Cảnh báo khoa học (`specs/SPEC-canh-bao-khoa-hoc.md`, Phase 62b): ghi chú về ngày, trục mặc định theo cây, tần
 * suất là tỉ lệ trong các mẫu đang hiện.
 */

const MEASLES = "/measles/n450";

async function open(page: Page, address: string): Promise<void> {
  await page.goto("about:blank");
  await page.goto(address);
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
}

const axis = (page: Page, name: "Thời gian" | "Độ phân kỳ") =>
  page.getByRole("group", { name: "Trục" }).getByLabel(name, { exact: true });

const note = (page: Page) => page.getByTestId("date-note");

async function explain(page: Page) {
  await note(page).getByRole("button", { name: "Giải thích" }).click();
  return page.getByRole("note");
}

test("a tree whose dates are weak opens on divergence and says why on both axes (W5, W7)", async ({ page }) => {
  await open(page, MEASLES);
  await expect(axis(page, "Độ phân kỳ")).toBeChecked();
  await expect.poll(() => new URL(page.url()).search).toBe("");
  await expect(note(page)).toContainText("Đồng hồ ước lượng trên một đoạn gen ngắn");

  const box = await explain(page);
  await expect(box).toContainText("N450 chỉ khoảng 450 nt");
  await expect(box).toContainText("Vì vậy cây mở ở trục độ phân kỳ.");
  await expect(box.getByRole("link")).toHaveAttribute("href", "https://nextstrain.org/measles");
  await page.keyboard.press("Escape");

  // Chọn trục thời gian: URL ghi trục đó, tải lại vẫn giữ, ghi chú vẫn còn.
  await axis(page, "Thời gian").check();
  await expect.poll(() => page.url()).toContain("m=num_date");
  await page.reload();
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
  await expect(axis(page, "Thời gian")).toBeChecked();
  await expect(note(page)).toContainText("Đồng hồ ước lượng trên một đoạn gen ngắn");

  // Về trục khoảng cách: trục mặc định không lên URL.
  await axis(page, "Độ phân kỳ").check();
  await expect.poll(() => page.url()).not.toContain("m=");
});

test("a single-serotype tree opens on time and notes how uncertain dates are, only while dates are shown (W5, W7)", async ({
  page,
}) => {
  await open(page, TREE);
  await expect(axis(page, "Thời gian")).toBeChecked();
  await expect(note(page)).toContainText("Ngày của tổ tiên chỉ là ước lượng");

  const box = await explain(page);
  await expect(box).toContainText("trung vị 2,6 năm");
  await expect(box).toContainText("Đừng dùng nó để kết luận nguồn gốc xa");
  await expect(box).not.toContainText("Vì vậy cây mở ở trục");
  await expect(box.getByRole("link")).toHaveAttribute("href", "https://nextstrain.org/dengue");
  await page.keyboard.press("Escape");

  await axis(page, "Độ phân kỳ").check();
  await expect.poll(() => page.url()).toContain("m=div");
  await expect(note(page)).toHaveCount(0);

  // Clock luôn đặt ngày trên trục ngang.
  await page.getByRole("group", { name: "Bố cục" }).getByLabel("Đồng hồ", { exact: true }).check();
  await expect(note(page)).toContainText("Ngày của tổ tiên chỉ là ước lượng");
});

test("frequencies say they are shares of the samples shown, not prevalence (W8)", async ({ page }) => {
  await open(page, `${TREE}?d=tree,frequencies`);
  const panel = page.getByRole("region", { name: "Tần suất theo thời gian" });
  await expect(panel.locator(".frequencies__by")).toContainText("trong các mẫu đang hiện");
  await panel.getByRole("button", { name: "Giải thích" }).click();
  await expect(page.getByRole("note")).toContainText("Đây không phải tỉ lệ lưu hành");
});
