import { expect, test, type Page } from "@playwright/test";

import { textFile } from "./accounts.mjs";
import { publishedFiles, TREE, type ColumnFile } from "./support";

/** Các chức năng Auspice lớn (Phase 49, `specs/SPEC-viewer-auspice-lon.md`), trên build DENV1 thật. */

interface TreeFile {
  tipNode: number[];
}

interface TipsFile {
  displayName: string[];
}

async function open(page: Page, query = ""): Promise<void> {
  await page.goto("about:blank");
  await page.goto(`${TREE}${query}`);
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
}

/** Đợi lần vẽ sau một thay đổi, rồi đọc toạ độ dọc của mọi tip (`null` khi tip nằm ngoài canvas). */
async function tipRows(page: Page): Promise<(number | null)[]> {
  return page.evaluate(() => {
    const hook = window.__vstrain!;
    return Array.from({ length: hook.tipCount }, (_, tip) => hook.tipPoint(tip)?.y ?? null);
  });
}

async function visibleTips(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const hook = window.__vstrain!;
    return Array.from({ length: hook.tipCount }, (_, tip) => tip).filter((tip) => hook.isTipVisible(tip));
  });
}

function spread(rows: (number | null)[], tips: number[]): number {
  const ys = tips.map((tip) => rows[tip]).filter((y): y is number => y !== null);
  return Math.max(...ys) - Math.min(...ys);
}

test("focus on selected gives the visible tips most of the height, and is written in the link (X1)", async ({
  page,
  request,
}) => {
  const read = await publishedFiles(request);
  const clade = await read<ColumnFile>("col.clade.json");
  const tree = await read<TreeFile>("tree.json");
  // Clade nhỏ nhất có từ hai tip: lọc theo nó thì phần lớn tip bị ẩn.
  const counts = clade.values.map((_, code) => tree.tipNode.filter((node) => clade.codes[node] === code).length);
  const smallest = clade.values
    .map((value, code) => ({ value, count: counts[code] }))
    .filter(({ count }) => count >= 2)
    .sort((a, b) => a.count - b.count)[0];
  await open(page, `?f_clade=${encodeURIComponent(smallest.value)}`);
  const shown = await visibleTips(page);
  expect(shown).toHaveLength(smallest.count);
  const unfocused = await tipRows(page);
  const before = spread(unfocused, shown);
  // Khoảng dọc mà cả cây chiếm khi vừa khung nhìn.
  const whole = spread(
    unfocused,
    unfocused.map((_, tip) => tip),
  );

  const focus = page.getByLabel("Tập trung vào mẫu đang hiện");
  await focus.check();
  await expect(page).toHaveURL(/[?&]focus=selected/);
  // Khung nhìn vừa với các node đang hiện: các tip đó trải gần hết chiều cao của cây. Chỉ thứ tự dọc thôi (không đổi
  // khung nhìn) thì chúng chiếm khoảng 80%.
  await expect.poll(async () => spread(await tipRows(page), shown)).toBeGreaterThan(Math.max(before * 2, whole * 0.95));
  const rows = await tipRows(page);
  expect(shown.every((tip) => rows[tip] !== null)).toBe(true);
  const after = spread(rows, shown);

  await page.reload();
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
  await expect(page.getByLabel("Tập trung vào mẫu đang hiện")).toBeChecked();
  await expect.poll(async () => Math.round(spread(await tipRows(page), shown))).toBe(Math.round(after));

  // Bố cục clock không có trục dọc không đơn vị: ô bị tắt.
  await page.getByRole("group", { name: "Bố cục" }).getByLabel("Đồng hồ").check();
  await expect(page.getByLabel("Tập trung vào mẫu đang hiện (không dùng với bố cục clock)")).toBeDisabled();
});

test("explode tree by a trait stacks one subtree per change of value, in legend order (X2)", async ({
  page,
  request,
}) => {
  const read = await publishedFiles(request);
  const country = await read<ColumnFile>("col.country.json");
  const tree = await read<TreeFile>("tree.json");
  const tipCountry = tree.tipNode.map((node) => country.codes[node]);
  await open(page);
  const runs = (rows: (number | null)[]) => {
    const order = rows.map((y, tip) => ({ y: y ?? Infinity, tip })).sort((a, b) => a.y - b.y);
    return order.filter((entry, k) => k === 0 || tipCountry[entry.tip] !== tipCountry[order[k - 1].tip]).length;
  };
  const distinct = new Set(tipCountry).size;
  // Cây nguyên: các nước xen nhau theo chiều dọc (nước suy luận ở node trong đổi nhiều lần).
  const whole = await tipRows(page);
  expect(runs(whole)).toBeGreaterThan(distinct);

  const explode = page.getByLabel("Tách cây theo");
  await explode.selectOption("country");
  await expect(page).toHaveURL(/[?&]ex=country/);
  // Mỗi tip cùng giá trị với gốc cây con của nó, và cây con xếp theo legend: mỗi nước là một khối liền.
  await expect.poll(async () => runs(await tipRows(page))).toBe(distinct);

  await page.reload();
  await page.waitForFunction(() => (window.__vstrain?.frames ?? 0) > 0 && window.__vstrain!.stats !== null);
  await expect(page.getByLabel("Tách cây theo")).toHaveValue("country");
  await expect.poll(async () => runs(await tipRows(page))).toBe(distinct);

  // Cột không đổi giá trị ở node nào: cây giữ nguyên và có lời báo.
  await page.getByLabel("Tách cây theo").selectOption("serotype_genbank");
  await expect(page.getByText("Không tách được: cột này không đổi giá trị ở node nào của cây.")).toBeVisible();
  await expect.poll(async () => runs(await tipRows(page))).toBe(runs(whole));

  await page.getByLabel("Tách cây theo").selectOption("");
  await expect(page).not.toHaveURL(/[?&]ex=/);
});

