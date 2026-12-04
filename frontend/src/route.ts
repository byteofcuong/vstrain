/**
 * Đường dẫn của các trang (`specs/SPEC-duong-dan.md`, ADR-013): định tuyến bằng History API, tự viết. Đường dẫn của
 * một cây khai trong `pathogen.toml` và đến qua API (`specs/SPEC-duong-dan-mam-benh.md`, ADR-015): `/dengue/denv1/e`,
 * `/measles/n450`. Đường dẫn cũ của một cây và link `#/…` (trước Phase 44) vẫn đọc được và được chuyển.
 */
export type Route =
  | { page: "list" }
  | { page: "notFound" }
  /**
   * Một cây, chỉ ra bằng các đoạn của đường dẫn (có thể ngắn hơn ba: `/dengue`) hay bằng slug (link `#/d/<slug>`
   * cũ). `tip` là mã nội bộ của một tip tạm cần chỉ ra ngay khi cây mở (đi từ trang "Mẫu của tôi"); `query` là
   * trạng thái xem sau dấu `?` (`state/view.ts`), chưa kiểm, trang dataset tự đọc và kiểm.
   */
  | { page: "dataset"; by: DatasetAddress; tip: string | null; query: string }
  | { page: "login" }
  | { page: "submit" }
  | { page: "mine" }
  /** Trang báo cáo theo tỉnh và theo tuần (Phase 76); `query` là `?d=<slug>&weeks=<n>`, trang tự đọc và kiểm. */
  | { page: "report"; query: string }
  /** Trang Hướng dẫn song ngữ cho người mới (Phase 78, #14). */
  | { page: "guide" }
  /** Form sửa một mẫu mình đã nộp. */
  | { page: "editSample"; internalId: string }
  /** Tài khoản của người đang đăng nhập: đổi mật khẩu. */
  | { page: "account" }
  /** Bốn trang quản trị. Địa chỉ ai cũng gõ được; quyền được kiểm ở API, trang chỉ báo khi không có quyền. */
  | { page: "admin"; section: AdminSection };

export type AdminSection = "jobs" | "datasets" | "places" | "users";
export type DatasetAddress = { slug: string } | { segments: string[] };

/** Đường dẫn của một cây và các đường dẫn trước đây của nó, như `/api/datasets` trả về. */
export interface DatasetTarget {
  path: string;
  oldPaths: readonly string[];
}

const PAGES: Record<string, Route> = {
  "/": { page: "list" },
  "/login": { page: "login" },
  "/submit": { page: "submit" },
  "/mine": { page: "mine" },
  "/guide": { page: "guide" },
  "/account": { page: "account" },
  "/admin/jobs": { page: "admin", section: "jobs" },
  "/admin/datasets": { page: "admin", section: "datasets" },
  "/admin/places": { page: "admin", section: "places" },
  "/admin/users": { page: "admin", section: "users" },
};

/** Đoạn đầu của các trang khác và của các đường dẫn nginx phát: không bao giờ là tên một mầm bệnh (cùng danh sách
 * với `RESERVED_SEGMENTS` của `app/pathogens/registry.py`). */
const RESERVED = new Set(["login", "submit", "mine", "account", "admin", "api", "builds", "assets", "report", "guide"]);

const EDIT = /^\/mine\/(S[0-9]{7,18})\/edit$/;
// Một đến ba đoạn chữ thường, số, `-`, `.` (đoạn đầu không có `.`), có thể kèm `/t/<mã mẫu>`. Cùng dạng với regex
// của nginx (`deploy/nginx/site.conf`), nên không chuỗi lạ nào từ URL đi tiếp vào lời gọi API.
const TREE =
  /^\/([a-z0-9][a-z0-9-]{0,39})(?:\/([a-z0-9][a-z0-9._-]{0,39}))?(?:\/([a-z0-9][a-z0-9._-]{0,39}))?(?:\/t\/(S[0-9]{7,18}))?\/?$/;

// Link cũ: phần sau `#`.
const LEGACY_TREE = /^#\/d\/([a-z0-9][a-z0-9-]{0,99})(?:\/t\/(S[0-9]{7,18}))?(?:\?(.*))?$/;
const LEGACY_EDIT = /^#\/mine\/(S[0-9]{7,18})\/edit$/;

