"""Kiểm workflow đã chép vào `vendor/` còn đúng như lúc chép (ranh giới tin cậy của ADR-011)."""

import hashlib
import re
from pathlib import Path

CHECKSUMS = "SHA256SUMS"
NOTES = "VENDORED.md"
# Một dòng của `sha256sum` ở chế độ văn bản: hash, hai dấu cách, đường dẫn tương đối không có `..`.
_LINE = re.compile(r"^(?P<hash>[0-9a-f]{64})  (?P<path>(?!/)(?!(?:.*/)?\.\.(?:/|$))[^\r\n]+)$")


def _digest(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def verify_vendored(directory: Path) -> list[str]:
    """Các chỗ lệch giữa `directory` và danh sách `SHA256SUMS` của nó; rỗng là khớp đúng.

    File bị sửa (kể cả chỉ đổi kiểu xuống dòng), thừa hay thiếu đều là lệch. Danh sách hỏng thì không so tiếp.
    """
    checksums = directory / CHECKSUMS
    if not checksums.is_file():
        return [f"missing: {CHECKSUMS}"]
    expected: dict[str, str] = {}
    for number, line in enumerate(checksums.read_text(encoding="utf-8").splitlines(), start=1):
        match = _LINE.match(line)
        if match is None or match["path"] in expected:
            return [f"bad line {number} of {CHECKSUMS}"]
        expected[match["path"]] = match["hash"]

    present = {
        path.relative_to(directory).as_posix() for path in directory.rglob("*") if path.is_file() or path.is_symlink()
    } - {CHECKSUMS, NOTES}
    problems = [f"missing: {name}" for name in sorted(expected.keys() - present)]
    problems += [f"extra: {name}" for name in sorted(present - expected.keys())]
    for name in sorted(expected.keys() & present):
        path = directory / name
        if path.is_symlink() or _digest(path) != expected[name]:
            problems.append(f"changed: {name}")
    return problems
