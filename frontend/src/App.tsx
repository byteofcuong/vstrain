import { lazy, Suspense, useEffect, useRef, useState } from "react";

import { DatasetList } from "./components/DatasetList";
import { DatasetView } from "./components/DatasetView";
import { LoginPage } from "./components/LoginPage";
import { AccountPage } from "./components/AccountPage";
import { EditSamplePage } from "./components/EditSamplePage";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { GuidePage } from "./components/GuidePage";
import { MySamplesPage } from "./components/MySamplesPage";
import { ReportPage } from "./components/ReportPage";
import { SubmitPage } from "./components/SubmitPage";
import { Link } from "./components/Link";
import type { Lang } from "./i18n";
import { legacyPath, navigate, NAVIGATE_EVENT, parseRoute, withoutProvisionalTip, type Route } from "./route";
import { sessionEnded, useAuth } from "./state/auth";
import { useT, useUi } from "./state/store";

// Ba trang quản trị chỉ vài người dùng tới: mã của chúng được tải riêng, người xem cây không phải tải.
const AdminPage = lazy(() => import("./components/admin/AdminPage").then((module) => ({ default: module.AdminPage })));

const here = () => parseRoute(window.location.pathname, window.location.search, window.location.hash);

/**
 * Trang hiện tại, đọc lại mỗi khi địa chỉ đổi: Back, Forward (`popstate`) hay một link trong ứng dụng
 * (`NAVIGATE_EVENT`). Link `#/…` cũ của một trang thường được thay ngay bằng đường dẫn mới; link cũ của một cây do
 * trang cây thay, khi đã biết cây đó.
 */
function useRoute(): Route {
  const [route, setRoute] = useState(() => {
    const moved = legacyPath(window.location.hash);
    if (moved) window.history.replaceState(window.history.state, "", moved);
    return here();
  });
  useEffect(() => {
    const onChange = () => setRoute(here());
    window.addEventListener("popstate", onChange);
    window.addEventListener(NAVIGATE_EVENT, onChange);
    return () => {
      window.removeEventListener("popstate", onChange);
      window.removeEventListener(NAVIGATE_EVENT, onChange);
    };
  }, []);
  return route;
}

/** Khoá của trang cây: đổi cây, tip hay trạng thái xem qua một lần chuyển trang thì mở lại trang. */
function datasetKey(route: Extract<Route, { page: "dataset" }>): string {
  const by = "slug" in route.by ? `#${route.by.slug}` : route.by.segments.join("/");
  return `${by}/${route.tip ?? ""}?${route.query}`;
}

const LANGUAGES: [Lang, string, string][] = [
  ["vi", "VI", "Tiếng Việt"],
  ["en", "EN", "English"],
];

/** Phiên kết thúc: địa chỉ không giữ mã của tip tạm (mẫu chưa công bố chỉ phòng đã nộp thấy; C9, P67). */
function forgetProvisionalTip(): void {
  const { pathname, search } = window.location;
  const path = withoutProvisionalTip(pathname);
  if (path !== pathname) navigate(`${path}${search}`, { replace: true });
}

