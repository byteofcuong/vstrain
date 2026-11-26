import { expect, test, type Page } from "@playwright/test";

import {
  createAccount,
  eGenes,
  fastaFile,
  genomesOutsideBuild,
  removeAccount,
  removeLab,
  sql,
  submissionCounts,
  temporaryLab,
  type Account,
  type Genome,
} from "./accounts.mjs";
import { publishedFiles, SLUG, TREE } from "./support";

/**
 * Luồng nộp mẫu trên stack thật: form, kiểm tra và gắn tạm bằng Nextclade ở worker, tip tạm trên cây, admin ẩn mẫu.
 * Các test chạy lần lượt và dùng chung một mẫu đã nộp; tài khoản và mẫu được xoá khi xong.
 */
test.describe.configure({ mode: "serial" });

// Tên có dấu, có ký tự mà shell coi là đặc biệt: nó chỉ là tên hiển thị, không bao giờ tới công cụ.
const SAMPLE_NAME = "Hà_Nội/01/2024; touch pwned";
let lab: Account;
let admin: Account;
let genome: Genome;
let before: { submissions: number; placements: number };
/** Mã nội bộ của mẫu được nộp ở test nộp mẫu, dùng lại ở các test sau. */
let internalId = "";

test.beforeAll(() => {
  before = submissionCounts();
  [genome] = genomesOutsideBuild(SLUG, 1);
  lab = createAccount();
  admin = createAccount("admin");
});

test.afterAll(() => {
  removeAccount(lab.email);
  removeAccount(admin.email);
  expect(submissionCounts()).toEqual(before);
});

async function logIn(page: Page, account: Account): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Mật khẩu").fill(account.password);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await expect(page.locator(".masthead")).toContainText(account.displayName);
}

const date = (page: Page) => page.getByLabel("Ngày lấy mẫu", { exact: true });
const province = (page: Page) => page.getByLabel("Tỉnh, thành nơi lấy mẫu");
const submitButton = (page: Page) => page.getByRole("button", { name: "Nộp mẫu" });
const hook = (page: Page) => page.evaluate(() => window.__vstrain?.provisionalDrawn ?? -1);

async function openTip(page: Page, id: string): Promise<void> {
  await page.goto(`${TREE}/t/${id}`);
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
}

test("a guest is told to log in before submitting, and has no links to the lab pages", async ({ page }) => {
  await page.goto("/submit");

  await expect(page.getByRole("heading", { name: "Nộp mẫu" })).toBeVisible();
  await expect(page.getByText("Đăng nhập để nộp mẫu.")).toBeVisible();
  await expect(page.getByLabel("Tên mẫu")).toHaveCount(0);
  await expect(page.locator(".masthead").getByRole("link", { name: "Nộp mẫu" })).toHaveCount(0);

  await page.goto("/mine");
  await expect(page.getByText("Đăng nhập để nộp mẫu.")).toBeVisible();
});

test("the list of provinces follows the collection date", async ({ page }) => {
  await logIn(page, lab);
  await page.locator(".masthead").getByRole("link", { name: "Nộp mẫu" }).click();
  await expect(page).toHaveURL(/\/submit$/);

  // Chưa có ngày thì chưa chọn được tỉnh.
  await expect(province(page)).toBeDisabled();

  await date(page).fill("2024-01-15");
  await expect(province(page)).toBeEnabled();
  await expect(province(page).locator("option:not([value=''])")).toHaveCount(63);
  await province(page).selectOption({ label: "Bình Định" });

  // Sau ngày sáp nhập: 34 đơn vị, và tỉnh cũ vừa chọn không còn được giữ.
  await date(page).fill("2025-08-01");
  await expect(province(page).locator("option:not([value=''])")).toHaveCount(34);
  await expect(province(page)).toHaveValue("");

  // Chỉ biết năm 2025: mẫu có thể thuộc bên nào của ngày sáp nhập, nên có cả hai bộ, ghi rõ từng bộ.
  await page.getByRole("group", { name: "Ngày lấy mẫu biết tới" }).getByText("Năm").click();
  await date(page).fill("2025");
  await expect(province(page).locator("optgroup")).toHaveCount(2);
  await expect(province(page).locator("option:not([value=''])")).toHaveCount(97);
});

test("a form with nothing in it, or with a file that is not FASTA, says what to fix and submits nothing", async ({
  page,
}) => {
  await logIn(page, lab);
  await page.goto("/submit");

  await submitButton(page).click();

  await expect(page.getByRole("alert")).toContainText("Chưa nộp được");
  for (const problem of [
    "Tên mẫu phải có từ 1 tới 300 ký tự",
    "Ngày lấy mẫu không hợp lệ.",
    "Chọn một tỉnh, thành trong danh sách.",
    "Chọn một file FASTA.",
  ]) {
    await expect(page.getByText(problem)).toBeVisible();
  }
  await expect(page.getByLabel("Tên mẫu")).toHaveAttribute("aria-invalid", "true");

  // Điền đủ, nhưng file là văn bản thường: server từ chối và form nói đúng lý do ở đúng ô.
  await page.getByLabel("Tên mẫu").fill(SAMPLE_NAME);
  await date(page).fill(genome.date);
  await province(page).selectOption({ label: "Hà Nội" });
  await page.getByLabel("File FASTA").setInputFiles(fastaFile("ghi-chu.txt", "đây là ghi chú, không phải FASTA"));
  await submitButton(page).click();

  await expect(page.getByText("File không phải FASTA")).toBeVisible();
  await expect(page.getByLabel("File FASTA")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByLabel("Tên mẫu")).not.toHaveAttribute("aria-invalid", "true");
  await expect(page).toHaveURL(/\/submit$/);
  expect((await (await page.request.get("/api/submissions")).json()).total).toBe(0);
});

