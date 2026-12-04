import { expect, test } from "@playwright/test";

/**
 * Trang Hướng dẫn và thẻ của trang danh sách (`specs/SPEC-nhieu-mam-benh.md`, Phase 78, R2). Không viết cứng câu
 * chữ của một mầm bệnh: mô tả lấy từ API thật của stack e2e.
 */

test("the guide has its five sections, each reachable from the list at the top (R2)", async ({ page }) => {
  await page.goto("/");
  await page.locator(".masthead").getByRole("link", { name: "Hướng dẫn" }).click();

  await expect(page).toHaveURL(/\/guide$/);
  const sections = page.locator(".guide__section");
  await expect(sections).toHaveCount(5);
  // Mỗi mục của mục lục trỏ tới một mục có thật trên trang.
  const links = page.locator(".guide__toc a");
  await expect(links).toHaveCount(5);
  for (const href of await links.evaluateAll((items) => items.map((item) => item.getAttribute("href")))) {
    await expect(page.locator(`.guide__section${href!}`)).toHaveCount(1);
  }
  // Mục nộp mẫu dẫn tới trang nộp; mục đọc cây dẫn về danh sách.
  await expect(page.locator("#submit").getByRole("link", { name: "Nộp mẫu" })).toBeVisible();
  await expect(page.locator("#tree").getByRole("link", { name: "Bộ dữ liệu" })).toBeVisible();
  // Trang không hứa điều hệ thống không làm được: có một mục nói hẳn về giới hạn.
  await expect(page.locator("#limits")).toContainText("dữ liệu công khai");
});

test("the guide offers the very file the batch page offers, and it has the columns the server reads (R2)", async ({
  page,
}) => {
  await page.goto("/guide");

  const download = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#submit").getByRole("button", { name: "Tải file TSV mẫu" }).click(),
  ]);
  // Không có `@types/node` trong dự án: giải mã từng khúc bằng TextDecoder (như `report.spec.ts`).
  const stream = await download[0].createReadStream();
  const decoder = new TextDecoder("utf-8");
  const text = await new Promise<string>((resolve, reject) => {
    let written = "";
    stream.on("data", (part: Uint8Array) => (written += decoder.decode(part, { stream: true })));
    stream.on("end", () => resolve(written + decoder.decode()));
    stream.on("error", reject);
  });

  expect(download[0].suggestedFilename()).toBe("mau-metadata.tsv");
  const lines = text.split("\n").filter((line) => line !== "");
  expect(lines[0].split("\t")).toEqual([
    "name",
    "collection_date",
    "province",
    "host",
    "district",
    "lab_code",
    "sent_by",
  ]);
  expect(lines).toHaveLength(3);
  for (const line of lines) {
    for (const cell of line.split("\t")) expect(cell).not.toMatch(/^[=+@]/);
  }
});

test("every pathogen card says what the pathogen is and links to its global tree (R2)", async ({ page, request }) => {
  const { items } = (await (await request.get("/api/datasets?limit=500")).json()) as {
    items: { pathogenName: { vi: string }; pathogenDescription: { vi: string }; globalTreeUrl: string | null }[];
  };
  const byPathogen = new Map(items.map((one) => [one.pathogenName.vi, one]));

  await page.goto("/");
  await expect(page.locator(".catalogue__group")).toHaveCount(byPathogen.size);

  for (const [name, one] of byPathogen) {
    const card = page.getByRole("region", { name });
    expect(one.pathogenDescription.vi.length).toBeGreaterThan(40);
    await expect(card.locator(".catalogue__about")).toHaveText(one.pathogenDescription.vi);
    const global = card.getByRole("link", { name: "Cây toàn cầu trên nextstrain.org" });
    if (one.globalTreeUrl === null) {
      await expect(global).toHaveCount(0);
    } else {
      await expect(global).toHaveAttribute("href", one.globalTreeUrl);
      await expect(global).toHaveAttribute("target", "_blank");
      await expect(global).toHaveAttribute("rel", "noreferrer");
    }
  }
});
