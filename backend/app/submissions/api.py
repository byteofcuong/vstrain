"""API nộp mẫu: nộp, xem và công bố mẫu của mình, tip tạm của một dataset, và việc admin ẩn một mẫu."""

import datetime as dt
import functools
import json
import re
import unicodedata
from pathlib import Path
from typing import Annotated, Literal

from fastapi import APIRouter, Query, Response
from pydantic import Field
from sqlalchemy import and_, false, select
from sqlalchemy.orm import Session

from app.accounts.api import AdminUser, CurrentUser, SessionToken, current_user
from app.accounts.service import record
from app.apimodel import ApiModel
from app.build.deep_json import load_json
from app.build.publish import build_folder, builds_root
from app.db import SessionDep
from app.errors import INVALID_PARAMETERS, ApiError
from app.models import (
    AdminUnit,
    AppUser,
    Build,
    BuildSample,
    DatasetDef,
    Sample,
    SamplePlacement,
    SampleStatus,
    Submission,
    UserRole,
)
from app.pathogens.registry import PATHOGENS
from app.samples.queries import lock_for_visibility_change, public_or
from app.samples.visibility import WrongState, change_visibility
from app.submissions import service
from app.submissions.attributes import provisional_attributes
from app.submissions.confidence import confidence
from app.submissions.export import MAX_ROWS as MAX_EXPORT_ROWS
from app.submissions.export import submissions_tsv
from app.submissions.ownership import of_lab
from app.submissions.validate import (
    MAX_BATCH,
    MAX_FASTA_CHARS,
    MAX_METADATA_CHARS,
    MAX_NAME_LENGTH,
    InvalidSubmission,
)

router = APIRouter(prefix="/api/submissions", tags=["submissions"])
placements_router = APIRouter(prefix="/api/datasets", tags=["submissions"])
admin_router = APIRouter(prefix="/api/admin/samples", tags=["admin"])

MAX_PAGE_SIZE = 200
# Độ dài tối đa của lý do ẩn một mẫu (Phase 59).
MAX_HIDE_REASON = 500
# Mã nội bộ do database sinh ra: chữ S và ít nhất bảy chữ số. Thứ gì khác không được đi tới câu truy vấn.
_INTERNAL_ID = re.compile(r"S[0-9]{7,18}")


class SubmissionIn(ApiModel):
    """Một lần nộp. Giới hạn ở đây chỉ chặn thứ quá cỡ; quy tắc thật nằm ở `validate`, nơi mỗi lỗi có một mã."""

    display_name: str = Field(max_length=4000)
    collection_date: str = Field(max_length=100)
    unit_code: str = Field(max_length=100)
    host: str | None = Field(default=None, max_length=4000)
    # Nội dung file FASTA dưới dạng văn bản. Trần ở đây rộng hơn giới hạn thật một chút, để file hơi quá cỡ
    # nhận lỗi `FASTA_TOO_LARGE` có mã thay vì một lỗi chung.
    fasta: str = Field(max_length=MAX_FASTA_CHARS + 1024 * 1024)
    # Người nộp đã được báo chuỗi giống hệt một mẫu đã có và xác nhận đây là một mẫu khác.
    allow_identical: bool = False
    # Công bố ngay khi mẫu đạt kiểm tra (Phase 38). Mặc định là chưa công bố: chỉ người nộp và admin thấy mẫu.
    publish: bool = False
    # Metadata riêng của phòng (Phase 59): chỉ phòng đã nộp và admin thấy, không vào bản publish.
    district: str | None = Field(default=None, max_length=4000)
    lab_code: str | None = Field(default=None, max_length=4000)
    sent_by: str | None = Field(default=None, max_length=4000)


class BatchIn(ApiModel):
    """Một lô (Phase 36): file FASTA nhiều bản ghi và file TSV metadata, dưới dạng văn bản như nộp lẻ."""

    fasta: str = Field(max_length=MAX_FASTA_CHARS + 1024 * 1024)
    # Rộng hơn giới hạn thật một chút, để file hơi quá cỡ nhận lỗi `METADATA_TOO_LARGE` có mã.
    metadata: str = Field(max_length=MAX_METADATA_CHARS + 64 * 1024)
    # Tên các dòng mà người nộp đã được báo là giống hệt một mẫu đã có và xác nhận là mẫu khác.
    allow_identical: list[Annotated[str, Field(max_length=MAX_NAME_LENGTH)]] = Field(
        default_factory=list, max_length=MAX_BATCH
    )
    # Một cờ cho cả lô, như `publish` của nộp lẻ.
    publish: bool = False