test("a lab submits a genome and finds it on the tree as a provisional sample within thirty seconds", async ({
  page,
}) => {
  await logIn(page, lab);
  await page.goto("/submit");
  await page.getByLabel("Tên mẫu").fill(SAMPLE_NAME);
  await date(page).fill(genome.date);
  await province(page).selectOption({ label: "Hà Nội" });
  await page.getByLabel("File FASTA").setInputFiles(fastaFile("mau.fasta", `>ten trong file\n${genome.sequence}\n`));

  // Genome lấy từ GenBank nên đã có trong hệ thống: form hỏi lại, nêu bản ghi đó, và chưa có gì được lưu.
  await submitButton(page).click();
  const question = page.getByRole("alert").filter({ hasText: "Chuỗi này giống hệt" });
  await expect(question).toContainText("bản ghi GenBank");
  await expect(question).toContainText("Hai ca bệnh khác nhau vẫn có thể có chuỗi giống hệt");
  await expect(question).toBeFocused();
  expect((await (await page.request.get("/api/submissions")).json()).total).toBe(0);
  // Đổi một trường thì lời hỏi không còn đúng với thứ sẽ được gửi, nên biến mất; gửi lại thì được hỏi lại.
  await province(page).selectOption({ label: "Hải Phòng" });
  await expect(question).toHaveCount(0);
  await province(page).selectOption({ label: "Hà Nội" });
  await submitButton(page).click();
  await expect(question).toBeVisible();

  const started = Date.now();
  await question.getByRole("button", { name: "Vẫn nộp" }).click();

  // Sang trang "Mẫu của tôi": có lời báo đã nhận, và dòng của mẫu tự chuyển sang "mẫu tạm" khi worker làm xong.
  await expect(page).toHaveURL(/\/mine$/);
  await expect(page.getByRole("status")).toContainText(`Đã nhận mẫu ${SAMPLE_NAME}`);
  const row = page.getByRole("row", { name: new RegExp(SAMPLE_NAME.slice(0, 14)) });
  await expect(row).toContainText("Đang là mẫu tạm trên cây", { timeout: 30_000 });
  expect(Date.now() - started).toBeLessThan(30_000);
  await expect(row).toContainText(genome.date);
  await expect(row).toContainText("Hà Nội");
  await expect(row).toContainText("DENV1");
  // Người nộp biết mẫu tạm chỉ nằm trên cây genome cùng serotype (Phase 34).
  await expect(row).toContainText("cây gộp bốn serotype không nhận mẫu tạm");
  // Form không được chọn "Công bố ngay": mẫu chưa công bố (Phase 38).
  await expect(row).toContainText("chưa công bố");
  await expect(row.getByRole("button", { name: "Công bố" })).toBeVisible();

  const mine = await (await page.request.get("/api/submissions")).json();
  expect(mine.total).toBe(1);
  internalId = mine.items[0].internalId;
  expect(internalId).toMatch(/^S\d{7,}$/);

  // Genome phủ đủ gen E nên là tip tạm của cả cây genome và cây gen E (Phase 54).
  await expect(row.locator(".kind")).toHaveText("Genome");
  // Mỗi cây một dòng, dưới nhãn "chưa công bố" (P55: link nay có thể kèm nhãn "vị trí không chắc").
  const tagBox = await row.locator(".tag--private").boundingBox();
  const linkBox = await row.getByRole("link", { name: /Xem trên cây Dengue virus 1:/ }).boundingBox();
  expect(linkBox!.y).toBeGreaterThanOrEqual(tagBox!.y + tagBox!.height - 1);
  expect(mine.items[0].placements.map((where: { dataset: string }) => where.dataset).sort()).toEqual([
    "dengue-denv1",
    "dengue-denv1-e",
  ]);
  // Từ đó đi thẳng tới cây genome, với mẫu này được chọn sẵn.
  await row.getByRole("link", { name: /Xem trên cây Dengue virus 1:/ }).click();
  await expect(page).toHaveURL(new RegExp(`${TREE}/t/${internalId}$`));
  const panel = page.getByRole("complementary", { name: "Mẫu tạm" });
  await expect(panel.getByRole("heading")).toContainText(SAMPLE_NAME);
  await expect(panel.getByRole("heading")).toContainText("tạm");
  await expect(panel).toContainText("Vị trí trên cây là tạm thời");
  await expect(panel).toContainText(genome.date);
  await expect(panel).toContainText("Hà Nội");
  await expect(panel).toContainText(internalId);
  // Người nộp không phải admin: không có nút ẩn.
  await expect(panel.getByRole("button", { name: "Ẩn mẫu này" })).toHaveCount(0);
  await expect(panel).toContainText("Chưa công bố: chỉ phòng đã nộp mẫu và quản trị viên thấy mẫu này.");
  // Phase 55: chỉ báo tin cậy. Genome thật không lệch khung: QC tốt; nhãn theo đúng điều API nói.
  const onGenome = mine.items[0].placements.find((where: { dataset: string }) => where.dataset === "dengue-denv1");
  await expect(panel.locator("div", { hasText: "QC của Nextclade" }).locator("dd")).toHaveText("Tốt");
  await expect(panel.locator("div", { hasText: "Cành gắn" }).locator("dd")).toHaveText(
    `khoảng ${onGenome.branchSubstitutions} thay thế từ điểm gắn tới mẫu`,
  );
  await expect(panel.getByRole("note")).toHaveCount(onGenome.uncertain ? 1 : 0);
});

