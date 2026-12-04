import datetime as dt
import re
import tempfile
from collections.abc import Iterator
from typing import IO, Annotated, Literal

from fastapi import APIRouter, Query
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import Field, StrictStr, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.apimodel import ApiModel
from app.build.publish import builds_root
from app.config import settings
from app.db import SessionDep
from app.errors import ApiError, invalid_parameter
from app.models import Build, BuildSample, DatasetDef, Job, JobStatus, Sample, SampleSequence
from app.pathogens.registry import PATHOGENS, DatasetSpec
from app.samples.queries import public_sample

router = APIRouter(prefix="/api/datasets", tags=["datasets"])
files_router = APIRouter(tags=["builds"])

# Thư mục publish đặt tên theo hash nội dung và không bao giờ đổi, nên trình duyệt được giữ file vĩnh viễn.
_IMMUTABLE = "public, max-age=31536000, immutable"
# Đúng một dạng đường dẫn được phát: <slug>/b<mã build>/p-<12 chữ số hex>/<tên file>.
_PUBLISHED_FILE = re.compile(r"[a-z0-9][a-z0-9-]*/b[0-9]+/p-[0-9a-f]{12}/[A-Za-z0-9][A-Za-z0-9._-]*")

# FASTA của phần đang lọc (`specs/SPEC-viewer-chia-se.md`).
_SAMPLE_ID = re.compile(r"S[0-9]{7,18}")
# Ký tự điều khiển C0, C1 và hai ký tự ngắt dòng của Unicode: trình đọc FASTA có thể coi chúng là xuống dòng.
_CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f\u2028\u2029]")
_FASTA_LINE = 60
SEQUENCE_BATCH = 500  # số mẫu mỗi truy vấn đọc chuỗi
_SPOOL_BYTES = 8 * 1024 * 1024
_CHUNK_BYTES = 64 * 1024


class CurrentBuild(ApiModel):
    id: int
    sample_count: int | None
    published_at: dt.datetime | None
    content_hash: str | None
    manifest_url: str


class PathogenText(ApiModel):
    vi: str
    en: str


class DatasetInfo(ApiModel):
    slug: str
    title: str
    pathogen: str
    pathogen_name: PathogenText  # theo registry; mầm bệnh registry không còn có thì là mã của nó
    # Mô tả cho thẻ của trang danh sách (Phase 78, #14); mầm bệnh registry không còn có thì là chuỗi rỗng.
    pathogen_description: PathogenText
    # Lineage của mẫu nộp được gắn tạm vào cây này; `null` với cây gen E và cây gộp các serotype.
    lineage: str | None
    serotype: str  # đích của workflow: serotype (hay "all") × gen
    gene: str
    # Đường dẫn công khai của cây và các đường dẫn trước đây của nó (Phase 60, specs/SPEC-duong-dan-mam-benh.md).
    path: str
    old_paths: list[str]
    max_samples: int
    # Phần trần dành cho mẫu nước khác (`selection.py`): Việt Nam được tối đa `max_samples × (1 − min_context_share)`.
    min_context_share: float
    # Nước nhà của dataset, như lúc chọn mẫu (`selection.py`): viewer tính mẫu nước nhà theo nó.
    home_country: str
    # Cách trình bày ngày (Phase 62b, specs/SPEC-canh-bao-khoa-hoc.md): trục ngang khi mở cây, lý do riêng khiến ngày
    # trên cây này yếu, và cây toàn cầu của Nextstrain cho câu hỏi về nguồn gốc xa.
    default_axis: Literal["time", "div"]
    date_caveat: Literal["shared_clock", "short_segment"] | None
    global_tree_url: str | None
    build_interval_hours: int | None  # số giờ giữa hai lần build tự động; `null` là không có lịch
    current_build: CurrentBuild | None


class DatasetPage(ApiModel):
    items: list[DatasetInfo]
    total: int
    limit: int
    offset: int


class BuildSummary(ApiModel):
    id: int
    status: str  # 'running' | 'succeeded' | 'failed'
    is_current: bool
    sample_count: int | None
    created_at: dt.datetime
    finished_at: dt.datetime | None
    published_at: dt.datetime | None


class DatasetDetail(DatasetInfo):
    builds: list[BuildSummary]


def _current_build(build: Build | None) -> CurrentBuild | None:
    if build is None:
        return None
    return CurrentBuild(
        id=build.id,
        sample_count=build.sample_count,
        published_at=build.published_at,
        content_hash=build.content_hash,
        manifest_url=f"/builds/{build.path}/manifest.json",
    )


def _pathogen_name(pathogen: str) -> dict[str, str]:
    known = PATHOGENS.get(pathogen)
    return {"vi": known.name_vi, "en": known.name_en} if known else {"vi": pathogen, "en": pathogen}


def _pathogen_description(pathogen: str) -> dict[str, str]:
    known = PATHOGENS.get(pathogen)
    return {"vi": known.description_vi, "en": known.description_en} if known else {"vi": "", "en": ""}