class CorrectionIn(ApiModel):
    """Một lần sửa: đủ bốn trường người nộp khai. `host` phải có mặt, và là `null` khi không rõ vật chủ."""

    display_name: str = Field(max_length=4000)
    collection_date: str = Field(max_length=100)
    unit_code: str = Field(max_length=100)
    host: str | None = Field(max_length=4000)
    # Metadata riêng của phòng (Phase 59): chỉ phòng đã nộp và admin thấy, không vào bản publish.
    district: str | None = Field(default=None, max_length=4000)
    lab_code: str | None = Field(default=None, max_length=4000)
    sent_by: str | None = Field(default=None, max_length=4000)


class HideIn(ApiModel):
    """Lý do admin ẩn một mẫu (Phase 59); phòng đã nộp thấy nó."""

    reason: str | None = Field(default=None, max_length=4000)


class IdenticalMatch(ApiModel):
    """Một mẫu có chuỗi giống hệt chuỗi vừa nộp, ở mức người nộp được phép biết."""

    display_name: str
    source: Literal["genbank", "submission"]
    mine: bool
    internal_id: str | None
    accession: str | None


class DatasetRef(ApiModel):
    dataset: str
    title: str


class DroppedFrom(DatasetRef):
    reason: str  # `OutcomeReason`: bước nào của lần dựng gần nhất đã bỏ mẫu
    build_id: int | None  # lần dựng đó; rỗng khi build đã bị dọn


class PlacedOn(DatasetRef):
    clade: str | None
    private_mutations: int
    qc_status: str | None  # QC của Nextclade; rỗng: gắn trước khi có QC (Phase 55)
    branch_substitutions: int
    uncertain: bool  # "vị trí không chắc"


class SubmissionOut(ApiModel):
    internal_id: str
    display_name: str
    collection_date: str | None
    unit_code: str | None
    host: str | None
    status: str  # 'received' | 'accepted' | 'rejected' | 'hidden'
    published_at: dt.datetime | None  # rỗng: chưa công bố, chỉ người nộp và admin thấy mẫu (Phase 38)
    # 'processing' | 'failed' | 'rejected' | 'hidden' | 'accepted' (đạt, chưa có cây để đặt) | 'placed' (đang là
    # tip tạm) | 'in_tree' (đã vào cây chính thức)
    stage: str
    reject_code: str | None
    reject_message: str | None
    lineage: str | None
    # 'genome' hay tên gen (dengue: 'E') khi mẫu đã nhận; rỗng khi chưa nhận hay bị từ chối (Phase 54).
    kind: str | None
    # Các cây mà mẫu đã nhận hợp, tức sẽ vào khi đã công bố (`app/submissions/kinds.py`); rỗng khi chưa nhận.
    targets: list[DatasetRef]
    coverage: float | None
    valid_nt: int | None
    sequence_length: int | None
    submitted_at: dt.datetime
    submitter_name: str
    lab_name: str  # phòng sở hữu mẫu (Phase 58)
    district: str | None  # ba trường riêng của phòng (Phase 59)
    lab_code: str | None
    sent_by: str | None
    hidden_reason: str | None  # lý do admin ẩn, khi mẫu đang bị ẩn (Phase 59)
    in_datasets: list[DatasetRef]
    placements: list[PlacedOn]
    dropped_from: list[DroppedFrom]  # các dataset mà lần dựng gần nhất không có mẫu này, và vì sao


class ProblemOut(ApiModel):
    field: str
    code: str
    message: str


class BatchItemOut(ApiModel):
    """Kết quả của một dòng trong lô."""

    name: str
    status: Literal["submitted", "invalid", "identical"]
    submission: SubmissionOut | None  # chỉ với dòng đã nộp
    problems: list[ProblemOut]  # lỗi theo cột của file metadata (`sequence` cho chuỗi)
    matches: list[IdenticalMatch]  # chỉ với dòng giống hệt: như 409 của nộp lẻ
    match_count: int