test("an unpublished sample is on the tree for its lab and for an administrator only, until the lab publishes it", async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  expect(internalId).toMatch(/^S\d{7,}$/);
  const point = () => page.evaluate((id) => window.__vstrain!.provisionalPoint(id), internalId);
  const tooltip = page.locator(".hover-panel");

  // Khách: câu trả lời công khai không có mẫu, cây không vẽ nó, và trang không bao giờ hỏi các mẫu chưa công bố.
  const guest = await browser.newPage();
  const asked: string[] = [];
  guest.on("request", (request) => asked.push(request.url()));
  const listed = await (await guest.request.get(`/api/datasets/${SLUG}/placements`)).json();
  expect(listed.items.map((item: { internalId: string }) => item.internalId)).not.toContain(internalId);
  await openTip(guest, internalId);
  expect(await guest.evaluate((id) => window.__vstrain!.provisionalPoint(id), internalId)).toBeNull();
  expect(asked.filter((url) => url.includes("scope=mine"))).toEqual([]);
  await guest.close();

  // Admin, ở một trang riêng, cũng thấy mẫu.
  const boss = await browser.newPage();
  await logIn(boss, admin);
  await openTip(boss, internalId);
  await expect.poll(() => boss.evaluate((id) => window.__vstrain!.provisionalPoint(id), internalId)).not.toBeNull();
  // Thanh bên của admin không nói mẫu của phòng khác là "chỉ bạn thấy" (review P38, phát hiện 2).
  await expect(boss.locator(".provisional")).toContainText("chỉ phòng đã nộp và quản trị viên thấy");
  await boss.close();

  // Phòng nộp thấy mẫu, rê chuột thì bảng ghi rõ chưa công bố; rồi công bố ở "Mẫu của tôi".
  await logIn(page, lab);
  await openTip(page, internalId);
  await expect.poll(point).not.toBeNull();
  const at = (await point())!;
  await page.mouse.move(at.x, at.y);
  await expect(tooltip).toContainText("Chưa công bố");
  await page.goto("/mine");
  const row = page.getByRole("row", { name: new RegExp(SAMPLE_NAME.slice(0, 14)) });
  page.once("dialog", (dialog) => {
    expect(dialog.message()).toContain("không rút lại được");
    void dialog.accept();
  });
  await row.getByRole("button", { name: "Công bố" }).click();
  await expect(row).not.toContainText("chưa công bố");
  await expect(row.getByRole("button", { name: "Công bố" })).toHaveCount(0);

  // Từ đó mẫu là một tip tạm công khai như trước Phase 38.
  const after = await (await page.request.get(`/api/datasets/${SLUG}/placements`)).json();
  const tip = after.items.find((item: { internalId: string }) => item.internalId === internalId);
  expect(tip?.published).toBe(true);
});

test("a lab is told which tree left its sample out at the last build, and why", async ({ page }) => {
  // Lý do chỉ sinh ra trong một lần dựng thật (test của backend và test dựng cây thật ở `admin.spec.ts` kiểm đường
  // đó); ở đây ghi tay để xem trang nói gì với từng lý do.
  expect(internalId).toMatch(/^S\d{7,}$/);
  const outcome = (reason: string) =>
    sql(
      `INSERT INTO submission_outcome (sample_id, dataset_id, reason) ` +
        `SELECT sample.id, dataset_def.id, '${reason}' FROM sample, dataset_def ` +
        `WHERE sample.internal_id = '${internalId}' AND dataset_def.slug = '${SLUG}' ` +
        `ON CONFLICT (sample_id, dataset_id) DO UPDATE SET reason = EXCLUDED.reason`,
    );
  try {
    const { title } = await (await page.request.get(`/api/datasets/${SLUG}`)).json();
    await logIn(page, lab);
    outcome("clock_filter");
    await page.goto("/mine");
    const row = page.getByRole("row", { name: new RegExp(SAMPLE_NAME.slice(0, 14)) });
    await expect(row).toContainText(`Không vào cây ${title} ở lần dựng gần nhất: bước lọc theo đồng hồ phân tử`);
    await expect(row).toContainText("Hãy kiểm lại ngày lấy mẫu");
    outcome("no_room");
    await page.reload();
    await expect(row).toContainText("phần dành cho mẫu trong nước đã đầy");
  } finally {
    sql(`DELETE FROM submission_outcome WHERE sample_id = (SELECT id FROM sample WHERE internal_id = '${internalId}')`);
  }
});

test("logging out takes the provisional sample out of the address (Phase 61, C9, V9)", async ({ page }) => {
  await logIn(page, lab);
  await openTip(page, internalId);
  await expect(page.getByRole("complementary", { name: "Mẫu tạm" })).toBeVisible();
  await expect.poll(() => new URL(page.url()).pathname).toBe(`${TREE}/t/${internalId}`);

  await page.locator(".masthead").getByRole("button", { name: "Đăng xuất" }).click();

  await expect(page.locator(".masthead").getByRole("link", { name: "Đăng nhập" })).toBeVisible();
  await expect.poll(() => new URL(page.url()).pathname).toBe(TREE);
  expect(page.url()).not.toContain(internalId);
});

