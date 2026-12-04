import { BATCH_TEMPLATE } from "./batch";

/** Tên file TSV mẫu khi tải về. */
export const TEMPLATE_NAME = "mau-metadata.tsv";

/**
 * Tải file TSV mẫu, tạo ngay trên trình duyệt: trang nộp nhiều mẫu và trang Hướng dẫn (Phase 78) dùng cùng một file,
 * nên hướng dẫn không bao giờ nói về một file khác với file người nộp thật sự tải.
 */
export function saveTemplate(): void {
  const url = URL.createObjectURL(new Blob([BATCH_TEMPLATE], { type: "text/tab-separated-values;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = TEMPLATE_NAME;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
