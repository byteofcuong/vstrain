import { describe, expect, it } from "vitest";

// Tên của sản phẩm (`specs/SPEC-doi-ten.md`, ADR-014). Tên cũ được ghép từ hai nửa để chính file này không chứa nó.
const OLD = "viet" + "strain";
const OLD_DISPLAY = "Viet" + "Strain";

const glob = (files: Record<string, string>) => files;

// Mã của backend, frontend và cách triển khai.
const CODE = glob(
  import.meta.glob(
    [
      "../../backend/app/**/*.py",
      "../../backend/tests/**/*.py",
      "../../backend/migrations/**/*.py",
      "../../backend/*.{toml,ini,txt}",
      "../../deploy/**/*.{yml,conf,template,sh,Dockerfile}",
      "!../../deploy/backup/**",
      "./**/*.{ts,tsx,css}",
      "../e2e/**/*.{ts,mjs}",
      "../scripts/**/*.mjs",
      "../{index.html,package.json,package-lock.json,vite.config.ts,eslint.config.js}",
      "../playwright*.config.ts",
    ],
    { query: "?raw", import: "default", eager: true },
  ),
);

// Tài liệu của repo.
const DOCS = glob(
  import.meta.glob(["../../*.md", "../../docs/**/*.md", "../../specs/**/*.md"], {
    query: "?raw",
    import: "default",
    eager: true,
  }),
);

// Các dạng của tên cũ được giữ vì chúng là tên của database và dữ liệu: user, mật khẩu, tên database, project
// Compose (tên volume), database của test.
const KEPT = [
  new RegExp(`${OLD}:${OLD}@db(?::5432)?/${OLD}`, "g"),
  // Bản triển khai: cùng user và database, mật khẩu lấy từ deploy/.env (Phase 64).
  new RegExp(`${OLD}:\\$\\{VS_DB_PASSWORD[^}]*\\}@db:5432/${OLD}`, "g"),
  new RegExp(`(?:POSTGRES_USER|POSTGRES_PASSWORD|POSTGRES_DB|PGUSER|PGPASSWORD|PGDATABASE): ${OLD}\\b`, "g"),
  new RegExp(`-[Ud] ${OLD}\\b`, "g"),
  new RegExp(`"-[Ud]", "${OLD}"`, "g"),
  new RegExp(`^name: ${OLD}$`, "gm"),
  // Tên project của stack phát triển, để lớp chặn của test đầu-cuối từ chối nó (Phase 51).
  new RegExp(`DEV_PROJECT = "${OLD}"`, "g"),
  new RegExp(`db/${OLD}\\b`, "g"),
  new RegExp(`${OLD}_(?:test|restore|old)\\b`, "g"),
  // Thư mục mount của service `backup`.
  new RegExp(`/opt/${OLD}\\b`, "g"),
  // Tên package của frontend và backend (người dùng không đổi `package.json`, `pyproject.toml`).
  new RegExp(`${OLD}-(?:frontend|backend)\\b`, "g"),
];

// Tài liệu được nhắc tên hiển thị cũ: quyết định đổi tên.
const MAY_NAME_OLD = [/ADR-014-ten-vstrain\.md$/];

function leftovers(files: Record<string, string>, strip: (text: string) => string, pattern: RegExp): string[] {
  return Object.entries(files)
    .filter(([path]) => !path.endsWith("/name.test.ts"))
    .flatMap(([path, text]) =>
      strip(text)
        .split("\n")
        .map((line, index) => [line, index] as const)
        .filter(([line]) => pattern.test(line))
        .map(([line, index]) => `${path.replace(/^(\.\.\/)+/, "")}:${index + 1}: ${line.trim()}`),
    );
}

describe("the product name (R1)", () => {
  it("finds the code it checks", () => {
    expect(Object.keys(CODE).some((path) => path.endsWith("backend/app/main.py"))).toBe(true);
    expect(Object.keys(CODE).some((path) => path.endsWith("deploy/docker-compose.yml"))).toBe(true);
    expect(Object.keys(CODE)).toContain("./i18n.ts");
    expect(Object.keys(CODE)).toContain("../e2e/support.ts");
    expect(Object.keys(DOCS).some((path) => path.endsWith("README.md"))).toBe(true);
  });

  it("leaves the old name in the code only where it names the database and its data", () => {
    const strip = (text: string) => KEPT.reduce((kept, pattern) => kept.replace(pattern, ""), text);
    expect(leftovers(CODE, strip, new RegExp(OLD, "i"))).toEqual([]);
  });

  it("shows the old display name nowhere but in the decision that changed it", () => {
    const docs = Object.fromEntries(
      Object.entries(DOCS).filter(([path]) => !MAY_NAME_OLD.some((allowed) => allowed.test(path))),
    );
    expect(leftovers({ ...CODE, ...docs }, (text) => text, new RegExp(OLD_DISPLAY))).toEqual([]);
  });
});
