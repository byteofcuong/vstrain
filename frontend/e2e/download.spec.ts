import { expect, test, type Page } from "@playwright/test";

import { openTree, publishedFiles, type ColumnFile } from "./support";

/**
 * Kịch bản "tải về" (`specs/SPEC-viewer-chia-se.md`, kịch bản 3 của plan): lọc một tỉnh, tải cây, bảng và chuỗi;
 * số tip hay số dòng bằng số mẫu đang hiện, nội dung khớp các file của bản publish.
 */

interface Manifest {
  dataset: { slug: string; title: string };
  build: { createdAt: string };
  columns: { key: string; title: { vi: string } }[];
}

/** Tên các lá của một cây Newick (tên có thể nằm trong nháy đơn, nháy bên trong nhân đôi). */
function newickTips(text: string): string[] {
  const tips: string[] = [];
  let at = 0;
  let afterOpenOrComma = false;
  while (at < text.length) {
    const char = text[at];
    if (char === "(" || char === ",") {
      afterOpenOrComma = true;
      at++;
      continue;
    }
    if (afterOpenOrComma && char !== "(") {
      let name = "";
      if (char === "'") {
        at++;
        while (at < text.length) {
          if (text[at] === "'" && text[at + 1] === "'") {
            name += "'";
            at += 2;
          } else if (text[at] === "'") {
            at++;
            break;
          } else name += text[at++];
        }
      } else {
        while (at < text.length && !"[:,()".includes(text[at])) name += text[at++];
      }
      tips.push(name);
    }
    afterOpenOrComma = false;
    at++;
  }
  return tips;
}

interface Saved {
  name: string;
  text: string;
  /** 24 byte đầu, để đọc khối IHDR của PNG. */
  head: number[];
}

type SavingWindow = Window & { __saved?: Promise<Saved>[] };

/**
 * Bắt các file mà trang lưu bằng một liên kết `blob:` (không cần đọc file trên đĩa từ phía test): thay `click` của
 * thẻ `a` để đọc nội dung blob ngay trong trang.
 */
async function captureSaves(page: Page): Promise<void> {
  await page.evaluate(() => {
    const target = window as SavingWindow;
    target.__saved = [];
    // Giữ blob theo URL của nó: CSP của trang (qua nginx) không cho `fetch` một URL `blob:`.
    const blobs = new Map<string, Blob>();
    const createObjectURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (object: Blob | MediaSource) => {
      const url = createObjectURL(object);
      if (object instanceof Blob) blobs.set(url, object);
      return url;
    };
    const original = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      const blob = blobs.get(this.href);
      if (!this.download || !blob) return original.call(this);
      const name = this.download;
      target.__saved!.push(
        blob.arrayBuffer().then((buffer) => ({
          name,
          text: new TextDecoder().decode(buffer),
          head: Array.from(new Uint8Array(buffer.slice(0, 24))),
        })),
      );
    };
  });
}

async function download(page: Page, label: string): Promise<Saved> {
  const dialog = page.getByRole("dialog", { name: "Tải về" });
  const before = await page.evaluate(() => (window as SavingWindow).__saved!.length);
  await dialog.getByRole("button", { name: label }).click();
  await page.waitForFunction((count) => (window as SavingWindow).__saved!.length > count, before);
  return page.evaluate(() => (window as SavingWindow).__saved!.at(-1)!);
}

const uint32 = (bytes: number[], at: number) =>
  ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;

