"""Lịch build: xếp việc dựng lại cây của một dataset khi tới hạn và khi cây sẽ khác đi.

Với Nextstrain, lịch nằm ngoài ứng dụng (GitHub Actions chạy lại cả workflow theo giờ). Ở đây worker tự xét, và
chỉ dựng lại khi tập mẫu sẽ được chọn khác với tập mẫu của cây đang được phát: việc chọn mẫu là tất định, nên
cùng đầu vào thì dựng lại chỉ tốn máy mà ra đúng cây cũ.
"""

import datetime as dt
import logging

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.build.selection import buildable, inputs_hash, require_buildable, select_samples
from app.jobs import queue
from app.models import Build, BuildSample, DatasetDef, Job, JobStatus
from app.pathogens.registry import PATHOGENS

log = logging.getLogger(__name__)

BUILD_JOB = "build_dataset"
PUBLISH_JOB = "publish_build"
_WAITING = (JobStatus.QUEUED.value, JobStatus.RUNNING.value)


class BuildAlreadyWaiting(RuntimeError):
    """Dataset đã có một job dựng cây đang chờ hoặc đang chạy."""


def _of_dataset(slug: str):
    return (Job.kind == BUILD_JOB, Job.params["dataset"].astext == slug)


def _locked(session: Session, *conditions) -> list[DatasetDef]:
    """Các dataset thoả điều kiện, khoá dòng tới khi bên gọi commit: hai bên cùng xét một dataset thì lần lượt."""
    return list(session.scalars(select(DatasetDef).where(*conditions).order_by(DatasetDef.slug).with_for_update()))


def _has_waiting_build(session: Session, slug: str) -> bool:
    waiting = select(Job.id).where(*_of_dataset(slug), Job.status.in_(_WAITING)).limit(1)
    return session.scalar(waiting) is not None


def _is_due(session: Session, dataset: DatasetDef, now: dt.datetime) -> bool:
    if _has_waiting_build(session, dataset.slug):
        return False
    # Lần thử gần nhất tính theo cả job lẫn build: job hỏng trước khi chọn mẫu không để lại dòng build nào.
    last_job = session.scalar(select(func.max(Job.created_at)).where(*_of_dataset(dataset.slug)))
    last_build = session.scalar(select(func.max(Build.created_at)).where(Build.dataset_id == dataset.id))
    attempts = [moment for moment in (last_job, last_build) if moment is not None]
    if attempts and max(attempts) > now - dt.timedelta(hours=dataset.build_interval_hours):
        return False

    choices = select_samples(session, dataset)
    if not choices:
        return False
    # So với cây đang được phát, không phải với lần thử gần nhất: một lần build hỏng được thử lại ở chu kỳ sau.
    current = session.scalar(select(Build.inputs_hash).where(Build.dataset_id == dataset.id, Build.is_current))
    return current != inputs_hash(session, dataset, choices)


def enqueue_due_builds(session: Session, now: dt.datetime) -> list[int]:
    """Xếp một job dựng cây cho mỗi dataset có lịch đã tới hạn; trả về mã các job vừa xếp. Chỉ flush."""
    queued = []
    for dataset in _locked(session, DatasetDef.build_interval_hours.is_not(None)):
        # Dataset mà workflow không có đích (mầm bệnh không có cấu hình, gen lạ) bị bỏ qua; dataset khác vẫn được xét.
        if buildable(dataset) and _is_due(session, dataset, now):
            job = queue.enqueue(session, BUILD_JOB, {"dataset": dataset.slug})
            log.info("Scheduled build of %s as job %s", dataset.slug, job.id)
            queued.append(job.id)
    return queued


