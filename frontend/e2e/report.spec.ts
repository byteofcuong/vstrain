import { expect, test, type Page } from "@playwright/test";

import { SLUG } from "./support";

/**
 * Trang báo cáo theo tỉnh và theo tuần (`specs/SPEC-bao-cao-tinh-tuan.md`, B1–B6). Số lấy từ API thật của stack e2e,
 * nên test không viết cứng giá trị nào: nó kiểm các số trên trang cộng lại đúng, khớp file TSV, và bảng in được.
 */

const REPORT = `/report?d=${SLUG}&weeks=4`;
const API = "**/api/datasets/*/report?*";

/** Các số của một dòng trong bảng: mọi ô `td`, đã bỏ dấu phân cách hàng nghìn. */
async function numbers(row: ReturnType<Page["locator"]>): Promise<number[]> {
  const cells = await row.locator("td").allInnerTexts();
  return cells.map((text) => Number(text.replaceAll(/[^\d]/g, "") || "0"));
}

async function loaded(page: Page): Promise<void> {
  await page.goto(REPORT);
  await expect(page.locator(".report__table")).toBeVisible();
}

test("the table counts samples by province and ISO week, and both ways add up (B4, B5)", async ({ page }) => {
  await loaded(page);
  await expect(page.getByRole("heading", { name: "Báo cáo giám sát", level: 1 })).toBeVisible();

  // Đầu bảng: một cột cho mỗi tuần của cửa sổ, nhãn tuần ISO.
  const weeks = await page.locator(".report__table thead th.report__week").allInnerTexts();
  expect(weeks).toHaveLength(4);
  for (const label of weeks) expect(label).toMatch(/^\d{2}\s*\n?\s*\d{4}$/);

  const body = page.locator(".report__table tbody tr");
  const rows = await body.count();
  expect(rows).toBeGreaterThan(0);
  // Mỗi dòng: ô tuần cộng lại bằng ô tổng của dòng.
  for (let index = 0; index < rows; index += 1) {
    const cells = await numbers(body.nth(index));
    expect(cells).toHaveLength(5);
    expect(cells.slice(0, 4).reduce((sum, one) => sum + one, 0)).toBe(cells[4]);
  }
  // Dòng tổng theo tuần: bằng tổng của từng cột, và ô cuối là tổng của báo cáo.
  const footer = await numbers(page.locator(".report__table tfoot tr"));
  for (let week = 0; week < 4; week += 1) {
    let column = 0;
    for (let index = 0; index < rows; index += 1) column += (await numbers(body.nth(index)))[week];
    expect(footer[week]).toBe(column);
  }
  expect(footer.slice(0, 4).reduce((sum, one) => sum + one, 0)).toBe(footer[4]);
});

test("the genotypes in circulation are listed with the week last seen (B6)", async ({ page }) => {
  await loaded(page);
  const genotypes = page.locator(".report__lineages tbody tr");
  if ((await genotypes.count()) > 0) {
    await expect(genotypes.first().locator("td").nth(2)).toHaveText(/^\d{4}-W\d{2}$/);
  }
  // Chú thích nói rõ đây không phải tỉ lệ lưu hành.
  await expect(page.locator(".report__lineages")).toContainText("không phải tỉ lệ lưu hành");
});

test("the TSV holds the same numbers as the page, with a BOM and no live formula (B2)", async ({ page }) => {
  await loaded(page);
  const footer = await numbers(page.locator(".report__table tfoot tr"));
  const first = await numbers(page.locator(".report__table tbody tr").first());

  const download = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Tải TSV" }).click(),
  ]);
  // Không có `@types/node` trong dự án (`Buffer` không dùng được): giải mã từng khúc bằng TextDecoder, giữ BOM.
  const stream = await download[0].createReadStream();
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  const text = await new Promise<string>((resolve, reject) => {
    let written = "";
    stream.on("data", (part: Uint8Array) => (written += decoder.decode(part, { stream: true })));
    stream.on("end", () => resolve(written + decoder.decode()));
    stream.on("error", reject);
  });

  expect(text.codePointAt(0)).toBe(0xfeff);
  expect(download[0].suggestedFilename()).toMatch(/\.tsv$/);
  const lines = text.replace(/^﻿/, "").split("\n");
  // Dòng đầu của bảng và dòng tổng của file mang đúng các số của trang.
  expect(lines[1].split("\t").slice(1).map(Number)).toEqual(first);
  const totals = lines.find((line) => line.startsWith("Tổng theo tuần"));
  expect(totals?.split("\t").slice(1).map(Number)).toEqual(footer);
  // Không ô nào mở đầu bằng ký tự mà bảng tính chạy như công thức.
  for (const line of lines) {
    for (const cell of line.split("\t")) expect(cell).not.toMatch(/^[=+@]/);
  }
});