test("anyone sees the provisional sample on the tree, marked as provisional, and can switch such samples off", async ({
  page,
}) => {
  const listed = await (await page.request.get(`/api/datasets/${SLUG}/placements`)).json();
  expect(listed.items.map((item: { internalId: string }) => item.internalId)).toContain(internalId);

  await openTip(page, internalId);

  // Thanh bên nói có bao nhiêu mẫu tạm và chúng là gì.
  const section = page.locator(".provisional");
  await expect(section).toContainText(`${listed.items.length} mẫu vừa nộp, chưa qua lần dựng cây nào.`);
  // Ghi chú cách vẽ tip tạm nằm trong nút ⓘ của mục (Phase 43).
  await section.getByRole("button", { name: "Giải thích" }).click();
  await expect(page.locator(".info-tip__box")).toContainText("Vị trí chính thức có khi cây được dựng lại với mẫu này.");
  await page.keyboard.press("Escape");
  expect(await hook(page)).toBe(listed.items.length);

  // Rê chuột vào hình thoi của mẫu: tooltip ghi tên người nộp đã gõ và chữ "tạm".
  const point = await page.evaluate((id) => window.__vstrain!.provisionalPoint(id), internalId);
  expect(point).not.toBeNull();
  await page.mouse.move(point!.x, point!.y);
  const tooltip = page.locator(".hover-panel");
  await expect(tooltip).toContainText(SAMPLE_NAME);
  await expect(tooltip).toContainText("tạm");
  await expect(tooltip).toContainText("thay thế nucleotide so với chỗ gắn");

  // Đổi trục và bố cục: tip tạm vẫn được vẽ.
  await page.getByRole("group", { name: "Trục" }).getByText("Độ phân kỳ").click();
  await expect.poll(() => hook(page)).toBe(listed.items.length);
  await page.getByText("Toả tròn").click();
  await expect.poll(() => hook(page)).toBe(listed.items.length);

  // Tắt các mẫu tạm: không còn hình thoi nào, và bảng chi tiết của mẫu đang chọn cũng đóng.
  await page.getByRole("group", { name: "Mẫu tạm" }).getByText("Ẩn").click();
  await expect.poll(() => hook(page)).toBe(0);
  await expect(page.getByRole("complementary", { name: "Mẫu tạm" })).toHaveCount(0);
  expect(await page.evaluate((id) => window.__vstrain!.provisionalPoint(id), internalId)).toBeNull();

  // Bấm vào đúng chỗ đó khi mẫu tạm đang bật thì mở lại bảng chi tiết.
  await page.getByText("Chữ nhật").click();
  await page.getByRole("group", { name: "Mẫu tạm" }).getByText("Hiện").click();
  await expect.poll(() => hook(page)).toBe(listed.items.length);
  const again = await page.evaluate((id) => window.__vstrain!.provisionalPoint(id), internalId);
  await page.mouse.click(again!.x, again!.y);
  await expect(page.getByRole("complementary", { name: "Mẫu tạm" }).getByRole("heading")).toContainText(SAMPLE_NAME);
});

