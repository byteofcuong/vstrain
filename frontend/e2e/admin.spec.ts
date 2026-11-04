import { expect, test, type Page } from "@playwright/test";

import { createAccount, fastaFile, genomesOutsideBuild, removeAccount, sql, type Account } from "./accounts.mjs";
import {
  buildJobs,
  createEmptyDataset,
  createSmallDataset,
  createUnbuildableDataset,
  createUnresolvedSample,
  placeOf,
  removeDataset,
  removeOperationsData,
  stepsOf,
  treeToolsRunning,
  type TempDataset,
  type TempPlace,
} from "./operations.mjs";
import { holdSchedule, releaseSchedule } from "./schedule-hold.mjs";
import { SLUG } from "./support";

/**
 * Ba trang quản trị trên stack thật. Dataset dùng để thử là một dataset tạm không chọn được mẫu nào: dựng nó thì
 * worker thật chạy job và job hỏng ngay ở bước chọn mẫu, nên có một job hỏng thật để xem và chạy lại mà không phải
 * dựng lại cây DENV1. Mọi thứ tạo ra ở đây được xoá khi xong.
 */
test.describe.configure({ mode: "serial" });

let admin: Account;
let lab: Account;
let dataset: TempDataset;
let small: TempDataset;
let place: TempPlace;

test.beforeAll(() => {
  admin = createAccount("admin");
  lab = createAccount();
  dataset = createEmptyDataset();
  small = createSmallDataset();
  place = createUnresolvedSample();
});

test.afterAll(() => {
  const left = removeOperationsData(dataset, place) + removeDataset(small);
  removeAccount(admin.email);
  removeAccount(lab.email);
  expect(left).toBe(0);
});

async function logIn(page: Page, account: Account): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Mật khẩu").fill(account.password);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await expect(page.locator(".masthead")).toContainText(account.displayName);
}

const jobRow = (page: Page, id: number) => page.locator(`tr[data-job="${id}"]`);
const notice = (page: Page) => page.getByRole("status");
const filter = (page: Page, label: string) => page.locator(".choice label").filter({ hasText: label });

test("the administration pages turn away a guest and a lab account", async ({ page }) => {
  await page.goto("/admin/jobs");
  await expect(page.getByRole("main")).toContainText("Trang này cần đăng nhập.");
  await expect(page.getByRole("link", { name: "Quản trị" })).toHaveCount(0);

  await logIn(page, lab);
  await expect(page.getByRole("link", { name: "Quản trị" })).toHaveCount(0);
  for (const section of ["jobs", "datasets", "places", "users"]) {
    await page.goto(`/admin/${section}`);
    await expect(page.getByRole("main")).toContainText("Trang này chỉ dành cho quản trị viên.");
    await expect(page.locator("table")).toHaveCount(0);
  }
  // Trang chỉ là lớp ngoài: chính API từ chối tài khoản này.
  expect((await page.request.get("/api/admin/jobs")).status()).toBe(403);
  expect((await page.request.get("/api/admin/places/unresolved")).status()).toBe(403);
  expect((await page.request.get("/api/admin/users")).status()).toBe(403);
});

test("an administrator gives a dataset a build schedule, and it is still there after a reload", async ({ page }) => {
  await logIn(page, admin);
  await page.getByRole("link", { name: "Quản trị" }).click();
  await page.getByRole("link", { name: "Lịch dựng cây" }).click();
  const schedule = page.getByLabel(`Lịch dựng lại của ${dataset.title}`);
  await expect(schedule).toHaveValue("off");
  await expect(page.locator(`tr[data-dataset="${dataset.slug}"]`)).toContainText("Chưa có bản dựng");

  await schedule.selectOption({ label: "Mỗi ngày" });

  await expect(notice(page)).toHaveText(`Đã lưu lịch của ${dataset.title}.`);
  // Ai cũng thấy được lịch của một bộ dữ liệu.
  const shown = await (await page.request.get(`/api/datasets/${dataset.slug}`)).json();
  expect(shown.buildIntervalHours).toBe(24);
  await page.reload();
  await expect(page.getByLabel(`Lịch dựng lại của ${dataset.title}`)).toHaveValue("24");

  // Màn hình điện thoại: thanh đầu trang của admin (nhiều liên kết nhất) xuống dòng, trang không bị kéo rộng.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByLabel(`Lịch dựng lại của ${dataset.title}`)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1440, height: 900 });

  // Tắt lịch lại, để worker không xét dataset tạm này nữa.
  await page.getByLabel(`Lịch dựng lại của ${dataset.title}`).selectOption({ label: "Không tự dựng" });
  await expect(notice(page)).toHaveText(`Đã lưu lịch của ${dataset.title}.`);
  expect((await (await page.request.get(`/api/datasets/${dataset.slug}`)).json()).buildIntervalHours).toBeNull();
});

