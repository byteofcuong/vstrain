import { useId, useRef, useState, type FormEvent } from "react";

import { ApiError, submitBatch, type BatchItem, type BatchResult } from "../api";
import type { MessageKey } from "../i18n";
import { useT } from "../state/store";
import {
  BATCH_TEMPLATE,
  MAX_METADATA_BYTES,
  batchProblemMessage,
  identicalNames,
  mergeResults,
  onlyRows,
} from "../submit/batch";
import { readText } from "../submit/encoding";
import { MAX_FASTA_BYTES, identicalSampleNote, isLimit, limitMessage } from "../submit/form";
import { VisibilityChoice, type Visibility } from "./VisibilityChoice";
import { Link } from "./Link";

type FileField = "fasta" | "metadata";
type Problems = Partial<Record<FileField, MessageKey>>;
type Texts = { fasta: string; metadata: string };

/** Tải file TSV mẫu, tạo ngay trên trình duyệt. */
function saveTemplate(): void {
  const url = URL.createObjectURL(new Blob([BATCH_TEMPLATE], { type: "text/tab-separated-values;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "mau-metadata.tsv";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Nộp nhiều mẫu một lần (`specs/SPEC-submission.md`, Phase 36): một file FASTA nhiều bản ghi và một file TSV
 * metadata. Kết quả liệt kê từng dòng; các dòng có chuỗi giống hệt một mẫu đã có được nộp lại riêng khi người nộp
 * xác nhận, nên các mẫu đã lưu không bị nộp lần hai.
 */
export function BatchSubmit() {
  const t = useT();
  const [fasta, setFasta] = useState<File | null>(null);
  const [metadata, setMetadata] = useState<File | null>(null);
  const [problems, setProblems] = useState<Problems>({});
  const [failure, setFailure] = useState<MessageKey | null>(null);
  const [sending, setSending] = useState(false);
  const [visibility, setVisibility] = useState<Visibility>("private");
  // Kết quả gắn với đúng hai file lúc gửi: chọn file khác thì kết quả và nút nộp lại không còn đúng, nên biến mất.
  const [outcome, setOutcome] = useState<{ result: BatchResult; texts: Texts; content: string } | null>(null);
  const fastaId = useId();
  const metadataId = useId();
  const summary = useRef<HTMLParagraphElement>(null);
  // Đặt ngay khi bấm, trước khi đọc file: bấm đúp không gửi lô lần hai (state `sending` chỉ đổi ở lần vẽ sau).
  const busy = useRef(false);
  const content = JSON.stringify([
    fasta && [fasta.name, fasta.size, fasta.lastModified],
    metadata && [metadata.name, metadata.size, metadata.lastModified],
  ]);
  const shown = outcome !== null && outcome.content === content ? outcome : null;

  const fail = (found: Problems, general: MessageKey) => {
    setProblems(found);
    setFailure(general);
    summary.current?.focus();
  };

  /** Chạy một lần gửi; lần bấm trong lúc đang gửi bị bỏ qua. */
  const once = async (task: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    try {
      await task();
    } finally {
      busy.current = false;
      setSending(false);
    }
  };

  const send = async (texts: Texts, allow: string[], done: (result: BatchResult) => void) => {
    setProblems({});
    setFailure(null);
    try {
      done(await submitBatch(texts, allow, visibility === "public"));
    } catch (error) {
      if (error instanceof ApiError && error.status === 422) {
        const fromServer: Problems = {};
        for (const detail of error.details) {
          const field = detail.field === "fasta" || detail.field === "metadata" ? detail.field : null;
          if (field && !fromServer[field]) fromServer[field] = batchProblemMessage(detail.code);
        }
        fail(fromServer, "fixProblems");
      } else if (error instanceof ApiError && isLimit(error.status, error.code)) {
        fail({}, limitMessage(error.code));
      } else if (error instanceof ApiError && error.status === 413) {
        fail({ fasta: "problem_FASTA_TOO_LARGE" }, "fixProblems");
      } else {
        console.error(error);
        fail({}, "submitFailed");
      }
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const found: Problems = {};
    if (fasta === null) found.fasta = "problem_FILE_REQUIRED";
    else if (fasta.size > MAX_FASTA_BYTES) found.fasta = "problem_FASTA_TOO_LARGE";
    if (metadata === null) found.metadata = "batch_METADATA_REQUIRED";
    else if (metadata.size > MAX_METADATA_BYTES) found.metadata = "batch_METADATA_TOO_LARGE";
    if (Object.keys(found).length > 0 || fasta === null || metadata === null) return fail(found, "fixProblems");
    await once(async () => {
      // File từ Excel có thể là UTF-16 hay Windows-1258 (Phase 59).
      const texts = { fasta: await readText(fasta), metadata: await readText(metadata) };
      setOutcome(null);
      await send(texts, [], (result) => setOutcome({ result, texts, content }));
    });
  };

  const resend = async () => {
    if (!shown) return;
    const names = identicalNames(shown.result);
    await once(() =>
      send(onlyRows(shown.texts.fasta, shown.texts.metadata, names), names, (again) =>
        setOutcome({ ...shown, result: mergeResults(shown.result, again) }),
      ),
    );
  };

  const asked = shown ? identicalNames(shown.result).length : 0;
  const file = (
    id: string,
    field: FileField,
    label: MessageKey,
    hint: MessageKey,
    choose: (file: File | null) => void,
  ) => (
    <div className="field">
      <label htmlFor={id}>{t(label)}</label>
      <input
        id={id}
        aria-invalid={problems[field] ? true : undefined}
        aria-describedby={`${id}-note`}
        type="file"
        accept={
          field === "fasta" ? ".fasta,.fa,.fas,.fna,.txt,text/plain" : ".tsv,.txt,text/tab-separated-values,text/plain"
        }
        onChange={(event) => choose(event.target.files?.[0] ?? null)}
      />
      <p id={`${id}-note`} className={problems[field] ? "field__problem" : "hint"}>
        {t(problems[field] ?? hint)}
      </p>
    </div>
  );

  return (
    <>
      <p>{t("batchIntro")}</p>
      <p>
        {t("batchColumns")}{" "}
        <button type="button" className="link-button" onClick={saveTemplate}>
          {t("batchTemplate")}
        </button>
      </p>
      <form className="form" onSubmit={(event) => void submit(event)} noValidate>
        <p ref={summary} tabIndex={-1} className={failure ? "notice" : "visually-hidden"} role="alert">
          {failure ? t(failure) : ""}
        </p>
        {file(fastaId, "fasta", "fastaFileMany", "fastaManyHint", setFasta)}
        {file(metadataId, "metadata", "metadataFile", "metadataHint", setMetadata)}
        <VisibilityChoice value={visibility} onChange={setVisibility} batch />
        <button type="submit" className="button button--primary" disabled={sending}>
          {t(sending ? "submitting" : "batchSubmit")}
        </button>
      </form>

      {shown && (
        <section className="batch-result" aria-live="polite">
          <h2>{t("batchResultTitle", { submitted: shown.result.submitted, refused: shown.result.refused })}</h2>
          {shown.result.submitted > 0 && (
            <p>
              <Link to="/mine">{t("batchSeeMine")}</Link>
            </p>
          )}
          <ul className="batch-result__list">
            {shown.result.items.map((item, index) => (
              <BatchRow key={index} item={item} />
            ))}
          </ul>
          {asked > 0 && (
            <div className="identical">
              <p>{t("identicalExplain")}</p>
              <button type="button" className="button" disabled={sending} onClick={() => void resend()}>
                {t("batchSubmitIdentical", { count: asked })}
              </button>
            </div>
          )}
        </section>
      )}
    </>
  );
}

function BatchRow({ item }: { item: BatchItem }) {
  const t = useT();
  return (
    <li className="batch-result__item" data-status={item.status}>
      <span className="batch-result__name">{item.name || t("batchNoName")}</span>
      {": "}
      {t(`batchStatus_${item.status}` as MessageKey)}
      {item.problems.length > 0 && (
        <ul>
          {item.problems.map((problem, index) => (
            <li key={index}>
              <code>{problem.field}</code>: {t(batchProblemMessage(problem.code))}
            </li>
          ))}
        </ul>
      )}
      {item.status === "identical" && (
        <>
          <p>{t("identicalTitle", { count: item.matchCount })}</p>
          <ul>
            {item.matches.map((match, index) => {
              const note = identicalSampleNote(match);
              return (
                <li key={index}>
                  <span className="identical__name">{match.displayName}</span> ({t(note.key, note.values)})
                </li>
              );
            })}
          </ul>
        </>
      )}
    </li>
  );
}
