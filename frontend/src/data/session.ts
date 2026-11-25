import type { Column } from "../tree/columns";
import type { Entropy, GeneEntropy } from "../tree/entropy";
import type { Frequencies } from "../tree/frequencies";
import type { Mutations } from "../tree/mutations";
import type { Tree } from "../tree/parse";
import type { DatasetMeta, Manifest, TipInfo } from "./load";
import type { Reply, Request } from "./protocol";

/**
 * Dữ liệu của dataset đang mở, nằm ngoài React.
 *
 * React chỉ nhận một "ảnh chụp" nhỏ (các tham chiếu tới cây, cột, và một số phiên bản tăng dần) qua
 * `useSyncExternalStore`; typed array của cây không bao giờ đi qua state hay props để bị so sánh hay sao chép.
 */
export interface DatasetSnapshot {
  status: "loading" | "ready" | "error";
  error: string | null;
  manifest: Manifest | null;
  tree: Tree | null;
  tips: TipInfo | null;
  /** `tips.json` tải không được (cây vẫn dùng được; P67, C4); `null` khi chưa có lỗi. */
  tipsError: string | null;
  /** Byline, footer, banner của bản publish; `null` khi chưa đọc được. */
  meta: DatasetMeta | null;
  /** Các cột đã tải. Map được thay bằng bản mới mỗi khi có thêm cột, để React nhận ra thay đổi. */
  columns: ReadonlyMap<string, Column>;
  /** Các cột tải không được, kèm thông báo lỗi; một cột rời khỏi đây khi được yêu cầu tải lại. */
  columnErrors: ReadonlyMap<string, string>;
  /** Đột biến của cây; `null` khi chưa được yêu cầu, đang tải, hoặc tải không được (`mutationsError`). */
  mutations: Mutations | null;
  mutationsError: string | null;
  /**
   * Tần suất của từng tip: `undefined` khi chưa được yêu cầu hoặc đang tải, `null` khi build không có tần suất,
   * hoặc tải không được (`frequenciesError`).
   */
  frequencies: Frequencies | null | undefined;
  frequenciesError: string | null;
  /** Đa dạng theo vị trí; `null` khi chưa được yêu cầu, đang tải, hoặc tải không được (`entropyError`). */
  entropy: Entropy | null;
  entropyError: string | null;
  /** Đa dạng tính lại trên các tip đang hiện (Phase 39), của lần yêu cầu mới nhất; `null` khi chưa có. */
  diversity: { gene: string; data: GeneEntropy | null } | null;
  diversityError: string | null;
  /** Thời gian tải và dựng cây trong worker (mili giây), để hiện thị và đo. */
  milliseconds: { fetch: number; parse: number } | null;
}

const EMPTY: DatasetSnapshot = {
  status: "loading",
  error: null,
  manifest: null,
  tree: null,
  tips: null,
  tipsError: null,
  meta: null,
  columns: new Map(),
  columnErrors: new Map(),
  mutations: null,
  mutationsError: null,
  frequencies: undefined,
  frequenciesError: null,
  entropy: null,
  entropyError: null,
  diversity: null,
  diversityError: null,
  milliseconds: null,
};

export class DatasetSession {
  private snapshot: DatasetSnapshot = EMPTY;
  private listeners = new Set<() => void>();
  private requested = new Set<string>();
  private mutationsRequested = false;
  private frequenciesRequested = false;
  private entropyRequested = false;
  private diversityAsked = 0;
  private worker: Worker;

