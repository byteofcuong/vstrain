import type { Confidence } from "./tree/confidence";
import type { DateCaveat } from "./tree/dateNote";
import type { IdenticalSample } from "./submit/form";
import type { ProvisionalTip } from "./tree/provisional";

/** Các lời gọi tới API của backend. Kiểu dữ liệu theo hợp đồng trong các file `schemas.py` và `api.py` của backend. */

export interface CurrentBuild {
  id: number;
  sampleCount: number | null;
  publishedAt: string | null;
  contentHash: string | null;
  manifestUrl: string;
}

export interface DatasetInfo {
  slug: string;
  title: string;
  pathogen: string;
  /** Tên mầm bệnh theo registry (mầm bệnh registry không còn có thì là mã của nó). */
  pathogenName: { vi: string; en: string };
  /** Mô tả mầm bệnh cho thẻ của trang danh sách (Phase 78); chuỗi rỗng khi registry không còn mầm bệnh đó. */
  pathogenDescription: { vi: string; en: string };
  /** Lineage của mẫu nộp được gắn tạm vào cây này; `null` với cây gen E và cây gộp các serotype. */
  lineage: string | null;
  /** Đích của workflow: serotype (hay "all") × gen ("genome", "E"). */
  serotype: string;
  gene: string;
  /** Đường dẫn công khai của cây, khai trong `pathogen.toml` (`specs/SPEC-duong-dan-mam-benh.md`): `/measles/n450`. */
  path: string;
  /** Đường dẫn trước đây của cây; link cũ được chuyển sang `path`. */
  oldPaths: string[];
  maxSamples: number;
  /** Phần trần dành cho mẫu nước khác: Việt Nam được tối đa `maxSamples × (1 − minContextShare)` mẫu. */
  minContextShare: number;
  /** Nước nhà của dataset, như lúc chọn mẫu: tên trong cột `country` của bản publish. */
  homeCountry: string;
  /** Trục ngang khi mở cây (`specs/SPEC-canh-bao-khoa-hoc.md`): cây có ngày yếu mở ở trục khoảng cách di truyền. */
  defaultAxis: "time" | "div";
  /** Lý do riêng khiến ngày trên cây này yếu: nhiều serotype chung một đồng hồ, hay đồng hồ ước lượng trên đoạn ngắn. */
  dateCaveat: DateCaveat | null;
  /** Cây toàn cầu của Nextstrain cho câu hỏi về nguồn gốc xa; `null` khi không có. */
  globalTreeUrl: string | null;
  /** Số giờ giữa hai lần build tự động; `null` là không có lịch. */
  buildIntervalHours: number | null;
  currentBuild: CurrentBuild | null;
}

export interface SampleDetail {
  internalId: string;
  displayName: string;
  accession: string | null;
  pathogen: string;
  source: string;
  collectionDate: string | null;
  country: string | null;
  division: string | null;
  location: string | null;
  unitCode: string | null;
  regionCode: string | null;
  geoStatus: string;
  host: string | null;
  sequenceLength: number | null;
  meta: Record<string, unknown>;
}

/** Tài khoản đang đăng nhập, như `GET /api/auth/session` trả về. */
export interface User {
  email: string;
  displayName: string;
  role: "submitter" | "admin";
  /** Phòng xét nghiệm của tài khoản (Phase 58); admin có thể không có phòng. */
  labName?: string | null;
}

/** Một lỗi gắn với một trường của request. `code` có ở những lỗi mà giao diện dịch được; không có thì dùng `message`. */
export interface FieldProblem {
  field: string;
  code?: string;
  message: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: FieldProblem[] = [],
    /** Trường riêng của một vài mã lỗi, ngoài `code`, `message` và `details` (ví dụ `matches` của `IDENTICAL_SEQUENCE`). */
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/** Biến một câu trả lời lỗi thành `ApiError`. */
async function failure(response: Response): Promise<ApiError> {
  // Lỗi của API có dạng {"error": {"code", "message", ...}}; thứ khác (proxy, mất mạng) thì không.
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  const error = typeof body?.error === "object" && body.error !== null ? (body.error as Record<string, unknown>) : {};
  const { code, message, details, ...extra } = error;
  return new ApiError(
    response.status,
    typeof code === "string" ? code : "HTTP_ERROR",
    typeof message === "string" ? message : response.statusText,
    Array.isArray(details) ? (details as FieldProblem[]) : [],
    extra,
  );
}

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, { headers: { Accept: "application/json" }, signal });
  if (!response.ok) throw await failure(response);
  return (await response.json()) as T;
}

