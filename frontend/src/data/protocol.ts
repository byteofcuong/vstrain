import type { Column } from "../tree/columns";
import type { Entropy, GeneEntropy } from "../tree/entropy";
import type { Frequencies } from "../tree/frequencies";
import type { Mutations } from "../tree/mutations";
import type { Tree } from "../tree/parse";
import type { DatasetMeta, Manifest, TipInfo } from "./load";

/** Thông điệp main thread gửi cho worker. */
export type Request =
  | { type: "open"; manifestUrl: string }
  | { type: "column"; key: string }
  /** Tải lại `tips.json` sau một lần hỏng (P67, C4). */
  | { type: "tips" }
  | { type: "mutations" }
  | { type: "frequencies" }
  | { type: "entropy" }
  /** Đa dạng của `gene` trên các tip có `tipVisible` khác 0 (Phase 39); `id` để bỏ câu trả lời của yêu cầu cũ. */
  | { type: "diversity"; id: number; gene: string; tipVisible: Uint8Array };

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
  /** `null`: cây không có gen đó. */
  | { type: "diversity"; id: number; gene: string; diversity: GeneEntropy | null }
  | {
      type: "error";
      about: "dataset" | "tips" | "column" | "mutations" | "frequencies" | "entropy" | "diversity";
      key?: string;
      message: string;
    };
