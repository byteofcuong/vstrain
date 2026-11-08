import { expect, test, type Page } from "@playwright/test";

import { TREE } from "./support";

/**
 * Giao diện gọn (`specs/SPEC-viewer-giao-dien.md`, G1–G4): mọi panel nằm trọn trong khung của nó, chữ giải thích chỉ
 * hiện khi mở nút ⓘ, hàng nút của cây trên một dòng, thanh trên cùng một dòng.
 */

async function openAll(page: Page): Promise<void> {
  await page.goto(`${TREE}?d=tree,map,frequencies,entropy`);
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
  await expect(page.locator(".map__svg")).toBeVisible();
  await expect(page.locator("text.frequencies__stream-label").first()).toBeVisible();
  await expect(page.locator(".entropy__bars rect").first()).toBeAttached();
  await expect(page.locator("[aria-busy='true']")).toHaveCount(0);
}

for (const [width, height] of [
  [1280, 800],
  [1440, 900],
]) {
  test(`at ${width} × ${height} every panel fits its frame and the whole map shows (G1)`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openAll(page);
    const measure = () =>
      page.evaluate(() => {
        const overflowing = [".context", ".bottom > *"]
          .flatMap((selector) => [...document.querySelectorAll<HTMLElement>(selector)])
          .filter((element) => element.scrollHeight > element.clientHeight + 1)
          .map((element) => `${element.className}: ${element.scrollHeight} > ${element.clientHeight}`);
        // Hình bản đồ nằm trọn trong khung của nó (khung có `overflow: hidden`: phần tràn ra bị cắt mất).
        const frame = document.querySelector(".map__frame")!.getBoundingClientRect();
        const map = document.querySelector(".map__svg")!.getBoundingClientRect();
        const inside =
          map.top >= frame.top - 1 &&
          map.bottom <= frame.bottom + 1 &&
          map.left >= frame.left - 1 &&
          map.right <= frame.right + 1 &&
          map.height > 200;
        const root = document.scrollingElement!;
        return { overflowing, inside, pageScroll: root.scrollHeight - root.clientHeight };
      });
    await expect.poll(measure).toEqual({ overflowing: [], inside: true, pageScroll: 0 });
  });
}

test("the map shrinks with its column when the charts open below it or the window gets smaller (G1)", async ({
  page,
}) => {
  // Hình đã có cỡ rồi khung mới co lại: khung phải co theo (`min-height: 0`), không bị hình giữ cao.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${TREE}?d=tree,map`);
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
  await expect(page.locator(".map__svg")).toBeVisible();
  const tall = (await page.locator(".map__svg").boundingBox())!.height;
  await page.getByRole("group", { name: "Tần suất", exact: true }).getByLabel("Hiện").check();
  await page.getByRole("group", { name: "Đa dạng theo vị trí", exact: true }).getByLabel("Hiện").check();
  await page.setViewportSize({ width: 1280, height: 720 });
  const fits = () =>
    page.evaluate(() => {
      const context = document.querySelector<HTMLElement>(".context")!;
      const frame = document.querySelector(".map__frame")!.getBoundingClientRect();
      const map = document.querySelector(".map__svg")!.getBoundingClientRect();
      return {
        scroll: context.scrollHeight <= context.clientHeight + 1,
        inside: map.top >= frame.top - 1 && map.bottom <= frame.bottom + 1,
      };
    });
  await expect.poll(fits).toEqual({ scroll: true, inside: true });
  expect((await page.locator(".map__svg").boundingBox())!.height).toBeLessThan(tall - 100);
});

test("explanations stay closed until their ⓘ is opened, and close on Escape or a click outside (G2)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openAll(page);

  for (const text of [
    "Bấm vào một giá trị để chỉ xem",
    "Cây cố ý dồn mẫu vào Việt Nam",
    "Đây không phải tỉ lệ lưu hành",
    "Dựng lại cây DENV1 năm lần",
    "Bấm một thanh để tô cây",
    "Màu theo số trình tự",
  ]) {
    await expect(page.getByText(text)).toBeHidden();
  }
  // Hướng dẫn thao tác của cây vẫn có trong trang (mô tả của khung cây cho trình đọc màn hình), nhưng không hộp nào mở.
  await expect(page.locator(".info-tip__box")).toHaveCount(0);
  // Ô nhập vị trí của panel đa dạng thu gọn sẵn.
  await expect(page.locator(".entropy__manual")).not.toHaveAttribute("open");

  const colour = page.getByTitle("Giải thích: Tô màu theo");
  await colour.click();
  await expect(colour).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByText("Bấm vào một giá trị để chỉ xem")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Bấm vào một giá trị để chỉ xem")).toBeHidden();
  await expect(colour).toHaveAttribute("aria-expanded", "false");

  // Mở một hộp thì hộp đang mở đóng lại, kể cả khi mở bằng bàn phím (không có cú bấm nào "ra ngoài" hộp cũ); bấm ra
  // ngoài thì đóng.
  await page.getByTitle("Giải thích: Bộ dữ liệu").click();
  await expect(page.getByText("Cây cố ý dồn mẫu vào Việt Nam")).toBeVisible();
  await page.getByTitle("Giải thích: Tần suất theo thời gian").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Cây cố ý dồn mẫu vào Việt Nam")).toBeHidden();
  await expect(page.getByText("Đây không phải tỉ lệ lưu hành")).toBeVisible();
  await page.locator(".masthead").click({ position: { x: 600, y: 10 } });
  await expect(page.getByText("Đây không phải tỉ lệ lưu hành")).toBeHidden();

  await page.getByTitle("Giải thích: Mẫu theo địa bàn").click();
  await expect(page.getByText("Màu theo số trình tự")).toBeVisible();
});

test("an open ⓘ box follows its button when the side panel scrolls, and closes once the button leaves the screen (G2)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openAll(page);
  const button = page.getByTitle("Giải thích: Tô màu theo");
  await button.click();
  const box = page.locator(".info-tip__box");
  await expect(box).toBeVisible();
  const scroll = (by: number) => page.evaluate((delta) => document.querySelector(".sidebar")!.scrollBy(0, delta), by);
  const gap = async () => (await box.boundingBox())!.y - (await button.boundingBox())!.y;
  const before = await gap();
  await scroll(60);
  await expect(box).toBeVisible();
  await expect.poll(gap).toBeCloseTo(before, 0);
  await scroll(2000);
  await expect(box).toHaveCount(0);
});

test("the tree buttons sit on one row and keep their names (G3)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openAll(page);
  const bar = page.locator(".tree__bar");
  const names = [
    "Phóng to",
    "Thu nhỏ",
    "Xem cả cây",
    "Phóng vào phần đang lọc",
    "Cách dùng",
    "Sao chép liên kết",
    "Tải về",
  ];
  const tops: number[] = [];
  for (const name of names) {
    const button = bar.getByRole("button", { name, exact: true });
    await expect(button).toBeVisible();
    tops.push((await button.boundingBox())!.y);
  }
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(3);
});

for (const [width, height] of [
  [1280, 800],
  [390, 844],
]) {
  test(`at ${width} px the top bar is one line and the page does not scroll sideways (G4)`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openAll(page);
    const header = (await page.locator(".masthead").boundingBox())!;
    expect(header.height).toBeLessThanOrEqual(48);
    const across = await page.evaluate(() => {
      const root = document.scrollingElement!;
      return root.scrollWidth - root.clientWidth;
    });
    expect(across).toBe(0);
  });
}
