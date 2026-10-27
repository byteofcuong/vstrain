import { lazy, Suspense, useEffect, useState } from "react";

import { DatasetList } from "./components/DatasetList";
import { DatasetView } from "./components/DatasetView";
import { LoginPage } from "./components/LoginPage";
import { AccountPage } from "./components/AccountPage";
import { EditSamplePage } from "./components/EditSamplePage";
import { MySamplesPage } from "./components/MySamplesPage";
import { SubmitPage } from "./components/SubmitPage";
import type { Lang } from "./i18n";
import { parseRoute } from "./route";
import { useAuth } from "./state/auth";
import { useT, useUi } from "./state/store";

// Ba trang quản trị chỉ vài người dùng tới: mã của chúng được tải riêng, người xem cây không phải tải.
const AdminPage = lazy(() => import("./components/admin/AdminPage").then((module) => ({ default: module.AdminPage })));

function useRoute() {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return parseRoute(hash);
}

const LANGUAGES: [Lang, string, string][] = [
  ["vi", "VI", "Tiếng Việt"],
  ["en", "EN", "English"],
];

export function App() {
  const t = useT();
  const lang = useUi((state) => state.lang);
  const setLang = useUi((state) => state.setLang);
  const user = useAuth((state) => state.user);
  const refreshUser = useAuth((state) => state.refresh);
  const logOut = useAuth((state) => state.logOut);
  const route = useRoute();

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
        <a className="masthead__name" href="#/">
          {t("appName")}
        </a>
        {/* Đường dẫn về danh sách: tên dataset đang xem đã có ở đầu thanh bên, không lặp lại ở đây. */}
        <a className="masthead__back" href="#/" aria-current={route.page === "list" ? "page" : undefined}>
          {t("datasets")}
        </a>
        <div className="masthead__end">
          {/* Chưa biết ai đang dùng (đang hỏi server) thì chưa hiện gì, để nút không nhấp nháy lúc mở trang. */}
          {user === null && route.page !== "login" && (
            <a className="masthead__account" href="#/login">
              {t("logIn")}
            </a>
          )}
          {user && (
            <nav className="masthead__nav" aria-label={t("submitSample")}>
              <a href="#/submit" aria-current={route.page === "submit" ? "page" : undefined}>
                {t("submitSample")}
              </a>
              <a href="#/mine" aria-current={route.page === "mine" ? "page" : undefined}>
                {t("mySamples")}
              </a>
              {user.role === "admin" && (
                <a href="#/admin/jobs" aria-current={route.page === "admin" ? "page" : undefined}>
                  {t("admin")}
                </a>
              )}
            </nav>
          )}
          {user && (
            <span className="masthead__account">
              <a href="#/account" aria-current={route.page === "account" ? "page" : undefined}>
                {user.displayName}
              </a>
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
      {route.page === "dataset" && (
        <DatasetView key={`${route.slug}?${route.query}`} slug={route.slug} tip={route.tip} query={route.query} />
      )}
      {route.page === "login" && <LoginPage />}
      {route.page === "submit" && <SubmitPage />}
      {route.page === "mine" && <MySamplesPage />}
      {route.page === "editSample" && <EditSamplePage internalId={route.internalId} />}
      {route.page === "account" && <AccountPage />}
      {route.page === "admin" && (
        <Suspense fallback={<main className="page" />}>
          <AdminPage section={route.section} />
        </Suspense>
      )}
      {route.page === "list" && <DatasetList />}
    </div>
  );
}
