import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ApiError,
  byPathogen,
  getMe,
  getPlacements,
  logIn,
  logOut,
  publishSample,
  submitBatch,
  submitSample,
  type DatasetInfo,
} from "./api";

const USER = { email: "lab@example.org", displayName: "Phòng xét nghiệm A", role: "submitter" };

/** Thay `fetch` bằng một hàm trả lời sẵn, và ghi lại nó đã được gọi thế nào. */
function answer(status: number, body?: unknown) {
  const fetch = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>(async () => {
    const text = body === undefined ? null : JSON.stringify(body);
    return new Response(text, { status, headers: text === null ? {} : { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => vi.unstubAllGlobals());

describe("logIn", () => {
  it("posts the credentials as JSON with the header every write request must carry", async () => {
    const fetch = answer(200, { user: USER });

    const user = await logIn("lab@example.org", "mật khẩu đủ dài");

    expect(user).toEqual(USER);
    const [path, init] = fetch.mock.calls[0];
    expect(path).toBe("/api/auth/login");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(init?.body as string)).toEqual({ email: "lab@example.org", password: "mật khẩu đủ dài" });
    const headers = new Headers(init?.headers);
    // Backend từ chối mọi request ghi thiếu header này (chống trang khác mượn cookie).
    expect(headers.get("X-Requested-With")).not.toBeNull();
    expect(headers.get("Content-Type")).toBe("application/json");
  });

  it("fails with the code the server gave, so the page can say what happened", async () => {
    answer(401, { error: { code: "INVALID_CREDENTIALS", message: "Wrong email or password" } });

    const error = await logIn("lab@example.org", "sai").catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 401, code: "INVALID_CREDENTIALS" });
  });

  it("still fails cleanly when the answer is not JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html>Bad Gateway</html>", { status: 502, statusText: "Bad Gateway" })),
    );

    const error = await logIn("lab@example.org", "x").catch((caught: unknown) => caught);

    expect(error).toMatchObject({ status: 502, code: "HTTP_ERROR" });
  });
});

describe("submitSample", () => {
  const SAMPLE = { displayName: "Mẫu", collectionDate: "2024", unitCode: "vn63:ha-noi", host: null, fasta: ">a\nACGT" };

  it("keeps the fields a refusal carries besides its code, so the form can name the identical samples", async () => {
    const matches = [
      { displayName: "Mẫu cũ", source: "submission", mine: true, internalId: "S0000001", accession: null },
    ];
    answer(409, { error: { code: "IDENTICAL_SEQUENCE", message: "Identical", matches, matchCount: 1 } });

    const error = await submitSample(SAMPLE).catch((caught: unknown) => caught);

    expect(error).toMatchObject({ status: 409, code: "IDENTICAL_SEQUENCE", extra: { matches, matchCount: 1 } });
    expect((error as ApiError).extra).not.toHaveProperty("code");
  });

  it("says the lab has confirmed another sample only when asked to", async () => {
    const fetch = answer(201, {});

    await submitSample(SAMPLE);
    await submitSample(SAMPLE, { allowIdentical: true });

    const bodies = fetch.mock.calls.map(([, init]) => JSON.parse(init?.body as string));
    expect(bodies[0]).toEqual({ ...SAMPLE, publish: false });
    expect(bodies[1]).toEqual({ ...SAMPLE, publish: false, allowIdentical: true });
  });
});

describe("logOut", () => {
  it("posts with the write header and accepts an empty answer", async () => {
    const fetch = answer(204);

    await expect(logOut()).resolves.toBeUndefined();

    const [path, init] = fetch.mock.calls[0];
    expect(path).toBe("/api/auth/logout");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("X-Requested-With")).not.toBeNull();
  });
});

describe("getMe", () => {
  it("returns the user who is logged in", async () => {
    const fetch = answer(200, { user: USER });

    expect(await getMe()).toEqual(USER);
    // Endpoint này trả 200 cả cho khách, nên trình duyệt không ghi một dòng lỗi mỗi lần trang mở.
    expect(fetch.mock.calls[0][0]).toBe("/api/auth/session");
  });

  it("returns null for a guest, which is not an error", async () => {
    answer(200, { user: null });

    expect(await getMe()).toBeNull();
  });

  it("fails when the server itself fails, instead of calling everyone a guest", async () => {
    answer(500, { error: { code: "INTERNAL_ERROR", message: "The server could not handle this request" } });

    await expect(getMe()).rejects.toMatchObject({ status: 500, code: "INTERNAL_ERROR" });
  });
});

