import { describe, expect, it } from "vitest";

import { decodeText } from "./encoding";

/** "Hà Nội" như Excel ghi bằng từng bảng mã. */
const TEXT = "name\tprovince\nHà_Nội/01\tHà Nội\n";
const utf8 = new TextEncoder().encode(TEXT);

function utf16(text: string, littleEndian: boolean): Uint8Array {
  const bytes = new Uint8Array(2 + text.length * 2);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 0xfeff, littleEndian);
  for (let index = 0; index < text.length; index += 1)
    view.setUint16(2 + index * 2, text.charCodeAt(index), littleEndian);
  return bytes;
}

// Windows-1258: "à" là 0xE0; "ộ" là "ô" (0xF4) cộng dấu nặng tổ hợp (0xF2).
const ascii = (text: string) => Array.from(text, (character) => character.charCodeAt(0));
const cp1258 = Uint8Array.from([
  ...ascii("name\tprovince\nH"),
  0xe0,
  ...ascii("_N"),
  0xf4,
  0xf2,
  ...ascii("i/01\tH"),
  0xe0,
  ...ascii(" N"),
  0xf4,
  0xf2,
  ...ascii("i\n"),
]);

describe("decodeText (Phase 59, C9)", () => {
  it("đọc UTF-8 có và không có BOM, UTF-16 hai chiều có BOM, Windows-1258 không BOM, ra cùng văn bản", () => {
    expect(decodeText(utf8)).toBe(TEXT);
    expect(decodeText(Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8]))).toBe(TEXT);
    expect(decodeText(utf16(TEXT, true))).toBe(TEXT);
    expect(decodeText(utf16(TEXT, false))).toBe(TEXT);
    expect(decodeText(cp1258)).toBe(TEXT);
  });

  it("không để BOM ở đầu tên cột đầu tiên", () => {
    expect(decodeText(Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8])).startsWith("name")).toBe(true);
  });
});