test("the report prints on A4 without losing a column (B1)", async ({ page }) => {
  await loaded(page);
  await page.emulateMedia({ media: "print" });
  // Lệnh in, thanh trên và các ô chọn không lên giấy.
  await expect(page.locator(".masthead")).toBeHidden();
  await expect(page.getByRole("button", { name: "In báo cáo" })).toBeHidden();
  const table = page.locator(".report__table");
  await expect(table).toBeVisible();
  const fits = await table.evaluate((node) => {
    const style = window.getComputedStyle(node.closest("table") ?? node);
    return {
      overflow: node.scrollWidth - node.clientWidth,
      breakInside: window.getComputedStyle(node.querySelector("tbody tr") as Element).breakInside,
      header: style.getPropertyValue("display"),
    };
  });
  expect(fits.overflow).toBeLessThanOrEqual(1);
  expect(fits.breakInside).toBe("avoid");
  // Đầu bảng lặp lại ở trang sau.
  await expect(page.locator(".report__table thead")).toHaveCSS("display", "table-header-group");
  await page.emulateMedia({ media: null });
});

test("the window and the number of weeks stay on the address (B4)", async ({ page }) => {
  await loaded(page);
  const weeks = page.getByLabel("Số tuần");
  await expect(weeks).toHaveValue("4");
  await weeks.selectOption("12");
  await expect.poll(() => new URL(page.url()).searchParams.get("weeks")).toBe("12");
  await expect(page.locator(".report__table thead th.report__week")).toHaveCount(12);
  await page.reload();
  await expect(page.locator(".report__table thead th.report__week")).toHaveCount(12);
});

test("a logged-in lab counts its own unpublished samples too (B3)", async ({ page }) => {
  const asked: string[] = [];
  await page.route("**/api/auth/session", (route) =>
    route.fulfill({ json: { user: { email: "lab@example.org", displayName: "Phòng xét nghiệm", role: "submitter" } } }),
  );
  await page.route(API, (route) => {
    asked.push(new URL(route.request().url()).search);
    return route.fulfill({
      json: {
        weeks: ["2024-W18", "2024-W19"],
        rows: [{ unitCode: "vn63:khanh-hoa", counts: [1, 2], total: 3 }],
        lineages: [{ lineage: "1V_A", total: 3, lastWeek: "2024-W19" }],
        total: 4,
        noUnit: { counts: [1, 0], total: 1 },
        noLineage: 1,
        undated: 7,
      },
    });
  });

  await page.goto(`/report?d=${SLUG}`);
  await expect(page.locator(".report__table")).toBeVisible();
  await expect.poll(() => asked.some((search) => search.includes("scope=mine"))).toBe(true);
  // Tên tỉnh tra từ danh mục, không phải mã.
  await expect(page.locator(".report__table tbody tr").first().locator("th")).toHaveText("Khánh Hòa");
  await expect(page.locator(".report__table")).toContainText("Không rõ tỉnh");
  await expect(page.locator(".report")).toContainText("mẫu chưa công bố của phòng");
  await expect(page.locator(".report")).toContainText("Ngày không đủ để đặt vào tuần");
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test.describe("the real endpoint", () => {
  test("answers a guest with the public report and refuses scope=mine (B3)", async ({ request }) => {
    const answer = await request.get(`/api/datasets/${SLUG}/report?weeks=4`);
    expect(answer.status()).toBe(200);
    const report = await answer.json();
    expect(report.weeks).toHaveLength(4);
    const places = report.rows.reduce((sum: number, row: { total: number }) => sum + row.total, 0);
    expect(places + report.noUnit.total).toBe(report.total);

    const refused = await request.get(`/api/datasets/${SLUG}/report?scope=mine`);
    expect(refused.status()).toBe(401);
    expect(refused.headers()["cache-control"]).toBe("no-store");

    expect((await request.get(`/api/datasets/${SLUG}/report?weeks=0`)).status()).toBe(422);
    expect((await request.get("/api/datasets/no-such-dataset/report")).status()).toBe(404);
  });
});