class BatchOut(ApiModel):
    items: list[BatchItemOut]  # theo thứ tự bản ghi FASTA, rồi tới các dòng metadata không có bản ghi
    submitted: int
    refused: int


class SubmissionPage(ApiModel):
    items: list[SubmissionOut]
    total: int
    limit: int
    offset: int


class ProvisionalTip(ApiModel):
    """Một mẫu đã nộp, được gắn tạm vào cây của build hiện hành."""

    internal_id: str
    display_name: str
    collection_date: str | None
    date_min: dt.date | None
    date_max: dt.date | None
    unit_code: str | None
    region_code: str | None
    host: str | None
    parent_node: str
    branch_node: str | None
    # Chỉ số của hai node đó trong `tree.json` của bản publish hiện hành: viewer giữ cây bằng mảng số.
    parent_index: int
    branch_index: int | None
    attach_div: float
    div: float
    private_mutations: int
    clade: str | None
    qc_status: str | None  # QC của Nextclade; rỗng: gắn trước khi có QC (Phase 55)
    branch_substitutions: int  # số thay thế từ điểm gắn tới mẫu
    uncertain: bool  # "vị trí không chắc": cành gắn từ ngưỡng của cây, hay QC không tốt
    placed_at: dt.datetime
    # Giá trị mẫu sẽ mang trong các cột của bản publish khi đã là tip chính thức (`attributes.py`): khoá là tên cột như
    # trong manifest, `None` là "thiếu"; cột không có khoá là cột mà hệ thống không biết giá trị.
    attributes: dict[str, str | None]
    # Sai chỉ ở câu trả lời `scope=mine`: mẫu chưa công bố, của chính người hỏi (hoặc người hỏi là admin).
    published: bool


class PlacementList(ApiModel):
    build_id: int | None  # build mà các tên node thuộc về; `None` khi dataset chưa có build nào
    items: list[ProvisionalTip]
    total: int
    limit: int
    offset: int


@functools.lru_cache(maxsize=8)
def _node_indices(tree_file: Path) -> dict[str, int]:
    """Chỉ số của từng node trong `tree.json` của một bản publish.

    Bản publish không bao giờ bị sửa, nên kết quả được giữ lại giữa các request.
    """
    names = json.loads(tree_file.read_text(encoding="utf-8"))["name"]
    return {name: index for index, name in enumerate(names)}


@functools.lru_cache(maxsize=8)
def _parents(stored_tree: Path) -> dict[str, str]:
    """Cha của từng node trong cây gốc của một build (`b<id>/auspice.json`, chưa cắt tip, không bao giờ bị sửa)."""
    parents: dict[str, str] = {}
    pending = [load_json(stored_tree.read_bytes())["tree"]]
    while pending:
        node = pending.pop()
        for child in node.get("children") or []:
            parents[child["name"]] = node["name"]
            pending.append(child)
    return parents


def _anchor(placement: SamplePlacement, index_of: dict[str, int], stored_tree: Path) -> tuple[str, str | None] | None:
    """Node cha và nhánh mà tip tạm bám vào, trên bản publish đang phát.

    Gắn tạm chạy trên cây gốc của build, còn bản publish có thể đã cắt mẫu bị ẩn (Phase 53): nhánh mẫu chẻ không còn
    thì treo thẳng vào node cha; node cha không còn thì lùi lên tổ tiên gần nhất còn trên cây. `None` khi không còn
    node nào (không nên xảy ra: gốc không bao giờ bị cắt).
    """
    parent, branch = placement.parent_node, placement.branch_node
    if parent in index_of and (branch is None or branch in index_of):
        return parent, branch
    parents = _parents(stored_tree)
    while parent is not None and parent not in index_of:
        parent = parents.get(parent)
    return (parent, None) if parent is not None else None


def _not_found(internal_id: str) -> ApiError:
    return ApiError(404, "SUBMISSION_NOT_FOUND", f"No submission with id {internal_id[:40]}")


def _invalid(error: InvalidSubmission) -> ApiError:
    details = [{"field": problem.field, "code": problem.code, "message": problem.message} for problem in error.problems]
    return ApiError(422, "VALIDATION_ERROR", INVALID_PARAMETERS, details)