  constructor(manifestUrl: string) {
    this.worker = new Worker(new URL("./loader.worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (event: MessageEvent<Reply>) => this.receive(event.data);
    this.worker.onerror = (event) => this.update({ status: "error", error: event.message || "Worker failed" });
    this.send({ type: "open", manifestUrl });
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): DatasetSnapshot => this.snapshot;

  /** Yêu cầu tải một cột; gọi nhiều lần cho cùng một cột chỉ tải một lần. */
  requestColumn(key: string): void {
    if (this.requested.has(key)) return;
    this.requested.add(key);
    if (this.snapshot.columnErrors.has(key)) {
      const columnErrors = new Map(this.snapshot.columnErrors);
      columnErrors.delete(key);
      this.update({ columnErrors });
    }
    this.send({ type: "column", key });
  }

  /** Tải các cột (nếu chưa có) và chờ tới khi có đủ; một cột tải không được thì lời hứa bị từ chối. */
  loadColumns(keys: readonly string[]): Promise<Column[]> {
    return new Promise((resolve, reject) => {
      const check = () => {
        const { columns, columnErrors } = this.snapshot;
        const failed = keys.find((key) => columnErrors.has(key));
        if (failed !== undefined) {
          stop();
          reject(new Error(columnErrors.get(failed)));
        } else if (keys.every((key) => columns.has(key))) {
          stop();
          resolve(keys.map((key) => columns.get(key)!));
        }
      };
      const stop = this.subscribe(check);
      for (const key of keys) this.requestColumn(key);
      check();
    });
  }

  /** Tải lại `tips.json` sau một lần hỏng. */
  retryTips(): void {
    if (this.snapshot.tipsError === null) return;
    this.update({ tipsError: null });
    this.send({ type: "tips" });
  }

  /** Yêu cầu tải đột biến (lần đầu người xem rê chuột vào nhánh hay mở bảng của tip); chỉ tải một lần. */
  requestMutations(): void {
    if (this.mutationsRequested) return;
    this.mutationsRequested = true;
    if (this.snapshot.mutationsError) this.update({ mutationsError: null });
    this.send({ type: "mutations" });
  }

  /** Yêu cầu tải tần suất (lần đầu panel tần suất mở); chỉ tải một lần. */
  requestFrequencies(): void {
    if (this.frequenciesRequested) return;
    this.frequenciesRequested = true;
    if (this.snapshot.frequenciesError) this.update({ frequenciesError: null });
    this.send({ type: "frequencies" });
  }

  /** Yêu cầu tải đa dạng theo vị trí (lần đầu panel entropy mở); chỉ tải một lần. */
  requestEntropy(): void {
    if (this.entropyRequested) return;
    this.entropyRequested = true;
    if (this.snapshot.entropyError) this.update({ entropyError: null });
    this.send({ type: "entropy" });
  }

  /**
   * Yêu cầu tính đa dạng của `gene` trên các tip có `tipVisible` khác 0, trong worker. Chỉ câu trả lời của yêu cầu mới
   * nhất được giữ. Mặt nạ được sao chép rồi chuyển đi, mảng của bên gọi giữ nguyên.
   */
  requestDiversity(gene: string, tipVisible: Uint8Array): void {
    this.diversityAsked += 1;
    const copy = tipVisible.slice();
    this.worker.postMessage({ type: "diversity", id: this.diversityAsked, gene, tipVisible: copy } satisfies Request, [
      copy.buffer,
    ]);
  }

  dispose(): void {
    this.worker.terminate();
    this.listeners.clear();
  }

  private send(request: Request): void {
    this.worker.postMessage(request);
  }

  private update(patch: Partial<DatasetSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }

  private receive(reply: Reply): void {
    switch (reply.type) {
      case "manifest":
        this.update({ manifest: reply.manifest });
        break;
      case "tree":
        this.update({ tree: reply.tree, milliseconds: reply.milliseconds, status: "ready" });
        break;
      case "tips":
        this.update({ tips: reply.tips });
        break;
      case "meta":
        this.update({ meta: reply.meta });
        break;
      case "column": {
        const columns = new Map(this.snapshot.columns);
        columns.set(reply.key, reply.column);
        this.update({ columns });
        break;
      }
      case "mutations":
        this.update({ mutations: reply.mutations });
        break;
      case "frequencies":
        this.update({ frequencies: reply.frequencies });
        break;
      case "entropy":
        this.update({ entropy: reply.entropy });
        break;
      case "diversity":
        if (reply.id === this.diversityAsked) {
          this.update({ diversity: { gene: reply.gene, data: reply.diversity }, diversityError: null });
        }
        break;
      case "error":
        if (reply.about === "dataset") {
          this.update({ status: "error", error: reply.message });
        } else if (reply.about === "tips") {
          this.update({ tipsError: reply.message });
        } else if (reply.about === "mutations") {
          // Cho thử lại ở lần cần tới sau.
          this.mutationsRequested = false;
          this.update({ mutationsError: reply.message });
        } else if (reply.about === "frequencies") {
          this.frequenciesRequested = false;
          this.update({ frequenciesError: reply.message });
        } else if (reply.about === "entropy") {
          this.entropyRequested = false;
          this.update({ entropyError: reply.message });
        } else if (reply.about === "diversity") {
          this.update({ diversityError: reply.message });
        } else if (reply.key) {
          // Cây vẫn dùng được nên không chuyển cả phiên sang trạng thái lỗi; ghi lỗi riêng cho cột này để
          // giao diện báo cho người xem và cho thử lại.
          this.requested.delete(reply.key);
          const columnErrors = new Map(this.snapshot.columnErrors);
          columnErrors.set(reply.key, reply.message);
          this.update({ columnErrors });
        }
        break;
    }
  }
}
