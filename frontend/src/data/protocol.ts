import type { Column } from "../tree/columns";
import type { Entropy } from "../tree/entropy";
import type { Frequencies } from "../tree/frequencies";
import type { Mutations } from "../tree/mutations";
import type { Tree } from "../tree/parse";
import type { DatasetMeta, Manifest, TipInfo } from "./load";

/** Thông điệp main thread gửi cho worker. */
export type Request =
  | { type: "open"; manifestUrl: string }
  | { type: "column"; key: string }
  | { type: "mutations" }
  | { type: "frequencies" }
  | { type: "entropy" };

/**
 * Thông điệp worker gửi về. Sau "open", worker gửi lần lượt `manifest`, `tree`, rồi `tips`: cây về trước để
 * khung hình đầu tiên không phải chờ tên hiển thị của từng mẫu.
 */
export type Reply =
  | { type: "manifest"; manifest: Manifest }
  | { type: "tree"; tree: Tree; milliseconds: { fetch: number; parse: number } }
  | { type: "tips"; tips: TipInfo }
  | { type: "meta"; meta: DatasetMeta }
  | { type: "column"; key: string; column: Column }
  | { type: "mutations"; mutations: Mutations }
  /** `null`: build không có tần suất. */
  | { type: "frequencies"; frequencies: Frequencies | null }
  | { type: "entropy"; entropy: Entropy }
  | {
      type: "error";
      about: "dataset" | "column" | "mutations" | "frequencies" | "entropy";
      key?: string;
      message: string;
    };