/**
 * Một request ghi. Mọi request ghi đi qua đây để mang header `X-Requested-With`: backend từ chối request ghi
 * thiếu nó, vì một trang khác không gắn được header tự đặt khi mượn cookie của người dùng.
 */
async function send<T>(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: { Accept: "application/json", "Content-Type": "application/json", "X-Requested-With": "vstrain" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw await failure(response);
  // 204: không có nội dung để đọc.
  return (response.status === 204 ? undefined : await response.json()) as T;
}

/**
 * Chuỗi FASTA của các mẫu (mã nội bộ) trên cây hiện hành của một dataset; chỉ mẫu công khai được trả.
 * `returned` là số mẫu server đã trả, để so với số mẫu đã hỏi.
 */
export async function fetchSequences(slug: string, samples: string[]): Promise<{ text: string; returned: number }> {
  const response = await fetch(`/api/datasets/${encodeURIComponent(slug)}/sequences`, {
    method: "POST",
    headers: { Accept: "text/x-fasta", "Content-Type": "application/json", "X-Requested-With": "vstrain" },
    body: JSON.stringify({ samples }),
  });
  if (!response.ok) throw await failure(response);
  return { text: await response.text(), returned: Number(response.headers.get("X-Samples-Returned") ?? 0) };
}

export async function listDatasets(signal?: AbortSignal): Promise<DatasetInfo[]> {
  const page = await get<{ items: DatasetInfo[] }>("/api/datasets?limit=500", signal);
  return page.items;
}

/** Các dataset theo mầm bệnh, giữ thứ tự xuất hiện đầu tiên của mỗi mầm bệnh (API xếp theo slug). */
export function byPathogen(datasets: DatasetInfo[]): DatasetInfo[][] {
  const groups = new Map<string, DatasetInfo[]>();
  for (const dataset of datasets) {
    const group = groups.get(dataset.pathogen);
    if (group) group.push(dataset);
    else groups.set(dataset.pathogen, [dataset]);
  }
  return [...groups.values()];
}

export function getDataset(slug: string, signal?: AbortSignal): Promise<DatasetInfo> {
  return get<DatasetInfo>(`/api/datasets/${encodeURIComponent(slug)}`, signal);
}

export function getSample(internalId: string, signal?: AbortSignal): Promise<SampleDetail> {
  return get<SampleDetail>(`/api/samples/${encodeURIComponent(internalId)}`, signal);
}

/**
 * Tài khoản đang đăng nhập, hoặc `null` với khách. Server trả 200 cho cả hai, nên trình duyệt không ghi dòng lỗi
 * nào khi một người khách mở trang. Lỗi của server vẫn là lỗi, không coi là khách.
 */
export async function getMe(signal?: AbortSignal): Promise<User | null> {
  return (await get<{ user: User | null }>("/api/auth/session", signal)).user;
}

export async function logIn(email: string, password: string): Promise<User> {
  return (await send<{ user: User }>("POST", "/api/auth/login", { email, password })).user;
}

export function logOut(): Promise<void> {
  return send<void>("POST", "/api/auth/logout");
}

/** Một đơn vị hành chính, kèm thời gian hiệu lực (bộ 63 tỉnh tới 2025-06-30, bộ 34 đơn vị từ 2025-07-01). */
export interface AdminUnit {
  code: string;
  level: "macro_region" | "region" | "province";
  unitSet: "vn63" | "vn34" | null;
  nameVi: string;
  nameEn: string;
  parentCode: string | null;
  successorCode: string | null;
  validFrom: string | null;
  validTo: string | null;
}

export async function listProvinces(signal?: AbortSignal): Promise<AdminUnit[]> {
  return (await get<{ items: AdminUnit[] }>("/api/units?level=province", signal)).items;
}

/** Thứ form nộp mẫu gửi đi. `collectionDate` là "YYYY", "YYYY-MM" hoặc "YYYY-MM-DD"; `fasta` là nội dung file. */
export interface SubmissionInput {
  displayName: string;
  collectionDate: string;
  unitCode: string;
  host: string | null;
  fasta: string;
  /** Ba trường riêng của phòng (Phase 59): chỉ phòng đã nộp và admin thấy. */
  district?: string | null;
  labCode?: string | null;
  sentBy?: string | null;
}

/** Mẫu đang ở đâu trên đường từ lúc nộp tới cây. */
/** `full` (Phase 68): đạt kiểm tra, chưa gắn tạm vì phòng đã đủ số mẫu tạm trên cây mẫu hợp. */
export type SubmissionStage =
  "processing" | "failed" | "rejected" | "hidden" | "accepted" | "full" | "placement_failed" | "placed" | "in_tree";

export interface Submission {
  internalId: string;
  displayName: string;
  collectionDate: string | null;
  unitCode: string | null;
  host: string | null;
  status: string;
  /** Lúc mẫu được công bố; `null` là chưa công bố: chỉ người nộp và admin thấy mẫu (Phase 38). */
  publishedAt: string | null;
  stage: SubmissionStage;
  rejectCode: string | null;
  rejectMessage: string | null;
  lineage: string | null;
  /** `genome` hay tên gen (dengue: `E`) khi mẫu đã nhận; `null` khi chưa nhận hay bị từ chối (Phase 54). */
  kind: string | null;
  /** Các cây mà mẫu đã nhận hợp, tức sẽ vào khi đã công bố; rỗng khi chưa nhận (Phase 54). */
  targets: { dataset: string; title: string }[];
  coverage: number | null;
  validNt: number | null;
  sequenceLength: number | null;
  submittedAt: string;
  submitterName: string;
  /** Phòng sở hữu mẫu (Phase 58): mọi người của phòng thấy, sửa và công bố được nó. */
  labName: string;
  /** Ba trường riêng của phòng (Phase 59); không vào bản publish. */
  district: string | null;
  labCode: string | null;
  sentBy: string | null;
  /** Lý do admin ẩn mẫu, khi mẫu đang bị ẩn (Phase 59). */
  hiddenReason: string | null;
  /** Dataset mà build hiện hành đã có mẫu này như một tip chính thức. */
  inDatasets: { dataset: string; title: string }[];
  /** Dataset mà mẫu đang là tip tạm trên cây của build hiện hành. */
  placements: ({ dataset: string; title: string; clade: string | null; privateMutations: number } & Confidence)[];
  /** Dataset mà lần dựng gần nhất không có mẫu này, và vì sao (`submission_outcome` của backend). */
  droppedFrom: DroppedFrom[];
}

/** Bước nào của lần dựng gần nhất đã bỏ một mẫu nộp (Phase 52). */
export const DROP_REASONS = ["no_room", "gene_cut", "filtered", "clock_filter", "unknown"] as const;
export type DropReason = (typeof DROP_REASONS)[number];

export interface DroppedFrom {
  dataset: string;
  title: string;
  /** Một trong `DROP_REASONS`; backend mới hơn có thể gửi lý do lạ, hiện như `unknown`. */
  reason: string;
  buildId: number | null;
}

export interface SubmissionPage {
  items: Submission[];
  total: number;
  limit: number;
  offset: number;
}

/**
 * Nộp một mẫu. `allowIdentical`: người nộp đã được báo chuỗi giống hệt một mẫu đã có (409 `IDENTICAL_SEQUENCE`) và
 * xác nhận đây là một mẫu khác. `publish`: công bố ngay khi mẫu đạt kiểm tra; mặc định là chưa công bố.
 */
export function submitSample(
  input: SubmissionInput,
  { allowIdentical = false, publish = false } = {},
): Promise<Submission> {
  return send<Submission>("POST", "/api/submissions", {
    ...input,
    publish,
    ...(allowIdentical ? { allowIdentical } : {}),
  });
}

/** Kết quả của một dòng trong lô (`POST /api/submissions/batch`). */
export interface BatchItem {
  name: string;
  status: "submitted" | "invalid" | "identical";
  /** Chỉ với dòng đã nộp. */
  submission: Submission | null;
  /** Lỗi theo cột của file metadata (`sequence` cho chuỗi). */
  problems: { field: string; code: string; message: string }[];
  /** Chỉ với dòng giống hệt: các mẫu có cùng chuỗi, như lời hỏi lại 409 của nộp lẻ. */
  matches: IdenticalSample[];
  matchCount: number;
}

export interface BatchResult {
  items: BatchItem[];
  submitted: number;
  refused: number;
}

/**
 * Nộp nhiều mẫu một lần; `allowIdentical` là tên các dòng người nộp đã xác nhận là mẫu khác dù chuỗi giống hệt.
 * `publish` là một quyết định cho cả lô, như của nộp lẻ.
 */
export function submitBatch(
  input: { fasta: string; metadata: string },
  allowIdentical: readonly string[] = [],
  publish = false,
): Promise<BatchResult> {
  return send<BatchResult>("POST", "/api/submissions/batch", {
    ...input,
    publish,
    ...(allowIdentical.length > 0 ? { allowIdentical } : {}),
  });
}

/** Công bố một mẫu đã nộp (người nộp hoặc admin). Không rút lại được. */
export function publishSample(internalId: string): Promise<void> {
  return send<void>("POST", `/api/submissions/${encodeURIComponent(internalId)}/publish`);
}

/** Thứ form sửa mẫu gửi đi: các trường người nộp khai, không có chuỗi. */
export type CorrectionInput = Omit<SubmissionInput, "fasta">;

export function getSubmission(internalId: string, signal?: AbortSignal): Promise<Submission> {
  return get<Submission>(`/api/submissions/${encodeURIComponent(internalId)}`, signal);
}

export function correctSubmission(internalId: string, input: CorrectionInput): Promise<Submission> {
  return send<Submission>("PATCH", `/api/submissions/${encodeURIComponent(internalId)}`, input);
}

/** Số mẫu một trang ở "Mẫu của phòng" (Phase 59). */
export const SUBMISSIONS_PER_PAGE = 50;

/** Tham số của danh sách mẫu: phạm vi, chuỗi tìm, vị trí trang. */
export function submissionQuery(scope: "mine" | "all", q: string, offset = 0): string {
  const params = new URLSearchParams({ scope });
  if (q.trim() !== "") params.set("q", q.trim());
  if (offset > 0) params.set("offset", String(offset));
  return params.toString();
}

export function listSubmissions(
  scope: "mine" | "all",
  { q = "", offset = 0 }: { q?: string; offset?: number } = {},
  signal?: AbortSignal,
): Promise<SubmissionPage> {
  return get<SubmissionPage>(
    `/api/submissions?${submissionQuery(scope, q, offset)}&limit=${SUBMISSIONS_PER_PAGE}`,
    signal,
  );
}

/** Đường tải TSV các mẫu khớp ô tìm (Phase 59); trình duyệt tải bằng cookie phiên. */
export function submissionsExportUrl(scope: "mine" | "all", q: string): string {
  return `/api/submissions/export?${submissionQuery(scope, q)}`;
}

/** Xoá hẳn một mẫu chưa từng vào cây (Phase 59). */
export function deleteSubmission(internalId: string): Promise<void> {
  return send<void>("DELETE", `/api/submissions/${encodeURIComponent(internalId)}`);
}

/** Các tip tạm của một dataset. Chỉ số node chỉ có nghĩa với cây của build mang mã `buildId`. */
export interface Placements {
  buildId: number | null;
  items: (ProvisionalTip & { placedAt: string })[];
}

interface PlacementPage extends Placements {
  total: number;
  limit: number;
  offset: number;
}

/** Số tip tạm mỗi trang: trần của mọi endpoint danh sách. */
const PLACEMENT_PAGE = 500;
/** Số trang đọc nhiều nhất cho một lần tải; số tip tạm của một build có trần (2.000), nên mức này rất rộng. */
const MAX_PLACEMENT_PAGES = 40;

/**
 * Mọi tip tạm của một dataset, đọc qua các trang. Build hiện hành đổi giữa hai trang thì chỉ số node của các trang đã
 * đọc không còn đúng với cây mới: đọc lại từ trang đầu. `mine`: người đang đăng nhập hỏi thêm các mẫu chưa công bố
 * mà mình được thấy (`scope=mine`); khách không bao giờ hỏi như vậy.
 */
export async function getPlacements(slug: string, mine: boolean, signal?: AbortSignal): Promise<Placements> {
  const scope = mine ? "&scope=mine" : "";
  const base = `/api/datasets/${encodeURIComponent(slug)}/placements?limit=${PLACEMENT_PAGE}${scope}`;
  let items: Placements["items"] = [];
  let buildId: number | null = null;
  for (let page = 0; page < MAX_PLACEMENT_PAGES; page++) {
    const answer = await get<PlacementPage>(`${base}&offset=${items.length}`, signal);
    if (items.length > 0 && answer.buildId !== buildId) {
      // Trang này là giữa danh sách của build mới: bỏ hết, đọc lại từ đầu.
      items = [];
      buildId = answer.buildId;
      continue;
    }
    buildId = answer.buildId;
    items = items.concat(answer.items);
    if (answer.items.length === 0 || items.length >= answer.total) return { buildId, items };
  }
  throw new ApiError(0, "TOO_MANY_PAGES", "The provisional tips did not settle on one build");
}

/** Một tín hiệu giám sát (Phase 75, `specs/SPEC-tin-hieu-giam-sat.md`). Tên tỉnh tra theo `unitCode`. */
export interface SurveillanceSignal {
  kind: string;
  createdAt: string;
  unitCode: string | null;
  lineage: string | null;
  branchSubstitutions: number | null;
  internalId: string;
  displayName: string;
  collectionDate: string | null;
  published: boolean;
  inTree: boolean;
}

interface SignalPage {
  items: SurveillanceSignal[];
  total: number;
  limit: number;
  offset: number;
}

/** Số tín hiệu thanh bên đọc: mới nhất trước, một trang là đủ cho một mục của thanh bên. */
export const SIGNAL_PAGE = 50;

/**
 * Các tín hiệu mới nhất của một dataset. `mine`: người đang đăng nhập hỏi thêm tín hiệu của mẫu chưa công bố mà mình
 * được thấy (`scope=mine`); khách không bao giờ hỏi như vậy.
 */
export async function getSignals(
  slug: string,
  mine: boolean,
  signal?: AbortSignal,
): Promise<{ items: SurveillanceSignal[]; total: number }> {
  const scope = mine ? "&scope=mine" : "";
  const page = await get<SignalPage>(
    `/api/datasets/${encodeURIComponent(slug)}/signals?limit=${SIGNAL_PAGE}${scope}`,
    signal,
  );
  return { items: page.items, total: page.total };
}

/** Số mẫu từng tuần của cửa sổ, theo thứ tự `WeeklyReport.weeks`, và tổng của chúng. */
export interface ReportCells {
  counts: number[];
  total: number;
}

export interface ReportUnit extends ReportCells {
  /** Mã đơn vị hành chính; tên tra theo danh mục (`data/provinces.ts`). */
  unitCode: string;
}

export interface ReportLineage {
  lineage: string;
  total: number;
  /** Nhãn tuần ISO gần nhất của cửa sổ có mẫu mang dòng này. */
  lastWeek: string;
}

/** Báo cáo theo tỉnh và theo tuần ISO của một dataset (Phase 76, `specs/SPEC-bao-cao-tinh-tuan.md`). */
export interface WeeklyReport {
  /** Nhãn tuần ISO (`2024-W18`), cũ trước; mọi tuần của cửa sổ đều có, kể cả tuần không mẫu. */
  weeks: string[];
  rows: ReportUnit[];
  lineages: ReportLineage[];
  /** Mẫu đặt được vào một tuần của cửa sổ: Σ ô của `rows` + `noUnit`. */
  total: number;
  noUnit: ReportCells;
  noLineage: number;
  /** Mẫu chỉ biết tháng hay năm, khoảng ngày giao với cửa sổ: không đặt được vào tuần nào. */
  undated: number;
}

/** Số tuần của cửa sổ báo cáo: mặc định, và các lựa chọn trên trang. */
export const REPORT_WEEKS = 12;
export const REPORT_WEEK_CHOICES = [4, 12, 26, 52] as const;

/**
 * Báo cáo của một dataset. `mine`: người đang đăng nhập đếm thêm mẫu chưa công bố mà mình được thấy (`scope=mine`);
 * khách không bao giờ hỏi như vậy.
 */
export function getReport(slug: string, mine: boolean, weeks: number, signal?: AbortSignal): Promise<WeeklyReport> {
  const scope = mine ? "&scope=mine" : "";
  return get<WeeklyReport>(`/api/datasets/${encodeURIComponent(slug)}/report?weeks=${weeks}${scope}`, signal);
}

/** Ẩn hoặc hiện lại một mẫu (chỉ admin). */
export function setSampleHidden(internalId: string, hidden: boolean, reason?: string): Promise<void> {
  const path = `/api/admin/samples/${encodeURIComponent(internalId)}/${hidden ? "hide" : "unhide"}`;
  return send<void>("POST", path, hidden && reason ? { reason } : undefined);
}

// --- Vận hành (chỉ admin) ---

export type JobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export interface Job {
  id: number;
  kind: string;
  status: JobStatus;
  params: Record<string, unknown>;
  priority: number;
  worker: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  /** Thời gian chạy của job đã kết thúc. */
  seconds: number | null;
  /** Trong danh sách: dòng đầu của lỗi; ở chi tiết: đầy đủ. */
  error: string | null;
  retryOf: number | null;
}

export interface JobStep {
  position: number;
  name: string;
  status: "running" | "succeeded" | "failed" | "cancelled";
  startedAt: string;
  finishedAt: string | null;
  seconds: number | null;
  logTail: string | null;
}

export interface JobDetail extends Job {
  result: Record<string, unknown> | null;
  retriedBy: number | null;
  steps: JobStep[];
}

export type JobCounts = Record<JobStatus, number>;

export interface JobPage {
  items: Job[];
  total: number;
  /** Của cả hàng đợi, không theo bộ lọc. */
  counts: JobCounts;
  oldestQueuedSeconds: number | null;
}

export function listJobs(status: JobStatus | null, signal?: AbortSignal): Promise<JobPage> {
  return get<JobPage>(`/api/admin/jobs?limit=100${status ? `&status=${status}` : ""}`, signal);
}

export function getJob(id: number, signal?: AbortSignal): Promise<JobDetail> {
  return get<JobDetail>(`/api/admin/jobs/${id}`, signal);
}

/** Chạy lại một job hỏng; trả về mã của job mới. */
export async function retryJob(id: number): Promise<number> {
  return (await send<{ id: number }>("POST", `/api/admin/jobs/${id}/retry`)).id;
}

/** Huỷ một job đang chờ hoặc đang chạy; trả về job với tình trạng mới. */
export function cancelJob(id: number): Promise<Job> {
  return send<Job>("POST", `/api/admin/jobs/${id}/cancel`);
}

export async function setBuildInterval(slug: string, hours: number | null): Promise<number | null> {
  const path = `/api/admin/datasets/${encodeURIComponent(slug)}`;
  return (await send<{ buildIntervalHours: number | null }>("PATCH", path, { buildIntervalHours: hours }))
    .buildIntervalHours;
}

/** Lịch tự động đang tạm dừng tới lúc nào (Phase 46); cả hai trường là `null` khi không tạm dừng. */
export interface ScheduleHold {
  heldUntil: string | null;
  reason: string | null;
}

/** Kết quả của lượt xét lịch build gần nhất cho một dataset (Phase 56). */
export const CHECK_OUTCOMES = ["queued", "unchanged", "no_samples", "too_soon", "waiting", "not_buildable"] as const;

export interface ScheduleCheck {
  dataset: string;
  checkedAt: string;
  /** Một trong `CHECK_OUTCOMES`; backend mới hơn có thể gửi giá trị lạ. */
  outcome: string;
}

export interface ScheduleOverview extends ScheduleHold {
  checks: ScheduleCheck[];
}

export function getScheduleHold(signal?: AbortSignal): Promise<ScheduleOverview> {
  return get<ScheduleOverview>("/api/admin/schedule", signal);
}

/** Tạm dừng lịch tự động `minutes` phút (1–120) với một lý do (Phase 56); thay lần tạm dừng đang có. */
export function holdSchedule(minutes: number, reason: string): Promise<ScheduleHold> {
  return send<ScheduleHold>("POST", "/api/admin/schedule/hold", { minutes, reason });
}

export function releaseSchedule(): Promise<ScheduleHold> {
  return send<ScheduleHold>("DELETE", "/api/admin/schedule/hold");
}

/** Một cảnh báo của băng cảnh báo admin (Phase 56); câu chữ do giao diện viết theo `kind`. */
export interface AdminAlert {
  kind: string;
  level: "error" | "warning" | "info";
  values: Record<string, string | number | null>;
}

export async function listAlerts(signal?: AbortSignal): Promise<AdminAlert[]> {
  return (await get<{ items: AdminAlert[] }>("/api/admin/alerts", signal)).items;
}

/** Xếp một lần dựng cây ngay; trả về mã job. */
export async function requestBuild(slug: string): Promise<number> {
  return (await send<{ id: number }>("POST", `/api/admin/datasets/${encodeURIComponent(slug)}/builds`)).id;
}

export async function listUnits(signal?: AbortSignal): Promise<AdminUnit[]> {
  return (await get<{ items: AdminUnit[] }>("/api/units", signal)).items;
}

/** Một cách viết địa danh chưa khớp được với đơn vị nào. */
export interface UnresolvedPlace {
  key: string;
  text: string;
  spellings: string[];
  samples: number;
}

export interface UnresolvedPlaces {
  items: UnresolvedPlace[];
  samples: number;
}

export interface PlaceAlias {
  key: string;
  text: string;
  unitCode: string;
  unitName: string;
}

/** Kết quả của việc thêm hoặc xoá một tên thay thế: bao nhiêu mẫu đổi, cây của dataset nào được publish lại. */
export interface AliasChange {
  key: string;
  changedSamples: number;
  republished: string[];
}

export function listUnresolvedPlaces(signal?: AbortSignal): Promise<UnresolvedPlaces> {
  return get<UnresolvedPlaces>("/api/admin/places/unresolved", signal);
}

export async function listAliases(signal?: AbortSignal): Promise<PlaceAlias[]> {
  return (await get<{ items: PlaceAlias[] }>("/api/admin/places/aliases", signal)).items;
}

export function addAlias(text: string, unitCode: string): Promise<AliasChange> {
  return send<AliasChange>("POST", "/api/admin/places/aliases", { text, unitCode });
}

export function removeAlias(key: string): Promise<AliasChange> {
  return send<AliasChange>("DELETE", `/api/admin/places/aliases/${encodeURIComponent(key)}`);
}

/** Một tài khoản như admin thấy nó. */
export interface Account {
  id: number;
  email: string;
  displayName: string;
  role: "submitter" | "admin";
  isLocked: boolean;
  createdAt: string;
  /** Lúc hết thời gian phải chờ vì nhập sai mật khẩu từ trình duyệt lạ (Phase 57); `null` khi không phải chờ. */
  waitUntil: string | null;
  /** Phòng xét nghiệm (Phase 58); `null` chỉ với admin. */
  labId: number | null;
  labName: string | null;
}

export interface AccountInput {
  email: string;
  displayName: string;
  role: "submitter" | "admin";
  password: string;
  /** Bắt buộc với người nộp. */
  labId: number | null;
}

/** Một phòng xét nghiệm như admin thấy (Phase 58). Tên là thông tin công khai: nó đi vào bản publish. */
export interface Lab {
  id: number;
  name: string;
  members: number;
  samples: number;
}

export async function listLabs(signal?: AbortSignal): Promise<Lab[]> {
  return (await get<{ items: Lab[] }>("/api/admin/labs", signal)).items;
}

export function createLab(name: string): Promise<Lab> {
  return send<Lab>("POST", "/api/admin/labs", { name });
}

/** Đổi tên một phòng; các cây có mẫu của phòng được publish lại để mang tên mới. */
export function renameLab(id: number, name: string): Promise<Lab> {
  return send<Lab>("POST", `/api/admin/labs/${id}/name`, { name });
}

/** Xoá một phòng tạo nhầm (Phase 68): chỉ phòng không còn tài khoản nào và chưa từng nộp mẫu. */
export function deleteLab(id: number): Promise<void> {
  return send<void>("DELETE", `/api/admin/labs/${id}`);
}

/** Chuyển một tài khoản sang phòng khác; mẫu ở lại phòng cũ. */
export function setAccountLab(id: number, labId: number | null): Promise<void> {
  return send<void>("POST", `/api/admin/users/${id}/lab`, { labId });
}

/** Đổi mật khẩu của chính mình; server đòi mật khẩu hiện tại và kết thúc các phiên khác của tài khoản. */
export function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  return send<void>("POST", "/api/auth/password", { currentPassword, newPassword });
}

export async function listAccounts(signal?: AbortSignal): Promise<Account[]> {
  return (await get<{ items: Account[] }>("/api/admin/users", signal)).items;
}

export function createAccount(input: AccountInput): Promise<Account> {
  return send<Account>("POST", "/api/admin/users", input);
}

/** Sửa tên, email của một tài khoản (Phase 68); trường không gửi thì giữ nguyên. */
export function editAccount(id: number, change: { displayName?: string; email?: string }): Promise<Account> {
  return send<Account>("PATCH", `/api/admin/users/${id}`, change);
}

export function setAccountLocked(id: number, locked: boolean): Promise<void> {
  return send<void>("POST", `/api/admin/users/${id}/${locked ? "lock" : "unlock"}`);
}

export function resetAccountPassword(id: number, password: string): Promise<void> {
  return send<void>("POST", `/api/admin/users/${id}/password`, { password });
}