@router.post("", status_code=201)
def submit(body: SubmissionIn, user: CurrentUser, session: SessionDep) -> SubmissionOut:
    """Nộp một genome. Mẫu được lưu ngay ở trạng thái `received`; việc kiểm tra và đặt lên cây chạy nền."""
    try:
        sample = service.submit(
            session,
            user,
            display_name=body.display_name,
            collection_date=body.collection_date,
            unit_code=body.unit_code,
            host=body.host,
            fasta=body.fasta,
            today=service.today_in_vietnam(),
            allow_identical=body.allow_identical,
            publish=body.publish,
            district=body.district,
            lab_code=body.lab_code,
            sent_by=body.sent_by,
        )
    except InvalidSubmission as error:
        raise _invalid(error) from None
    except service.IdenticalSequence as error:
        matches = [IdenticalMatch.model_validate(match).model_dump(by_alias=True) for match in error.matches]
        raise ApiError(
            409,
            "IDENTICAL_SEQUENCE",
            "Samples with this exact sequence exist; send again with allowIdentical if this is another sample",
            extra={"matches": matches, "matchCount": error.total},
        ) from None
    except service.NoLab:
        raise ApiError(403, "NO_LAB", "This account belongs to no lab, so it cannot submit samples") from None
    except service.TooManyPending:
        raise ApiError(
            429, "TOO_MANY_PENDING", "Too many of your submissions are still being checked; try again shortly"
        ) from None
    except service.TooManyToday:
        raise ApiError(
            429, "TOO_MANY_TODAY", f"No more than {service.MAX_PER_DAY} submissions are taken from one account in a day"
        ) from None
    session.commit()
    return SubmissionOut.model_validate(service.describe(session, [sample.id])[0])


@router.post("/batch", status_code=201)
def submit_batch(body: BatchIn, user: CurrentUser, session: SessionDep) -> BatchOut:
    """Nộp nhiều genome một lần. Mỗi dòng đạt thành một mẫu như nộp lẻ.

    Dòng không đạt được báo trong kết quả và không chặn các dòng khác.
    """
    try:
        items = service.submit_batch(
            session,
            user,
            fasta=body.fasta,
            metadata=body.metadata,
            today=service.today_in_vietnam(),
            allow_identical=body.allow_identical,
            publish=body.publish,
        )
    except InvalidSubmission as error:
        raise _invalid(error) from None
    except service.NoLab:
        raise ApiError(403, "NO_LAB", "This account belongs to no lab, so it cannot submit samples") from None
    except service.TooManyPending:
        raise ApiError(
            429, "TOO_MANY_PENDING", "Too many of your submissions are still being checked; try again shortly"
        ) from None
    except service.TooManyToday:
        raise ApiError(
            429, "TOO_MANY_TODAY", f"No more than {service.MAX_PER_DAY} submissions are taken from one account in a day"
        ) from None
    session.commit()
    described = {
        found["internal_id"]: found
        for found in service.describe(session, [item.sample.id for item in items if item.sample is not None])
    }
    out = [
        BatchItemOut(
            name=item.name,
            status=item.status,
            submission=SubmissionOut.model_validate(described[item.sample.internal_id]) if item.sample else None,
            problems=[ProblemOut(field=one.field, code=one.code, message=one.message) for one in item.problems],
            matches=[IdenticalMatch.model_validate(match) for match in item.matches],
            match_count=item.match_count,
        )
        for item in items
    ]
    submitted = sum(item.status == "submitted" for item in items)
    return BatchOut(items=out, submitted=submitted, refused=len(items) - submitted)


@router.get("")
def list_submissions(
    user: CurrentUser,
    session: SessionDep,
    scope: Annotated[Literal["mine", "all"], Query(description="'all' chỉ dành cho admin")] = "mine",
    limit: Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
    q: Annotated[str | None, Query(max_length=100, description="tìm trong tên, mã nội bộ, mã của phòng")] = None,
) -> SubmissionPage:
    """Các mẫu của phòng của người đang đăng nhập, mới nhất trước. Admin xem được của mọi phòng với `scope=all`."""
    if scope == "all" and user.role != UserRole.ADMIN.value:
        raise ApiError(403, "FORBIDDEN", "Only an administrator can list everyone's submissions")
    items, total = service.list_submissions(
        session, viewer=None if scope == "all" else user, limit=limit, offset=offset, q=q
    )
    return SubmissionPage(
        items=[SubmissionOut.model_validate(item) for item in items], total=total, limit=limit, offset=offset
    )


