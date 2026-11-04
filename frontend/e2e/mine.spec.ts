import { expect, test } from "@playwright/test";

import { publishedFiles, SLUG, TREE } from "./support";

/**
 * Kịch bản "mẫu của tôi" (`specs/SPEC-viewer-du-nhap-dot-bien.md`, D4): một mẫu đã vào cây chính thức có liên kết mở
 * thẳng cây và chọn đúng tip đó. Danh sách mẫu của người nộp được giả lập bằng một tip có thật của bản publish (để
 * vào cây chính thức, một mẫu nộp phải qua một lần dựng cây); phần cây và bảng chi tiết là của stack thật.
 */

test("a sample already in the official tree links straight to its tip (D4)", async ({ page, request }) => {
  const read = await publishedFiles(request);
  const tree = await read<{ name: string[]; tipNode: number[] }>("tree.json");
  const tips = await read<{ displayName: string[] }>("tips.json");
  const tip = Math.floor(tree.tipNode.length / 2);
  const internalId = tree.name[tree.tipNode[tip]];
  const title = "DENV1 Việt Nam";

  await page.route("**/api/auth/session", (route) =>
    route.fulfill({ json: { user: { email: "lab@example.org", displayName: "Phòng xét nghiệm", role: "submitter" } } }),
  );
  await page.route("**/api/submissions?*", (route) =>
    route.fulfill({
      json: {
        items: [
          {
            internalId,
            displayName: tips.displayName[tip],
            collectionDate: "2019-03-15",
            unitCode: null,
            host: null,
            status: "accepted",
            stage: "in_tree",
            rejectCode: null,
            rejectMessage: null,
            lineage: "denv1",
            kind: "genome",
            targets: [{ dataset: SLUG, title }],
            coverage: 0.99,
            validNt: 10000,
            sequenceLength: 10100,
            submittedAt: "2026-10-01T00:00:00Z",
            submitterName: "Phòng xét nghiệm",
            inDatasets: [{ dataset: SLUG, title }],
            placements: [],
            droppedFrom: [],
          },
        ],
        total: 1,
        limit: 200,
        offset: 0,
      },
    }),
  );

  await page.goto("/mine");
  await page.getByRole("link", { name: `Xem trên cây ${title}` }).click();

  await expect(page).toHaveURL(new RegExp(`${TREE}/t/${internalId}`));
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
  // Mẫu đã thành tip chính thức: bảng chi tiết của tip đó mở sẵn.
  await expect(page.getByRole("dialog", { name: tips.displayName[tip] })).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a sample checked for longer than usual says so, and the page says when it stops refreshing (B10)", async ({
  page,
}) => {
  // Phase 56: mẫu nộp lúc 10:00 vẫn "Đang kiểm tra" lúc 10:05. Đồng hồ của trang là đồng hồ giả, để tua 30 phút.
  await page.clock.install({ time: Date.parse("2026-11-04T10:05:00Z") });
  let asked = 0;
  await page.route("**/api/auth/session", (route) =>
    route.fulfill({ json: { user: { email: "lab@example.org", displayName: "Phòng xét nghiệm", role: "submitter" } } }),
  );
  await page.route("**/api/submissions?*", (route) => {
    asked += 1;
    return route.fulfill({
      json: {
        items: [
          {
            internalId: "S9999999",
            displayName: "Hà_Nội/cham/2026",
            collectionDate: "2026-10-30",
            unitCode: null,
            host: null,
            status: "received",
            publishedAt: null,
            stage: "processing",
            rejectCode: null,
            rejectMessage: null,
            lineage: null,
            kind: null,
            targets: [],
            coverage: null,
            validNt: null,
            sequenceLength: 10200,
            submittedAt: "2026-11-04T10:00:00Z",
            submitterName: "Phòng xét nghiệm",
            inDatasets: [],
            placements: [],
            droppedFrom: [],
          },
        ],
        total: 1,
        limit: 200,
        offset: 0,
      },
    });
  });
  const stopped = page.getByText("Trang đã ngừng tự cập nhật.");

  await page.goto("/mine");

  const row = page.locator('tr[data-stage="processing"]');
  await expect(row.getByRole("note")).toHaveText(/^Lâu hơn thường lệ: việc kiểm tra mẫu thường chỉ mất vài giây/);
  await expect(stopped).toHaveCount(0);

  // Ba mươi phút sau trang thôi tự tải lại, và nói ra điều đó thay vì dừng trong im lặng.
  await page.clock.fastForward("31:00");
  await expect(stopped).toBeVisible();
  const before = asked;
  await page.clock.fastForward("05:00");
  expect(asked).toBe(before);

  await page.getByRole("button", { name: "Tải lại", exact: true }).click();
  await expect.poll(() => asked).toBe(before + 1);
  await expect(stopped).toHaveCount(0);
});