test("a hold on the automatic schedule shows on the datasets page (H7, H8)", async ({ page }) => {
  // Stack e2e tắt hẳn lịch dựng cây (Phase 51); test tự đặt một tạm dừng bằng lệnh quản trị rồi gỡ nó.
  holdSchedule();
  try {
    expect(sql("SELECT reason FROM schedule_hold WHERE until > now()")).toBe("e2e");
    await logIn(page, admin);
    const held = await (await page.request.get("/api/admin/schedule")).json();
    expect(held.reason).toBe("e2e");
    expect(Date.parse(held.heldUntil)).toBeGreaterThan(Date.now());

    await page.goto("/admin/datasets");
    await expect(page.getByRole("note")).toContainText(/Lịch tự động đang tạm dừng tới \d{2}:\d{2} \(e2e\)/);
  } finally {
    releaseSchedule();
  }
});

test("an administrator holds the schedule from the page, sees it in the banner, and releases it (B11)", async ({
  page,
}) => {
  // Phase 56 (G12): trước đây chỉ CLI làm được.
  try {
    await logIn(page, admin);
    await page.goto("/admin/datasets");
    const hold = page.getByRole("button", { name: "Tạm dừng lịch" });

    // Không có lý do thì không gửi gì.
    await hold.click();
    await expect(notice(page)).toHaveText("Cần ghi lý do tạm dừng.");
    expect(sql("SELECT count(*) FROM schedule_hold")).toBe("0");

    await page.getByLabel("Tạm dừng trong").selectOption({ label: "30 phút" });
    await page.getByLabel("Lý do tạm dừng").fill("bảo trì e2e");
    await hold.click();

    await expect(notice(page)).toHaveText(/^Đã tạm dừng lịch tới \d{2}:\d{2}\.\s*$/);
    await expect(page.getByRole("note")).toContainText(/Lịch tự động đang tạm dừng tới \d{2}:\d{2} \(bảo trì e2e\)/);
    expect(sql("SELECT reason || ' ' || (until > now() + interval '29 minutes') FROM schedule_hold")).toBe(
      "bảo trì e2e true",
    );
    expect(
      sql(
        "SELECT count(*) FROM audit_log JOIN app_user ON app_user.id = audit_log.actor_id " +
          `WHERE action = 'schedule_held' AND app_user.email = '${admin.email}'`,
      ),
    ).toBe("1");
    // Băng cảnh báo ở mọi trang quản trị cũng nói lịch đang tạm dừng.
    await page.goto("/admin/jobs");
    const banner = page.getByRole("region", { name: "Cảnh báo hệ thống" });
    await expect(banner.locator('[data-kind="schedule_held"]')).toContainText("(bảo trì e2e)");
    await banner.getByRole("link", { name: "Xem lịch" }).click();
    await expect(page).toHaveURL(/\/admin\/datasets$/);

    await page.getByRole("button", { name: "Gỡ tạm dừng" }).click();
    await expect(notice(page)).toHaveText("Đã gỡ tạm dừng: lịch chạy lại ở lượt xét kế tiếp (mỗi phút).");
    await expect(page.getByRole("button", { name: "Gỡ tạm dừng" })).toHaveCount(0);
    expect(sql("SELECT count(*) FROM schedule_hold")).toBe("0");
  } finally {
    sql("DELETE FROM schedule_hold");
  }
});

test("the datasets page shows the last check of the schedule of each dataset (B5)", async ({ page }) => {
  sql(
    "INSERT INTO schedule_check (dataset_id, checked_at, computed_at, outcome) " +
      `SELECT id, now(), now(), 'unchanged' FROM dataset_def WHERE slug = '${dataset.slug}'`,
  );
  await logIn(page, admin);
  await page.goto("/admin/datasets");

  const row = page.locator(`tr[data-dataset="${dataset.slug}"]`);
  await expect(row.locator(".check")).toHaveText(/^Lần xét lịch: không đổi, .*\d{1,2}:\d{2}/);
  // Stack e2e tắt lịch dựng cây: dataset của fixture chưa từng được xét.
  await expect(page.locator(`tr[data-dataset="${SLUG}"] .check`)).toHaveText("Lịch chưa xét lần nào");
  sql(`DELETE FROM schedule_check WHERE dataset_id = (SELECT id FROM dataset_def WHERE slug = '${dataset.slug}')`);
});