export function App() {
  const t = useT();
  const lang = useUi((state) => state.lang);
  const setLang = useUi((state) => state.setLang);
  const user = useAuth((state) => state.user);
  const refreshUser = useAuth((state) => state.refresh);
  const logOut = useAuth((state) => state.logOut);
  const route = useRoute();

  // Đăng xuất, hay phiên hết hạn mà trang biết qua một lần hỏi lại server (P67; trước đó chỉ nút đăng xuất làm việc này).
  const lastUser = useRef(user);
  useEffect(() => {
    if (sessionEnded(lastUser.current, user)) forgetProvisionalTip();
    lastUser.current = user;
  }, [user]);

  // Trang vừa mở: hỏi server xem cookie hiện có còn ứng với một phiên đăng nhập không.
  useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = `${t("appName")}: ${t("appTagline")}`;
  }, [lang, t]);

  return (
    <div className={route.page === "dataset" ? "app app--workspace" : "app"}>
      <header className="masthead">
        <Link className="masthead__name" to="/">
          {t("appName")}
        </Link>
        {/* Đường dẫn về danh sách: tên dataset đang xem đã có ở đầu thanh bên, không lặp lại ở đây. */}
        <Link className="masthead__back" to="/" aria-current={route.page === "list" ? "page" : undefined}>
          {t("datasets")}
        </Link>
        {/* Báo cáo theo tỉnh và theo tuần (Phase 76): dữ liệu công khai, nên ai cũng mở được. */}
        <Link className="masthead__back" to="/report" aria-current={route.page === "report" ? "page" : undefined}>
          {t("report")}
        </Link>
        {/* Hướng dẫn cho người mới (Phase 78, #14). */}
        <Link className="masthead__back" to="/guide" aria-current={route.page === "guide" ? "page" : undefined}>
          {t("guide")}
        </Link>
        <div className="masthead__end">
          {/* Chưa biết ai đang dùng (đang hỏi server) thì chưa hiện gì, để nút không nhấp nháy lúc mở trang. */}
          {user === null && route.page !== "login" && (
            <Link className="masthead__account" to="/login">
              {t("logIn")}
            </Link>
          )}
          {user && (
            <nav className="masthead__nav" aria-label={t("submitSample")}>
              <Link to="/submit" aria-current={route.page === "submit" ? "page" : undefined}>
                {t("submitSample")}
              </Link>
              <Link to="/mine" aria-current={route.page === "mine" ? "page" : undefined}>
                {t("mySamples")}
              </Link>
              {user.role === "admin" && (
                <Link to="/admin/jobs" aria-current={route.page === "admin" ? "page" : undefined}>
                  {t("admin")}
                </Link>
              )}
            </nav>
          )}
          {user && (
            <span className="masthead__account">
              <Link to="/account" aria-current={route.page === "account" ? "page" : undefined}>
                {user.displayName}
              </Link>
              {/* Đăng xuất không thành thì phiên còn sống ở server: tên vẫn hiện, để không ai tưởng mình đã ra. */}
              <button type="button" onClick={() => void logOut().catch((error: unknown) => console.error(error))}>
                {t("logOut")}
              </button>
            </span>
          )}
          <div className="masthead__lang" role="group" aria-label={t("language")}>
            {LANGUAGES.map(([code, short, name]) => (
              <button
                key={code}
                type="button"
                lang={code}
                aria-label={name}
                title={name}
                aria-pressed={lang === code}
                onClick={() => setLang(code)}
              >
                {short}
              </button>
            ))}
          </div>
        </div>
      </header>
      <ErrorBoundary lang={lang} resetKey={window.location.pathname}>
        <Page route={route} />
      </ErrorBoundary>
    </div>
  );
}

/** Nội dung của trang hiện tại, dưới thanh trên. */
function Page({ route }: { route: Route }) {
  const t = useT();
  return (
    <>
      {route.page === "dataset" && (
        <DatasetView key={datasetKey(route)} by={route.by} tip={route.tip} query={route.query} />
      )}
      {route.page === "login" && <LoginPage />}
      {route.page === "submit" && <SubmitPage />}
      {route.page === "mine" && <MySamplesPage />}
      {route.page === "report" && <ReportPage query={route.query} />}
      {route.page === "guide" && <GuidePage />}
      {route.page === "editSample" && <EditSamplePage internalId={route.internalId} />}
      {route.page === "account" && <AccountPage />}
      {route.page === "admin" && (
        <Suspense fallback={<main className="page" />}>
          <AdminPage section={route.section} />
        </Suspense>
      )}
      {route.page === "list" && <DatasetList />}
      {route.page === "notFound" && (
        <main className="message">
          <p>{t("pageNotFound")}</p>
          <Link to="/">{t("datasets")}</Link>
        </main>
      )}
    </>
  );
}
