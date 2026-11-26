import type { BatchResult } from "../api";
import type { MessageKey } from "../i18n";
import { problemMessage } from "./form";

/**
 * Phần logic của form nộp nhiều mẫu (`specs/SPEC-submission.md`, Phase 36), tách khỏi giao diện để thử được. Server
 * vẫn đọc và kiểm tra lại mọi thứ.
 */

/** Số bản ghi tối đa của một lô và cỡ tối đa của file metadata (xem `validate.py`). */
export const MAX_BATCH = 20;
export const MAX_METADATA_BYTES = 256 * 1024;

/**
 * File TSV mẫu: các cột server đọc, và hai dòng ví dụ: ngày ISO và ngày viết ngày trước tháng, tên tỉnh có dấu và
 * không dấu (Phase 59). Ba cột cuối chỉ phòng đã nộp và admin thấy.
 */
export const BATCH_TEMPLATE =
  "name\tcollection_date\tprovince\thost\tdistrict\tlab_code\tsent_by\n" +
  "Hà_Nội/01/2024\t2024-01-15\tHà Nội\tHomo sapiens\tQuận Đống Đa\tHN-0001\tBệnh viện Bạch Mai\n" +
  "KH/02/2024\t20/02/2024\tKhanh Hoa\tHomo sapiens\t\t\t\n";

/** Mã lỗi chỉ lô mới có, hoặc cần lời khác với form một mẫu (tỉnh ghi bằng chữ thay vì chọn trong danh sách). */
const BATCH_PROBLEMS = new Set<string>([
  "TOO_MANY_SEQUENCES",
  "METADATA_TOO_LARGE",
  "METADATA_REQUIRED",
  "MISSING_COLUMN",
  "CSV_NOT_TSV",
  "DUPLICATE_COLUMN",
  "EMPTY_METADATA",
  "DUPLICATE_NAME",
  "MISSING_METADATA",
  "MISSING_SEQUENCE",
  "AMBIGUOUS_UNIT",
  "UNKNOWN_UNIT",
]);

export function batchProblemMessage(code: string | undefined): MessageKey {
  return code !== undefined && BATCH_PROBLEMS.has(code) ? (`batch_${code}` as MessageKey) : problemMessage(code);
}

/** Tên như server so: NFC, bỏ khoảng trắng hai đầu. */
const nameKey = (raw: string) => raw.normalize("NFC").trim();
const textLines = (text: string) =>
  text
    .replace(/^\ufeff/, "")
    .replace(/\r\n?/g, "\n")
    .split("\n");

/**
 * Chỉ các bản ghi FASTA và dòng metadata mang một trong các tên `names`, chép nguyên từ file người nộp đã chọn. Dùng
 * khi nộp lại riêng các dòng giống hệt: các dòng đã được lưu không bị gửi lần hai.
 */
export function onlyRows(
  fasta: string,
  metadata: string,
  names: readonly string[],
): { fasta: string; metadata: string } {
  const wanted = new Set(names.map(nameKey));
  const records: string[] = [];
  let keep = false;
  for (const line of textLines(fasta)) {
    const trimmed = line.trim();
    if (trimmed.startsWith(">")) keep = wanted.has(nameKey(/^\S*/.exec(trimmed.slice(1))![0]));
    if (keep && trimmed) records.push(line);
  }

  const lines = textLines(metadata);
  const start = lines.findIndex((line) => line.trim() !== "");
  if (start < 0) return { fasta: joined(records), metadata: "" };
  const header = lines[start];
  const at = header.split("\t").findIndex((cell) => cell.trim().toLowerCase() === "name");
  const rows = lines.slice(start + 1).filter((line) => at >= 0 && wanted.has(nameKey(line.split("\t")[at] ?? "")));
  return { fasta: joined(records), metadata: joined([header, ...rows]) };
}

const joined = (lines: string[]) => (lines.length > 0 ? lines.join("\n") + "\n" : "");

/** Tên các dòng server hỏi lại vì chuỗi giống hệt một mẫu đã có. */
export function identicalNames(result: BatchResult): string[] {
  return result.items.filter((item) => item.status === "identical").map((item) => item.name);
}

/** Kết quả của lần nộp lại đè lên đúng các dòng đó trong kết quả đầu, theo thứ tự của lần đầu. */
export function mergeResults(first: BatchResult, again: BatchResult): BatchResult {
  const newer = new Map(again.items.map((item) => [item.name, item]));
  const items = first.items.map((item) => newer.get(item.name) ?? item);
  const submitted = items.filter((item) => item.status === "submitted").length;
  return { items, submitted, refused: items.length - submitted };
}
