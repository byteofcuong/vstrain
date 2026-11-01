/**
 * Đường dẫn của các trang (`specs/SPEC-duong-dan.md`, ADR-013): định tuyến bằng History API, tự viết. Đường dẫn của
 * một cây là `/<pathogen>/<serotype>/<gene>`; link `#/…` cũ (trước Phase 44) vẫn đọc được và được chuyển.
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
  /** Form sửa một mẫu mình đã nộp. */
  | { page: "editSample"; internalId: string }
  /** Tài khoản của người đang đăng nhập: đổi mật khẩu. */
  | { page: "account" }
  /** Bốn trang quản trị. Địa chỉ ai cũng gõ được; quyền được kiểm ở API, trang chỉ báo khi không có quyền. */
  | { page: "admin"; section: AdminSection };

export type AdminSection = "jobs" | "datasets" | "places" | "users";
export type DatasetAddress = { slug: string } | { segments: string[] };

/** Đích của workflow mà một dataset dựng, như `/api/datasets` trả về. */
export interface DatasetTarget {
  pathogen: string;
  serotype: string;
  gene: string;
}

const PAGES: Record<string, Route> = {
  "/": { page: "list" },
  "/login": { page: "login" },
  "/submit": { page: "submit" },
  "/mine": { page: "mine" },
  "/account": { page: "account" },
  "/admin/jobs": { page: "admin", section: "jobs" },
  "/admin/datasets": { page: "admin", section: "datasets" },
  "/admin/places": { page: "admin", section: "places" },
  "/admin/users": { page: "admin", section: "users" },
};

/** Đoạn đầu của các trang khác và của các đường dẫn nginx phát: không bao giờ là tên một mầm bệnh. */
const RESERVED = new Set(["login", "submit", "mine", "account", "admin", "api", "builds", "assets"]);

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

/** Đường dẫn của một cây: `/<pathogen>/<serotype>/<gene>`, gen viết thường (`/dengue/denv1/e`). */
export function datasetPath(target: DatasetTarget): string {
  return `/${target.pathogen}/${target.serotype.toLowerCase()}/${target.gene.toLowerCase()}`;
}

/**
 * Cây đầu tiên (theo thứ tự của API) khớp các đoạn đã cho: `/dengue` mở cây đầu tiên của dengue. Cây đã có bản dựng
 * được ưu tiên (`currentBuild` khác `null`), như nextstrain.org chỉ chuyển tới dataset có thật; không cây khớp nào có
 * bản dựng thì vẫn là cây đầu tiên khớp.
 */
export function resolveDataset<T extends DatasetTarget & { currentBuild?: unknown }>(
  segments: string[],
  datasets: readonly T[],
): T | null {
  const [pathogen, serotype, gene] = segments;
  const matching = datasets.filter(
    (one) =>
      one.pathogen === pathogen &&
      (serotype === undefined || one.serotype.toLowerCase() === serotype) &&
      (gene === undefined || one.gene.toLowerCase() === gene),
  );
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
