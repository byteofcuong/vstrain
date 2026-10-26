/// <reference lib="webworker" />
/**
 * Web Worker tải và phân tích dữ liệu của một dataset.
 *
 * Tải JSON, kiểm tra và dựng typed array đều chạy ở đây, ngoài main thread; kết quả được chuyển về bằng
 * transfer (đổi chủ buffer, không sao chép). Main thread chỉ còn việc vẽ.
 */
import type { TreeShape } from "../tree/columns";
import {
  buildTree,
  columnBuffers,
  fetchJson,
  fileUrl,
  loadColumn,
  loadEntropy,
  loadFrequencies,
  loadManifest,
  loadMeta,
  loadMutations,
  loadTips,
  treeBuffers,
  type Manifest,
} from "./load";
import type { Reply, Request } from "./protocol";

declare const self: DedicatedWorkerGlobalScope;

let manifestUrl = "";
let manifest: Manifest | null = null;
/** Bản sao cấu trúc cây giữ lại ở worker, cần để dựng cột theo node sau khi cây đã được chuyển đi. */
let shape: TreeShape | null = null;

function reply(message: Reply, transfer: Transferable[] = []): void {
  self.postMessage(message, transfer);
}

function text(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function open(url: string): Promise<void> {
  manifestUrl = url;
  manifest = await loadManifest(fetchJson, url);
  reply({ type: "manifest", manifest });

  const started = performance.now();
  const file = await fetchJson(fileUrl(url, manifest.files.tree.path));
  const fetched = performance.now();
  const tree = buildTree(file, manifest);
  shape = { nodeCount: tree.nodeCount, tipCount: tree.tipCount, tipNode: tree.tipNode.slice() };
  const milliseconds = { fetch: fetched - started, parse: performance.now() - fetched };
  reply({ type: "tree", tree, milliseconds }, treeBuffers(tree));

  reply({ type: "tips", tips: await loadTips(fetchJson, url, manifest) });
  // Byline và footer cần `meta.json`; không đọc được thì trang vẫn dùng được, chỉ thiếu các dòng đó.
  loadMeta(fetchJson, url, manifest).then(
    (meta) => reply({ type: "meta", meta }),
    () => undefined,
  );
}

async function column(key: string): Promise<void> {
  if (!manifest || !shape) throw new Error("No dataset is open");
  const loaded = await loadColumn(fetchJson, manifestUrl, manifest, shape, key);
  reply({ type: "column", key, column: loaded }, columnBuffers(loaded));
}

async function mutations(): Promise<void> {
  if (!manifest || !shape) throw new Error("No dataset is open");
  reply({ type: "mutations", mutations: await loadMutations(fetchJson, manifestUrl, manifest, shape.nodeCount) });
}

async function frequencies(): Promise<void> {
  if (!manifest || !shape) throw new Error("No dataset is open");
  const loaded = await loadFrequencies(fetchJson, manifestUrl, manifest, shape.tipCount);
  reply({ type: "frequencies", frequencies: loaded }, loaded ? [loaded.pivots.buffer, loaded.values.buffer] : []);
}

async function entropy(): Promise<void> {
  if (!manifest) throw new Error("No dataset is open");
  reply({ type: "entropy", entropy: await loadEntropy(fetchJson, manifestUrl, manifest) });
}

self.onmessage = (event: MessageEvent<Request>) => {
  const request = event.data;
  if (request.type === "open") {
    open(request.manifestUrl).catch((error) => reply({ type: "error", about: "dataset", message: text(error) }));
  } else if (request.type === "mutations") {
    mutations().catch((error) => reply({ type: "error", about: "mutations", message: text(error) }));
  } else if (request.type === "frequencies") {
    frequencies().catch((error) => reply({ type: "error", about: "frequencies", message: text(error) }));
  } else if (request.type === "entropy") {
    entropy().catch((error) => reply({ type: "error", about: "entropy", message: text(error) }));
  } else {
    column(request.key).catch((error) =>
      reply({ type: "error", about: "column", key: request.key, message: text(error) }),
    );
  }
};
