/// <reference lib="webworker" />
/**
 * Web Worker tải và phân tích dữ liệu của một dataset.
 *
 * Tải JSON, kiểm tra và dựng typed array đều chạy ở đây, ngoài main thread; kết quả được chuyển về bằng
 * transfer (đổi chủ buffer, không sao chép). Main thread chỉ còn việc vẽ.
 */
import type { TreeShape } from "../tree/columns";
import { computeDiversity, prepareDiversity, type PreparedDiversity } from "../tree/diversity";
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
/** Bản sao mảng cha của cây, để tính đa dạng theo các tip đang hiện (Phase 39). */
let parent: Int32Array | null = null;
/** Đột biến đã gom theo gen và vị trí, giữ lại ở worker sau khi đã gửi về main thread. */
let prepared: Promise<PreparedDiversity> | null = null;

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
  parent = tree.parent.slice();
  prepared = null;
  const milliseconds = { fetch: fetched - started, parse: performance.now() - fetched };
  reply({ type: "tree", tree, milliseconds }, treeBuffers(tree));

  // Cây đã vẽ được: `tips.json` hỏng chỉ thiếu tên hiển thị và ghi công, có nút thử lại (P67, C4).
  tips().catch((error) => reply({ type: "error", about: "tips", message: text(error) }));
  // Byline và footer cần `meta.json`; không đọc được thì trang vẫn dùng được, chỉ thiếu các dòng đó.
  loadMeta(fetchJson, url, manifest).then(
    (meta) => reply({ type: "meta", meta }),
    () => undefined,
  );
}

async function tips(): Promise<void> {
  if (!manifest) throw new Error("No dataset is open");
  reply({ type: "tips", tips: await loadTips(fetchJson, manifestUrl, manifest) });
}

async function column(key: string): Promise<void> {
  if (!manifest || !shape) throw new Error("No dataset is open");
  const loaded = await loadColumn(fetchJson, manifestUrl, manifest, shape, key);
  reply({ type: "column", key, column: loaded }, columnBuffers(loaded));
}

async function mutations(): Promise<void> {
  if (!manifest || !shape || !parent) throw new Error("No dataset is open");
  const { tipNode } = shape;
  const tree = parent;
  const loading = loadMutations(fetchJson, manifestUrl, manifest, shape.nodeCount);
  prepared = loading.then((loaded) => prepareDiversity(loaded, tree, tipNode));
  // Một lần tải hỏng không giữ chỗ: lần yêu cầu đa dạng sau tải lại.
  prepared.catch(() => (prepared = null));
  reply({ type: "mutations", mutations: await loading });
}

async function diversity(id: number, gene: string, tipVisible: Uint8Array): Promise<void> {
  if (!prepared) await mutations();
  const result = computeDiversity(await prepared!, gene, tipVisible);
  reply(
    { type: "diversity", id, gene, diversity: result },
    result ? [result.positions.buffer, result.entropy.buffer, result.events.buffer] : [],
  );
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
  } else if (request.type === "tips") {
    tips().catch((error) => reply({ type: "error", about: "tips", message: text(error) }));
  } else if (request.type === "mutations") {
    mutations().catch((error) => reply({ type: "error", about: "mutations", message: text(error) }));
  } else if (request.type === "frequencies") {
    frequencies().catch((error) => reply({ type: "error", about: "frequencies", message: text(error) }));
  } else if (request.type === "entropy") {
    entropy().catch((error) => reply({ type: "error", about: "entropy", message: text(error) }));
  } else if (request.type === "diversity") {
    diversity(request.id, request.gene, request.tipVisible).catch((error) =>
      reply({ type: "error", about: "diversity", message: text(error) }),
    );
  } else {
    column(request.key).catch((error) =>
      reply({ type: "error", about: "column", key: request.key, message: text(error) }),
    );
  }
};
