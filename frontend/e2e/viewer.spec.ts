import { expect, test, type APIRequestContext } from "@playwright/test";

import { type ColumnFile, detailValue, openTree, publishedFiles, TREE, vi } from "./support";

/**
 * Test đầu-cuối của viewer trên build DENV1 thật. Giá trị mong đợi được tính trong test từ chính các file
 * publish (`tree.json`, `tips.json`, `col.*.json`), không chép cứng, nên test vẫn đúng khi có build mới.
 */

interface Published {
  manifest: {
    counts: { nodes: number; tips: number };
    dataset: { title: string };
    columns: { key: string; title: { vi: string; en: string } }[];
  };
  tree: { name: string[]; numDate: (number | null)[]; tipNode: number[] };
  tips: { displayName: string[]; accession: (string | null)[]; collectionDate: (string | null)[] };
  /** Cột genotype, mỗi node một mã. */
  clade: ColumnFile;
  /** Cột quốc gia của workflow: theo node (nước suy luận ở node trong), mã của tip nằm ở node của nó. */
  country: ColumnFile;
}

async function published(request: APIRequestContext): Promise<Published> {
  const file = await publishedFiles(request);
  return {
    manifest: await file("manifest.json"),
    tree: await file("tree.json"),
    tips: await file("tips.json"),
    clade: await file("col.clade.json"),
    country: await file("col.country.json"),
  };
}

const DAY = 86_400_000;

/** Vị trí của một thời điểm (năm thập phân) trong năm của nó, tính bằng ngày: phần nguyên là ngày thứ mấy, từ 0. */
function dayPosition(decimalYear: number): number {
  const year = Math.floor(decimalYear);
  return ((decimalYear - year) * (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1))) / DAY;
}

/** Ngày lịch chứa một thời điểm ghi bằng năm thập phân; tính lại ở đây, không dùng mã của viewer. */
function dayOf(decimalYear: number): string {
  const days = Math.floor(dayPosition(decimalYear) + 1e-6);
  return new Date(Date.UTC(Math.floor(decimalYear), 0, 1) + days * DAY).toISOString().slice(0, 10);
}

/** Mẫu khớp một ngày lấy mẫu đã khai: "2020-09-XX" khớp mọi ngày của tháng 9 năm 2020. */
function declaredDate(text: string): RegExp {
  return new RegExp(`^${text.replace(/X/g, "\\d")}$`);
}

