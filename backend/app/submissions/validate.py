"""Kiểm tra một lần nộp mẫu trước khi nó chạm vào database hay công cụ.

Mọi hàm ở đây thuần tuý: nhận văn bản, trả giá trị đã làm sạch hoặc ném `InvalidSubmission` kèm danh sách lỗi.
Mỗi lỗi có tên trường, một mã để giao diện dịch, và một câu tiếng Anh cho người phát triển. Câu đó không bao giờ
chép lại nội dung người dùng gửi lên, ngoài một ký tự sai.
"""

import calendar
import datetime as dt
import re
import unicodedata
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass
from typing import TypeVar

# Một genome dengue khoảng 11 KB; 2 MB là rất rộng cho một bản ghi mà vẫn đủ nhỏ để đọc trọn vào bộ nhớ.
MAX_FASTA_CHARS = 2 * 1024 * 1024
MAX_NAME_LENGTH = 300
MAX_HOST_LENGTH = 100
OLDEST_YEAR = 1900

# Mã nucleotide của IUPAC. Dấu gạch (chỗ trống của một alignment) không được nhận: chuỗi nộp là chuỗi thô.
_NUCLEOTIDES = frozenset("ACGTRYKMSWBDHVN")
_KNOWN_BASES = "ACGT"
_DATE = re.compile(r"(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?")
# Ngày viết ngày trước tháng như ở Việt Nam (Phase 59): "15/01/2024", "5.1.2024", "01/2024"; từ Phase 68 cả dấu gạch
# ("15-01-2024", "01-2024"). Năm luôn đủ bốn chữ số, nên "2024-01" vẫn là năm trước tháng (`_DATE` xét trước).
_DAY_FIRST = re.compile(r"(?:(\d{1,2})[/.-])?(\d{1,2})[/.-](\d{4})")
# Ký tự điều khiển, ký tự định dạng vô hình (kể cả ký tự đổi chiều chữ), vùng dùng riêng, mã chưa gán, và hai
# ký tự ngắt dòng của Unicode.
_UNPRINTABLE_CATEGORIES = ("C", "Zl", "Zp")

T = TypeVar("T")


@dataclass(frozen=True)
class Problem:
    field: str
    code: str
    message: str


class InvalidSubmission(ValueError):
    def __init__(self, problems: list[Problem]) -> None:
        super().__init__("; ".join(f"{problem.field}: {problem.message}" for problem in problems))
        self.problems = problems


@dataclass(frozen=True)
class SequenceLimits:
    """Khoảng độ dài hợp lệ của một genome, lấy từ cấu hình pathogen."""

    min_length: int  # cũng là số A, C, G, T tối thiểu
    max_length: int


@dataclass(frozen=True)
class CollectionDate:
    raw: str  # dạng lưu, cùng quy ước với bản ghi GenBank: "2024-01-15", "2024-01-XX", "2024-XX-XX"
    first: dt.date
    last: dt.date


@dataclass(frozen=True)
class CleanMetadata:
    """Tên, ngày và vật chủ của một mẫu đã qua kiểm tra: thứ người nộp khai, và sửa được về sau."""

    display_name: str
    date: CollectionDate
    host: str | None


@dataclass(frozen=True)
class Details:
    """Metadata riêng của phòng (Phase 59): chỉ phòng đã nộp và admin thấy; `None` là không có."""

    district: str | None = None
    lab_code: str | None = None
    sent_by: str | None = None


# Trường (tên của API), độ dài tối đa, mã lỗi.
_DETAILS = (
    ("district", 100, "INVALID_DISTRICT"),
    ("labCode", 60, "INVALID_LAB_CODE"),
    ("sentBy", 200, "INVALID_SENT_BY"),
)


