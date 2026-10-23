import { describe, expect, it } from "vitest";

import { smallTree } from "./fixtures";
import {
  branchMutations,
  changesFromRoot,
  MutationFormatError,
  parseMutations,
  summarizeBranch,
  summarizeChanges,
  type MutationFile,
} from "./mutations";
import { parseTree } from "./parse";

const tree = parseTree(smallTree());

/**
 * Đột biến trên cây nhỏ của `fixtures.ts` (0 gốc; 1 A → 2 a1, 3 a2; 4 B → 5 b1, 6 b2, 7 b3):
 * - vị trí 10: A→G ở A, G→A ở a1 (a1 trở về trạng thái của gốc);
 * - vị trí 20: C→T ở cả A và B (homoplasy), T→C ở b2 (trở về gốc);
 * - a1 mất base 30, a2 có N ở 40 và một undeletion ở 50;
 * - gen E: K5R ở A và B (homoplasy aa), K7X ở b2 (aa không xác định, không hiện).
 */
function file(): MutationFile {
  return {
    genes: ["nuc", "E"],
    nodes: [
      [1, { nuc: ["A10G", "C20T"], E: ["K5R"] }],
      [2, { nuc: ["G10A", "T30-"] }],
      [3, { nuc: ["C40N", "-50A"] }],
      [4, { nuc: ["C20T"], E: ["K5R"] }],
      [6, { nuc: ["T20C"], E: ["K7X"] }],
    ],
    rootSequence: { nuc: "ACGT", E: "MKV" },
  };
}

const mutations = parseMutations(file(), tree.nodeCount);

describe("đột biến trên một nhánh", () => {
  it("một đột biến xuất hiện ở hơn một nhánh là homoplasy, còn lại là duy nhất", () => {
    const branch = branchMutations(mutations, tree.parent, 1);

    expect(branch.nuc.homoplasies).toEqual(["C20T"]);
    expect(branch.nuc.unique).toEqual(["A10G"]);
    expect(branch.E.homoplasies).toEqual(["K5R"]);
  });

  it("đột biến đưa vị trí về trạng thái của gốc vừa nằm ở loại của nó vừa được đếm là trở về gốc", () => {
    const branch = branchMutations(mutations, tree.parent, 2);

    expect(branch.nuc.unique).toEqual(["G10A"]);
    expect(branch.nuc.reversionsToRoot).toEqual(["G10A"]);
    expect(branch.nuc.gaps).toEqual(["T30-"]);
  });

  it("undeletion, N, gap đứng riêng và không bao giờ là homoplasy hay trở về gốc", () => {
    const branch = branchMutations(mutations, tree.parent, 3);

    expect(branch.nuc.ns).toEqual(["C40N"]);
    expect(branch.nuc.undeletions).toEqual(["-50A"]);
    expect(branch.nuc.unique).toEqual([]);
    expect(branch.nuc.reversionsToRoot).toEqual([]);
  });

  it("trở về gốc tính theo cả đường từ gốc, kể cả khi bước trước là homoplasy", () => {
    const branch = branchMutations(mutations, tree.parent, 6);

    expect(branch.nuc.unique).toEqual(["T20C"]);
    expect(branch.nuc.reversionsToRoot).toEqual(["T20C"]);
  });

  it("undeletion trả vị trí về trạng thái của gốc không được tính là trở về gốc (như Auspice)", () => {
    // Gốc có A ở vị trí 50; A mất nó, a2 có lại A.
    const undeleted = parseMutations(
      {
        genes: ["nuc"],
        nodes: [
          [1, { nuc: ["A50-"] }],
          [3, { nuc: ["-50A"] }],
        ],
        rootSequence: {},
      },
      tree.nodeCount,
    );

    const branch = branchMutations(undeleted, tree.parent, 3);
    expect(branch.nuc.undeletions).toEqual(["-50A"]);
    expect(branch.nuc.reversionsToRoot).toEqual([]);
  });

  it("nhánh không có đột biến cho kết quả rỗng; aa kết thúc bằng X được giữ trong dữ liệu để giao diện tự bỏ", () => {
    expect(branchMutations(mutations, tree.parent, 5)).toEqual({});
    expect(branchMutations(mutations, tree.parent, 6).E.unique).toEqual(["K7X"]);
  });
});

describe("thay đổi từ gốc tới một tip", () => {
  it("gom các bước ở cùng vị trí: trạng thái đầu là của gốc, trạng thái cuối là của tip", () => {
    const changes = changesFromRoot(mutations, tree.parent, 2);

    // Vị trí 10: A→G→A là trở về gốc; 20: chỉ C→T ở A; 30: gap.
    expect(changes.nuc.reversionsToRoot).toEqual(["A10A"]);
    expect(changes.nuc.changes).toEqual(["C20T"]);
    expect(changes.nuc.gaps).toEqual(["T30-"]);
    expect(changes.E.changes).toEqual(["K5R"]);
  });

  it("N là loại riêng, và vị trí đổi rồi đổi lại trên nhánh khác vẫn đúng", () => {
    expect(changesFromRoot(mutations, tree.parent, 3).nuc.ns).toEqual(["C40N"]);
    const b2 = changesFromRoot(mutations, tree.parent, 6);
    expect(b2.nuc.reversionsToRoot).toEqual(["C20C"]);
    expect(b2.nuc.changes).toEqual([]);
  });

  it("vị trí được liệt kê theo thứ tự tăng dần", () => {
    const many = parseMutations(
      { genes: ["nuc"], nodes: [[1, { nuc: ["A300G", "A9G", "A45G"] }]], rootSequence: {} },
      tree.nodeCount,
    );
    expect(changesFromRoot(many, tree.parent, 2).nuc.changes).toEqual(["A9G", "A45G", "A300G"]);
  });
});

