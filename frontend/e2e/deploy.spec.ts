import { expect, test, type APIRequestContext } from "@playwright/test";

/**
 * Kiểm tra service `web` (nginx) của bản triển khai: nó phát frontend đã build và các bản publish, và chuyển
 * `/api` sang backend. Chỉ chạy với `npm run e2e:web`, khi `docker compose -f deploy/docker-compose.yml up -d`
 * đã bật service `web` ở cổng 8080 và `npm run build` đã chạy.
 */
const IMMUTABLE = "public, max-age=31536000, immutable";

async function manifestUrlOf(request: APIRequestContext): Promise<string> {
  const dataset = await (await request.get("/api/datasets/dengue-denv1")).json();
  return dataset.currentBuild.manifestUrl;
}

test("the page comes with security headers and is checked again on every visit", async ({ request }) => {
  const response = await request.get("/");
  const headers = response.headers();

  expect(response.status()).toBe(200);
  expect(headers["content-type"]).toContain("text/html");
  // Trang nhỏ và trỏ tới các file có hash trong tên: trình duyệt phải hỏi lại để thấy bản build mới.
  expect(headers["cache-control"]).toBe("no-cache");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["content-security-policy"]).toBe(
    "default-src 'self'; img-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  );
  expect(headers["referrer-policy"]).toBe("no-referrer");
  // Không để lộ số phiên bản của nginx.
  expect(headers["server"]).toBe("nginx");
});

test("every page of the app is served as the page, with its headers (D7)", async ({ request }) => {
  const page = await (await request.get("/")).text();
  for (const path of [
    "/login",
    "/submit",
    "/mine",
    "/mine/S0059552/edit",
    "/account",
    "/report",
    "/guide",
    "/admin/jobs",
    "/admin/users",
    "/dengue",
    "/dengue/denv1",
    "/dengue/denv1/genome",
    "/dengue/denv1/e/",
    "/measles/n450",
    "/sars-cov-2/vietnam",
    // Đường dẫn cũ của hai cây đã dời (Phase 60): trang tự chuyển sang đường dẫn mới.
    "/measles/global/n450",
    "/sars-cov-2/vietnam/genome",
    "/dengue/denv1/genome/t/S0059552",
    // Có dạng của một cây mà không có cây đó: nginx không biết danh sách dataset, trang tự báo không có.
    "/khong-co",
  ]) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
    expect(await response.text(), path).toBe(page);
    expect(response.headers()["cache-control"], path).toBe("no-cache");
    expect(response.headers()["x-content-type-options"], path).toBe("nosniff");
  }
});

test("the script of the page is compressed and kept by the browser for good", async ({ request }) => {
  const html = await (await request.get("/")).text();
  const script = /src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1];
  expect(script, "index.html names a script under /assets/").toBeDefined();

  const response = await request.get(script!);

  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toBe(IMMUTABLE);
  expect(response.headers()["content-encoding"]).toBe("gzip");
  expect(response.headers()["x-content-type-options"]).toBe("nosniff");
});

test("the API answers on the same origin and is not marked as cacheable", async ({ request }) => {
  const response = await request.get("/api/health");

  expect(response.status()).toBe(200);
  const body = await response.json();
  expect(body).toMatchObject({ status: "ok", db: "ok" });
  // Stack e2e chỉ có một worker nhận mọi việc (`VS_EXPECTED_WORKERS=all`); stack chính có thêm worker `ingest_sample`.
  expect(Object.keys(body.workers)).toEqual(["all"]);
  expect(response.headers()["cache-control"]).toBeUndefined();
  expect(response.headers()["x-content-type-options"]).toBe("nosniff");
});

test("published files are compressed and never change", async ({ request }) => {
  const manifestUrl = await manifestUrlOf(request);
  const manifestResponse = await request.get(manifestUrl);
  expect(manifestResponse.status()).toBe(200);
  expect(manifestResponse.headers()["cache-control"]).toBe(IMMUTABLE);
  const manifest = await manifestResponse.json();

  const tree = await request.get(manifestUrl.replace(/[^/]+$/, manifest.files.tree.path));

  expect(tree.status()).toBe(200);
  expect(tree.headers()["content-type"]).toContain("application/json");
  expect(tree.headers()["cache-control"]).toBe(IMMUTABLE);
  expect(tree.headers()["content-encoding"]).toBe("gzip");
  // Nội dung sau khi giải nén vẫn là đúng file đã publish.
  expect((await tree.json()).tipCount).toBe(manifest.counts.tips);
});

test("nothing but the page, its assets, published files and the API can be fetched", async ({ request }) => {
  const manifestUrl = await manifestUrlOf(request);
  // "/builds/<slug>/b<mã build>": thư mục của build, chứa cả file trung gian nằm ngoài thư mục publish.
  const buildDirectory = manifestUrl.split("/").slice(0, 4).join("/");

  for (const path of [
    `${buildDirectory}/auspice.json`,
    `${buildDirectory}/`,
    "/builds/",
    "/builds/dengue-denv1/",
    manifestUrl.replace("manifest.json", ""),
    manifestUrl.replace("manifest.json", "khong-co.json"),
    "/assets/",
    "/assets/khong-co.js",
    "/index.html",
    "/.env",
    "/khong-co.php",
    "/Dengue/denv1/genome",
    "/dengue/denv1/genome/extra",
    "/login/extra",
    "/report/extra",
    "/guide/extra",
    "/admin",
    "/admin/khong-co",
    "/assets",
  ]) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(404);
    // Trang lỗi không được trình duyệt giữ lại như một file không bao giờ đổi, và vẫn mang header bảo mật.
    expect(response.headers()["cache-control"], path).toBeUndefined();
    expect(response.headers()["x-content-type-options"], path).toBe("nosniff");
  }
});

test("a request as large as the API accepts reaches the API, which refuses a larger one in its own words", async ({
  request,
}) => {
  const headers = { "X-Requested-With": "vstrain" };
  // nginx mặc định chặn thân request trên 1 MB bằng một trang HTML. Một file FASTA được phép tới 2 MB, nên request
  // cỡ này phải tới được API (ở đây API trả 401 vì người gửi là khách).
  const allowed = await request.post("/api/submissions", { headers, data: { fasta: "A".repeat(3 * 1024 * 1024) } });
  expect(allowed.status()).toBe(401);
  expect((await allowed.json()).error.code).toBe("NOT_AUTHENTICATED");

  // Quá trần của API (4 MB): chính API từ chối, bằng dạng lỗi mà giao diện đọc được.
  const tooLarge = await request.post("/api/submissions", { headers, data: { fasta: "A".repeat(4.5 * 1024 * 1024) } });
  expect(tooLarge.status()).toBe(413);
  expect((await tooLarge.json()).error.code).toBe("BODY_TOO_LARGE");
});
