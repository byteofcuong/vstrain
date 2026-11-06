/**
 * Đọc file văn bản người nộp chọn (Phase 59, `specs/SPEC-cong-cu-nguoi-nop.md`): Excel trên Windows ghi file "Unicode
 * Text" bằng UTF-16 có BOM, "CSV UTF-8" bằng UTF-8 có BOM, và "Text (Tab delimited)" bằng bảng mã của máy, với tiếng
 * Việt là Windows-1258. Server chỉ nhận văn bản, nên giải mã ở đây.
 */

/** Văn bản của các byte: theo BOM nếu có; không có thì UTF-8, hỏng thì Windows-1258. BOM không nằm trong kết quả. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Không phải UTF-8: Windows-1258 dùng dấu tổ hợp cho phần lớn chữ có dấu; đưa về dạng dựng sẵn như mọi chỗ khác.
    return new TextDecoder("windows-1258").decode(bytes).normalize("NFC");
  }
}

/** Văn bản của một file người nộp chọn (`decodeText`). */
export async function readText(file: Blob): Promise<string> {
  return decodeText(new Uint8Array(await file.arrayBuffer()));
}
