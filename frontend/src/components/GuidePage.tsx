import { GUIDE_SECTIONS } from "../guide";
import { useT } from "../state/store";
import { saveTemplate } from "../submit/template";
import { Link } from "./Link";

/**
 * Trang Hướng dẫn (`specs/SPEC-nhieu-mam-benh.md`, Phase 78, #14): năm mục cho người mới, song ngữ như mọi trang
 * khác. Nội dung là `GUIDE_SECTIONS`; trang chỉ vẽ, nên thứ tự và các link kiểm được bằng test.
 */
export function GuidePage() {
  const t = useT();
  return (
    <main className="page guide">
      <header>
        <h1>{t("guide")}</h1>
        <p className="hint">{t("guideIntro")}</p>
      </header>
      <nav className="guide__toc" aria-label={t("guide")}>
        <ul>
          {GUIDE_SECTIONS.map((section) => (
            <li key={section.id}>
              <a href={`#${section.id}`}>{t(section.title)}</a>
            </li>
          ))}
        </ul>
      </nav>
      {GUIDE_SECTIONS.map((section) => (
        <section key={section.id} id={section.id} className="guide__section">
          <h2>{t(section.title)}</h2>
          {section.body.map((key) => (
            <p key={key}>{t(key)}</p>
          ))}
          <p className="guide__actions">
            {section.link && <Link to={section.link.to}>{t(section.link.label)}</Link>}
            {section.template && (
              <button type="button" onClick={saveTemplate}>
                {t("guideTemplate")}
              </button>
            )}
          </p>
        </section>
      ))}
    </main>
  );
}
