"""Nạp GenBank hằng ngày từ kết quả ingest mà Nextstrain công bố (job `ingest_genbank`).

Nextstrain chạy workflow `ingest` mỗi ngày và công bố hai file nén ở `data.nextstrain.org`. Job này tải chúng (địa
chỉ chỉ lấy từ `[source]` của `pathogen.toml`), kiểm, nạp bằng `import_genbank`, rồi ẩn những bản ghi không còn
trong nguồn. Lịch build có sẵn thấy hash đầu vào đổi và tự dựng lại.

Thứ tự là để không bao giờ ẩn hay ghi đè dựa trên một file hỏng: mọi phép kiểm (cột, ngưỡng rút) xong trước lần
ghi đầu tiên, và việc ẩn chỉ làm sau khi nạp xong.
"""

import csv
import datetime as dt
import hashlib
import http.client
import json
import re
import shutil
import time
import urllib.error
import urllib.request
from collections.abc import Iterable
from dataclasses import asdict
from fractions import Fraction
from pathlib import Path, PurePosixPath
from typing import Any
from urllib.parse import urlsplit

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import settings
from app.jobs.steps import JobContext
from app.models import Sample, SampleStatus
from app.pathogens.registry import PATHOGENS, Source
from app.samples.importer import import_genbank, read_fasta
from app.samples.prefilter import prefilter

MAX_DOWNLOAD_BYTES = 1 << 30
# `DOWNLOAD_TIMEOUT` là hạn của từng thao tác mạng; một máy chủ nhỏ giọt vẫn qua được nó, nên có thêm hạn tổng.
DOWNLOAD_TIMEOUT = 300
DOWNLOAD_DEADLINE = 1800
DECOMPRESS_TIMEOUT = 1800
# Lọc trước tập mở SARS-CoV-2: mỗi bước đọc trọn một file nén cỡ GB (đo được 25–140 s).
PREFILTER_TIMEOUT = 3600
# File trung gian của bước lọc trước, trong thư mục làm việc của job.
PREFILTER_FILES = ("home.tsv", "context-names.tsv", "context.tsv", "context-keys.txt", "ids.txt")
# Bản giải nén hôm nay khoảng 315 MB; trần này chặn một file nén nhỏ bung ra làm đầy đĩa.
MAX_UNPACKED_BYTES = 8 << 30
KEEP_SOURCES = 7
# Hơn chừng này phần bản ghi biến mất thì nhiều khả năng file bị cụt hơn là bị rút thật: không ẩn gì, job hỏng.
WITHDRAW_LIMIT = Fraction(1, 20)  # phân số, không phải số thực: biên 5% so đúng
WITHDRAWN = "withdrawn_at"  # khoá trong `sample.meta`: lúc bản ghi được thấy là đã rút khỏi nguồn
_DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_FILE_NAME = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_.-]*$")
# Thư mục dở của một lần tải bị dừng giữa chừng (worker bị dừng hẳn): không bao giờ là một bản tốt.
_LEFTOVER = re.compile(r"^\d{4}-\d{2}-\d{2}\.(part|old)$")
_CHUNK = 1 << 20


class SourceProblem(RuntimeError):
    """Nguồn không dùng được (tải hỏng, cột thiếu, quá nhiều bản ghi biến mất); job hỏng với lý do này."""


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: ANN001 - chữ ký của urllib
        raise SourceProblem(f"{req.full_url} redirects to {newurl}; the configured address must be the file itself")


_OPENER = urllib.request.build_opener(_NoRedirect)