describe("byPathogen", () => {
  const dataset = (slug: string, pathogen: string) =>
    ({ slug, pathogen, pathogenName: { vi: pathogen, en: pathogen } }) as DatasetInfo;

  it("groups the datasets of each pathogen, in the order the pathogens first appear", () => {
    const list = [
      dataset("dengue-all-E", "dengue"),
      dataset("measles-n450", "measles"),
      dataset("dengue-denv1-genome", "dengue"),
      dataset("sars-cov-2-vietnam", "sars-cov-2"),
    ];

    expect(byPathogen(list).map((group) => group.map((one) => one.slug))).toEqual([
      ["dengue-all-E", "dengue-denv1-genome"],
      ["measles-n450"],
      ["sars-cov-2-vietnam"],
    ]);
    expect(byPathogen([])).toEqual([]);
  });
});

describe("getPlacements", () => {
  /**
   * Máy chủ giả trả tip tạm theo trang; `buildOf(lần gọi)` là build hiện hành ở lần gọi đó. Mỗi build có tip tạm
   * riêng (mã mẫu mang số build), nên một trang của build cũ lẫn vào kết quả thì lộ ra.
   */
  function pages(total: number, buildOf: (call: number) => number = () => 7) {
    let call = 0;
    const fetch = vi.fn(async (path: string) => {
      const query = new URL(path, "http://127.0.0.1").searchParams;
      const limit = Number(query.get("limit"));
      const offset = Number(query.get("offset"));
      const buildId = buildOf(call++);
      const ids = Array.from({ length: total }, (_, index) => `S${buildId}${String(index).padStart(6, "0")}`);
      const body = {
        buildId,
        items: ids.slice(offset, offset + limit).map((internalId) => ({ internalId })),
        total,
        limit,
        offset,
      };
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetch);
    return fetch;
  }

  it("reads every page, so a tree with more provisional tips than one page shows them all", async () => {
    const fetch = pages(1201);

    const placements = await getPlacements("dengue-denv1", false);

    expect(placements.buildId).toBe(7);
    expect(placements.items).toHaveLength(1201);
    expect(new Set(placements.items.map((item) => item.internalId)).size).toBe(1201);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("starts again from the first page when the current build changes between two pages", async () => {
    pages(700, (call) => (call === 0 ? 7 : 8));

    const placements = await getPlacements("dengue-denv1", false);

    expect(placements.buildId).toBe(8);
    // Đúng mọi tip của build mới, theo thứ tự, mỗi tip một lần: không giữ trang nào đọc trước khi build đổi.
    expect(placements.items.map((item) => item.internalId)).toEqual(
      Array.from({ length: 700 }, (_, index) => `S8${String(index).padStart(6, "0")}`),
    );
  });
});

describe("unpublished samples (Phase 38)", () => {
  const SAMPLE = { displayName: "Mẫu", collectionDate: "2024", unitCode: "vn63:ha-noi", host: null, fasta: ">a\nACGT" };
  const bodies = (fetch: ReturnType<typeof answer>) =>
    fetch.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string));

  it("keeps a sample or a batch unpublished unless the lab chose to publish it", async () => {
    const fetch = answer(201, { items: [], submitted: 0, refused: 0 });
    const texts = { fasta: ">a\nACGT", metadata: "name\n" };

    await submitSample(SAMPLE);
    await submitSample(SAMPLE, { publish: true });
    await submitBatch(texts);
    await submitBatch(texts, [], true);

    expect(bodies(fetch).map((body) => body.publish)).toEqual([false, true, false, true]);
  });

  it("asks for the samples only the logged-in account may see on every page, and never for a guest", async () => {
    const fetch = answer(200, { buildId: 7, items: [], total: 0, limit: 500, offset: 0 });

    await getPlacements("dengue-denv1", true);
    await getPlacements("dengue-denv1", false);

    const scopes = fetch.mock.calls.map(([path]) => new URL(path, "http://127.0.0.1").searchParams.get("scope"));
    expect(scopes).toEqual(["mine", null]);
  });

  it("publishes a sample by its id", async () => {
    const fetch = answer(204);

    await publishSample("S0000123");

    expect(fetch.mock.calls[0][0]).toBe("/api/submissions/S0000123/publish");
    expect((fetch.mock.calls[0][1] as RequestInit).method).toBe("POST");
  });
});