test("the provisional sample filters as it will once it is in the tree, and counts on the map (T7)", async ({
  page,
}) => {
  const listed = await (await page.request.get(`/api/datasets/${SLUG}/placements`)).json();
  const tip = listed.items.find((item: { internalId: string }) => item.internalId === internalId);
  expect(tip.attributes.unit).toBe("vn63:ha-noi");
  const read = await publishedFiles(page.request);
  const manifest = await read<{ columns: { key: string; file: { path: string } }[] }>("manifest.json");
  const values = async (key: string) =>
    (await read<{ values: string[] }>(manifest.columns.find((column) => column.key === key)!.file.path)).values;
  const point = () => page.evaluate((id) => window.__vstrain?.provisionalPoint(id) ?? null, internalId);
  // Mỗi lần mở là một lần tải trang mới: đổi mỗi phần sau `#` thì trình duyệt không tải lại, và cây đã vẽ từ trước.
  const open = async (query: string) => {
    await page.goto("about:blank");
    await page.goto(`${TREE}?${query}`);
    await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0);
    // `provisionalPoint` là `null` cả khi tip tạm chưa tải: chờ thanh bên có nhóm "Mẫu tạm" (đã tải) và bản đồ (bộ
    // lọc địa bàn cần nó), để "ẩn" là ẩn thật.
    await expect(page.getByRole("group", { name: "Mẫu tạm" })).toBeVisible();
    await expect(page.locator(".map__svg")).toBeVisible();
  };

  // Lọc theo tỉnh của mẫu: tip tạm vẫn hiện; lọc theo một tỉnh khác thì không.
  await open(`f_unit=${tip.attributes.unit}`);
  await expect.poll(point).not.toBeNull();
  const other = (await values("unit")).find((code) => code !== tip.attributes.unit);
  expect(other, "the build has samples from another province").toBeDefined();
  await open(`f_unit=${other}`);
  await expect.poll(point).toBeNull();

  // Bộ lọc địa bàn (bấm một tỉnh trên bản đồ) xếp tip tạm theo mã tỉnh của nó, như tip của build.
  await open(`area=vn63:${encodeURIComponent(tip.attributes.unit)}`);
  await expect.poll(point).not.toBeNull();
  await open(`area=vn63:${encodeURIComponent(other!)}`);
  await expect.poll(point).toBeNull();

  // Vật chủ người nộp gõ không vào file của workflow: ở cột `host` mẫu là "thiếu", nên lọc theo một vật chủ thì nó
  // không hiện, đúng như tip chính thức của nó ở lần dựng sau. Cột này biết giá trị, nên không có câu "chưa biết".
  const [host] = await values("host");
  await open(`f_host=${encodeURIComponent(host)}`);
  await expect.poll(point).toBeNull();
  await expect(page.getByTestId("provisional-hidden")).toHaveCount(0);

  // Bản đồ đếm cả tip tạm đang hiện, và nói địa bàn nào có mẫu tạm. Tắt mẫu tạm thì số giảm đúng chừng đó.
  await open(`f_unit=${tip.attributes.unit}`);
  await expect(page.locator(".map__svg")).toBeVisible();
  const shown = () =>
    page
      .locator(".map__area")
      .evaluateAll((areas) => areas.reduce((sum, area) => sum + Number(area.getAttribute("data-shown")), 0));
  const here = listed.items.filter(
    (item: { attributes: Record<string, string | null> }) => item.attributes.unit === tip.attributes.unit,
  ).length;
  await expect.poll(() => page.locator('.map__area[aria-label*="mẫu tạm"]').count()).toBeGreaterThan(0);
  const withProvisional = await shown();
  // Câu tóm tắt của bản đồ đếm như các địa bàn: mọi mẫu đang hiện ở đây là mẫu Việt Nam xếp được, kể cả tip tạm.
  const summary = page.locator(".map__summary");
  await expect(summary).toContainText(`${withProvisional} / ${withProvisional} mẫu Việt Nam`);
  await page.getByRole("group", { name: "Mẫu tạm" }).getByText("Ẩn").click();
  await expect.poll(shown).toBe(withProvisional - here);
  await expect(summary).toContainText(`${withProvisional - here} / ${withProvisional - here} mẫu Việt Nam`);
  await expect(page.locator('.map__area[aria-label*="mẫu tạm"]')).toHaveCount(0);
});

test("an administrator hides the sample, which takes it off the tree, and can bring it back", async ({
  page,
  browser,
}) => {
  await logIn(page, admin);
  await openTip(page, internalId);
  const panel = page.getByRole("complementary", { name: "Mẫu tạm" });

  await panel.getByRole("button", { name: "Ẩn mẫu này" }).click();

  // Mẫu rời cây ngay, với mọi người xem.
  await expect(panel).toHaveCount(0);
  await expect.poll(() => page.evaluate((id) => window.__vstrain!.provisionalPoint(id), internalId)).toBeNull();
  const listed = await (await page.request.get(`/api/datasets/${SLUG}/placements`)).json();
  expect(listed.items.map((item: { internalId: string }) => item.internalId)).not.toContain(internalId);
  expect((await page.request.get(`/api/samples/${internalId}`)).status()).toBe(404);

  // Người nộp thấy mẫu của mình đã bị ẩn.
  const labContext = await browser.newContext();
  const labPage = await labContext.newPage();
  await logIn(labPage, lab);
  await labPage.goto("/mine");
  await expect(labPage.getByRole("row", { name: new RegExp(SAMPLE_NAME.slice(0, 14)) })).toContainText(
    "Đã bị quản trị viên ẩn",
  );
  await labContext.close();

  // Admin xem mọi mẫu đã nộp và hiện lại mẫu này.
  await page.goto("/mine");
  await page.getByRole("group", { name: "Danh sách" }).getByText("Mọi mẫu đã nộp").click();
  const row = page.getByRole("row", { name: new RegExp(SAMPLE_NAME.slice(0, 14)) });
  await expect(row).toContainText(lab.displayName);
  await row.getByRole("button", { name: "Hiện lại" }).click();
  await expect(row).toContainText("Đang là mẫu tạm trên cây");
  const restored = await (await page.request.get(`/api/datasets/${SLUG}/placements`)).json();
  expect(restored.items.map((item: { internalId: string }) => item.internalId)).toContain(internalId);
});