def clean_details(*, district: str | None, lab_code: str | None, sent_by: str | None) -> Details:
    """Ba trường riêng đã chuẩn hoá NFC, cắt khoảng trắng hai đầu; ô trống là `None`. Gom mọi lỗi lại."""
    problems: list[Problem] = []
    values: list[str | None] = []
    for (field, limit, code), raw in zip(_DETAILS, (district, lab_code, sent_by), strict=True):
        text = unicodedata.normalize("NFC", raw or "").strip()
        if text and (len(text) > limit or not _readable(text)):
            problems.append(Problem(field, code, f"At most {limit} characters on one line, without control characters"))
        values.append(text or None)
    if problems:
        raise InvalidSubmission(problems)
    return Details(*values)


@dataclass(frozen=True)
class CleanSubmission:
    display_name: str
    date: CollectionDate
    host: str | None
    sequence: str


def _refuse(field: str, code: str, message: str) -> InvalidSubmission:
    return InvalidSubmission([Problem(field, code, message)])


def read_single_fasta(text: str, limits: SequenceLimits) -> str:
    """Chuỗi nucleotide của bản ghi duy nhất trong một file FASTA: viết hoa, liền một dòng, U đổi thành T.

    Tên trong dòng tiêu đề bị bỏ qua: tên mẫu đến từ form, và công cụ chỉ thấy mã nội bộ (ADR-003).
    """
    if len(text) > MAX_FASTA_CHARS:
        raise _refuse("fasta", "FASTA_TOO_LARGE", f"The file is larger than {MAX_FASTA_CHARS // (1024 * 1024)} MB")
    lines = text.removeprefix("\ufeff").replace("\r\n", "\n").replace("\r", "\n").split("\n")
    lines = [line.strip() for line in lines]
    while lines and not lines[0]:
        lines.pop(0)
    if not lines or not lines[0].startswith(">"):
        raise _refuse("fasta", "NOT_FASTA", "The file does not start with a FASTA header line ('>')")
    if any(line.startswith(">") for line in lines[1:]):
        raise _refuse("fasta", "MULTIPLE_SEQUENCES", "The file holds more than one sequence; submit one at a time")

    sequence = "".join("".join(line.split()) for line in lines[1:]).upper().replace("U", "T")
    if not sequence:
        raise _refuse("fasta", "EMPTY_SEQUENCE", "There is no sequence under the header line")
    for position, character in enumerate(sequence, start=1):
        if character not in _NUCLEOTIDES:
            raise _refuse(
                "fasta",
                "INVALID_CHARACTERS",
                f"Character {character!r} at position {position} is not a nucleotide code",
            )
    if len(sequence) < limits.min_length:
        raise _refuse(
            "fasta",
            "SEQUENCE_TOO_SHORT",
            f"The sequence has {len(sequence)} nucleotides; at least {limits.min_length} are needed",
        )
    if len(sequence) > limits.max_length:
        raise _refuse(
            "fasta",
            "SEQUENCE_TOO_LONG",
            f"The sequence has {len(sequence)} nucleotides; at most {limits.max_length} are expected",
        )
    known = sum(sequence.count(base) for base in _KNOWN_BASES)
    if known < limits.min_length:
        raise _refuse(
            "fasta",
            "TOO_FEW_KNOWN_BASES",
            f"Only {known} positions are A, C, G or T; at least {limits.min_length} are needed",
        )
    return sequence


# --- Nộp nhiều chuỗi một lần (Phase 36) ---

# Bằng trần số mẫu đang chờ của một người (`service.MAX_PENDING`): lô lớn hơn không bao giờ qua được trần đó.
MAX_BATCH = 20
MAX_METADATA_CHARS = 256 * 1024
METADATA_COLUMNS = ("name", "collection_date", "province")
# Phase 59: ba cột riêng của phòng (`clean_details`).
OPTIONAL_METADATA_COLUMNS = ("host", "district", "lab_code", "sent_by")
# Tên của một bản ghi: mọi thứ sau `>` tới khoảng trắng đầu tiên; `> mô tả` là một bản ghi không tên.
_RECORD_NAME = re.compile(r"\S*")


