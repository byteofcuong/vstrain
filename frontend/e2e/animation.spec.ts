import { expect, test, type Page } from "@playwright/test";

import { openTree, TREE } from "./support";

/**
 * Animation theo thời gian (`specs/SPEC-viewer-animation.md`, A1–A4): nút chạy, URL `animate=` như Auspice, thanh
 * trượt ngày, biểu đồ tần suất giữ nguyên khi đang chạy.
 */

const shown = async (page: Page) => {
  const text = (await page.getByText(/^Đang hiện /).textContent()) ?? "";
  return Number(/Đang hiện ([\d.]+)/.exec(text)![1].replace(/\./g, ""));
};
const query = (page: Page) => new URL(page.url()).search.slice(1);

test("play shows a window of time sliding over the tree, with animate in the link and no dates; pause brings the dates back (A1, A2)", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await openTree(page);
  const total = await shown(page);
  await page.getByRole("button", { name: "Chạy theo thời gian" }).click();

  await expect(page).toHaveURL(/animate=\d{4}-\d{2}-\d{2},\d{4}-\d{2}-\d{2},0,0,30000/);
  expect(query(page)).not.toMatch(/dmin|dmax/);
  // Cửa sổ dời mỗi nhịp, còn địa chỉ thì không đổi.
  const playing = query(page);
  await page.waitForTimeout(500);
  expect(query(page)).toBe(playing);
  // Cửa sổ 7,5% khoảng ngày của cây: số mẫu đang hiện nhỏ hơn hẳn, rồi đổi theo nhịp. Đầu cây thường thưa mẫu
  // (nhiều cửa sổ liền nhau cùng 0 mẫu), nên chờ tới hai phần ba lượt chạy 30 giây.
  await expect.poll(() => shown(page)).toBeLessThan(total);
  const seen = new Set<number>();
  await expect
    .poll(
      async () => {
        seen.add(await shown(page));
        return seen.size;
      },
      { timeout: 20_000 },
    )
    .toBeGreaterThan(2);

  await page.getByRole("button", { name: "Dừng" }).click();
  await expect(page).toHaveURL(/dmin=\d{4}-\d{2}-\d{2}&dmax=\d{4}-\d{2}-\d{2}/);
  expect(query(page)).not.toContain("animate");
  const paused = query(page);
  await page.waitForTimeout(300);
  expect(query(page)).toBe(paused);

  await page.getByRole("button", { name: "Đặt lại" }).click();
  await expect.poll(() => query(page)).not.toMatch(/dmin|dmax|animate/);
  expect(await shown(page)).toBe(total);
});

test("a run that is not looped ends on its own and gives back the range it started from (A1)", async ({ page }) => {
  // Từ 2018 tới hết cây, tốc độ nhanh: lượt chạy chỉ vài chục nhịp.
  await page.goto(`${TREE}?dmin=2018-01-01`);
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
  await page.getByRole("group", { name: "Tốc độ chạy" }).getByLabel("Nhanh").check();
  await page.getByRole("button", { name: "Chạy theo thời gian" }).click();
  await expect(page).toHaveURL(/animate=2018-01-01,\d{4}-\d{2}-\d{2},0,0,15000/);

  await expect(page.getByRole("button", { name: "Chạy theo thời gian" })).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => query(page)).toBe("dmin=2018-01-01");
});

test("a link with animate starts the run it describes, and the address is not rewritten on every tick (A2, A3)", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const original = history.replaceState.bind(history);
    (window as unknown as { replaced: number }).replaced = 0;
    history.replaceState = (...args: Parameters<History["replaceState"]>) => {
      (window as unknown as { replaced: number }).replaced += 1;
      return original(...args);
    };
  });
  await page.goto(`${TREE}?d=tree,map,frequencies&animate=2000-01-01,2020-01-01,1,1,60000`);
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
  await expect(page.getByRole("button", { name: "Dừng" })).toBeVisible();
  await expect(page.getByLabel("Lặp lại")).toBeChecked();
  await expect(page.getByLabel("Tích luỹ (giữ mẫu cũ)")).toBeChecked();
  await expect(page.getByRole("group", { name: "Tốc độ chạy" }).getByLabel("Chậm")).toBeChecked();
  await expect(page.getByRole("group", { name: "Tốc độ chạy" }).getByLabel("Chậm")).toBeDisabled();

  // Hai giây là 40 nhịp: địa chỉ chỉ được ghi vài lần (khi mở), không theo nhịp.
  const before = await page.evaluate(() => (window as unknown as { replaced: number }).replaced);
  await page.waitForTimeout(2000);
  const after = await page.evaluate(() => (window as unknown as { replaced: number }).replaced);
  expect(after - before).toBeLessThanOrEqual(2);
  expect(query(page)).toContain("animate=2000-01-01,2020-01-01,1,1,60000");

  // Biểu đồ tần suất giữ hình trong lúc chạy, và tính lại sau khi dừng.
  const panel = page.getByRole("region", { name: "Tần suất theo thời gian" });
  await expect(panel).toHaveAttribute("aria-busy", "true");
  await page.getByRole("button", { name: "Dừng" }).click();
  await expect(panel).not.toHaveAttribute("aria-busy", "true");
});

test("dragging the date slider pauses the run and sets the range (A4)", async ({ page }) => {
  await openTree(page);
  await page.getByRole("button", { name: "Chạy theo thời gian" }).click();
  await expect(page).toHaveURL(/animate=/);

  const from = page.getByLabel("Kéo ngày bắt đầu");
  await from.focus();
  await from.press("Home");
  await from.press("PageUp");

  await expect(page.getByRole("button", { name: "Chạy theo thời gian" })).toBeVisible();
  await expect(page).not.toHaveURL(/animate=/);
  await expect(page).toHaveURL(/dmin=\d{4}-\d{2}-\d{2}/);
  // Thanh trượt và ô ngày nói cùng một ngày.
  const dmin = /dmin=(\d{4}-\d{2}-\d{2})/.exec(page.url())![1];
  await expect(page.getByLabel("Từ ngày", { exact: true })).toHaveValue(dmin.split("-").reverse().join("/"));
  await expect(from).toHaveAttribute("aria-valuetext", dmin);
});

test("the two ends of the date slider never cross, and typing a date also pauses the run (A4)", async ({ page }) => {
  await openTree(page);
  const from = page.getByLabel("Kéo ngày bắt đầu");
  const to = page.getByLabel("Kéo ngày kết thúc");
  await to.focus();
  await to.press("Home");
  await from.focus();
  await from.press("End");
  const [low, high] = [await from.getAttribute("aria-valuetext"), await to.getAttribute("aria-valuetext")];
  expect(low! <= high!, `${low} ≤ ${high}`).toBe(true);

  await page.getByRole("button", { name: "Đặt lại" }).click();
  await page.getByRole("button", { name: "Chạy theo thời gian" }).click();
  await expect(page).toHaveURL(/animate=/);
  await page.getByLabel("Đến ngày", { exact: true }).fill("2020-01-01");
  await expect(page.getByRole("button", { name: "Chạy theo thời gian" })).toBeVisible();
  await expect(page).toHaveURL(/dmax=2020-01-01/);
});
