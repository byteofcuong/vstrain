"""API vận hành, chỉ dành cho admin: theo dõi và chạy lại job, lịch build của dataset, sửa địa danh chưa khớp."""

import datetime as dt
import re
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Path, Query
from pydantic import Field
from sqlalchemy import func, select

from app.accounts.api import AdminUser
from app.accounts.service import record
from app.apimodel import ApiModel
from app.build.selection import NotBuildable
from app.config import settings
from app.db import SessionDep
from app.errors import INVALID_PARAMETERS, ApiError, invalid_parameter
from app.jobs import presence
from app.jobs.schedule import (
    HOLD_MAX_MINUTES,
    HOLD_REASON_CHARS,
    BuildAlreadyWaiting,
    hold_schedule,
    release_schedule,
    request_build,
    schedule_hold,
)
from app.models import DatasetDef, Job, JobStatus, JobStep, ScheduleCheck
from app.operations import alerts, jobs, places
from app.pathogens.registry import PATHOGENS

router = APIRouter(prefix="/api/admin", tags=["operations"])

MAX_PAGE_SIZE = 500
_ERROR_LINE_CHARS = 300
_SLUG = re.compile(r"[a-z0-9][a-z0-9-]{0,59}")

JobStatusName = Literal["queued", "running", "succeeded", "failed", "cancelled"]
# Mã job là BIGINT: số lớn hơn thế bị từ chối ở đây, không tới được database.
JobId = Annotated[int, Path(ge=1, le=2**63 - 1)]


class JobSummary(ApiModel):
    id: int
    kind: str
    status: str
    params: dict[str, Any]
    priority: int
    worker: str | None
    created_at: dt.datetime
    started_at: dt.datetime | None
    finished_at: dt.datetime | None
    seconds: float | None  # thời gian chạy của job đã kết thúc
    error: str | None  # trong danh sách: chỉ dòng đầu; ở trang chi tiết: đầy đủ
    retry_of: int | None


class JobCounts(ApiModel):
    queued: int
    running: int
    succeeded: int
    failed: int
    cancelled: int


class JobPage(ApiModel):
    items: list[JobSummary]
    total: int
    limit: int
    offset: int
    counts: JobCounts  # của cả hàng đợi, không theo bộ lọc
    oldest_queued_seconds: float | None  # job chờ lâu nhất đã chờ bao lâu: hàng đợi có bị nghẽn không


class StepOut(ApiModel):
    position: int
    name: str
    status: str
    started_at: dt.datetime
    finished_at: dt.datetime | None
    seconds: float | None
    log_tail: str | None


class JobDetail(JobSummary):
    result: dict[str, Any] | None
    retried_by: int | None  # job chạy lại job này, nếu có
    steps: list[StepOut]


class JobRef(ApiModel):
    id: int


class ScheduleIn(ApiModel):
    # Bắt buộc phải có trường này: `null` là tắt lịch, còn thiếu trường là request sai.
    # Chỉ số nguyên thật: `true`, 1.5 hay "24" là request sai, không được ép thành một số giờ.
    build_interval_hours: Annotated[int | None, Field(ge=1, le=8760, strict=True)]


class ScheduleOut(ApiModel):
    slug: str
    build_interval_hours: int | None


class UnresolvedPlace(ApiModel):
    key: str
    text: str  # cách viết gặp nhiều nhất của khoá này
    spellings: list[str]
    samples: int


class UnresolvedPlaces(ApiModel):
    items: list[UnresolvedPlace]
    samples: int  # số mẫu chưa khớp, mỗi mẫu tính một lần


class AliasOut(ApiModel):
    key: str
    text: str
    unit_code: str
    unit_name: str


class AliasList(ApiModel):
    items: list[AliasOut]


class AliasIn(ApiModel):
    text: str = Field(min_length=1, max_length=200)
    unit_code: str = Field(max_length=100)


class AliasAdded(ApiModel):
    key: str
    text: str
    unit_code: str
    changed_samples: int
    republished: list[str]  # slug các dataset có build hiện hành được publish lại


class AliasRemoved(ApiModel):
    key: str
    changed_samples: int
    republished: list[str]


def _seconds(job: Job) -> float | None:
    if job.started_at is None or job.finished_at is None:
        return None
    return round((job.finished_at - job.started_at).total_seconds(), 3)