@router.get("/export")
def export_submissions(
    user: CurrentUser,
    session: SessionDep,
    scope: Annotated[Literal["mine", "all"], Query(description="'all' chỉ dành cho admin")] = "mine",
    q: Annotated[str | None, Query(max_length=100)] = None,
) -> Response:
    """Các mẫu của phòng (admin: của mọi phòng với `scope=all`) khớp `q`, dạng TSV để mở bằng bảng tính (Phase 59)."""
    if scope == "all" and user.role != UserRole.ADMIN.value:
        raise ApiError(403, "FORBIDDEN", "Only an administrator can download everyone's submissions")
    found = service.submission_ids(session, viewer=None if scope == "all" else user, q=q)
    sample_ids = session.scalars(found.limit(MAX_EXPORT_ROWS + 1)).all()
    if len(sample_ids) > MAX_EXPORT_ROWS:
        raise ApiError(
            422, "TOO_MANY_ROWS", f"More than {MAX_EXPORT_ROWS} samples; narrow them down with a search first"
        )
    unit_names = dict(session.execute(select(AdminUnit.code, AdminUnit.name_vi)).all())
    content = submissions_tsv(service.describe(session, sample_ids), unit_names)
    return Response(
        content,
        media_type="text/tab-separated-values; charset=utf-8",
        # Tên file cố định: không mang dữ liệu của người dùng vào header.
        headers={"Content-Disposition": 'attachment; filename="vstrain-samples.tsv"'},
    )


@router.get("/{internal_id}")
def get_submission(internal_id: str, user: CurrentUser, session: SessionDep) -> SubmissionOut:
    """Một mẫu đã nộp. Mẫu của phòng khác trả 404 như mẫu không tồn tại; admin xem được mọi mẫu."""
    viewer = None if user.role == UserRole.ADMIN.value else user
    found = (
        service.find_submission(session, internal_id, viewer=viewer) if _INTERNAL_ID.fullmatch(internal_id) else None
    )
    if found is None:
        raise _not_found(internal_id)
    return SubmissionOut.model_validate(found)


@router.patch("/{internal_id}")
def correct_submission(internal_id: str, body: CorrectionIn, user: CurrentUser, session: SessionDep) -> SubmissionOut:
    """Sửa tên, ngày, tỉnh và vật chủ của một mẫu mình đã nộp. Chuỗi không sửa được."""
    try:
        if not _INTERNAL_ID.fullmatch(internal_id):
            raise LookupError(internal_id)
        sample_id = service.edit(
            session,
            user,
            internal_id,
            display_name=body.display_name,
            collection_date=body.collection_date,
            unit_code=body.unit_code,
            host=body.host,
            today=service.today_in_vietnam(),
            district=body.district,
            lab_code=body.lab_code,
            sent_by=body.sent_by,
        )
    except LookupError:
        raise _not_found(internal_id) from None
    except service.NotTheSubmitter:
        raise ApiError(403, "FORBIDDEN", "Only a member of the lab that submitted a sample can change it") from None
    except service.BeingChecked:
        raise ApiError(409, "SAMPLE_BEING_CHECKED", "This sample is still being checked; try again shortly") from None
    except service.NotEditable:
        raise ApiError(409, "SAMPLE_NOT_EDITABLE", "Only a sample that has been accepted can be changed") from None
    except InvalidSubmission as error:
        raise _invalid(error) from None
    session.commit()
    return SubmissionOut.model_validate(service.describe(session, [sample_id])[0])


