import { expect, test } from "@playwright/test";

import { publishedFiles, SLUG, TREE } from "./support";

/**
 * Mục "Tín hiệu giám sát" của thanh bên (`specs/SPEC-tin-hieu-giam-sat.md`, S2 và S7). Các tín hiệu được giả lập
 * (sinh ra chúng cần một lần dựng cây), nhưng mẫu mà chúng chỉ tới là tip thật của bản publish, nên phần mở mẫu trên
 * cây là của stack thật.
 */

const SIGNALS = "**/api/datasets/*/signals?*";

/** Một tín hiệu như API trả về. */
function signal(over: Record<string, unknown>) {
  return {
    kind: "new_lineage",
    createdAt: "2026-12-03T08:20:00Z",
    unitCode: "vn63:khanh-hoa",
    lineage: "1V_A",
    branchSubstitutions: null,
    internalId: "S0000001",
    displayName: "mẫu không có trên cây",
    collectionDate: "2024-05-01",
    published: true,
    inTree: false,
    ...over,
  };
}

test("the sidebar lists the signals and opens the sample one points to (S7)", async ({ page, request }) => {
  const read = await publishedFiles(request);
  const tree = await read<{ name: string[]; tipNode: number[] }>("tree.json");
  const tips = await read<{ displayName: string[] }>("tips.json");
  const tip = Math.floor(tree.tipNode.length / 3);
  const internalId = tree.name[tree.tipNode[tip]];

  const asked: string[] = [];
  await page.route(SIGNALS, (route) => {
    asked.push(new URL(route.request().url()).search);
    return route.fulfill({
      json: {
        items: [
          signal({ internalId, displayName: tips.displayName[tip], inTree: true }),
          signal({
            kind: "long_branch",
            lineage: null,
            unitCode: null,
            branchSubstitutions: 42,
            internalId: "S0000002",
            displayName: "Khánh_Hòa/cành-dài/2026",
            published: false,
            createdAt: "2026-12-02T01:00:00Z",
          }),
        ],
        total: 2,
        limit: 50,
        offset: 0,
      },
    });
  });

  await page.goto(TREE);
  const panel = page.locator(".signals");
  await expect(panel.getByRole("heading", { name: "Tín hiệu giám sát" })).toBeVisible();
  const lines = panel.locator("li");
  // Mới nhất trước; tên tỉnh lấy từ danh mục, ngày viết kiểu dd/mm/yyyy.
  await expect(lines.nth(0)).toContainText("1V_A lần đầu ở Khánh Hòa (mẫu 01/05/2024)");
  await expect(lines.nth(0)).toContainText("03/12/2026");
  await expect(lines.nth(1)).toContainText("Khánh_Hòa/cành-dài/2026 nằm trên cành dài (khoảng 42 thay thế)");
  // Tín hiệu của mẫu chưa công bố được đánh dấu như vậy.
  await expect(lines.nth(1).getByText("chưa công bố")).toBeVisible();
  // Mẫu không có trên bản hiện hành thì dòng không bấm được; mẫu có trên cây thì bấm được.
  await expect(lines.nth(1).getByRole("link")).toHaveCount(0);
  await expect(lines.nth(0).getByRole("link")).toHaveCount(1);
  // Khách không hỏi `scope=mine`.
  expect(asked.every((search) => !search.includes("scope=mine"))).toBe(true);

  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
  await lines.nth(0).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`${TREE}/t/${internalId}`));
  await expect(page.getByRole("dialog", { name: tips.displayName[tip] })).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a logged-in viewer asks for the signals of their lab too (S2)", async ({ page }) => {
  const asked: string[] = [];
  await page.route("**/api/auth/session", (route) =>
    route.fulfill({ json: { user: { email: "lab@example.org", displayName: "Phòng xét nghiệm", role: "submitter" } } }),
  );
  await page.route(SIGNALS, (route) => {
    asked.push(new URL(route.request().url()).search);
    return route.fulfill({ json: { items: [], total: 0, limit: 50, offset: 0 } });
  });

  await page.goto(TREE);
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0);
  await expect.poll(() => asked.some((search) => search.includes("scope=mine"))).toBe(true);
  // Không có tín hiệu nào thì mục này không hiện.
  await expect(page.locator(".signals")).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the tree still opens when the signals cannot be read (S7)", async ({ page }) => {
  await page.route(SIGNALS, (route) => route.fulfill({ status: 500, json: { code: "BOOM", message: "no" } }));
  await page.goto(`${TREE}?c=region`);
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
  await expect(page.locator(".signals")).toHaveCount(0);
  await expect(page.locator(".sidebar")).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test.describe("the real endpoint", () => {
  test("answers a guest with the public signals of the dataset (S2)", async ({ request }) => {
    const answer = await request.get(`/api/datasets/${SLUG}/signals`);
    expect(answer.status()).toBe(200);
    const page = await answer.json();
    expect(page.items.every((item: { published: boolean }) => item.published)).toBe(true);
    expect(page.limit).toBe(50);

    const refused = await request.get(`/api/datasets/${SLUG}/signals?scope=mine`);
    expect(refused.status()).toBe(401);
    expect(refused.headers()["cache-control"]).toBe("no-store");
  });
});