test("an administrator asks for a build, sees it fail, reads why, and runs it again", async ({ page }) => {
  await logIn(page, admin);
  await page.goto("/admin/datasets");

  await page.getByRole("button", { name: `Dựng ngay: ${dataset.title}` }).click();

  await expect(notice(page)).toContainText("Đã xếp việc dựng cây");
  const [first] = buildJobs(dataset);
  await expect(notice(page)).toContainText(`Đã xếp việc dựng cây ${first.id} cho ${dataset.title}.`);
  await notice(page).getByRole("link", { name: "Xem công việc nền" }).click();

  // Trang tự tải lại trong lúc còn việc chờ hoặc đang chạy: không ai bấm gì, việc vẫn chuyển sang "Hỏng".
  const row = jobRow(page, first.id);
  await expect(row).toContainText("Dựng cây");
  await expect(row).toContainText(dataset.slug);
  await expect(row.locator(".state")).toHaveText("Hỏng", { timeout: 20_000 });
  await expect(row).toContainText("No eligible samples");

  await row.getByRole("button", { name: `Chi tiết công việc ${first.id}` }).click();
  const details = page.locator(".job");
  await expect(details.locator("pre.log").first()).toContainText(`No eligible samples for dataset ${dataset.slug}`);
  await expect(details.getByRole("row", { name: /select/ })).toContainText("Hỏng");

  await details.getByRole("button", { name: "Chạy lại" }).click();

  await expect(notice(page)).toContainText("để chạy lại");
  const [, second] = buildJobs(dataset);
  expect(second.id).toBeGreaterThan(first.id);
  await expect(notice(page)).toHaveText(`Đã xếp việc ${second.id} để chạy lại.`);
  await expect(jobRow(page, second.id).locator(".state")).toHaveText("Hỏng", { timeout: 20_000 });
  // Việc cũ còn nguyên, biết nó đã được chạy lại bằng việc nào, và không chạy lại lần hai được.
  await expect(details).toContainText(`Đã được chạy lại bằng việc ${second.id}`);
  await expect(details.getByRole("button", { name: "Chạy lại" })).toHaveCount(0);
  expect(buildJobs(dataset).map((job) => job.status)).toEqual(["failed", "failed"]);

  // Lọc theo tình trạng: cả hai việc nằm trong danh sách việc hỏng, không nằm trong danh sách việc xong.
  await filter(page, "Xong").click();
  await expect(jobRow(page, second.id)).toHaveCount(0);
  await filter(page, "Hỏng").click();
  await expect(jobRow(page, first.id)).toBeVisible();
  await expect(jobRow(page, second.id)).toBeVisible();
});

test("the banner of every administration page tells about the jobs that failed (B9)", async ({ page }) => {
  // Test trước để lại hai việc dựng cây hỏng của dataset tạm, một là lần chạy lại của việc kia: chỉ việc chưa được
  // chạy lại mới được đếm. Việc hỏng khác của lượt e2e (nếu có) cũng được đếm, nên chỉ so với database.
  const [, second] = buildJobs(dataset);
  const count = sql(
    "SELECT count(*) FROM job j WHERE status = 'failed' AND finished_at > now() - interval '24 hours' " +
      "AND NOT EXISTS (SELECT 1 FROM job r WHERE r.retry_of = j.id)",
  );
  await logIn(page, admin);

  for (const section of ["jobs", "datasets", "places", "users"]) {
    await page.goto(`/admin/${section}`);
    const failed = page.getByRole("region", { name: "Cảnh báo hệ thống" }).locator('[data-kind="jobs_failed"]');
    await expect(failed).toContainText(`${count} việc nền hỏng trong 24 giờ qua mà chưa được chạy lại`);
  }
  const alerts = await (await page.request.get("/api/admin/alerts")).json();
  const failed = alerts.items.find((item: { kind: string }) => item.kind === "jobs_failed");
  expect(failed.values.count).toBe(Number(count));
  expect(failed.values.latestId).toBeGreaterThanOrEqual(second.id);

  await page
    .getByRole("region", { name: "Cảnh báo hệ thống" })
    .getByRole("link", { name: "Xem công việc nền" })
    .click();
  await expect(page).toHaveURL(/\/admin\/jobs$/);
});