/** Đọc trang từ `location.pathname`, `location.search` và `location.hash`. */
export function parseRoute(pathname: string, search = "", hash = ""): Route {
  if (hash.startsWith("#/")) return parseLegacy(hash);
  if (pathname === "/report") return { page: "report", query: search.replace(/^\?/, "") };
  if (Object.hasOwn(PAGES, pathname)) return PAGES[pathname];
  const edit = EDIT.exec(pathname);
  if (edit) return { page: "editSample", internalId: edit[1] };
  const tree = TREE.exec(pathname);
  if (!tree || RESERVED.has(tree[1])) return { page: "notFound" };
  const segments = [tree[1], tree[2], tree[3]].filter((segment): segment is string => segment !== undefined);
  return { page: "dataset", by: { segments }, tip: tree[4] ?? null, query: search.replace(/^\?/, "") };
}

/** Link `#/…` cũ; thứ gì không đọc được đưa về danh sách, như trước Phase 44. */
function parseLegacy(hash: string): Route {
  const path = hash.slice(1);
  if (path !== "/" && Object.hasOwn(PAGES, path)) return PAGES[path];
  const edit = LEGACY_EDIT.exec(hash);
  if (edit) return { page: "editSample", internalId: edit[1] };
  const tree = LEGACY_TREE.exec(hash);
  return tree
    ? { page: "dataset", by: { slug: tree[1] }, tip: tree[2] ?? null, query: tree[3] ?? "" }
    : { page: "list" };
}

/**
 * Đường dẫn mới của một link `#/…` cũ; `null` khi không phải link cũ, hay khi đó là một cây (trang cây đổi địa chỉ
 * sau khi biết cây thuộc mầm bệnh, serotype, gen nào).
 */
export function legacyPath(hash: string): string | null {
  if (!hash.startsWith("#/")) return null;
  const route = parseLegacy(hash);
  switch (route.page) {
    case "dataset":
      return null;
    case "editSample":
      return `/mine/${route.internalId}/edit`;
    case "admin":
      return `/admin/${route.section}`;
    case "list":
    case "notFound":
      return "/";
    default:
      return `/${route.page}`;
  }
}

/** Đường dẫn của một cây, như cấu hình khai (`/dengue/denv1/e`, `/measles/n450`). */
export function datasetPath(target: DatasetTarget): string {
  return target.path;
}

/** Các đoạn đã cho là phần đầu của `path`, tính theo đoạn: `/dengue/denv1` của `/dengue/denv1/e`, không của `/dengue/denv10`. */
function startsWith(path: string, segments: readonly string[]): boolean {
  const own = path.split("/").slice(1);
  return segments.every((segment, index) => own[index] === segment);
}

/**
 * Cây mà các đoạn đã cho chỉ tới: cây có đường dẫn bắt đầu bằng các đoạn đó (`/dengue` mở một cây dengue); không có
 * thì cây có một đường dẫn cũ bắt đầu bằng chúng (`/measles/global/n450`). Trong các cây khớp, cây đã có bản dựng được
 * ưu tiên (`currentBuild` khác `null`), như nextstrain.org chỉ chuyển tới dataset có thật; không cây nào có bản dựng
 * thì là cây đầu tiên theo thứ tự của API.
 */
export function resolveDataset<T extends DatasetTarget & { currentBuild?: unknown }>(
  segments: string[],
  datasets: readonly T[],
): T | null {
  const current = datasets.filter((one) => startsWith(one.path, segments));
  const matching =
    current.length > 0 ? current : datasets.filter((one) => one.oldPaths.some((old) => startsWith(old, segments)));
  return matching.find((one) => one.currentBuild !== null && one.currentBuild !== undefined) ?? matching[0] ?? null;
}

/** Sự kiện báo trang đã đổi địa chỉ (`App.tsx` nghe nó cùng `popstate`). */
export const NAVIGATE_EVENT = "vstrain:navigate";

/** Chuyển trang không tải lại. `replace`: thay địa chỉ hiện tại, không thêm bước vào lịch sử. */
export function navigate(to: string, { replace = false }: { replace?: boolean } = {}): void {
  if (replace) window.history.replaceState(window.history.state, "", to);
  else {
    window.history.pushState(null, "", to);
    window.scrollTo(0, 0);
  }
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
}

/**
 * Đường dẫn bỏ phần `/t/<mã mẫu>`: tip tạm của một mẫu chưa công bố chỉ phòng đã nộp thấy, nên đăng xuất thì địa chỉ
 * không giữ mã của nó (Phase 61, C9).
 */
export function withoutProvisionalTip(pathname: string): string {
  return pathname.replace(/\/t\/S[0-9]{7,18}\/?$/, "");
}