describe("đọc mutations.json", () => {
  it("đếm số lần mỗi đột biến xuất hiện trên cây", () => {
    expect(mutations.observed.get("nuc:C20T")).toBe(2);
    expect(mutations.observed.get("E:K5R")).toBe(2);
    expect(mutations.observed.get("nuc:A10G")).toBe(1);
  });

  it.each([
    ["node ngoài cây", { genes: ["nuc"], nodes: [[8, { nuc: ["A1G"] }]], rootSequence: {} }],
    ["node âm", { genes: ["nuc"], nodes: [[-1, { nuc: ["A1G"] }]], rootSequence: {} }],
    ["gen không khai báo", { genes: ["nuc"], nodes: [[1, { E: ["K1R"] }]], rootSequence: {} }],
    ["đột biến sai dạng", { genes: ["nuc"], nodes: [[1, { nuc: ["A1"] }]], rootSequence: {} }],
    ["vị trí không phải số", { genes: ["nuc"], nodes: [[1, { nuc: ["AxG"] }]], rootSequence: {} }],
    ["thiếu danh sách node", { genes: ["nuc"], rootSequence: {} }],
    ["mục node không phải object", { genes: ["nuc"], nodes: [[1, null]], rootSequence: {} }],
    ["đột biến của gen không phải danh sách", { genes: ["nuc"], nodes: [[1, { nuc: "A1G" }]], rootSequence: {} }],
    ["mục node không phải cặp", { genes: ["nuc"], nodes: [1], rootSequence: {} }],
  ])("từ chối file hỏng: %s", (_, broken) => {
    expect(() => parseMutations(broken as unknown as MutationFile, tree.nodeCount)).toThrow(MutationFormatError);
  });
});

describe("tóm tắt cho tooltip, như Auspice", () => {
  it("nhánh: tối đa 5 đột biến nt mỗi loại, phần thừa thành số; gap thành số vùng và số base", () => {
    const many = parseMutations(
      {
        genes: ["nuc", "E", "NS1"],
        nodes: [
          [
            1,
            {
              nuc: ["A1G", "A2G", "A3G", "A4G", "A5G", "A6G", "A7G", "C20-", "C21-", "C22-", "T40-"],
              E: ["K1R", "K2R", "K3R", "K4R", "K5X"],
              NS1: ["M1X"],
            },
          ],
        ],
        rootSequence: {},
      },
      tree.nodeCount,
    );

    const summary = summarizeBranch(branchMutations(many, tree.parent, 1), many.genes);

    expect(summary.unique).toEqual({ shown: ["A1G", "A2G", "A3G", "A4G", "A5G"], more: 2 });
    expect(summary.gaps).toEqual({ regions: 2, bases: 4 });
    // aa: bỏ đột biến kết thúc bằng X; gen chỉ có X thì không có mặt; 3 đột biến mỗi gen.
    expect(summary.aa).toEqual([{ gene: "E", shown: ["K1R", "K2R", "K3R"], more: 1 }]);
    expect(summary.homoplasies).toEqual({ shown: [], more: 0 });
  });

  it("nhánh: homoplasy, trở về gốc, N theo thứ tự gen của file", () => {
    const summary = summarizeBranch(branchMutations(mutations, tree.parent, 1), mutations.genes);
    expect(summary.homoplasies.shown).toEqual(["C20T"]);
    expect(summary.aa).toEqual([{ gene: "E", shown: ["K5R"], more: 0 }]);

    const a2 = summarizeBranch(branchMutations(mutations, tree.parent, 3), mutations.genes);
    expect(a2.ns).toEqual({ regions: 1, bases: 1 });
    expect(a2.undeletions).toEqual({ regions: 1, bases: 1 });
    expect(summarizeBranch(branchMutations(mutations, tree.parent, 2), mutations.genes).reversions).toBe(1);
  });

  it("nhánh không có trong file: không có đột biến nào", () => {
    const summary = summarizeBranch({}, mutations.genes);
    expect(summary.unique.shown).toEqual([]);
    expect(summary.aa).toEqual([]);
  });

  it("tip: đếm thay đổi, trở về gốc, gap, N so với gốc cây, riêng nt và aa", () => {
    expect(summarizeChanges(changesFromRoot(mutations, tree.parent, 2))).toEqual({
      nt: { changes: 1, reversions: 1, gaps: 1, ns: 0 },
      aa: { changes: 1, reversions: 0, gaps: 0 },
    });
  });
});
