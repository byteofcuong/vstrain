"""Đọc JSON lồng sâu tuỳ ý: `json.loads` khi được, một bộ đọc dạng vòng lặp khi cây quá sâu cho nó.

Bộ đọc C của `json` đệ quy theo độ lồng nhau và dừng ở giới hạn đệ quy của Python: trong image worker (Python 3.11)
nó đã hỏng ở cây 500 tầng (mỗi tầng cây là một object và một mảng `children`). Cây phát sinh loài có thể sâu hơn thế
nhiều (cây gần như một chuỗi), và Auspice trong trình duyệt vẫn đọc được. Bộ đọc thay thế dùng ngăn xếp, cùng
`scanstring` và biểu thức số của thư viện chuẩn, nên cho đúng kết quả của `json.loads`; nó chậm hơn, chỉ chạy khi
`json.loads` gặp `RecursionError`.
"""

import json
import json.decoder
import json.scanner
import re
from typing import Any

_WHITESPACE = re.compile(r"[ \t\n\r]*")
_NUMBER = json.scanner.NUMBER_RE
_CONSTANTS = {"true": True, "false": False, "null": None, "NaN": float("nan"), "Infinity": float("inf")}


def load_json(text: str | bytes, *, force_iterative: bool = False) -> Any:
    """Như `json.loads`, kể cả với dữ liệu lồng sâu hơn giới hạn đệ quy. Lỗi cú pháp là `json.JSONDecodeError`."""
    if isinstance(text, bytes):
        text = text.decode("utf-8")
    if not force_iterative:
        try:
            return json.loads(text)
        except RecursionError:
            pass
    return _load_iteratively(text)


def dump_json(value: Any, *, force_iterative: bool = False) -> bytes:
    """Như `json.dumps(value, ensure_ascii=False, separators=(",", ":"))` mã hoá UTF-8, kể cả khi lồng quá sâu.

    Bộ ghi C của `json` cũng đệ quy như bộ đọc. Bộ ghi thay thế dùng ngăn xếp và chính `json.dumps` cho từng giá trị
    đơn, nên ra đúng từng byte; nó chỉ chạy khi `json.dumps` gặp `RecursionError`.
    """
    if not force_iterative:
        try:
            return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        except RecursionError:
            pass
    return _dump_iteratively(value).encode("utf-8")


def _dump_iteratively(value: Any) -> str:
    parts: list[str] = []
    # Mỗi phần tử: (True, chữ viết sẵn) hoặc (False, giá trị còn phải viết). Ngăn xếp nên đẩy theo thứ tự ngược.
    pending: list[tuple[bool, Any]] = [(False, value)]
    while pending:
        written, item = pending.pop()
        if written:
            parts.append(item)
        elif isinstance(item, dict) and item:
            pending.append((True, "}"))
            entries = list(item.items())
            for index in range(len(entries) - 1, -1, -1):
                key, inner = entries[index]
                pending.append((False, inner))
                prefix = "," if index else ""
                pending.append((True, prefix + json.dumps(key, ensure_ascii=False) + ":"))
            pending.append((True, "{"))
        elif isinstance(item, list) and item:
            pending.append((True, "]"))
            for index in range(len(item) - 1, -1, -1):
                pending.append((False, item[index]))
                if index:
                    pending.append((True, ","))
            pending.append((True, "["))
        else:
            parts.append(json.dumps(item, ensure_ascii=False))
    return "".join(parts)


def _scalar(text: str, position: int) -> tuple[Any, int]:
    """Một giá trị không phải object hay mảng, bắt đầu ở `position`; trả về giá trị và vị trí sau nó."""
    if text.startswith('"', position):
        return json.decoder.scanstring(text, position + 1)
    if text.startswith("-Infinity", position):
        return float("-inf"), position + len("-Infinity")
    for word, value in _CONSTANTS.items():
        if text.startswith(word, position):
            return value, position + len(word)
    match = _NUMBER.match(text, position)
    if match is None:
        raise json.JSONDecodeError("Expecting value", text, position)
    integer, fraction, exponent = match.groups()
    number = float(integer + (fraction or "") + (exponent or "")) if fraction or exponent else int(integer)
    return number, match.end()


def _load_iteratively(text: str) -> Any:
    skip = _WHITESPACE.match
    containers: list[Any] = []  # object hay mảng đang mở, trong cùng ở cuối
    keys: list[str | None] = []  # khoá đang chờ giá trị của từng container (mảng: None)
    result: Any = None

    def read_key(position: int) -> int:
        position = skip(text, position).end()
        if not text.startswith('"', position):
            raise json.JSONDecodeError("Expecting property name enclosed in double quotes", text, position)
        keys[-1], position = json.decoder.scanstring(text, position + 1)
        position = skip(text, position).end()
        if not text.startswith(":", position):
            raise json.JSONDecodeError("Expecting ':' delimiter", text, position)
        return position + 1

    position = 0
    expecting_value = True
    while True:
        position = skip(text, position).end()
        if expecting_value:
            char = text[position : position + 1]
            if char in ("{", "["):
                after = skip(text, position + 1).end()
                closing = "}" if char == "{" else "]"
                if text.startswith(closing, after):
                    value, position = ({} if char == "{" else []), after + 1
                else:
                    containers.append({} if char == "{" else [])
                    keys.append(None)
                    position = read_key(position + 1) if char == "{" else position + 1
                    continue
            else:
                value, position = _scalar(text, position)
            # Gắn giá trị vừa đọc vào container đang mở, hoặc nó là cả tài liệu.
            if not containers:
                result = value
            elif isinstance(containers[-1], list):
                containers[-1].append(value)
            else:
                containers[-1][keys[-1]] = value
            expecting_value = False
            continue

        if not containers:
            if position != len(text):
                raise json.JSONDecodeError("Extra data", text, position)
            return result
        top = containers[-1]
        char = text[position : position + 1]
        if char == ",":
            position = read_key(position + 1) if isinstance(top, dict) else position + 1
            expecting_value = True
        elif char == ("}" if isinstance(top, dict) else "]"):
            value = containers.pop()
            keys.pop()
            position += 1
            if not containers:
                result = value
            elif isinstance(containers[-1], list):
                containers[-1].append(value)
            else:
                containers[-1][keys[-1]] = value
        else:
            raise json.JSONDecodeError("Expecting ',' delimiter", text, position)