def download(
    url: str,
    destination: Path,
    *,
    max_bytes: int = MAX_DOWNLOAD_BYTES,
    timeout: float = DOWNLOAD_TIMEOUT,
    deadline: float = DOWNLOAD_DEADLINE,
) -> dict[str, Any]:
    """Tải `url` vào `destination` qua một file `.part`; trả về kích thước, SHA-256 và các header nhận diện bản.

    `timeout` là hạn của từng thao tác mạng, `deadline` là hạn của cả lần tải (giây). Lỗi thì ném `SourceProblem`,
    xoá `.part`, và để nguyên `destination` cũ nếu có.
    """
    if urlsplit(url).scheme not in ("http", "https"):
        raise SourceProblem(f"Only web addresses can be downloaded, not {url[:100]!r}")
    partial = destination.with_name(destination.name + ".part")
    digest = hashlib.sha256()
    size = 0
    started = time.monotonic()
    try:
        with _OPENER.open(url, timeout=timeout) as response, partial.open("wb") as output:
            declared = response.headers.get("Content-Length")
            # `read1` trả ngay phần đã tới, để hạn tổng được xét sau mỗi lần nhận, không đợi đủ một khối.
            while chunk := response.read1(_CHUNK):
                if time.monotonic() - started > deadline:
                    raise SourceProblem(f"{url} did not finish within its deadline of {deadline} seconds")
                size += len(chunk)
                if size > max_bytes:
                    raise SourceProblem(f"{url} is larger than {max_bytes} bytes")
                digest.update(chunk)
                output.write(chunk)
            if declared is not None and declared.isdigit() and int(declared) != size:
                raise SourceProblem(f"{url} ended after {size} of {declared} bytes")
            headers = response.headers
        partial.replace(destination)
    except (urllib.error.URLError, http.client.HTTPException, OSError) as error:
        raise SourceProblem(f"Downloading {url} failed: {error}") from error
    finally:
        partial.unlink(missing_ok=True)
    return {
        "url": url,
        "bytes": size,
        "sha256": digest.hexdigest(),
        "etag": headers.get("ETag"),
        "last_modified": headers.get("Last-Modified"),
    }


def check_columns(header: list[str], source: Source) -> dict[str, list[str]]:
    """Kiểm dòng đầu của file metadata: thiếu cột bắt buộc hay cột trùng tên là hỏng; trả về các cảnh báo."""
    repeated = sorted({column for column in header if header.count(column) > 1})
    if repeated:
        raise SourceProblem(f"The metadata repeats columns: {', '.join(repeated)}")
    missing = [column for column in source.required_columns if column not in header]
    if missing:
        raise SourceProblem(f"The metadata lacks required columns: {', '.join(missing)}")
    expected = set(source.required_columns) | set(source.known_columns)
    return {
        "unknown_columns": [column for column in header if column not in expected],
        "missing_known_columns": [column for column in source.known_columns if column not in header],
    }


def _header(path: Path) -> list[str]:
    with path.open(encoding="utf-8", newline="") as handle:
        return next(csv.reader(handle, delimiter="\t"), [])


def present_accessions(metadata: Path, fasta: Path, source: Source | None = None) -> set[str]:
    """Accession có cả metadata lẫn chuỗi: chỉ những bản ghi đó nạp được, nên chỉ chúng được tính là còn trong nguồn.

    Cắt khoảng trắng như `import_genbank`, để hai bên so cùng một thứ. Tiêu đề FASTA mang trường `sequence_id` của
    nguồn (accession, hay tên mẫu với ncov).
    """
    columns = source.columns if source else {"accession": "accession"}
    key = columns[source.sequence_id] if source else "accession"
    with metadata.open(encoding="utf-8", newline="") as handle:
        listed = {
            (row.get(key) or "").strip(): (row.get(columns["accession"]) or "").strip()
            for row in csv.DictReader(handle, delimiter="\t")
        }
    with fasta.open(encoding="utf-8") as handle:
        sequenced = {name for name, _ in read_fasta(handle)}
    return {listed[name] for name in sequenced if name in listed} - {""}


def _genbank(pathogen: str, country: str | None = None):
    """Bản ghi của nguồn; `country`: chỉ bản ghi của nước đó (nguồn đã lọc trước chỉ chắc chắn về mẫu nước nhà)."""
    conditions = [Sample.pathogen == pathogen, Sample.source == "genbank"]
    if country is not None:
        conditions.append(Sample.country == country)
    return conditions


def too_many_gone(gone: int, total: int) -> bool:
    """Quá nhiều bản ghi biến mất để tin là bị rút thật: hơn `WITHDRAW_LIMIT` số bản ghi đang có."""
    return gone > WITHDRAW_LIMIT * total