def _summary(job: Job, *, whole_error: bool = False) -> dict[str, Any]:
    error = job.error
    if error and not whole_error:
        error = next(iter(error.splitlines()), "")[:_ERROR_LINE_CHARS]
    return {
        "id": job.id,
        "kind": job.kind,
        "status": job.status,
        "params": job.params,
        "priority": job.priority,
        "worker": job.worker,
        "created_at": job.created_at,
        "started_at": job.started_at,
        "finished_at": job.finished_at,
        "seconds": _seconds(job),
        "error": error,
        "retry_of": job.retry_of,
    }


# --- Job ---


@router.get("/jobs")
def list_jobs(
    _admin: AdminUser,
    session: SessionDep,
    status: Annotated[JobStatusName | None, Query()] = None,
    kind: Annotated[str | None, Query(max_length=40)] = None,
    limit: Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> JobPage:
    """Các job, mới nhất trước, kèm tình hình của cả hàng đợi."""
    wanted = []
    if status is not None:
        wanted.append(Job.status == status)
    if kind is not None:
        wanted.append(Job.kind == kind)
    total = session.scalar(select(func.count()).select_from(Job).where(*wanted)) or 0
    found = session.scalars(select(Job).where(*wanted).order_by(Job.id.desc()).limit(limit).offset(offset)).all()
    by_status = dict(session.execute(select(Job.status, func.count()).group_by(Job.status)).all())
    oldest = session.scalar(
        select(func.extract("epoch", func.now() - func.min(Job.created_at))).where(Job.status == JobStatus.QUEUED.value)
    )
    return JobPage(
        items=[JobSummary(**_summary(job)) for job in found],
        total=total,
        limit=limit,
        offset=offset,
        counts=JobCounts(**{one.value: by_status.get(one.value, 0) for one in JobStatus}),
        oldest_queued_seconds=None if oldest is None else round(float(oldest), 1),
    )


def _job_not_found(job_id: int) -> ApiError:
    return ApiError(404, "JOB_NOT_FOUND", f"No job with id {job_id}")


@router.get("/jobs/{job_id}")
def get_job(job_id: JobId, _admin: AdminUser, session: SessionDep) -> JobDetail:
    """Một job cùng các bước của nó: thời gian và đuôi log của từng bước."""
    job = session.get(Job, job_id)
    if job is None:
        raise _job_not_found(job_id)
    steps = session.scalars(select(JobStep).filter_by(job_id=job.id).order_by(JobStep.position)).all()
    return JobDetail(
        **_summary(job, whole_error=True),
        result=job.result,
        retried_by=session.scalar(select(Job.id).where(Job.retry_of == job.id)),
        steps=[
            StepOut(
                position=step.position,
                name=step.name,
                status=step.status,
                started_at=step.started_at,
                finished_at=step.finished_at,
                seconds=step.metrics.get("wall_seconds"),
                log_tail=step.log_tail,
            )
            for step in steps
        ],
    )


@router.post("/jobs/{job_id}/retry", status_code=201)
def retry_job(job_id: JobId, admin: AdminUser, session: SessionDep) -> JobRef:
    """Chạy lại một job hỏng bằng một job mới cùng loại và cùng tham số."""
    try:
        new = jobs.retry(session, admin, job_id)
    except jobs.JobNotFound:
        raise _job_not_found(job_id) from None
    except jobs.NotFailed:
        raise ApiError(409, "JOB_NOT_FAILED", "Only a failed or cancelled job can be retried") from None
    except jobs.AlreadyRetried:
        raise ApiError(409, "JOB_ALREADY_RETRIED", "This job has already been retried") from None
    except jobs.SampleGone:
        raise ApiError(409, "SAMPLE_GONE", "The sample of this job has been deleted") from None
    except BuildAlreadyWaiting:
        raise _build_waiting() from None
    except NotBuildable:
        raise _not_buildable() from None
    except LookupError:
        raise ApiError(409, "DATASET_GONE", "The dataset of this build no longer exists") from None
    session.commit()
    return JobRef(id=new.id)


@router.post("/jobs/{job_id}/cancel")
def cancel_job(job_id: JobId, admin: AdminUser, session: SessionDep) -> JobSummary:
    """Huỷ một job đang chờ hoặc đang chạy. Job đang chạy dừng ở lần báo nhịp kế tiếp của worker."""
    try:
        job = jobs.cancel(session, admin, job_id)
    except jobs.JobNotFound:
        raise _job_not_found(job_id) from None
    except jobs.AlreadyFinished:
        raise ApiError(409, "JOB_ALREADY_FINISHED", "This job has already ended") from None
    session.commit()
    session.refresh(job)
    return JobSummary(**_summary(job))


# --- Lịch của dataset ---


def _build_waiting() -> ApiError:
    return ApiError(409, "BUILD_ALREADY_WAITING", "A build of this dataset is already waiting or running")


def _not_buildable() -> ApiError:
    return ApiError(409, "DATASET_NOT_BUILDABLE", "The workflow has no target for this dataset")


def _dataset_not_found(slug: str) -> ApiError:
    return ApiError(404, "DATASET_NOT_FOUND", f"No dataset with slug {slug[:60]}")


@router.patch("/datasets/{slug}")
def set_schedule(slug: str, body: ScheduleIn, admin: AdminUser, session: SessionDep) -> ScheduleOut:
    """Đặt số giờ giữa hai lần build tự động của một dataset; `null` là tắt lịch."""
    dataset = (
        session.scalars(select(DatasetDef).filter_by(slug=slug).with_for_update()).one_or_none()
        if _SLUG.fullmatch(slug)
        else None
    )
    if dataset is None:
        raise _dataset_not_found(slug)
    dataset.build_interval_hours = body.build_interval_hours
    record(session, admin.id, "dataset_schedule_changed", f"dataset:{slug}", hours=body.build_interval_hours)
    session.commit()
    return ScheduleOut(slug=dataset.slug, build_interval_hours=dataset.build_interval_hours)


class ScheduleCheckOut(ApiModel):
    dataset: str
    checked_at: dt.datetime
    outcome: str


class ScheduleHoldOut(ApiModel):
    held_until: dt.datetime | None
    reason: str | None


class ScheduleOverview(ScheduleHoldOut):
    checks: list[ScheduleCheckOut]  # lượt xét lịch gần nhất của từng dataset (Phase 56)


class HoldIn(ApiModel):
    # Chỉ số nguyên thật, như `--minutes` của CLI; giới hạn kiểm ở `hold_schedule`, cùng một chỗ với CLI.
    minutes: Annotated[int, Field(strict=True)]
    reason: str


def _hold_out(session) -> ScheduleHoldOut:
    hold = schedule_hold(session, dt.datetime.now(dt.UTC))
    return ScheduleHoldOut(held_until=hold.until if hold else None, reason=hold.reason if hold else None)


@router.get("/schedule")
def get_schedule_hold(_admin: AdminUser, session: SessionDep) -> ScheduleOverview:
    """Lịch tự động có đang tạm dừng không (Phase 46; hết hạn coi như không có), và lượt xét gần nhất của từng
    dataset (Phase 56)."""
    checks = session.execute(
        select(DatasetDef.slug, ScheduleCheck.checked_at, ScheduleCheck.outcome)
        .join(ScheduleCheck, ScheduleCheck.dataset_id == DatasetDef.id)
        .order_by(DatasetDef.slug)
    ).all()
    return ScheduleOverview(
        **_hold_out(session).model_dump(),
        checks=[ScheduleCheckOut(dataset=slug, checked_at=at, outcome=outcome) for slug, at, outcome in checks],
    )


@router.post("/schedule/hold")
def hold_the_schedule(body: HoldIn, admin: AdminUser, session: SessionDep) -> ScheduleHoldOut:
    """Tạm dừng lịch tự động (Phase 56, G12): cùng hàm, cùng giới hạn với lệnh `schedule-hold` của CLI."""
    if not 1 <= body.minutes <= HOLD_MAX_MINUTES:
        raise invalid_parameter("minutes", f"A hold lasts 1 to {HOLD_MAX_MINUTES} minutes")
    if not 1 <= len(body.reason.strip()) <= HOLD_REASON_CHARS:
        raise invalid_parameter("reason", f"A hold needs a reason of 1 to {HOLD_REASON_CHARS} characters")
    hold_schedule(session, dt.datetime.now(dt.UTC), body.minutes, body.reason, actor=admin.id)
    session.commit()
    return _hold_out(session)


@router.delete("/schedule/hold")
def release_the_schedule(admin: AdminUser, session: SessionDep) -> ScheduleHoldOut:
    """Gỡ tạm dừng, dù lý do là gì; không có gì để gỡ thì không làm gì."""
    release_schedule(session, actor=admin.id)
    session.commit()
    return _hold_out(session)


class Alert(ApiModel):
    kind: str
    level: Literal["error", "warning", "info"]
    values: dict[str, Any]  # khoá đã ở dạng camelCase


class AlertList(ApiModel):
    items: list[Alert]


@router.get("/alerts")
def get_alerts(_admin: AdminUser, session: SessionDep) -> AlertList:
    """Băng cảnh báo của trang admin (Phase 56): worker vắng, job hỏng, việc chờ lâu, lần nạp, sao lưu, lịch."""
    found = alerts.current(
        session,
        expected=presence.expected_roles(settings.expected_workers),
        ingest_hour=settings.ingest_hour_utc,
        backup_dir=settings.backup_dir,
        today=dt.datetime.now(dt.UTC).date(),
        pathogens=PATHOGENS,
    )
    return AlertList(items=[Alert(**alert) for alert in found])


@router.post("/datasets/{slug}/builds", status_code=202)
def build_now(slug: str, admin: AdminUser, session: SessionDep) -> JobRef:
    """Xếp một lần dựng cây ngay, không chờ lịch. Mỗi dataset chỉ có một job dựng cây chưa xong."""
    try:
        if not _SLUG.fullmatch(slug):
            raise LookupError(slug)
        job = request_build(session, slug)
    except LookupError:
        raise _dataset_not_found(slug) from None
    except BuildAlreadyWaiting:
        raise _build_waiting() from None
    except NotBuildable:
        raise _not_buildable() from None
    record(session, admin.id, "build_requested", f"dataset:{slug}", job=job.id)
    session.commit()
    return JobRef(id=job.id)


# --- Địa danh ---


@router.get("/places/unresolved")
def unresolved_places(_admin: AdminUser, session: SessionDep) -> UnresolvedPlaces:
    """Các cách viết địa danh chưa khớp được với đơn vị nào, cách viết có nhiều mẫu nhất trước."""
    return UnresolvedPlaces.model_validate(places.unresolved_places(session))


@router.get("/places/aliases")
def list_aliases(_admin: AdminUser, session: SessionDep) -> AliasList:
    """Các tên thay thế do admin thêm (tên có sẵn từ dữ liệu khởi tạo không nằm ở đây)."""
    return AliasList(items=[AliasOut.model_validate(alias) for alias in places.admin_aliases(session)])


@router.post("/places/aliases", status_code=201)
def add_alias(body: AliasIn, admin: AdminUser, session: SessionDep) -> AliasAdded:
    """Gán một cách viết cho một đơn vị, phân giải lại mẫu, và publish lại các cây có mẫu vừa đổi."""
    try:
        added = places.add_alias(session, admin, text=body.text, unit_code=body.unit_code)
    except places.EmptyPlace:
        raise ApiError(
            422, "EMPTY_PLACE", INVALID_PARAMETERS, [{"field": "text", "message": "No letters or digits"}]
        ) from None
    except places.PlaceTooLong:
        raise ApiError(
            422, "PLACE_TOO_LONG", INVALID_PARAMETERS, [{"field": "text", "message": "The spelling is too long"}]
        ) from None
    except places.UnknownUnit:
        raise ApiError(
            422, "UNKNOWN_UNIT", INVALID_PARAMETERS, [{"field": "unitCode", "message": "No unit with this code"}]
        ) from None
    except places.AliasExists:
        raise ApiError(409, "ALIAS_EXISTS", "This spelling already points to a unit") from None
    session.commit()
    return AliasAdded.model_validate(added)


@router.delete("/places/aliases/{key}")
def remove_alias(key: str, admin: AdminUser, session: SessionDep) -> AliasRemoved:
    """Xoá một tên thay thế do admin thêm; mẫu được phân giải lại như lúc thêm."""
    try:
        # Khoá do `place_key` sinh ra chỉ gồm chữ và số (của bất kỳ bảng chữ nào); thứ khác thì không thể có.
        if not key.isalnum():
            raise LookupError(key)
        removed = places.remove_alias(session, admin, key)
    except LookupError:
        raise ApiError(404, "ALIAS_NOT_FOUND", "No alias with this key") from None
    except places.SeedAlias:
        raise ApiError(409, "SEED_ALIAS", "This alias comes from the seed data and cannot be removed here") from None
    session.commit()
    return AliasRemoved.model_validate(removed)