@dataclass(frozen=True)
class FastaRecord:
    """Một bản ghi của file FASTA nhiều bản ghi: tên của nó, và bản ghi đứng riêng như một file một bản ghi."""

    name: str
    text: str


@dataclass(frozen=True)
class BatchRow:
    """Một dòng của lô sau khi ghép bản ghi FASTA với dòng metadata cùng tên; `problems` là lỗi của việc ghép."""

    name: str
    record: FastaRecord | None
    row: dict[str, str] | None
    problems: list[Problem]


def batch_name(raw: str) -> str:
    """Tên dùng để ghép bản ghi với dòng metadata, và để xác nhận chuỗi giống hệt: NFC, bỏ khoảng trắng hai đầu."""
    return unicodedata.normalize("NFC", raw).strip()


def _text_lines(text: str) -> list[str]:
    return text.removeprefix("\ufeff").replace("\r\n", "\n").replace("\r", "\n").split("\n")


def read_fasta_records(text: str) -> list[FastaRecord]:
    """Các bản ghi của một file FASTA, theo thứ tự trong file; tối đa `MAX_BATCH` bản ghi.

    Mỗi bản ghi được trả lại ở dạng một file một bản ghi, để qua đúng phép kiểm tra của nộp lẻ (`read_single_fasta`).
    Dòng tiêu đề của nó không mang tên: tên chỉ để ghép với metadata và làm tên hiển thị, không tới công cụ.
    """
    if len(text) > MAX_FASTA_CHARS:
        raise _refuse("fasta", "FASTA_TOO_LARGE", f"The file is larger than {MAX_FASTA_CHARS // (1024 * 1024)} MB")
    lines = [line.strip() for line in _text_lines(text)]
    while lines and not lines[0]:
        lines.pop(0)
    if not lines or not lines[0].startswith(">"):
        raise _refuse("fasta", "NOT_FASTA", "The file does not start with a FASTA header line ('>')")
    records: list[tuple[str, list[str]]] = []
    for line in lines:
        if line.startswith(">"):
            # Dừng ngay ở bản ghi thứ 21, trước khi đọc tiếp phần còn lại của file.
            if len(records) == MAX_BATCH:
                raise _refuse(
                    "fasta",
                    "TOO_MANY_SEQUENCES",
                    f"The file holds more than {MAX_BATCH} sequences; send fewer at a time",
                )
            records.append((_RECORD_NAME.match(line[1:]).group(), []))
        else:
            records[-1][1].append(line)
    return [FastaRecord(batch_name(name), "\n".join([">record", *body]) + "\n") for name, body in records]


def read_metadata(text: str) -> list[dict[str, str]]:
    """Các dòng của file TSV metadata, mỗi dòng là các ô của cột cần dùng (ô thiếu là chuỗi rỗng).

    Cột được tìm theo dòng tiêu đề, không phân biệt hoa thường, theo thứ tự bất kỳ; cột khác bị bỏ qua. Dòng trống bị
    bỏ qua. Không đọc dấu nháy kiểu CSV: một ô là đúng phần văn bản giữa hai dấu tab.
    """
    if len(text) > MAX_METADATA_CHARS:
        raise _refuse(
            "metadata", "METADATA_TOO_LARGE", f"The metadata file is larger than {MAX_METADATA_CHARS // 1024} KB"
        )
    lines = _text_lines(text)
    while lines and not lines[0].strip():
        lines.pop(0)
    if not lines:
        raise _refuse(
            "metadata",
            "MISSING_COLUMN",
            f"The metadata has no header line with the columns {', '.join(METADATA_COLUMNS)}",
        )
    header = [cell.strip().lower() for cell in lines[0].split("\t")]
    if len(header) == 1 and _saved_as_csv(lines[0]):
        raise _refuse(
            "metadata",
            "CSV_NOT_TSV",
            "The metadata looks like a CSV file (commas or semicolons); save it as tab-separated text",
        )
    named = [cell for cell in header if cell]
    if len(set(named)) != len(named):
        raise _refuse("metadata", "DUPLICATE_COLUMN", "A column is named twice in the header line")
    missing = [column for column in METADATA_COLUMNS if column not in header]
    if missing:
        raise _refuse("metadata", "MISSING_COLUMN", f"The metadata has no column {', '.join(missing)}")

    position = {
        column: header.index(column) for column in (*METADATA_COLUMNS, *OPTIONAL_METADATA_COLUMNS) if column in header
    }
    rows = []
    for line in lines[1:]:
        cells = line.split("\t")
        if not any(cell.strip() for cell in cells):
            continue
        row = {column: cells[at].strip() if at < len(cells) else "" for column, at in position.items()}
        rows.append(dict.fromkeys(OPTIONAL_METADATA_COLUMNS, "") | row)
    if not rows:
        raise _refuse("metadata", "EMPTY_METADATA", "The metadata has a header line but no sample")
    return rows