def check_withdrawals(session: Session, pathogen: str, present: set[str], country: str | None = None) -> int:
    """Số bản ghi đang có (chưa bị đánh dấu rút) mà nguồn mới không còn; quá ngưỡng thì ném `SourceProblem`."""
    existing = session.scalars(
        select(Sample.accession).where(*_genbank(pathogen, country), ~Sample.meta.has_key(WITHDRAWN))
    )
    total = gone = 0
    for accession in existing:
        total += 1
        gone += accession not in present
    if too_many_gone(gone, total):
        raise SourceProblem(
            f"The new source lacks {gone}/{total} records already loaded (limit {float(WITHDRAW_LIMIT):.0%}); "
            "it may be cut short, so nothing was written"
        )
    return gone


def restore_returned(session: Session, pathogen: str, present: set[str], country: str | None = None) -> int:
    """Bản ghi từng bị đánh dấu rút mà nay có lại trong nguồn: hiện lại. Bản ghi admin ẩn không có dấu đó."""
    restored = 0
    for sample in session.scalars(
        select(Sample)
        .where(*_genbank(pathogen, country), Sample.meta.has_key(WITHDRAWN))
        .with_for_update()
        .execution_options(populate_existing=True)
    ):
        if sample.accession in present:
            sample.status = SampleStatus.ACCEPTED.value
            sample.meta = {key: value for key, value in sample.meta.items() if key != WITHDRAWN}
            restored += 1
    return restored