/** Bộ sinh số ngẫu nhiên có hạt giống: test chọn cùng 100 tip ở mọi lần chạy. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

test("the dataset list links to the tree of a built dataset", async ({ page, request }) => {
  const data = await published(request);
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Bộ dữ liệu" })).toBeVisible();
  // Dataset chưa có bản dựng (nếu có) được ghi rõ là chưa có; từ khi có lịch mặc định, cả bốn thường đã có cây.
  const { items }: { items: { currentBuild: unknown | null }[] } = await (await request.get("/api/datasets")).json();
  const unbuilt = items.filter((dataset) => dataset.currentBuild === null).length;
  await expect(page.getByText("Chưa có bản dựng")).toHaveCount(unbuilt);
  // Mỗi mầm bệnh một nhóm, đặt tên theo registry; dengue (mầm bệnh lõi) đứng đầu.
  const groups: string[] = [];
  for (const one of (await (await request.get("/api/datasets")).json()).items as { pathogenName: { vi: string } }[]) {
    if (!groups.includes(one.pathogenName.vi)) groups.push(one.pathogenName.vi);
  }
  expect(groups[0]).toBe("Sốt xuất huyết Dengue");
  await expect(page.locator(".catalogue__group h2")).toHaveText(groups);
  const dengue = page.getByRole("region", { name: "Sốt xuất huyết Dengue" });
  await dengue.getByRole("link", { name: data.manifest.dataset.title, exact: true }).click();

  await expect(page).toHaveURL(new RegExp(`${TREE}$`));
  await expect(page.getByRole("img", { name: /Cây phát sinh loài/ })).toBeVisible();
});

test("the dataset list groups the trees by pathogen and names each by its address (D8)", async ({ page, request }) => {
  const { items } = (await (await request.get("/api/datasets?limit=500")).json()) as {
    items: {
      slug: string;
      title: string;
      pathogen: string;
      path: string;
      currentBuild: { sampleCount: number | null } | null;
    }[];
  };
  await page.goto("/");
  // Đầu trang đếm mầm bệnh và cây (L1).
  const vi = new Intl.NumberFormat("vi-VN");
  const pathogens = new Set(items.map((one) => one.pathogen)).size;
  await expect(page.locator(".catalogue__stats")).toHaveText(`${pathogens} mầm bệnh · ${vi.format(items.length)} cây`);
  // Một nhóm cho mỗi mầm bệnh, mỗi cây một dòng mang đường dẫn của nó đã bỏ đoạn mầm bệnh, như trang
  // `/pathogens` của nextstrain.org.
  const dengue = page.getByRole("region", { name: "Sốt xuất huyết Dengue" });
  const built = items.filter((one) => one.pathogen === "dengue" && one.currentBuild);
  await expect(dengue.locator("a.catalogue__item")).toHaveCount(built.length);
  await expect(dengue.locator(".catalogue__path").first()).toHaveText("all / genome");

  // Sởi chỉ có một cây. Link cây toàn cầu của nhóm (Phase 78) không nằm trong danh sách.
  const measles = page.getByRole("region", { name: "Sởi" });
  const measlesTree = measles.locator("a.catalogue__item");
  await expect(measlesTree).toHaveCount(1);
  // Đường dẫn khai trong cấu hình (Phase 60, L8), không ghép từ serotype và gen.
  await expect(measlesTree).toHaveAttribute("href", "/measles/n450");
  await expect(measles.locator(".catalogue__path")).toHaveText("n450");
  // Cuối dòng là số mẫu của bản dựng hiện hành (L2).
  const measlesItem = items.find((one) => one.path === "/measles/n450");
  await expect(measlesTree.locator(".catalogue__n")).toHaveText(vi.format(measlesItem!.currentBuild!.sampleCount ?? 0));

  const denv1E = items.find((one) => one.slug === "dengue-denv1-e");
  test.skip(!denv1E?.currentBuild, "DENV1 gen E has no tree");
  await dengue.getByRole("link", { name: denv1E!.title, exact: true }).click();
  await expect(page).toHaveURL(/\/dengue\/denv1\/e$/);
  await expect(page.getByRole("img", { name: /Cây phát sinh loài/ })).toBeVisible();
});

test("the dataset list fits a phone screen without scrolling sideways (D8)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.locator(".catalogue__item").first().waitFor();
  const across = await page.evaluate(() => {
    const root = document.scrollingElement!;
    return root.scrollWidth - root.clientWidth;
  });
  expect(across).toBe(0);
  // Các dòng xếp một cột: chia cột ở 390 px thì đường dẫn đè lên số mẫu mà trang vẫn không cuộn ngang (L5).
  const lefts = await page
    .locator(".catalogue__item")
    .evaluateAll((items) => new Set(items.map((item) => Math.round(item.getBoundingClientRect().left))).size);
  expect(lefts).toBe(1);
});

test("the tree shows every tip of the published build (criterion V2)", async ({ page, request }) => {
  const data = await published(request);
  await openTree(page);

  const shown = await page.evaluate(() => ({
    tipCount: window.__vstrain!.tipCount,
    visible: window.__vstrain!.stats!.tipsVisible,
    drawn: window.__vstrain!.stats!.tipsDrawn,
    branches: window.__vstrain!.stats!.branchesDrawn,
  }));
  expect(shown.tipCount).toBe(data.manifest.counts.tips);
  expect(shown.visible).toBe(data.manifest.counts.tips);
  expect(shown.drawn).toBeGreaterThan(0);
  expect(shown.drawn).toBeLessThanOrEqual(shown.visible);
  expect(shown.branches).toBeGreaterThan(0);
  await expect(
    page.getByText(`Đang hiện ${vi(data.manifest.counts.tips)} trong ${vi(data.manifest.counts.tips)} mẫu`),
  ).toBeVisible();
});

test("the date range is the one of the tips in the published tree (criterion V2)", async ({ page, request }) => {
  const data = await published(request);
  const dates = data.tree.tipNode.map((node) => data.tree.numDate[node]!);
  const earliest = dates.indexOf(Math.min(...dates));
  const latest = dates.indexOf(Math.max(...dates));
  const [first, last] = [dayOf(dates[earliest]), dayOf(dates[latest])];
  // Hai ngày này phải nằm trong ngày lấy mẫu đã khai của chính hai tip đó.
  expect(first).toMatch(declaredDate(data.tips.collectionDate[earliest]!));
  expect(last).toMatch(declaredDate(data.tips.collectionDate[latest]!));
  await openTree(page);

  // Ô ngày trống gợi ý ngày đầu và ngày cuối, viết dd/mm/yyyy (Phase 73, C5).
  const typed = (day: string) => day.split("-").reverse().join("/");
  await expect(page.getByLabel("Từ ngày")).toHaveAttribute("placeholder", typed(first));
  await expect(page.getByLabel("Đến ngày")).toHaveAttribute("placeholder", typed(last));
});

test("the colour columns and the legend counts agree with the manifest and the column file (criterion V2)", async ({
  page,
  request,
}) => {
  const data = await published(request);
  const labels = data.clade.labels ?? data.clade.values;
  const counts = labels.map(() => 0);
  let missing = 0;
  for (const node of data.tree.tipNode) {
    if (data.clade.codes[node] < 0) missing++;
    else counts[data.clade.codes[node]]++;
  }
  const expected: Record<string, string> = Object.fromEntries(labels.map((label, code) => [label, vi(counts[code])]));
  if (missing > 0) expected["Không có thông tin"] = vi(missing);
  await openTree(page);

  const select = page.getByLabel("Tô màu theo");
  await expect(select.locator("option")).toHaveText([
    "Không tô màu",
    ...data.manifest.columns.map((column) => column.title.vi),
    "Ngày (trên cây)",
    // Mục chọn kiểu gen theo gen và vị trí (Phase 48), vì bản publish có chú thích genome.
    "Kiểu gen…",
  ]);
  // Mặc định tô màu theo genotype.
  await expect(select).toHaveValue("clade");

  const rows = page.locator(".legend__row");
  await expect(rows).toHaveCount(Object.keys(expected).length);
  const shown = await rows.evaluateAll((elements) =>
    elements.map((element) => ({
      label: element.querySelector(".legend__label")!.textContent,
      count: element.querySelector(".legend__count")!.textContent,
      color: getComputedStyle(element.querySelector(".swatch")!).backgroundColor,
    })),
  );
  expect(Object.fromEntries(shown.map((row) => [row.label, row.count]))).toEqual(expected);
  // Mỗi giá trị một màu riêng, không gộp "Khác" (như Auspice).
  const valued = shown.filter((row) => row.label !== "Không có thông tin");
  expect(new Set(valued.map((row) => row.color)).size).toBe(labels.length);
});

test("hovering and selecting 100 random tips gives the right sample each time (criterion 3c)", async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  const data = await published(request);
  await openTree(page);
  const canvas = page.getByRole("img", { name: /Cây phát sinh loài/ });
  const random = seeded(20261012);

  for (let n = 0; n < 100; n++) {
    const tip = Math.floor(random() * data.manifest.counts.tips);
    const expectedId = data.tree.name[data.tree.tipNode[tip]];

    // Về khung nhìn cả cây, rồi phóng hết cỡ quanh tip này để nó tách khỏi các tip chồng lên nó.
    // Phóng làm ba bước nhỏ: toạ độ chuột là số nguyên, nên mỗi bước tip lệch khỏi con trỏ tối đa nửa pixel
    // nhân với hệ số phóng của bước đó; bước sau đặt lại con trỏ vào đúng tip.
    await canvas.press("0");
    let point = await page.evaluate((k) => window.__vstrain!.tipPoint(k), tip);
    expect(point, `tip ${tip} is on screen in the fitted view`).not.toBeNull();
    for (let step = 0; step < 3; step++) {
      await page.mouse.move(point!.x, point!.y);
      const frames = await page.evaluate(() => window.__vstrain!.frames);
      await page.mouse.wheel(0, -1000);
      await page.waitForFunction((before) => window.__vstrain!.frames > before, frames);
      point = await page.evaluate((k) => window.__vstrain!.tipPoint(k), tip);
      expect(point, `tip ${tip} stays on screen while zooming`).not.toBeNull();
    }

    // Nhích chuột một pixel rồi quay lại, để có sự kiện di chuột tại đúng vị trí của tip.
    await page.mouse.move(point!.x + 1, point!.y + 1);
    await page.mouse.move(point!.x, point!.y);
    await expect(page.locator(".hover-panel__heading")).toHaveText(data.tips.displayName[tip]);

    // Bấm vào tip mở bảng chi tiết của nó; Esc đóng bảng để bấm tip kế tiếp.
    await page.mouse.click(point!.x, point!.y);
    await expect(page.getByRole("dialog", { name: data.tips.displayName[tip] })).toBeVisible();
    await expect(detailValue(page, "Mã nội bộ")).toHaveText(expectedId);
    // Ngày của tip trên cây nằm trong ngày lấy mẫu đã khai (phần "XX" là phần không được khai).
    const declared = data.tips.collectionDate[tip];
    if (declared !== null) {
      await expect(detailValue(page, /^Ngày lấy mẫu( suy luận)?$/)).toHaveText(declaredDate(declared));
    }
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
});

test("selecting a legend value filters the tree and the counts agree with the column file", async ({
  page,
  request,
}) => {
  const data = await published(request);
  const total = data.manifest.counts.tips;
  const vietnam = data.country.values.indexOf("Vietnam");
  const expected = data.tree.tipNode.filter((node) => data.country.codes[node] === vietnam).length;
  expect(expected).toBeGreaterThan(0);
  await openTree(page);

  await page.getByLabel("Tô màu theo").selectOption("country");
  await page.getByRole("button", { name: /^Vietnam/ }).click();

  await expect(page.getByText(`Đang hiện ${vi(expected)} trong ${vi(total)} mẫu`)).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__vstrain!.stats!.tipsVisible)).toBe(expected);
  await expect(page.getByRole("button", { name: /^Vietnam/ })).toHaveAttribute("aria-pressed", "true");

  // Bộ lọc còn nguyên khi đổi cột tô màu, và bỏ được bằng một nút.
  await page.getByLabel("Tô màu theo").selectOption("clade");
  await expect(page.getByText("Country: Vietnam")).toBeVisible();
  await page.getByRole("button", { name: "Bỏ lọc", exact: true }).click();
  await expect(page.getByText(`Đang hiện ${vi(total)} trong ${vi(total)} mẫu`)).toBeVisible();
});

test("the date range filter keeps the tips whose date is inside it", async ({ page, request }) => {
  const data = await published(request);
  const dates = data.tree.tipNode.map((node) => data.tree.numDate[node]);
  const expected = dates.filter((date) => date !== null && date >= 2015 && date < 2018).length;
  expect(expected).toBeGreaterThan(0);
  await openTree(page);

  await page.getByLabel("Từ ngày").fill("2015-01-01");
  await page.getByLabel("Đến ngày").fill("2017-12-31");

  await expect(page.getByText(`Đang hiện ${vi(expected)} trong ${vi(data.manifest.counts.tips)} mẫu`)).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__vstrain!.stats!.tipsVisible)).toBe(expected);
  // Thôi gõ thì ô hiện ngày theo kiểu Việt Nam.
  await page.getByLabel("Đến ngày").blur();
  await expect(page.getByLabel("Từ ngày")).toHaveValue("01/01/2015");
  await expect(page.getByLabel("Đến ngày")).toHaveValue("31/12/2017");
});

test("the date boxes read dd/mm/yyyy as written in Vietnam, not the browser's mm/dd/yyyy (P73, C5)", async ({
  page,
  request,
}) => {
  const data = await published(request);
  const dates = data.tree.tipNode.map((node) => data.tree.numDate[node]);
  // 5 tháng 3, không phải 3 tháng 5.
  const expected = dates.filter((date) => date !== null && dayOf(date) >= "2015-03-05").length;
  await openTree(page);

  await page.getByLabel("Từ ngày").fill("05/03/2015");

  await expect(page).toHaveURL(/dmin=2015-03-05/);
  await expect.poll(() => page.evaluate(() => window.__vstrain!.stats!.tipsVisible)).toBe(expected);
  // Ngày không có thật không đổi bộ lọc.
  await page.getByLabel("Từ ngày").fill("31/02/2015");
  await page.getByLabel("Từ ngày").blur();
  await expect(page.getByLabel("Từ ngày")).toHaveValue("05/03/2015");
  // Nhãn của thanh trượt cũng là dd/mm/yyyy; hai ô chữ không đẩy thanh trượt ra ngoài thanh bên, và có viền như ô khác.
  await expect(page.locator(".date-slider__dates span").first()).toHaveText("05/03/2015");
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    const fits = await page.locator("fieldset.dates").evaluate((box) => {
      const inside = box.getBoundingClientRect();
      const parts = [...box.querySelectorAll(".date-slider, input[type=text]")].map((part) =>
        part.getBoundingClientRect(),
      );
      return parts.every((part) => part.right <= inside.right + 0.5 && part.left >= inside.left - 0.5);
    });
    expect(fits, `at ${width} px`).toBe(true);
  }
  await expect(page.getByLabel("Từ ngày")).toHaveCSS("border-top-width", "1px");
});

test("both days of the date range are included, up to the last moment of the closing day", async ({
  page,
  request,
}) => {
  const data = await published(request);
  const total = data.manifest.counts.tips;
  const days = data.tree.tipNode.map((node) => dayOf(data.tree.numDate[node]!));
  // Ngày của tip nằm muộn nhất trong ngày của nó: nơi một cận đặt lỏng tay sẽ làm rơi tip.
  const lateness = data.tree.tipNode.map((node) => (dayPosition(data.tree.numDate[node]!) + 1e-6) % 1);
  const day = days[lateness.indexOf(Math.max(...lateness))];
  const count = (keep: (other: string) => boolean) => days.filter(keep).length;
  await openTree(page);

  const shows = async (expected: number) => {
    await expect(page.getByText(`Đang hiện ${vi(expected)} trong ${vi(total)} mẫu`)).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.__vstrain!.stats!.tipsVisible)).toBe(expected);
  };
  await page.getByLabel("Từ ngày").fill(day);
  await page.getByLabel("Đến ngày").fill(day);
  await shows(count((other) => other === day));

  await page.getByLabel("Từ ngày").fill("");
  await shows(count((other) => other <= day));

  await page.getByLabel("Từ ngày").fill(day);
  await page.getByLabel("Đến ngày").fill("");
  await shows(count((other) => other >= day));
});

test("searching by accession opens the details of that sample", async ({ page, request }) => {
  const data = await published(request);
  const tip = data.tips.accession.findIndex((accession) => accession !== null);
  await openTree(page);

  await page.getByLabel("Tìm mẫu").fill(data.tips.accession[tip]!);
  await page.getByRole("button", { name: new RegExp(data.tips.accession[tip]!) }).click();

  await expect(page.getByRole("dialog", { name: data.tips.displayName[tip] })).toBeVisible();
  await expect(detailValue(page, "Mã accession")).toHaveText(data.tips.accession[tip]!);
  await expect(detailValue(page, "Mã nội bộ")).toHaveText(data.tree.name[data.tree.tipNode[tip]]);
});

test("the layout and the axis can be changed without losing tips", async ({ page, request }) => {
  const data = await published(request);
  await openTree(page);

  for (const choice of ["Toả tròn", "Độ phân kỳ", "Chữ nhật"]) {
    const frames = await page.evaluate(() => window.__vstrain!.frames);
    await page.getByText(choice, { exact: true }).click();
    await page.waitForFunction((before) => window.__vstrain!.frames > before, frames);
    const stats = await page.evaluate(() => window.__vstrain!.stats!);
    expect(stats.tipsVisible).toBe(data.manifest.counts.tips);
    expect(stats.tipsDrawn).toBeGreaterThan(0);
  }
});

test("switching language changes the text without loading the data again (criterion V3)", async ({ page }) => {
  await openTree(page);
  await expect(page.getByLabel("Tô màu theo")).toBeVisible();
  // Chờ các file của dataset tải xong rồi mới bắt đầu đếm.
  await page.waitForLoadState("networkidle");
  const requests: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/builds/") || path.startsWith("/api/")) requests.push(path);
  });

  await page.getByRole("button", { name: "English" }).click();

  await expect(page.getByLabel("Colour by")).toBeVisible();
  await expect(page.getByText(/^Showing .* of .* samples$/)).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  expect(requests).toEqual([]);
});

test("a column that fails to load is reported and can be loaded again", async ({ page, request }) => {
  // Cột vật chủ: không phần nào khác của trang tự tải nó, nên lần tải đầu là lúc người xem chọn tô màu theo nó.
  const host = await (await publishedFiles(request))<ColumnFile>("col.host.json");
  let failures = 0;
  await page.route("**/col.host.json", async (route) => {
    // Lần tải đầu tiên của cột này bị cắt giữa chừng; các lần sau đi bình thường.
    if (failures === 0) {
      failures++;
      await route.abort();
    } else {
      await route.continue();
    }
  });
  await openTree(page);

  await page.getByLabel("Tô màu theo").selectOption("host");

  const notice = page.locator(".sidebar").getByRole("alert");
  await expect(notice).toContainText("Không tải được dữ liệu của cột này");
  // Lỗi của một cột không làm mất cây.
  expect(await page.evaluate(() => window.__vstrain!.stats!.tipsVisible)).toBeGreaterThan(0);

  await notice.getByRole("button", { name: "Thử lại" }).click();

  await expect(page.locator(".legend__label").getByText(host.values[0], { exact: true })).toBeVisible();
  await expect(notice).toHaveCount(0);
  expect(failures).toBe(1);
});

