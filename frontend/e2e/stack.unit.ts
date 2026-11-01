import { describe, expect, it } from "vitest";

import { DATABASE, DEV_PROJECT, FILES, HTTPS_FILES, PROJECT, composeArgs, sqlArgs } from "./stack.mjs";

// Lớp chặn của stack test đầu-cuối (`specs/SPEC-e2e-co-lap.md`, E6). Chỉ kiểm tham số được dựng ra, không chạy
// lệnh Docker nào: một test "đỏ trước" ở đây không được phép chạm vào stack thật (bẫy của Phase 22).
describe("the end-to-end stack guard (E6)", () => {
  it("names the end-to-end project and its override file in every command", () => {
    const args = composeArgs();
    expect(args.slice(0, 3)).toEqual(["compose", "-p", "vstrain-e2e"]);
    expect(args.filter((arg) => arg.endsWith("docker-compose.e2e.yml"))).toHaveLength(1);
    expect(composeArgs(HTTPS_FILES).filter((arg) => arg.endsWith("docker-compose.e2e-https.yml"))).toHaveLength(1);
  });

  it("refuses the development project and file sets without the end-to-end override", () => {
    expect(() => composeArgs(FILES, DEV_PROJECT)).toThrow(/vstrain-e2e/);
    expect(() => composeArgs(["docker-compose.yml"])).toThrow(/docker-compose\.e2e\.yml/);
    expect(() => composeArgs(["docker-compose.yml", "docker-compose.https.yml"])).toThrow();
  });

  it("queries the end-to-end database, never the development one", () => {
    expect(PROJECT).toBe("vstrain-e2e");
    expect(DATABASE).toBe("vstrain_e2e");
    const args = sqlArgs("SELECT 1");
    expect(args).toEqual([
      "exec",
      "-T",
      "db",
      "psql",
      "-U",
      "vstrain_e2e",
      "-d",
      "vstrain_e2e",
      "-At",
      "-F",
      "\t",
      "-c",
      "SELECT 1",
    ]);
    expect(args).not.toContain(DEV_PROJECT);
  });
});