test("a lab corrects the name and province of its sample, and the tree shows the corrected sample", async ({
  page,
  browser,
}) => {
  const corrected = "Đà_Nẵng/02/2024 đã sửa";
  await logIn(page, lab);
  await page.goto("/mine");
  await page
    .getByRole("row", { name: new RegExp(SAMPLE_NAME.slice(0, 14)) })
    .getByRole("link", { name: "Sửa" })
    .click();

  // Form sửa mở ra với đúng các giá trị đang có; không có ô chọn file, vì chuỗi không sửa được.
  await expect(page).toHaveURL(new RegExp(`/mine/${internalId}/edit$`));
  await expect(page.getByRole("heading", { name: "Sửa thông tin mẫu" })).toBeVisible();
  await expect(page.getByLabel("Tên mẫu")).toHaveValue(SAMPLE_NAME);
  await expect(date(page)).toHaveValue(genome.date);
  await expect(province(page)).toHaveValue(/:ha-noi$/);
  await expect(page.getByLabel("File FASTA")).toHaveCount(0);

  // Bỏ trống tên: form nói chỗ sai và không gửi gì.
  await page.getByLabel("Tên mẫu").fill("   ");
  await page.getByRole("button", { name: "Lưu thay đổi" }).click();
  await expect(page.getByRole("alert")).toContainText("Chưa lưu được. Sửa các chỗ được đánh dấu rồi lưu lại.");
  await expect(page.getByLabel("Tên mẫu")).toHaveAttribute("aria-invalid", "true");
  expect((await (await page.request.get(`/api/submissions/${internalId}`)).json()).displayName).toBe(SAMPLE_NAME);

  await page.getByLabel("Tên mẫu").fill(corrected);
  await province(page).selectOption({ label: "Đà Nẵng" });
  await page.getByRole("button", { name: "Lưu thay đổi" }).click();

  // Về trang "Mẫu của tôi": lời báo đã lưu, và dòng của mẫu mang tên và tỉnh mới, vẫn là mẫu đó.
  await expect(page).toHaveURL(/\/mine$/);
  await expect(page.getByRole("status")).toContainText(`Đã lưu thay đổi của mẫu ${corrected}`);
  const row = page.getByRole("row", { name: new RegExp(corrected.slice(0, 14)) });
  await expect(row).toContainText("Đà Nẵng");
  await expect(row).toContainText(internalId);
  await expect(row).toContainText("Đang là mẫu tạm trên cây");
  await expect(page.getByRole("row", { name: new RegExp(SAMPLE_NAME.slice(0, 14)) })).toHaveCount(0);

  // Trên cây, với mọi người xem: tip tạm mang tên và tỉnh mới ngay, không chờ lần dựng cây nào.
  const guest = await browser.newContext();
  const guestPage = await guest.newPage();
  await openTip(guestPage, internalId);
  const panel = guestPage.getByRole("complementary", { name: "Mẫu tạm" });
  await expect(panel.getByRole("heading")).toContainText(corrected);
  await expect(panel).toContainText("Đà Nẵng");
  await expect(panel).not.toContainText("Hà Nội");
  // Khách mở thẳng địa chỉ của form sửa thì được mời đăng nhập.
  await guestPage.goto(`/mine/${internalId}/edit`);
  await expect(guestPage.getByText("Đăng nhập để nộp mẫu.")).toBeVisible();
  await expect(guestPage.getByLabel("Tên mẫu")).toHaveCount(0);
  await guest.close();
});

test("an administrator sees the sample of a lab but cannot correct it", async ({ page }) => {
  await logIn(page, admin);
  await page.goto("/mine");
  await page.getByRole("group", { name: "Danh sách" }).getByText("Mọi mẫu đã nộp").click();
  const row = page.getByRole("row", { name: new RegExp(lab.displayName) });
  await expect(row).toContainText(internalId);
  await expect(row.getByRole("link", { name: "Sửa" })).toHaveCount(0);

  // Gõ thẳng địa chỉ của form: quyền được kiểm ở API, và lời từ chối nói rõ lý do.
  await page.goto(`/mine/${internalId}/edit`);
  await page.getByLabel("Tên mẫu").fill("tên do admin đặt");
  await page.getByRole("button", { name: "Lưu thay đổi" }).click();
  await expect(page.getByRole("alert")).toContainText("Chỉ người của phòng đã nộp mẫu mới sửa được nó.");
  expect((await (await page.request.get(`/api/submissions/${internalId}`)).json()).displayName).not.toBe(
    "tên do admin đặt",
  );
});

test("a lab that sequences only the E gene submits it and finds it on the E gene tree only (E12)", async ({ page }) => {
  // Phase 54: cửa nộp nhận chuỗi từ 1.000 nt; chuỗi chỉ có gen E là tip tạm của cây gen E cùng serotype, không của
  // cây genome, và "Mẫu của tôi" nói loại chuỗi cùng các cây mẫu hợp.
  const [gene] = eGenes("denv1", 1);
  const name = "Gen E/01";
  await logIn(page, lab);
  await page.goto("/submit");
  await page.getByLabel("Tên mẫu").fill(name);
  await date(page).fill(gene.date);
  await province(page).selectOption({ label: "Hà Nội" });
  await page.getByLabel("File FASTA").setInputFiles(fastaFile("gen-e.fasta", `>e\n${gene.sequence}\n`));
  await submitButton(page).click();
  // Chuỗi lấy từ GenBank nên form hỏi lại như với genome.
  await page
    .getByRole("alert")
    .filter({ hasText: "Chuỗi này giống hệt" })
    .getByRole("button", { name: "Vẫn nộp" })
    .click();

  await expect(page).toHaveURL(/\/mine$/);
  const row = page.getByRole("row", { name: new RegExp(name) });
  await expect(row).toContainText("Đang là mẫu tạm trên cây", { timeout: 30_000 });
  await expect(row).toContainText("DENV1");
  await expect(row.locator(".kind")).toHaveText("Gen E");
  await expect(row.locator(".targets")).toContainText("Dengue virus 1, gen E");
  await expect(row.locator(".targets")).not.toContainText("Dengue virus 1: ");

  const item = (await (await page.request.get("/api/submissions")).json()).items.find(
    (one: { displayName: string }) => one.displayName === name,
  );
  expect(item.kind).toBe("E");
  expect(item.placements.map((where: { dataset: string }) => where.dataset)).toEqual(["dengue-denv1-e"]);
  expect(item.targets.map((where: { dataset: string }) => where.dataset)).toContain("dengue-denv1-e");
  expect(item.targets.every((where: { dataset: string }) => where.dataset.endsWith("-e"))).toBe(true);

  await row.getByRole("link", { name: /Xem trên cây/ }).click();
  await expect(page).toHaveURL(new RegExp(`/t/${item.internalId}$`));
  const panel = page.getByRole("complementary", { name: "Mẫu tạm" });
  await expect(panel.getByRole("heading")).toContainText(name);
  // Cây genome không có mẫu này.
  const genomeTips = await (await page.request.get("/api/datasets/dengue-denv1/placements?scope=mine")).json();
  expect(genomeTips.items.map((tip: { internalId: string }) => tip.internalId)).not.toContain(item.internalId);
});