def _spec(dataset: DatasetDef) -> DatasetSpec | None:
    """Khai báo của dataset trong cấu hình; `None` với dataset tổng hợp của script đo hay mầm bệnh đã bỏ."""
    known = PATHOGENS.get(dataset.pathogen)
    return next((one for one in known.datasets if one.slug == dataset.slug), None) if known else None


def _addresses(dataset: DatasetDef, spec: DatasetSpec | None) -> tuple[str, list[str]]:
    """Đường dẫn khai trong cấu hình; dataset không có trong cấu hình giữ cách ghép của Phase 44."""
    if spec is not None:
        return spec.url_path, list(spec.old_url_paths)
    return f"/{dataset.pathogen}/{dataset.serotype.lower()}/{dataset.gene.lower()}", []


def _dataset_info(dataset: DatasetDef, current: Build | None) -> dict:
    spec = _spec(dataset)
    path, old_paths = _addresses(dataset, spec)
    known = PATHOGENS.get(dataset.pathogen)
    return {
        "slug": dataset.slug,
        "title": dataset.title,
        "pathogen": dataset.pathogen,
        "pathogen_name": _pathogen_name(dataset.pathogen),
        "pathogen_description": _pathogen_description(dataset.pathogen),
        "lineage": dataset.lineage,
        "serotype": dataset.serotype,
        "gene": dataset.gene,
        "path": path,
        "old_paths": old_paths,
        "max_samples": dataset.max_samples,
        "min_context_share": dataset.min_context_share,
        "home_country": dataset.home_country,
        "default_axis": spec.default_axis if spec else "time",
        "date_caveat": spec.date_caveat if spec else None,
        "global_tree_url": known.global_tree_url if known else None,
        "build_interval_hours": dataset.build_interval_hours,
        "current_build": _current_build(current),
    }


def _build_status(build: Build, job_status: str | None) -> str:
    """Trạng thái suy ra: đã publish là xong; chưa thì theo job; job không còn hoặc đã dừng là thất bại."""
    if build.path is not None:
        return "succeeded"
    if job_status in (JobStatus.QUEUED.value, JobStatus.RUNNING.value):
        return "running"
    return "failed"


def _current_builds(session: Session, dataset_ids: list[int]) -> dict[int, Build]:
    builds = session.scalars(select(Build).where(Build.dataset_id.in_(dataset_ids), Build.is_current))
    return {build.dataset_id: build for build in builds}