def _saved_as_csv(header: str) -> bool:
    """Dòng tiêu đề không có tab mà tách bằng dấu phẩy hay chấm phẩy thì ra đủ các cột bắt buộc (Phase 68, G10):
    người nộp lưu file bằng "CSV" của Excel. Báo riêng thay vì "thiếu cột", vì cột có đủ, chỉ sai dấu ngăn."""
    for separator in (",", ";"):
        cells = {cell.strip().lower() for cell in header.split(separator)}
        if all(column in cells for column in METADATA_COLUMNS):
            return True
    return False


def pair_batch(records: list[FastaRecord], rows: list[dict[str, str]]) -> list[BatchRow]:
    """Ghép mỗi bản ghi FASTA với dòng metadata cùng tên: theo thứ tự của FASTA, rồi tới các dòng không có bản ghi.

    Tên trống không bao giờ được ghép. Tên lặp lại (ở FASTA hay ở metadata) là lỗi của mọi bản sao: không biết bản nào
    là bản đúng.
    """
    in_fasta = Counter(record.name for record in records)
    in_metadata = Counter(batch_name(row["name"]) for row in rows)
    first_row: dict[str, dict[str, str]] = {}
    for row in rows:
        first_row.setdefault(batch_name(row["name"]), row)

    paired: list[BatchRow] = []
    for record in records:
        name = record.name
        if not name:
            problem = Problem("name", "INVALID_NAME", "A sequence has no name in its header line")
        elif in_fasta[name] > 1 or in_metadata[name] > 1:
            problem = Problem("name", "DUPLICATE_NAME", "This name is given to more than one sample in the batch")
        elif name not in first_row:
            problem = Problem("name", "MISSING_METADATA", "No metadata row has this name")
        else:
            problem = None
        paired.append(BatchRow(name, record, first_row.get(name) if name else None, [problem] if problem else []))
    listed: set[str] = set()
    for row in rows:
        name = batch_name(row["name"])
        if not name:
            paired.append(BatchRow("", None, row, [Problem("name", "INVALID_NAME", "A metadata row has no name")]))
        elif name not in in_fasta and name not in listed:
            listed.add(name)
            paired.append(BatchRow(name, None, row, [Problem("name", "MISSING_SEQUENCE", "No sequence has this name")]))
    return paired


def _readable(text: str) -> bool:
    return not any(unicodedata.category(character).startswith(_UNPRINTABLE_CATEGORIES) for character in text)


def clean_name(raw: str) -> str:
    """Tên hiển thị của mẫu: giữ nguyên chữ người nộp gõ, ở dạng Unicode dựng sẵn (NFC), bỏ khoảng trắng hai đầu."""
    name = unicodedata.normalize("NFC", raw).strip()
    if not 0 < len(name) <= MAX_NAME_LENGTH or not _readable(name):
        raise _refuse(
            "displayName",
            "INVALID_NAME",
            f"The sample name must be 1 to {MAX_NAME_LENGTH} characters on one line, without control characters",
        )
    return name


