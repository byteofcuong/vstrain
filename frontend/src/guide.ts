import type { MessageKey } from "./i18n";

/**
 * Trang Hướng dẫn (`specs/SPEC-nhieu-mam-benh.md`, Phase 78, #14): nội dung của trang là dữ liệu ở đây, nên thứ tự
 * các mục, các câu và các link đều kiểm được bằng test; `components/GuidePage.tsx` chỉ vẽ.
 */
export interface GuideSection {
  /** Dùng làm `id` của mục, nên link `#<id>` từ ngoài mở đúng chỗ. */
  id: string;
  title: MessageKey;
  /** Các đoạn của mục, theo thứ tự. */
  body: MessageKey[];
  /** Trang mà mục này nói về; `null` khi mục không dẫn đi đâu. */
  link: { to: string; label: MessageKey } | null;
  /** Mục này có nút tải file TSV mẫu (mục nộp mẫu). */
  template?: true;
}

export const GUIDE_SECTIONS: readonly GuideSection[] = [
  {
    id: "tree",
    title: "guideTreeTitle",
    body: ["guideTreeIntro", "guideTreeAxis", "guideTreeDates"],
    link: { to: "/", label: "datasets" },
  },
  {
    id: "filters",
    title: "guideFiltersTitle",
    body: ["guideFiltersIntro", "guideFiltersMap", "guideFiltersShare"],
    link: null,
  },
  {
    id: "submit",
    title: "guideSubmitTitle",
    body: ["guideSubmitIntro", "guideSubmitColumns", "guideSubmitAfter"],
    link: { to: "/submit", label: "submitSample" },
    template: true,
  },
  {
    id: "report",
    title: "guideReportTitle",
    body: ["guideReportIntro", "guideReportSignals"],
    link: { to: "/report", label: "report" },
  },
  {
    id: "limits",
    title: "guideLimitsTitle",
    body: ["guideLimitsData", "guideLimitsScience"],
    link: null,
  },
];