@router.get("")
def list_datasets(
    session: SessionDep,
    limit: Annotated[int, Query(ge=1, le=500)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> DatasetPage:
    """Các dataset, mỗi dataset kèm build hiện hành và địa chỉ manifest của nó."""
    total = session.scalar(select(func.count()).select_from(DatasetDef)) or 0
    datasets = session.scalars(select(DatasetDef).order_by(DatasetDef.slug).limit(limit).offset(offset)).all()
    current = _current_builds(session, [dataset.id for dataset in datasets])
    items = [DatasetInfo(**_dataset_info(dataset, current.get(dataset.id))) for dataset in datasets]
    return DatasetPage(items=items, total=total, limit=limit, offset=offset)


@router.get("/{slug}")
def get_dataset(slug: str, session: SessionDep) -> DatasetDetail:
    """Một dataset cùng 20 build gần nhất của nó."""
    dataset = session.scalars(select(DatasetDef).filter_by(slug=slug)).one_or_none()
    if dataset is None:
        raise ApiError(404, "DATASET_NOT_FOUND", f"No dataset with slug {slug}")
    rows = session.execute(
        select(Build, Job.status)
        .outerjoin(Job, Job.id == Build.job_id)
        .where(Build.dataset_id == dataset.id)
        .order_by(Build.id.desc())
        .limit(20)
    ).all()
    builds = [
        BuildSummary(
            id=build.id,
            status=_build_status(build, job_status),
            is_current=build.is_current,
            sample_count=build.sample_count,
            created_at=build.created_at,
            finished_at=build.finished_at,
            published_at=build.published_at,
        )
        for build, job_status in rows
    ]
    current = _current_builds(session, [dataset.id]).get(dataset.id)
    return DatasetDetail(**_dataset_info(dataset, current), builds=builds)


class SequenceRequest(ApiModel):
    # Trần cứng của danh sách, trước cả việc bỏ mã trùng; trần theo cấu hình kiểm sau đó.
    samples: list[StrictStr] = Field(min_length=1, max_length=250_000)

    @field_validator("samples")
    @classmethod
    def _sample_ids(cls, samples: list[str]) -> list[str]:
        for sample in samples:
            if _SAMPLE_ID.fullmatch(sample) is None:
                raise ValueError("Each sample must be an internal sample id like S0000123")
        return samples


def _fasta_name(display_name: str, internal_id: str) -> str:
    """Tên trong dòng tiêu đề: ký tự điều khiển và ký tự xuống dòng thành khoảng trắng, nên không mở được bản ghi
    mới; tên chỉ có khoảng trắng thì lấy mã nội bộ."""
    name = _CONTROL.sub(" ", display_name)
    return name if name.strip() else internal_id


def _public_in_build(build_id: int, sample_ids: list[str]):
    """Điều kiện của mọi truy vấn đọc chuỗi: mẫu công khai, nằm trong đúng build đó, có trong danh sách. Mỗi truy vấn
    tự mang điều kiện này (ở READ COMMITTED, hai truy vấn có thể thấy hai trạng thái khác nhau)."""
    return (
        public_sample(Sample.internal_id, Sample.display_name, SampleSequence.sequence)
        .join(BuildSample, BuildSample.sample_id == Sample.id)
        .join(SampleSequence, SampleSequence.sample_id == Sample.id)
        .where(BuildSample.build_id == build_id, Sample.internal_id.in_(sample_ids))
    )


@router.post("/{slug}/sequences")
def dataset_sequences(slug: str, body: SequenceRequest, session: SessionDep) -> StreamingResponse:
    """Chuỗi FASTA của các mẫu đang hiện trên cây: chỉ mẫu công khai (`public_sample`) của build hiện hành.

    File được viết trọn (vào bộ nhớ, quá 8 MB thì ra đĩa) trước khi trả lời, nên vượt trần là 413 chứ không bao giờ
    là một file cụt, và `X-Samples-Returned` là đúng số bản ghi đã viết.
    """
    sample_ids = list(dict.fromkeys(body.samples))
    if len(sample_ids) > settings.fasta_max_samples:
        raise invalid_parameter("samples", f"At most {settings.fasta_max_samples} samples at a time")
    dataset = session.scalars(select(DatasetDef).filter_by(slug=slug)).one_or_none()
    if dataset is None:
        raise ApiError(404, "DATASET_NOT_FOUND", f"No dataset with slug {slug}")
    build_id = session.scalar(select(Build.id).where(Build.dataset_id == dataset.id, Build.is_current))
    if build_id is None:
        raise ApiError(409, "NO_CURRENT_BUILD", "This dataset has no tree yet")
    too_large = ApiError(413, "FASTA_TOO_LARGE", f"The sequences add up to more than {settings.fasta_max_bytes} bytes")
    # Từ chối sớm mà không phải đọc chuỗi; lúc viết vẫn đếm lại theo những gì thật sự được viết.
    # Cột `length` (độ dài lưu sẵn) thay cho `octet_length(sequence)`: không phải giải nén mọi chuỗi chỉ để đếm.
    public = (
        public_sample(SampleSequence.length)
        .select_from(Sample)
        .join(SampleSequence, SampleSequence.sample_id == Sample.id)
        .join(BuildSample, BuildSample.sample_id == Sample.id)
        .where(BuildSample.build_id == build_id, Sample.internal_id.in_(sample_ids))
        .subquery()
    )
    planned = session.scalar(select(func.coalesce(func.sum(public.c.length), 0)))
    if planned is None or planned > settings.fasta_max_bytes:
        raise too_large

    position = {sample_id: index for index, sample_id in enumerate(sample_ids)}
    output = tempfile.SpooledTemporaryFile(max_size=_SPOOL_BYTES)
    written = 0
    count = 0
    try:
        # Các lô theo đúng thứ tự gửi lên; trong mỗi lô, xếp lại theo vị trí.
        for start in range(0, len(sample_ids), SEQUENCE_BATCH):
            rows = session.execute(_public_in_build(build_id, sample_ids[start : start + SEQUENCE_BATCH])).all()
            for internal_id, display_name, sequence in sorted(rows, key=lambda row: position[row[0]]):
                residues = "".join(sequence.split())
                written += len(residues.encode())
                if written > settings.fasta_max_bytes:
                    raise too_large
                lines = [residues[at : at + _FASTA_LINE] for at in range(0, len(residues), _FASTA_LINE)]
                output.write(f">{_fasta_name(display_name, internal_id)}\n".encode())
                output.write("".join(f"{line}\n" for line in lines).encode())
                count += 1
    except BaseException:
        output.close()
        raise
    output.seek(0)
    return StreamingResponse(
        read_and_close(output, _CHUNK_BYTES),
        media_type="text/x-fasta",
        headers={"X-Samples-Returned": str(count), "Content-Disposition": f'attachment; filename="{slug}.fasta"'},
    )


def read_and_close(output: IO[bytes], chunk_bytes: int) -> Iterator[bytes]:
    """Đọc file tạm từng khúc; file được đóng (và xoá khỏi đĩa) cả khi người tải ngắt kết nối giữa chừng."""
    try:
        while chunk := output.read(chunk_bytes):
            yield chunk
    finally:
        output.close()


@files_router.get("/builds/{path:path}", include_in_schema=False)
def build_file(path: str) -> FileResponse:
    """Phát một file của một bản publish. Khi triển khai thật, nginx phát thẳng thư mục này."""
    missing = ApiError(404, "FILE_NOT_FOUND", "No such published file")
    # Kiểm tra dạng đường dẫn trước khi chạm vào hệ thống file, rồi kiểm tra lại sau khi phân giải liên kết.
    if _PUBLISHED_FILE.fullmatch(path) is None:
        raise missing
    root = builds_root().resolve()
    target = (root / path).resolve()
    if not (target.is_relative_to(root) and target.is_file()):
        raise missing
    return FileResponse(target, headers={"Cache-Control": _IMMUTABLE})