test("a lab submits several genomes at once, and sending the batch again submits only what it confirms (B9)", async ({
  page,
}) => {
  // Hai genome thật đổi một base, để chưa trùng mẫu nào; một dòng hỏng (chuỗi quá ngắn).
  const [, first, second] = genomesOutsideBuild(SLUG, 3);
  const changed = (sequence: string) =>
    sequence.slice(0, 100) + (sequence[100] === "A" ? "C" : "A") + sequence.slice(101);
  const names = ["Lô/01/2024", "Lô/02/2024", "Lô/hỏng"];
  const fasta = `>${names[0]} ghi chú\n${changed(first.sequence)}\n>${names[1]}\n${changed(second.sequence)}\n>${names[2]}\nACGT\n`;
  const metadata = [
    "name\tcollection_date\tprovince\thost",
    `${names[0]}\t${first.date}\tHà Nội\tHomo sapiens`,
    `${names[1]}\t${second.date}\tvn63:da-nang\t`,
    `${names[2]}\t${first.date}\tHà Nội\t`,
  ].join("\n");
  const mine = async () =>
    (await (await page.request.get("/api/submissions?limit=200")).json()).items.filter(
      (item: { displayName: string }) => item.displayName.startsWith("Lô/"),
    ).length;

  await logIn(page, lab);
  const send = async () => {
    await page.goto("/submit");
    await page.getByLabel("Nhiều mẫu").check();
    await page.getByLabel("File FASTA (nhiều chuỗi)").setInputFiles(fastaFile("lo.fasta", fasta));
    await page.getByLabel("File TSV thông tin mẫu").setInputFiles(fastaFile("lo.tsv", metadata));
    await page.getByRole("button", { name: "Nộp các mẫu" }).click();
  };
  const result = page.locator(".batch-result");
  const row = (name: string) => result.locator(".batch-result__item").filter({ hasText: name });

  await send();
  await expect(result.getByRole("heading")).toHaveText("Đã nộp 2 mẫu, 1 dòng chưa nộp được.");
  await expect(row(names[0])).toHaveAttribute("data-status", "submitted");
  await expect(row(names[2])).toHaveAttribute("data-status", "invalid");
  await expect(row(names[2])).toContainText("Chuỗi quá ngắn");
  expect(await mine()).toBe(2);
  await result.getByRole("link", { name: /Mẫu của phòng/ }).click();
  await expect(page.getByRole("row", { name: /Lô\/02\/2024/ })).toContainText("Đà Nẵng");
  await expect(page.getByRole("row", { name: /Lô\/02\/2024/ })).toContainText("chưa công bố");

  // Gửi lại cả lô: hai dòng đã nộp giờ giống hệt mẫu của chính mình và chưa được nộp lần hai.
  await send();
  await expect(result.getByRole("heading")).toHaveText("Đã nộp 0 mẫu, 3 dòng chưa nộp được.");
  await expect(row(names[1])).toHaveAttribute("data-status", "identical");
  await expect(row(names[1])).toContainText("mẫu phòng bạn đã nộp");
  expect(await mine()).toBe(2);

  // Xác nhận: chỉ hai dòng giống hệt được gửi lại; dòng hỏng thì không.
  await result.getByRole("button", { name: "Vẫn nộp 2 mẫu có chuỗi giống hệt" }).click();
  await expect(result.getByRole("heading")).toHaveText("Đã nộp 2 mẫu, 1 dòng chưa nộp được.");
  await expect(result.getByRole("button", { name: /Vẫn nộp/ })).toHaveCount(0);
  expect(await mine()).toBe(4);

  // Bấm đúp nút nộp chỉ gửi một lô: nút bị khoá ngay từ lúc đọc file, trước lần gửi đầu.
  let posted = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/api/submissions/batch")) posted++;
  });
  await page.goto("/submit");
  await page.getByLabel("Nhiều mẫu").check();
  await page.getByLabel("File FASTA (nhiều chuỗi)").setInputFiles(fastaFile("lo.fasta", fasta));
  await page.getByLabel("File TSV thông tin mẫu").setInputFiles(fastaFile("lo.tsv", metadata));
  await page.getByRole("button", { name: "Nộp các mẫu" }).dblclick();
  await expect(result.getByRole("heading")).toBeVisible();
  await expect(page.getByRole("button", { name: "Nộp các mẫu" })).toBeEnabled();
  expect(posted).toBe(1);
});