test("an administrator is told that a dataset the workflow has no target for cannot be built", async ({ page }) => {
  const unbuildable = createUnbuildableDataset();
  try {
    await logIn(page, admin);
    await page.goto("/admin/datasets");

    await page.getByRole("button", { name: `Dựng ngay: ${unbuildable.title}` }).click();

    await expect(notice(page)).toContainText("Workflow không có đích cho bộ dữ liệu này");
    expect(buildJobs(unbuildable)).toEqual([]);
  } finally {
    expect(removeDataset(unbuildable)).toBe(0);
  }
});

test("an administrator maps an unknown spelling to a province, and takes it back", async ({ page }) => {
  expect(placeOf(place)).toEqual({ status: "unresolved", unit: null });
  await logIn(page, admin);
  await page.goto("/admin/places");
  const row = page.locator(`tr[data-place="${place.key}"]`);
  await expect(row).toContainText(place.text);
  const assign = page.getByRole("button", { name: `Gán: ${place.text}` });
  // Chưa chọn đơn vị thì chưa gán được.
  await expect(assign).toBeDisabled();

  await page.getByLabel(`Đơn vị của ${place.text}`).selectOption("vn63:khanh-hoa");
  await assign.click();

  await expect(notice(page)).toContainText(`Đã gán ${place.text}: 1 mẫu được xếp lại.`);
  await expect(row).toHaveCount(0);
  expect(placeOf(place)).toEqual({ status: "province", unit: "vn63:khanh-hoa" });
  const sample = await (await page.request.get(`/api/samples/${place.internalId}`)).json();
  expect([sample.geoStatus, sample.unitCode, sample.division]).toEqual(["province", "vn63:khanh-hoa", place.text]);
  const alias = page.locator(`tr[data-alias="${place.key}"]`);
  await expect(alias).toContainText(place.text);
  await expect(alias).toContainText("Khánh Hòa");

  await page.getByRole("button", { name: `Bỏ: ${place.text}` }).click();

  await expect(notice(page)).toContainText(`Đã bỏ ${place.text}: 1 mẫu được xếp lại.`);
  await expect(alias).toHaveCount(0);
  await expect(row).toContainText(place.text);
  expect(placeOf(place)).toEqual({ status: "unresolved", unit: null });
});

test("an administrator cancels a build while it runs; the tools stop and the worker takes the next job", async ({
  page,
}) => {
  // Một lần dựng cây thật trên vài trăm mẫu: bước `workflow` chạy workflow của Nextstrain trong vài phút.
  test.setTimeout(240_000);
  await logIn(page, admin);
  await page.goto("/admin/datasets");
  await page.getByRole("button", { name: `Dựng ngay: ${small.title}` }).click();
  await expect(notice(page)).toContainText("Đã xếp việc dựng cây");
  const [first] = buildJobs(small);

  await page.goto("/admin/jobs");
  const row = jobRow(page, first.id);
  await row.getByRole("button", { name: `Chi tiết công việc ${first.id}` }).click();
  const details = page.locator(".job");
  const tree = details.getByRole("row", { name: /^workflow/ });
  await expect(tree).toContainText("Đang chạy", { timeout: 90_000 });
  await expect.poll(() => treeToolsRunning(), { timeout: 15_000 }).toBe(true);

  // Nút đầu chỉ hỏi lại; "Để nó chạy" thì không có gì bị huỷ.
  await details.getByRole("button", { name: "Huỷ việc này" }).click();
  await expect(details).toContainText(`Huỷ việc ${first.id}? Phần đã ghi xong không được hoàn lại.`);
  await details.getByRole("button", { name: "Để nó chạy" }).click();
  await expect(row.locator(".state")).toHaveText("Đang chạy");

  await details.getByRole("button", { name: "Huỷ việc này" }).click();
  await details.getByRole("button", { name: `Huỷ việc ${first.id}` }).click();

  await expect(notice(page)).toHaveText(
    `Đã huỷ việc ${first.id}. Phần đang chạy sẽ dừng ở lần báo nhịp kế tiếp của worker, trong khoảng 15 giây.`,
  );
  await expect(row.locator(".state")).toHaveText("Đã huỷ");
  // Không ai bấm gì: trang tự tải lại cho tới khi bước đang chạy hiện ra là đã dừng.
  await expect(tree).toContainText("Đã huỷ", { timeout: 30_000 });
  expect(treeToolsRunning()).toBe(false);
  expect(buildJobs(small).map((job) => job.status)).toEqual(["cancelled"]);
  // Các rule đã xong trước khi huỷ vẫn được ghi thành bước con; không có bước publish.
  const steps = stepsOf(first.id);
  expect(steps.find((step) => step.name === "workflow")?.status).toBe("cancelled");
  expect(steps.map((step) => step.name)).not.toContain("publish");
  await expect(details.getByRole("button", { name: "Huỷ việc này" })).toHaveCount(0);

  // Việc đã huỷ chạy lại được, và worker đã rảnh để nhận nó.
  await details.getByRole("button", { name: "Chạy lại" }).click();
  await expect(notice(page)).toContainText("để chạy lại");
  const [, second] = buildJobs(small);
  const again = jobRow(page, second.id);
  await expect(again.locator(".state")).toHaveText("Đang chạy", { timeout: 20_000 });

  // Dọn: huỷ luôn việc chạy lại, và chờ worker dừng hẳn trước khi dữ liệu tạm bị xoá.
  await again.getByRole("button", { name: `Chi tiết công việc ${second.id}` }).click();
  await page.locator(".job").getByRole("button", { name: "Huỷ việc này" }).click();
  await page
    .locator(".job")
    .getByRole("button", { name: `Huỷ việc ${second.id}` })
    .click();
  await expect(again.locator(".state")).toHaveText("Đã huỷ");
  await expect.poll(() => treeToolsRunning(), { timeout: 30_000 }).toBe(false);
  await filter(page, "Đã huỷ").click();
  await expect(jobRow(page, first.id)).toBeVisible();
  await expect(jobRow(page, second.id)).toBeVisible();
  await expect
    .poll(() => Number(sql("SELECT count(*) FROM job WHERE status = 'running' AND kind = 'build_dataset'")), {
      timeout: 30_000,
    })
    .toBe(0);
});