test("a dropped or chosen TSV adds columns to colour and filter by, and reports what matched (X3)", async ({
  page,
  request,
}) => {
  const read = await publishedFiles(request);
  const tips = await read<TipsFile>("tips.json");
  // Ba tên hiển thị không trùng ai, cộng một tên không có trên cây.
  const unique = tips.displayName.filter((name, _, all) => all.indexOf(name) === all.lastIndexOf(name)).slice(0, 3);
  const text = [
    "strain\tnhom\tnhom__colour\tlatitude",
    `${unique[0]}\tA\t#ff0000\t10`,
    `${unique[1]}\tB\t#0000ff\t11`,
    `${unique[2]}\tA\t#ff0000\t12`,
    "KHONG/CO/TREN/CAY\tA\t#ff0000\t13",
  ].join("\n");
  await open(page);

  await page
    .getByLabel("Thêm metadata từ file…")
    .setInputFiles(textFile("nhom.tsv", "text/tab-separated-values", text));
  const report = page.getByRole("status").filter({ hasText: "nhom.tsv:" });
  await expect(report).toContainText("nhom.tsv: thêm 2 cột; 3 dòng khớp, 1 dòng không khớp.");
  await expect(report).toContainText("Không khớp: KHONG/CO/TREN/CAY.");
  await expect(report).toContainText("Bỏ qua cột: latitude.");

  // Cột mới tô màu được, với màu của file.
  const colorBy = page.getByLabel("Tô màu theo");
  await colorBy.selectOption("nhom");
  await expect(colorBy).toHaveValue("nhom");
  // Cột mang tên file đếm các mẫu có trong file; lọc theo nó còn đúng ba tip.
  const filter = page.getByRole("region", { name: "Lọc theo thuộc tính" });
  await filter.getByLabel("Lọc theo thuộc tính").selectOption("nhom.tsv");
  await filter
    .getByRole("button", { name: /^Mẫu có trong nhom\.tsv/ })
    .first()
    .click();
  await expect.poll(async () => (await visibleTips(page)).length).toBe(3);
  // Cột từ file không được xin từ worker (worker không có nó): tô theo nó không báo lỗi tải cột.
  await colorBy.selectOption("nhom.tsv");
  await expect(page.getByRole("alert")).toHaveCount(0);
  // File chỉ có trong trình duyệt này: tô màu và lọc theo nó không lên link chia sẻ (Phase 61, C9, V8).
  await page.waitForTimeout(400);
  expect(page.url()).not.toMatch(/nhom/);
  expect(new URL(page.url()).search).toBe("");

  // Gỡ: cột biến mất, bộ lọc và cách tô theo nó cũng vậy.
  await page.getByRole("button", { name: "Gỡ metadata đã thêm" }).click();
  await expect(colorBy.locator("option[value='nhom']")).toHaveCount(0);
  await expect(colorBy).not.toHaveValue("nhom");
  await expect(page).not.toHaveURL(/[?&]c=nhom/);
  await expect.poll(async () => (await visibleTips(page)).length).toBe(tips.displayName.length);

  // Thả file vào trang: không dòng nào khớp thì báo lỗi, không thêm cột.
  const dataTransfer = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["strain,x\nkhong-co,1\n"], "lech.csv", { type: "text/csv" }));
    return transfer;
  });
  await page.dispatchEvent(".workspace", "drop", { dataTransfer });
  await expect(page.getByText("lech.csv: không dòng nào khớp với mẫu trên cây.")).toBeVisible();
  await expect(colorBy.locator("option[value='x']")).toHaveCount(0);
});

test("a dropped file with columns and values named like Object members still colours and filters (C6, V5)", async ({
  page,
  request,
}) => {
  const read = await publishedFiles(request);
  const tips = await read<TipsFile>("tips.json");
  const unique = tips.displayName.filter((name, _, all) => all.indexOf(name) === all.lastIndexOf(name)).slice(0, 3);
  const text = [
    ["strain", "constructor", "toString", "__proto__"],
    [unique[0], "constructor", "__proto__", "hasOwnProperty"],
    [unique[1], "toString", "valueOf", "constructor"],
    [unique[2], "constructor", "__proto__", "hasOwnProperty"],
  ]
    .map((row) => row.join("\t"))
    .join("\n");
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await open(page);
  await page
    .getByLabel("Thêm metadata từ file…")
    .setInputFiles(textFile("ten-la.tsv", "text/tab-separated-values", text));
  await expect(page.getByRole("status").filter({ hasText: "ten-la.tsv:" })).toContainText("3 dòng khớp");

  const colorBy = page.getByLabel("Tô màu theo");
  for (const key of ["constructor", "toString", "__proto__"]) {
    await colorBy.selectOption(key);
    await expect(colorBy).toHaveValue(key);
  }
  const filter = page.getByRole("region", { name: "Lọc theo thuộc tính" });
  await filter.getByLabel("Lọc theo thuộc tính").selectOption("constructor");
  await filter.getByRole("button", { name: /^constructor / }).click();
  await expect.poll(async () => (await visibleTips(page)).length).toBe(2);
  await expect(page.getByRole("img", { name: /Cây phát sinh loài/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test("focus on selected on an exploded tree fits every subtree in view (X1, X2)", async ({ page }) => {
  await open(page, "?ex=clade&focus=selected");

  // Mọi tip đang hiện nằm trong khung cây, không chỉ các tip của cây con chứa gốc.
  await expect
    .poll(async () => {
      const rows = await tipRows(page);
      return (await visibleTips(page)).filter((tip) => rows[tip] === null).length;
    })
    .toBe(0);
});