test("two people of one lab see the unpublished samples of each other; another lab does not (Phase 58)", async ({
  page,
}) => {
  const labName = temporaryLab();
  const first = createAccount("submitter", labName);
  const second = createAccount("submitter", labName);
  const outsider = createAccount();
  try {
    const [shared] = genomesOutsideBuild(SLUG, 2).slice(1);
    await logIn(page, first);
    const sent = await page.request.post("/api/submissions", {
      headers: { "X-Requested-With": "vstrain" },
      data: {
        displayName: "Mẫu chung của phòng",
        collectionDate: shared.date,
        unitCode: "vn63:khanh-hoa",
        host: null,
        fasta: `>x\n${shared.sequence}\n`,
        publish: false,
        allowIdentical: true,
      },
    });
    expect(sent.status()).toBe(201);
    const id = ((await sent.json()) as { internalId: string }).internalId;

    await page.context().clearCookies();
    await logIn(page, second);
    await page.goto("/mine");
    await expect(page.getByRole("heading", { name: "Mẫu của phòng" })).toBeVisible();
    await expect(page.getByRole("main")).toContainText(`Mẫu do ${labName} nộp, mới nhất ở trên.`);
    const row = page.getByRole("row", { name: /Mẫu chung của phòng/ });
    await expect(row).toContainText(id);
    await expect(row).toContainText(first.displayName);
    await expect(row).toContainText("chưa công bố");

    await page.context().clearCookies();
    await logIn(page, outsider);
    await page.goto("/mine");
    await expect(page.getByRole("main")).toContainText("Chưa có mẫu nào được nộp.");
    expect((await page.request.get(`/api/submissions/${id}`)).status()).toBe(404);
  } finally {
    for (const account of [first, second, outsider]) removeAccount(account.email);
    removeLab(labName);
  }
});

test("a lab finds, downloads and deletes its samples, and sends a batch written as Excel writes it (Phase 59)", async ({
  page,
}) => {
  const account = createAccount();
  try {
    const genomes = genomesOutsideBuild(SLUG, 4).slice(2);
    await logIn(page, account);
    const headers = { "X-Requested-With": "vstrain" };
    // Lô như Excel ghi: ngày viết ngày trước tháng, tên tỉnh không dấu, ba cột riêng của phòng.
    const fasta = genomes.map((genome, index) => `>excel${index}\n${genome.sequence}\n`).join("");
    const [day0, day1] = genomes.map((genome) => genome.date.split("-").reverse().join("/"));
    const metadata =
      "name\tcollection_date\tprovince\tdistrict\tlab_code\tsent_by\n" +
      `excel0\t${day0}\tKhanh Hoa\tHuyện Diên Khánh\tKH-P59-1\tBV Khánh Hòa\n` +
      `excel1\t${day1}\tHa Noi\t\tHN-P59-2\t\n`;
    const sent = await page.request.post("/api/submissions/batch", {
      headers,
      data: { fasta, metadata, publish: false, allowIdentical: ["excel0", "excel1"] },
    });
    const batch = (await sent.json()) as { submitted: number; items: { submission: { internalId: string } }[] };
    expect(batch.submitted).toBe(2);
    const [first, second] = batch.items.map((item) => item.submission.internalId);

    await page.goto("/mine");
    // Chờ việc kiểm tra xong: mẫu đang kiểm tra thì chưa xoá được.
    await expect(page.getByRole("row", { name: new RegExp(first) })).not.toContainText("Đang kiểm tra", {
      timeout: 60_000,
    });
    await expect(page.getByRole("row", { name: new RegExp(second) })).not.toContainText("Đang kiểm tra", {
      timeout: 60_000,
    });
    await expect(page.getByRole("row", { name: new RegExp(first) })).toContainText("Mã của phòng: KH-P59-1");
    await expect(page.getByRole("row", { name: new RegExp(first) })).toContainText("Huyện Diên Khánh");

    // Tìm theo mã của phòng.
    await page.getByLabel("Tìm mẫu").fill("hn-p59");
    await expect(page.locator("table.submissions tbody tr")).toHaveCount(1);
    await expect(page.locator("table.submissions tbody tr")).toContainText(second);

    // Tải TSV đúng những mẫu khớp ô tìm.
    const href = await page.getByRole("link", { name: "Tải danh sách (TSV)" }).getAttribute("href");
    const download = await page.request.get(href ?? "");
    expect(download.headers()["content-type"]).toContain("text/tab-separated-values");
    const lines = (await download.text()).trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(second);
    expect(lines[1]).toContain("HN-P59-2");

    // Xoá: hỏi xác nhận, rồi mẫu rời danh sách và API.
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: `Xoá mẫu excel1` }).click();
    await expect(page.getByRole("main")).toContainText("Không có mẫu nào khớp ô tìm.");
    expect((await page.request.get(`/api/submissions/${second}`)).status()).toBe(404);

    // Màn hình hẹp: không gì rộng hơn màn hình, kể cả bảng (thẻ thay cho cột).
    await page.getByLabel("Tìm mẫu").fill("");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator("table.submissions tbody tr")).toHaveCount(1);
    const overflow = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth - window.innerWidth,
      table: Math.max(...[...document.querySelectorAll("table.submissions")].map((t) => t.scrollWidth - t.clientWidth)),
    }));
    expect(overflow).toEqual({ page: 0, table: 0 });
  } finally {
    removeAccount(account.email);
  }
});