def withdraw_missing(
    session: Session, pathogen: str, present: set[str], when: dt.datetime, country: str | None = None
) -> list[str]:
    """Ẩn bản ghi đang hiện mà nguồn không còn, kèm dấu `withdrawn_at`; trả về accession của chúng.

    Chỉ đụng bản ghi `accepted` chưa mang dấu rút: bản ghi admin đã ẩn giữ nguyên quyết định đó và không bao giờ tự
    hiện lại; bản ghi đã rút mà admin cho hiện lại cũng giữ quyết định đó.
    """
    withdrawn = []
    for sample in session.scalars(
        select(Sample)
        .where(
            *_genbank(pathogen, country), Sample.status == SampleStatus.ACCEPTED.value, ~Sample.meta.has_key(WITHDRAWN)
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    ):
        if sample.accession not in present:
            sample.status = SampleStatus.HIDDEN.value
            sample.meta = sample.meta | {WITHDRAWN: when.isoformat()}
            withdrawn.append(sample.accession)
    return sorted(withdrawn)


def keep_latest(folder: Path, keep: int) -> list[str]:
    """Xoá các thư mục ngày cũ, chỉ giữ `keep` thư mục mới nhất (theo tên); trả về tên các thư mục đã xoá.

    Chỉ xét thư mục thật (không phải symlink) nằm ngay trong `folder` và có tên đúng dạng `YYYY-MM-DD`.
    """
    days = sorted(
        path for path in folder.iterdir() if _DAY.match(path.name) and path.is_dir() and not path.is_symlink()
    )
    removed = days[: max(0, len(days) - keep)]
    for path in removed:
        shutil.rmtree(path)
    return [path.name for path in removed]


def _file_name(url: str) -> str:
    name = PurePosixPath(urlsplit(url).path).name
    if not _FILE_NAME.match(name):
        raise SourceProblem(f"Cannot name a file after {url[:100]!r}")
    return name


def _clear_leftovers(folder: Path) -> None:
    for path in folder.iterdir():
        if _LEFTOVER.match(path.name) and path.is_dir() and not path.is_symlink():
            shutil.rmtree(path)


def _fetch(source: Source, folder: Path, day: str) -> tuple[dict[str, Path], dict[str, Any]]:
    """Tải hai file vào `<ngày>.part/`, ghi `SOURCE.json`, rồi mới đổi tên thành `<ngày>/`.

    Bản cùng ngày đã có được dời sang `<ngày>.old/` và chỉ bị xoá sau khi bản mới vào chỗ; hỏng giữa chừng thì nó
    được trả lại.
    """
    folder.mkdir(parents=True, exist_ok=True)
    _clear_leftovers(folder)
    partial, old, final = folder / f"{day}.part", folder / f"{day}.old", folder / day
    partial.mkdir()
    try:
        urls = {"metadata": source.metadata_url, "sequences": source.sequences_url}
        if source.prefilter is not None:
            urls["context"] = source.prefilter.context_metadata_url
        names = {kind: _file_name(url) for kind, url in urls.items()}
        limit = source.max_download_mb << 20
        record: dict[str, Any] = {
            kind: download(url, partial / names[kind], max_bytes=limit) for kind, url in urls.items()
        }
        record["downloaded_at"] = dt.datetime.now(dt.UTC).isoformat()
        (partial / "SOURCE.json").write_text(json.dumps(record, indent=2), encoding="utf-8")
        if final.is_dir() and not final.is_symlink():
            final.rename(old)
        partial.rename(final)
    except BaseException:
        if old.is_dir() and not final.exists():
            old.rename(final)
        raise
    finally:
        shutil.rmtree(partial, ignore_errors=True)
        shutil.rmtree(old, ignore_errors=True)
    return {kind: final / name for kind, name in names.items()}, record


def _remove(paths: Iterable[Path]) -> None:
    for path in paths:
        path.unlink(missing_ok=True)


def ingest_genbank(context: JobContext) -> dict[str, Any]:
    """Job nạp nguồn GenBank của mầm bệnh ở tham số `pathogen`."""
    context.check_params("pathogen")
    pathogen = PATHOGENS.get(str(context.params.get("pathogen")))
    if pathogen is None:
        raise LookupError(f"No pathogen {str(context.params.get('pathogen'))[:60]!r}")
    session = context.session
    started = dt.datetime.now(dt.UTC)
    folder = Path(settings.data_dir) / "sources" / pathogen.id

    with context.step("download") as step:
        files, record = _fetch(pathogen.source, folder, started.date().isoformat())
        step.metrics.update({f"{kind}_bytes": record[kind]["bytes"] for kind in files})

    source = pathogen.source
    unpacked = {"metadata": context.work_dir / "metadata.tsv", "sequences": context.work_dir / "sequences.fasta"}
    # Nguồn đã lọc trước chỉ giữ trọn mẫu của nước nhà (bối cảnh đổi theo tập bối cảnh mỗi lần): chỉ xét bản ghi bị
    # rút trong số đó.
    country = source.prefilter.home_country if source.prefilter else None
    try:
        if source.prefilter is not None:
            prefilter(
                lambda name, argv: context.run_tool(name, argv, timeout=PREFILTER_TIMEOUT),
                context.work_dir,
                files,
                source,
            )
        else:
            for kind, path in files.items():
                context.run_tool(
                    f"decompress_{kind}",
                    ["augur", "read-file", path],
                    timeout=DECOMPRESS_TIMEOUT,
                    stdout_path=unpacked[kind],
                    max_output_bytes=MAX_UNPACKED_BYTES,
                )

        with context.step("check") as step:
            warnings = check_columns(_header(unpacked["metadata"]), source)
            present = present_accessions(unpacked["metadata"], unpacked["sequences"], source)
            step.metrics["gone"] = check_withdrawals(session, pathogen.id, present, country)

        with context.step("import") as step:
            restored = restore_returned(session, pathogen.id, present, country)
            session.commit()
            report = import_genbank(
                session,
                unpacked["metadata"],
                unpacked["sequences"],
                pathogen=pathogen.id,
                columns=source.columns,
                sequence_id=source.sequence_id,
            )
            step.metrics.update({"created": report.created, "updated": report.updated})

        with context.step("withdraw") as step:
            withdrawn = withdraw_missing(session, pathogen.id, present, started, country)
            session.commit()
            step.metrics["withdrawn"] = len(withdrawn)
    finally:
        # Bản giải nén nặng hàng trăm MB; file nén gốc còn trong `data/sources/`.
        _remove(unpacked.values())
        _remove(context.work_dir / name for name in PREFILTER_FILES)
        if source.prefilter is not None:
            # Bản nguồn của nguồn lọc trước nặng hàng GB: dù nạp xong hay hỏng, chỉ giữ `SOURCE.json` (kích thước,
            # SHA-256) và tập bối cảnh. Lần thử lại tải lại từ đầu.
            _remove([files["metadata"], files["sequences"]])
        keep_latest(folder, KEEP_SOURCES)
    return {
        **asdict(report),
        "withdrawn": len(withdrawn),
        "withdrawn_accessions": withdrawn[:100],
        "restored": restored,
        **warnings,
        "metadata_sha256": record["metadata"]["sha256"],
        "sequences_sha256": record["sequences"]["sha256"],
    }