@router.delete("/{internal_id}", status_code=204)
def delete_submission(internal_id: str, user: CurrentUser, session: SessionDep) -> None:
    """Xoá hẳn một mẫu nộp chưa từng vào build nào (Phase 59). Người của phòng đã nộp hoặc admin."""
    if not _INTERNAL_ID.fullmatch(internal_id):
        raise _not_found(internal_id)
    try:
        service.delete_submission(session, user, internal_id)
    except LookupError:
        raise _not_found(internal_id) from None
    except service.BeingChecked:
        raise ApiError(409, "SAMPLE_BEING_CHECKED", "This sample is still being checked; try again shortly") from None
    except service.InABuild:
        raise ApiError(
            409, "SAMPLE_IN_A_BUILD", "This sample is part of a built tree; an administrator can hide it instead"
        ) from None
    session.commit()


@router.post("/{internal_id}/publish", status_code=204)
def publish_submission(internal_id: str, user: CurrentUser, session: SessionDep) -> None:
    """Công bố một mẫu đã nộp: tip tạm của nó công khai ngay, và nó vào lần dựng cây kế tiếp. Không rút lại được.

    Người đã nộp mẫu hoặc admin; mẫu của người khác trả 404 như mẫu không tồn tại.
    """
    try:
        if not _INTERNAL_ID.fullmatch(internal_id):
            raise LookupError(internal_id)
        service.publish(session, user, internal_id)
    except LookupError:
        raise _not_found(internal_id) from None
    except service.AlreadyPublished:
        raise ApiError(409, "ALREADY_PUBLISHED", "This sample is already published") from None
    except service.NotPublishable:
        raise ApiError(409, "INVALID_STATE", "Only a sample that has passed the check can be published") from None
    session.commit()


def _also_visible(session: Session, scope: str, token: str | None):
    """Mẫu chưa công bố mà người hỏi được thấy làm tip tạm, ngoài mẫu công khai: không gì khi `scope=public`.

    Mẫu bị admin ẩn không hiện với ai, kể cả phòng đã nộp nó: nó không còn là một mẫu đạt.
    """
    if scope == "public":
        return false()
    user = current_user(session, token)  # 401 khi không có phiên
    unpublished = and_(Sample.status == SampleStatus.ACCEPTED.value, Sample.published_at.is_(None))
    if user.role != UserRole.ADMIN.value:
        mine = select(Submission.sample_id).where(of_lab(user))
        unpublished = and_(unpublished, Sample.id.in_(mine))
    return unpublished


