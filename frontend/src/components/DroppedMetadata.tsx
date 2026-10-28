import { useId, useRef } from "react";

import type { DropErrorCode, DroppedMetadata } from "../data/dropped";
import type { MessageKey } from "../i18n";
import { useT } from "../state/store";
import { InfoTip } from "./InfoTip";

/** Kết quả đọc một file đã thả vào (Phase 49): các cột đã thêm, hay lý do không dùng được. */
export type DropReport =
  | { fileName: string; result: DroppedMetadata; error: null }
  | { fileName: string; result: null; error: DropErrorCode | "read" };

const ERRORS: Record<DropErrorCode | "read", MessageKey> = {
  type: "droppedErrorType",
  tooLarge: "droppedErrorTooLarge",
  empty: "droppedErrorEmpty",
  noColumns: "droppedErrorNoColumns",
  noMatch: "droppedErrorNoMatch",
  read: "droppedErrorRead",
};

interface Props {
  reports: DropReport[];
  /** Số cột đang được thêm từ file. */
  added: number;
  onFiles(files: File[]): void;
  onClear(): void;
}

/** Mục "Metadata thêm" ở thanh bên: chọn file (thay cho kéo thả), bảng báo của từng file, và nút gỡ. */
export function DroppedMetadataPanel({ reports, added, onFiles, onClear }: Props) {
  const t = useT();
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  return (
    <section className="dropped">
      <div className="section-head">
        <span className="dropped__title">{t("droppedTitle")}</span>
        <InfoTip topic={t("droppedTitle")}>{t("droppedHint")}</InfoTip>
      </div>
      <input
        ref={input}
        id={inputId}
        className="visually-hidden"
        type="file"
        multiple
        accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"
        aria-label={t("droppedAdd")}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          // Chọn lại đúng file đó lần sau vẫn là một lần đổi.
          event.target.value = "";
          if (files.length > 0) onFiles(files);
        }}
      />
      <button type="button" onClick={() => input.current?.click()}>
        {t("droppedAdd")}
      </button>
      {reports.length > 0 && (
        <ul className="dropped__reports" role="status">
          {reports.map((report, index) =>
            report.error ? (
              <li key={index} className="notice">
                {t(ERRORS[report.error], { file: report.fileName })}
              </li>
            ) : (
              <li key={index}>
                {t("droppedReport", {
                  file: report.fileName,
                  columns: report.result.columns.length,
                  matched: report.result.matchedRows,
                  unmatched: report.result.unmatchedRows,
                })}
                {report.result.unmatched.length > 0 && (
                  <span className="hint"> {t("droppedUnmatched", { names: report.result.unmatched.join(", ") })}</span>
                )}
                {report.result.ignored.length > 0 && (
                  <span className="hint"> {t("droppedIgnored", { fields: report.result.ignored.join(", ") })}</span>
                )}
              </li>
            ),
          )}
        </ul>
      )}
      {added > 0 && (
        <button type="button" className="quiet" onClick={onClear}>
          {t("droppedClear")}
        </button>
      )}
    </section>
  );
}