test("the samples of one province download as trees, tables, sequences and a picture of the view", async ({
  page,
  request,
}) => {
  const read = await publishedFiles(request);
  const manifest = await read<Manifest>("manifest.json");
  const tips = await read<{ displayName: string[]; authors: (string | null)[] }>("tips.json");
  const tree = await read<{ tipNode: number[] }>("tree.json");
  const unit = await read<ColumnFile>("col.unit.json");
  const country = await read<ColumnFile>("col.country.json");
  // Tỉnh nhiều mẫu nhất.
  const unitCodes = tree.tipNode.map((node, tip) => unit.codes[unit.scope === "node" ? node : tip]);
  const counts = unit.values.map((_, code) => unitCodes.filter((one) => one === code).length);
  const province = counts.indexOf(Math.max(...counts));
  const label = (unit.labels ?? unit.values)[province];
  const expected = unitCodes.flatMap((code, tip) => (code === province ? [tip] : []));
  const expectedNames = expected.map((tip) => tips.displayName[tip]).sort();
  const prefix = `vietstrain_${manifest.dataset.slug}_${manifest.build.createdAt.slice(0, 10)}`;

  await openTree(page);
  await captureSaves(page);
  const filter = page.getByRole("region", { name: "Lọc theo thuộc tính" });
  await filter.getByLabel("Lọc theo thuộc tính").selectOption("unit");
  await filter.getByPlaceholder("Tìm giá trị…").fill(label);
  await filter
    .getByRole("button", { name: new RegExp(`^${label}`) })
    .first()
    .click();
  await page.getByRole("button", { name: "Tải về" }).click();
  const dialog = page.getByRole("dialog", { name: "Tải về" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(`${expected.length} mẫu đang hiện`);

  const time = await download(page, "Cây thời gian (Newick)");
  expect(time.name).toBe(`${prefix}_timetree.nwk`);
  expect(newickTips(time.text).sort()).toEqual(expectedNames);
  const divergence = await download(page, "Cây độ phân kỳ (Newick)");
  expect(newickTips(divergence.text).sort()).toEqual(expectedNames);
  const nexus = (await download(page, "Cây thời gian có chú thích (Nexus)")).text;
  expect(nexus.startsWith("#nexus\nbegin trees;\n  tree one = ")).toBe(true);
  expect(nexus).toContain("[&num_date=");

  const metadata = (await download(page, "Metadata (TSV)")).text.trimEnd().split("\n");
  const header = metadata[0].split("\t");
  expect(header.slice(0, 2)).toEqual(["strain", "date"]);
  expect(metadata).toHaveLength(expected.length + 1);
  const rows = new Map(metadata.slice(1).map((line) => [line.split("\t")[0], line.split("\t")]));
  const first = expected[0];
  const countryCode = country.codes[country.scope === "node" ? tree.tipNode[first] : first];
  expect(rows.get(tips.displayName[first])![header.indexOf("country")]).toBe(country.values[countryCode] ?? "");

  const authors = (await download(page, "Tác giả (TSV)")).text.trimEnd().split("\n");
  const credited = new Set(expected.map((tip) => tips.authors[tip]).filter((one) => one !== null));
  expect(authors).toHaveLength(credited.size + 1);
  const acknowledgements = (await download(page, "Ghi công (TSV)")).text.trimEnd().split("\n");
  expect(acknowledgements).toHaveLength(expected.length + 1);

  const fasta = (await download(page, "Chuỗi (FASTA)")).text;
  const headers = fasta.split("\n").filter((line) => line.startsWith(">"));
  expect(headers.map((line) => line.slice(1)).sort()).toEqual(expectedNames);
  expect(fasta.split("\n").every((line) => line.length <= 60 || line.startsWith(">"))).toBe(true);
  await expect(dialog).toContainText("Đã tải về.");

  const svg = (await download(page, "Ảnh cây (SVG)")).text;
  expect(svg).toContain(manifest.dataset.title);
  // Chú thích nêu workflow theo bản publish, không viết cứng.
  expect(svg).toContain("VietStrain · workflow nextstrain/dengue · dữ liệu GenBank");
  const parsed = await page.evaluate((text) => {
    const doc = new DOMParser().parseFromString(text, "image/svg+xml");
    const root = doc.documentElement;
    return {
      broken: doc.querySelector("parsererror") !== null,
      width: Number(root.getAttribute("width")),
      height: Number(root.getAttribute("height")),
      circles: doc.querySelectorAll("path").length,
    };
  }, svg);
  expect(parsed.broken).toBe(false);
  expect(parsed.circles).toBeGreaterThan(0);
  const png = (await download(page, "Ảnh cây (PNG)")).head;
  expect(String.fromCharCode(...png.slice(1, 4))).toBe("PNG");
  // Chiều rộng, chiều cao ở byte 16–23 của khối IHDR: gấp đôi khung của SVG.
  expect([uint32(png, 16), uint32(png, 20)]).toEqual([2 * parsed.width, 2 * parsed.height]);

  // Auspice JSON là liên kết thẳng tới file của bản publish.
  const auspice = dialog.getByRole("link", { name: /Auspice JSON/ });
  await expect(auspice).toHaveAttribute("download", `${prefix}_auspice.json`);
  const href = (await auspice.getAttribute("href"))!;
  expect(await (await request.get(href)).json()).toHaveProperty("tree");
});

test("too many sequence downloads from one network are reported in words, not as a failure code", async ({ page }) => {
  await page.route("**/api/datasets/*/sequences", (route) =>
    route.fulfill({
      status: 429,
      json: {
        error: { code: "TOO_MANY_DOWNLOADS", message: "Too many sequence downloads from this address; try again soon" },
      },
    }),
  );
  await openTree(page);
  await page.getByRole("button", { name: "Tải về" }).click();
  const dialog = page.getByRole("dialog", { name: "Tải về" });
  await dialog.getByRole("button", { name: "Chuỗi (FASTA)" }).click();
  await expect(dialog).toContainText("Có quá nhiều lần tải chuỗi từ mạng của bạn; thử lại sau ít phút.");
});