@placements_router.get("/{slug}/placements")
def list_placements(
    slug: str,
    session: SessionDep,
    token: SessionToken = None,
    scope: Annotated[
        Literal["public", "mine"], Query(description="'mine' thêm mẫu chưa công bố mà người đăng nhập được thấy")
    ] = "public",
    limit: Annotated[int, Query(ge=1, le=500)] = 500,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> PlacementList:
    """Các tip tạm của một dataset: mẫu đã qua kiểm tra, chưa nằm trong build hiện hành, đã được gắn vào cây của nó.

    Công khai như chính dataset, với mẫu đã công bố. `scope=mine` cần đăng nhập và thêm mẫu chưa công bố của phòng
    của người hỏi (admin: của mọi phòng); câu trả lời đó không được lưu ở đâu (`main.py`). Tên node chỉ có nghĩa với
    build có mã `buildId`. Phân trang như mọi danh sách; số tip tạm của mỗi phòng trên một build có trần
    (`max_placements_per_lab`), nên đọc cả danh sách rồi cắt trang vẫn rẻ.
    """
    dataset = session.scalars(select(DatasetDef).filter_by(slug=slug)).one_or_none()
    if dataset is None:
        raise ApiError(404, "DATASET_NOT_FOUND", f"No dataset with slug {slug[:60]}")
    also_visible = _also_visible(session, scope, token)
    build = session.scalars(select(Build).where(Build.dataset_id == dataset.id, Build.is_current)).one_or_none()
    if build is None or build.path is None:
        return PlacementList(build_id=None, items=[], total=0, limit=limit, offset=offset)
    build_id = build.id
    index_of = _node_indices(builds_root() / build.path / "tree.json")
    in_build = select(BuildSample.sample_id).where(BuildSample.build_id == build_id)
    rows = session.execute(
        public_or(also_visible, Sample, SamplePlacement)
        .join(SamplePlacement, SamplePlacement.sample_id == Sample.id)
        .where(SamplePlacement.build_id == build_id, Sample.id.not_in(in_build))
        .order_by(Sample.id)
    ).all()
    stored_tree = builds_root() / build_folder(dataset, build) / "auspice.json"
    anchored = [(sample, placement, _anchor(placement, index_of, stored_tree)) for sample, placement in rows]
    drawable = [(sample, placement, anchor) for sample, placement, anchor in anchored if anchor is not None]
    page = drawable[offset : offset + limit]
    pathogen = PATHOGENS.get(dataset.pathogen)
    attributes = (
        provisional_attributes(session, dataset, pathogen, [(sample, placement.clade) for sample, placement, _ in page])
        if pathogen
        else {}
    )
    items = [
        ProvisionalTip(
            internal_id=sample.internal_id,
            display_name=sample.display_name,
            collection_date=sample.collection_date_raw,
            date_min=sample.date_min,
            date_max=sample.date_max,
            unit_code=sample.admin_unit_code,
            region_code=sample.region_code,
            host=sample.host,
            parent_node=parent,
            branch_node=branch,
            parent_index=index_of[parent],
            branch_index=index_of[branch] if branch else None,
            attach_div=placement.attach_div,
            div=placement.div,
            private_mutations=placement.private_mutations,
            clade=placement.clade,
            qc_status=sure.qc_status,
            branch_substitutions=sure.branch_substitutions,
            uncertain=sure.uncertain,
            placed_at=placement.placed_at,
            attributes=attributes.get(sample.id, {}),
            published=sample.published_at is not None,
        )
        for sample, placement, (parent, branch) in page
        for sure in [confidence(dataset.pathogen, dataset.serotype, dataset.gene, placement)]
    ]
    return PlacementList(build_id=build_id, items=items, total=len(drawable), limit=limit, offset=offset)


def _reason(body: HideIn | None) -> str | None:
    """Lý do ẩn đã chuẩn hoá: NFC, bỏ khoảng trắng hai đầu, tối đa 500 ký tự in được (được xuống dòng)."""
    text = unicodedata.normalize("NFC", (body.reason if body else None) or "").strip().replace("\r\n", "\n")
    if len(text) > MAX_HIDE_REASON or any(
        unicodedata.category(character).startswith(("C", "Zl", "Zp")) for character in text.replace("\n", "")
    ):
        raise ApiError(
            422,
            "VALIDATION_ERROR",
            INVALID_PARAMETERS,
            [
                {
                    "field": "reason",
                    "code": "INVALID_REASON",
                    "message": f"At most {MAX_HIDE_REASON} readable characters",
                }
            ],
        )
    return text or None


def _set_visibility(
    session: Session, admin: AppUser, internal_id: str, *, hide: bool, reason: str | None = None
) -> None:
    lock_for_visibility_change(session)  # trước khoá dòng của mẫu (`samples.queries.VISIBILITY_LOCK`)
    sample = (
        session.scalars(select(Sample).where(Sample.internal_id == internal_id).with_for_update()).one_or_none()
        if _INTERNAL_ID.fullmatch(internal_id)
        else None
    )
    if sample is None:
        raise ApiError(404, "SAMPLE_NOT_FOUND", f"No sample with id {internal_id[:40]}")
    try:
        change_visibility(session, sample, hide=hide, reason=reason)
    except WrongState as error:
        raise ApiError(409, "INVALID_STATE", str(error)) from None
    noted = {"reason": reason} if reason else {}
    record(session, admin.id, "sample_hidden" if hide else "sample_unhidden", f"sample:{sample.internal_id}", **noted)
    session.commit()


@admin_router.post("/{internal_id}/hide", status_code=204)
def hide_sample(internal_id: str, admin: AdminUser, session: SessionDep, body: HideIn | None = None) -> None:
    """Ẩn một mẫu: nó rời API mẫu và các tip tạm ngay, không vào build kế tiếp, và rời cây đã publish khi job
    publish lại (xếp cùng lúc, chạy trong vài giây) xong. Bản publish cũ vẫn còn ở URL cũ của nó tới lần dọn kế tiếp."""
    _set_visibility(session, admin, internal_id, hide=True, reason=_reason(body))


@admin_router.post("/{internal_id}/unhide", status_code=204)
def unhide_sample(internal_id: str, admin: AdminUser, session: SessionDep) -> None:
    _set_visibility(session, admin, internal_id, hide=False)