test("a lab whose sample the clock filter left out of a real build is told so, and asked to check the date", async ({
  page,
}) => {
  // M11 (Phase 52): một genome thật nộp với ngày sai cố ý (1950 thay cho ngày thật), công bố, rồi dựng cây thật.
  // Mẫu nộp luôn được chọn và đưa vào `include.txt`, nên `augur filter` giữ nó; `augur refine` bỏ nó vì lệch xa
  // đường thời gian của cây, và "Mẫu của tôi" nói đúng bước đó.
  test.setTimeout(600_000);
  const [genome] = genomesOutsideBuild(SLUG, 1);
  const name = `e2e lệch ngày ${small.tag}`;
  await logIn(page, lab);
  await page.goto("/submit");
  await page.getByLabel("Tên mẫu").fill(name);
  await page.getByLabel("Ngày lấy mẫu", { exact: true }).fill("1950-06-15");
  await page.getByLabel("Tỉnh, thành nơi lấy mẫu").selectOption({ label: "Hà Nội" });
  await page.getByLabel("File FASTA").setInputFiles(fastaFile("lech.fasta", `>lech\n${genome.sequence}\n`));
  await page.getByRole("button", { name: "Nộp mẫu" }).click();
  // Genome lấy từ GenBank nên form hỏi lại về chuỗi giống hệt.
  await page.getByRole("alert").getByRole("button", { name: "Vẫn nộp" }).click();
  const row = page.getByRole("row", { name: new RegExp(name) });
  await expect(row).toContainText("Đang là mẫu tạm trên cây", { timeout: 60_000 });
  const mine = await (await page.request.get("/api/submissions")).json();
  const { internalId } = mine.items.find((item: { displayName: string }) => item.displayName === name);
  const published = await page.request.post(`/api/submissions/${internalId}/publish`, {
    headers: { "X-Requested-With": "vstrain" },
  });
  expect(published.status()).toBe(204);

  await page.context().clearCookies();
  await logIn(page, admin);
  await page.goto("/admin/datasets");
  await page.getByRole("button", { name: `Dựng ngay: ${small.title}` }).click();
  await expect(notice(page)).toContainText("Đã xếp việc dựng cây");
  await expect.poll(() => buildJobs(small).at(-1)?.status, { timeout: 540_000, intervals: [5_000] }).toBe("succeeded");

  await page.context().clearCookies();
  await logIn(page, lab);
  await page.goto("/mine");
  await expect(row).toContainText(`Không vào cây ${small.title} ở lần dựng gần nhất: bước lọc theo đồng hồ phân tử`);
  await expect(row).toContainText("Hãy kiểm lại ngày lấy mẫu");
  expect(
    sql(
      `SELECT reason FROM submission_outcome o JOIN sample s ON s.id = o.sample_id
        WHERE s.internal_id = '${internalId}'`,
    ),
  ).toBe("clock_filter");
});