def request_build(session: Session, slug: str, *, priority: int = 0) -> Job:
    """Xếp một job dựng cây theo yêu cầu của người vận hành, không xét hạn và không xét đầu vào. Chỉ flush.

    `LookupError` nếu không có dataset; `NotBuildable` nếu workflow không có đích cho nó;
    `BuildAlreadyWaiting` nếu nó đã có job dựng cây chưa xong.
    """
    found = _locked(session, DatasetDef.slug == slug)
    if not found:
        raise LookupError(f"No dataset with slug {slug!r}")
    require_buildable(found[0])
    if _has_waiting_build(session, slug):
        raise BuildAlreadyWaiting(f"A build of {slug} is already waiting or running")
    return queue.enqueue(session, BUILD_JOB, {"dataset": slug}, priority=priority)


def queue_republish(session: Session, sample_ids: list[int]) -> list[str]:
    """Xếp việc publish lại build hiện hành của mọi dataset có mẫu trong `sample_ids`; trả về slug các dataset đó.

    Publish lại chỉ viết lại các cột thuộc tính từ database; cây đã dựng được dùng lại.
    """
    if not sample_ids:
        return []
    holds_changed = (
        select(BuildSample.build_id).where(BuildSample.sample_id.in_(sample_ids)).distinct().scalar_subquery()
    )
    builds = session.execute(
        select(Build.id, DatasetDef.slug)
        .join(DatasetDef, DatasetDef.id == Build.dataset_id)
        .where(Build.is_current, Build.path.is_not(None), Build.id.in_(holds_changed))
        .order_by(DatasetDef.slug)
    ).all()
    for build_id, _ in builds:
        # Job còn chờ thì chưa đọc gì, nên nó sẽ thấy thay đổi này. Job đang chạy có thể đã đọc rồi: xếp thêm.
        waiting = session.scalar(
            select(Job.id).where(
                Job.kind == PUBLISH_JOB,
                Job.status == JobStatus.QUEUED.value,
                Job.params["build_id"].as_integer() == build_id,
            )
        )
        if waiting is None:
            queue.enqueue(session, PUBLISH_JOB, {"build_id": build_id}, priority=queue.INTERACTIVE)
    return [slug for _, slug in builds]


# --- Nạp GenBank hằng ngày ---

INGEST_JOB = "ingest_genbank"
# Khoá advisory của PostgreSQL cho việc xét lịch nạp: hai lượt xét cùng lúc thì lần lượt, không xếp hai job.
_INGEST_LOCK = 7_251_025


def _ingest_due(session: Session, pathogen: str, mark: dt.datetime) -> bool:
    """Chưa có job nạp nào của mầm bệnh được tạo từ `mark`, và không có job nào đang chờ hay đang chạy.

    Job hỏng cũng tính: hỏng thì đợi tới mốc của ngày sau, không dội máy chủ của nguồn mỗi phút.
    """
    recent = select(Job.id).where(
        Job.kind == INGEST_JOB,
        Job.params["pathogen"].astext == pathogen,
        or_(Job.created_at >= mark, Job.status.in_(_WAITING)),
    )
    return session.scalar(recent.limit(1)) is None


def enqueue_due_ingests(session: Session, now: dt.datetime, hour: int | None) -> list[int]:
    """Xếp job nạp nguồn cho mỗi mầm bệnh, mỗi `interval_days` ngày (UTC) một lần sau giờ `hour`; `None` là tắt.

    Chỉ flush.
    """
    now = now.astimezone(dt.UTC)
    if hour is None or now.hour < hour:
        return []
    mark = now.replace(hour=hour, minute=0, second=0, microsecond=0)
    session.execute(select(func.pg_advisory_xact_lock(_INGEST_LOCK)))
    queued = []
    for pathogen in sorted(PATHOGENS):
        # Nguồn nạp mỗi `interval_days` ngày (SARS-CoV-2: bảy): mốc lùi về đầu chu kỳ đó.
        since = mark - dt.timedelta(days=PATHOGENS[pathogen].source.interval_days - 1)
        if _ingest_due(session, pathogen, since):
            job = queue.enqueue(session, INGEST_JOB, {"pathogen": pathogen})
            log.info("Scheduled the GenBank ingest of %s as job %s", pathogen, job.id)
            queued.append(job.id)
    session.flush()
    return queued