test("on a short screen the side panel scrolls by itself and the page stays put", async ({ page }) => {
  // Thanh bên dài hơn màn hình thì nó tự cuộn. Trang không được cuộn theo: nếu có, thanh đầu trang trôi mất và
  // bên dưới cây lộ ra một khoảng trống.
  await page.setViewportSize({ width: 1280, height: 480 });
  await openTree(page);

  await page.getByText("Toả tròn").click();

  await expect(page.locator(".masthead")).toBeInViewport({ ratio: 1 });
  const scrolled = await page.evaluate(() => ({
    page: document.scrollingElement!.scrollTop,
    app: document.querySelector(".app")!.scrollTop,
    workspace: document.querySelector(".workspace")!.scrollTop,
    sidebar: document.querySelector(".sidebar")!.scrollTop,
  }));
  expect(scrolled).toMatchObject({ page: 0, app: 0, workspace: 0 });
  expect(scrolled.sidebar).toBeGreaterThan(0);
});

test("the zoom and share buttons never cover the tree, even when they wrap onto several rows", async ({ page }) => {
  // Hàng nút biểu tượng (Phase 43) nằm trên một dòng ở mọi cỡ đo ở đây; đổi ngôn ngữ đổi tên nút (aria-label) mà
  // không đổi cỡ của hàng, và cây vẫn chừa đủ chỗ dưới hàng nút.
  const room = () =>
    page.evaluate(() => {
      const hook = window.__vstrain!;
      let top = Infinity;
      for (let tip = 0; tip < hook.tipCount; tip++) {
        const point = hook.tipPoint(tip);
        if (point) top = Math.min(top, point.y);
      }
      const bar = document.querySelector(".tree__bar")!.getBoundingClientRect();
      return top - bar.bottom;
    });
  // Chỗ cho một nhãn clade phía trên hàng tip cao nhất: chữ 14 px, cao hơn node 5 px.
  for (const width of [390, 1280, 640]) {
    await page.setViewportSize({ width, height: 844 });
    await openTree(page);
    await expect.poll(room, { message: `${width} px` }).toBeGreaterThanOrEqual(19);
  }
  const before = (await page.locator(".tree__bar").boundingBox())!.height;
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator(".tree__bar").getByRole("button", { name: "Zoom in" })).toBeVisible();
  expect((await page.locator(".tree__bar").boundingBox())!.height).toBe(before);
  await expect.poll(room, { message: "640 px, English" }).toBeGreaterThanOrEqual(19);
});
