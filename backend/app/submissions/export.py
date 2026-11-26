"""Tải về danh sách mẫu của phòng dạng TSV (Phase 59, `specs/SPEC-cong-cu-nguoi-nop.md`).

Ô do người nộp gõ đi thẳng vào bảng tính của người tải, nên ô mà bảng tính sẽ chạy như công thức được vô hiệu
(OWASP "CSV injection"): thêm dấu nháy đơn ở đầu. Ô là một số (kể cả số âm) thì giữ nguyên.

Từ Phase 68 (G6) file mở đầu bằng BOM UTF-8 (Excel đọc file không BOM bằng bảng mã của máy, vỡ chữ có dấu), và có
thêm cột cho biết mẫu đang ở đâu: stage, clade của chỗ gắn tạm, cây đã vào, vì sao không vào cây, mã lỗi kiểm tra,
lý do bị ẩn.
"""

import re
from collections.abc import Iterable, Sequence
from typing import Any

# Ký tự mà Excel, LibreOffice, Google Sheets coi là mở đầu một công thức, cả dạng full-width.
_FORMULA_START = frozenset("=+-@\uff1d\uff0b\uff0d\uff20")
_NUMBER = re.compile(r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?")
_CONTROL = re.compile(r"[\t\r\n]")

COLUMNS = (
    "internal_id",
    "lab_code",
    "name",
    "collection_date",
    "province_code",
    "province",
    "district",
    "sent_by",
    "host",
    "status",
    "published",
    "lineage",
    "kind",
    "stage",
    "clade",
    "in_trees",
    "not_in_tree",
    "reject_code",
    "hidden_reason",
    "submitted_at",
    "submitted_by",
    "lab",
)
# Trần số dòng của một lần tải; hơn thế thì người tải thu hẹp bằng ô tìm.
MAX_ROWS = 10_000
BOM = "\ufeff"


def spreadsheet_safe(value: str) -> str:
    """Ô không bị bảng tính chạy như công thức: thêm `'` ở đầu nếu ô (bỏ khoảng trắng đầu) mở đầu bằng `=`, `+`, `-`,
    `@` hay dạng full-width của chúng, hoặc ô mở đầu bằng tab, CR; trừ khi cả ô là một số."""
    if not value or _NUMBER.fullmatch(value):
        return value
    first = value.lstrip(" ")[:1]
    if first in _FORMULA_START or value[0] in "\t\r":
        return "'" + value
    return value


def _cell(value: Any) -> str:
    text = "" if value is None else str(value)
    # Tab, xuống dòng thành dấu cách sau khi đã xét công thức: ô vẫn là một ô, dòng vẫn là một dòng. Ô có nháy kép thì
    # đặt trong nháy kép (nháy bên trong viết đôi), như `tree/export.ts`: bảng tính coi `"` ở đầu ô là mở một ô có nháy
    # và nuốt cả tab, dòng sau vào đó (review P59 pha 2, phát hiện 5).
    value = _CONTROL.sub(" ", spreadsheet_safe(text))
    return '"' + value.replace('"', '""') + '"' if '"' in value else value


def _listed(parts: Iterable[str]) -> str:
    return "; ".join(parts)


def submissions_tsv(items: Iterable[dict[str, Any]], unit_names: dict[str, str]) -> str:
    """Bảng TSV của các mẫu đã mô tả bởi `service.describe`; `unit_names` là tên tỉnh theo mã."""
    lines = [BOM + "\t".join(COLUMNS)]
    for item in items:
        row: Sequence[Any] = (
            item["internal_id"],
            item["lab_code"],
            item["display_name"],
            item["collection_date"],
            item["unit_code"],
            unit_names.get(item["unit_code"] or "", ""),
            item["district"],
            item["sent_by"],
            item["host"],
            item["status"],
            "yes" if item["published_at"] is not None else "no",
            item["lineage"],
            item["kind"],
            item["stage"],
            _listed(f"{where['dataset']}: {where['clade']}" for where in item["placements"] if where["clade"]),
            _listed(where["dataset"] for where in item["in_datasets"]),
            _listed(f"{where['dataset']}: {where['reason']}" for where in item["dropped_from"]),
            item["reject_code"],
            item["hidden_reason"],
            item["submitted_at"].isoformat(),
            item["submitter_name"],
            item["lab_name"],
        )
        lines.append("\t".join(_cell(value) for value in row))
    return "\n".join(lines) + "\n"