def clean_host(raw: str | None) -> str | None:
    host = unicodedata.normalize("NFC", raw or "").strip()
    if not host:
        return None
    if len(host) > MAX_HOST_LENGTH or not _readable(host):
        raise _refuse(
            "host",
            "INVALID_HOST",
            f"The host must be at most {MAX_HOST_LENGTH} characters on one line, without control characters",
        )
    return host


def clean_collection_date(raw: str, *, today: dt.date) -> CollectionDate:
    """Ngày lấy mẫu ở mức người nộp biết: một ngày ("2024-01-15"), một tháng ("2024-01") hoặc một năm ("2024").

    Từ Phase 59 nhận cả ngày viết ngày trước tháng ("15/01/2024", "15.01.2024", "01/2024"), như Excel ở Việt Nam ghi;
    từ Phase 68 cả dấu gạch ("15-01-2024").
    Ngày không trọn vẹn thành một khoảng. Khoảng đó không vượt quá hôm nay: mẫu không thể được lấy ở tương lai.
    """
    text = raw.strip()
    invalid = _refuse(
        "collectionDate",
        "INVALID_DATE",
        "The collection date must be YYYY, YYYY-MM, YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY or MM/YYYY",
    )
    match = _DATE.fullmatch(text)
    if match is not None:
        year, month, day = (int(part) if part else None for part in match.groups())
    else:
        day_first = _DAY_FIRST.fullmatch(text)
        if day_first is None:
            raise invalid
        day, month, year = (int(part) if part else None for part in day_first.groups())
    if year < OLDEST_YEAR:
        raise invalid
    try:
        if month is None:
            first, last, stored = dt.date(year, 1, 1), dt.date(year, 12, 31), f"{year:04d}-XX-XX"
        elif day is None:
            first = dt.date(year, month, 1)
            last = first.replace(day=calendar.monthrange(year, month)[1])
            stored = f"{year:04d}-{month:02d}-XX"
        else:
            first = last = dt.date(year, month, day)
            stored = first.isoformat()
    except ValueError:
        raise invalid from None
    if first > today:
        raise _refuse("collectionDate", "DATE_IN_FUTURE", "The collection date is in the future")
    return CollectionDate(stored, first, min(last, today))


def check_metadata(*, display_name: str, collection_date: str, host: str | None, today: dt.date) -> CleanMetadata:
    """Kiểm tra tên, ngày và vật chủ, gom mọi lỗi lại. Dùng lúc nộp và lúc sửa, nên hai lúc cùng một quy tắc."""
    problems: list[Problem] = []

    def checked(check: Callable[[], T]) -> T | None:
        try:
            return check()
        except InvalidSubmission as error:
            problems.extend(error.problems)
            return None

    name = checked(lambda: clean_name(display_name))
    date = checked(lambda: clean_collection_date(collection_date, today=today))
    cleaned_host = checked(lambda: clean_host(host))
    if problems or name is None or date is None:
        raise InvalidSubmission(problems)
    return CleanMetadata(display_name=name, date=date, host=cleaned_host)


def check_submission(
    *, display_name: str, collection_date: str, host: str | None, fasta: str, limits: SequenceLimits, today: dt.date
) -> CleanSubmission:
    """Kiểm tra mọi trường và gom tất cả lỗi lại, để form báo một lượt thay vì từng lỗi một."""
    problems: list[Problem] = []
    metadata = sequence = None
    try:
        metadata = check_metadata(display_name=display_name, collection_date=collection_date, host=host, today=today)
    except InvalidSubmission as error:
        problems.extend(error.problems)
    try:
        sequence = read_single_fasta(fasta, limits)
    except InvalidSubmission as error:
        problems.extend(error.problems)
    if problems or metadata is None or sequence is None:
        raise InvalidSubmission(problems)
    return CleanSubmission(
        display_name=metadata.display_name, date=metadata.date, host=metadata.host, sequence=sequence
    )
