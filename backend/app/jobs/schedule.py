"""Lịch build: xếp việc dựng lại cây của một dataset khi tới hạn và khi cây sẽ khác đi.

Với Nextstrain, lịch nằm ngoài ứng dụng (GitHub Actions chạy lại cả workflow theo giờ). Ở đây worker tự xét, và
chỉ dựng lại khi tập mẫu sẽ được chọn khác với tập mẫu của cây đang được phát: việc chọn mẫu là tất định, nên
cùng đầu vào thì dựng lại chỉ tốn máy mà ra đúng cây cũ.
"""

import datetime as dt
import logging

from sqlalchemy import delete, func, or_, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.accounts.service import record
from app.build.selection import buildable, inputs_hash, require_buildable, select_samples
from app.jobs import queue
from app.models import Build, BuildSample, CheckOutcome, DatasetDef, Job, JobStatus, ScheduleCheck, ScheduleHold
from app.pathogens.registry import PATHOGENS

log = logging.getLogger(__name__)

BUILD_JOB = "build_dataset"
PUBLISH_JOB = "publish_build"
_WAITING = (JobStatus.QUEUED.value, JobStatus.RUNNING.value)


class BuildAlreadyWaiting(RuntimeError):
    """Dataset đã có một job dựng cây đang chờ hoặc đang chạy."""


# --- Tạm dừng lịch (Phase 46, `specs/SPEC-tam-dung-lich.md`) ---

# Khoá advisory của PostgreSQL: mỗi lượt xếp theo lịch giữ nó ở chế độ dùng chung tới khi transaction kết thúc,
# lệnh tạm dừng lấy nó ở chế độ độc quyền. Khác `_INGEST_LOCK`, thứ lịch nạp lấy độc quyền ngay sau đó.
SCHEDULE_LOCK = 7_251_026
HOLD_MAX_MINUTES = 120
HOLD_REASON_CHARS = 200
HOLD_LOCK_TIMEOUT_MS = 30_000


class ScheduleHeldByOther(ValueError):
    """Lịch đang tạm dừng với một lý do khác, và bên gọi không muốn thay nó."""


def schedule_hold(session: Session, now: dt.datetime) -> ScheduleHold | None:
    """Lần tạm dừng còn hiệu lực lúc `now`; `until == now` là đã hết hạn."""
    current = select(ScheduleHold).where(ScheduleHold.until > now).execution_options(populate_existing=True)
    return session.scalars(current).one_or_none()


def _schedule_open(session: Session, now: dt.datetime) -> bool:
    """Lượt xếp theo lịch được chạy không. Lấy khoá dùng chung **trước** khi đọc, để lệnh tạm dừng chờ lượt này."""
    session.execute(select(func.pg_advisory_xact_lock_shared(SCHEDULE_LOCK)))
    held = schedule_hold(session, now)
    if held is not None:
        log.debug("The schedule is held until %s (%s)", held.until, held.reason)
    return held is None


def _lock_exclusively(session: Session, lock_timeout_ms: int) -> None:
    """Chờ mọi lượt xếp theo lịch đang dở commit xong; quá `lock_timeout_ms` thì `OperationalError`."""
    session.execute(text(f"SET LOCAL lock_timeout = {int(lock_timeout_ms)}"))
    session.execute(select(func.pg_advisory_xact_lock(SCHEDULE_LOCK)))


def hold_schedule(
    session: Session,
    now: dt.datetime,
    minutes: int,
    reason: str,
    *,
    keep_other: bool = False,
    lock_timeout_ms: int = HOLD_LOCK_TIMEOUT_MS,
    actor: int | None = None,
) -> dt.datetime:
    """Tạm dừng lịch `minutes` phút kể từ `now` (thay lần tạm dừng đang có); trả về lúc hết hạn. Chỉ flush.

    `ValueError` khi số phút hay lý do không hợp lệ, trước khi ghi gì. Với `keep_other`, một lần tạm dừng còn hiệu
    lực mang lý do khác không bị thay (`ScheduleHeldByOther`): e2e không rút ngắn lần bảo trì của người vận hành.
    """
    if isinstance(minutes, bool) or not isinstance(minutes, int) or not 1 <= minutes <= HOLD_MAX_MINUTES:
        raise ValueError(f"A hold lasts 1 to {HOLD_MAX_MINUTES} minutes")
    reason = reason.strip()
    if not reason or len(reason) > HOLD_REASON_CHARS:
        raise ValueError(f"A hold needs a reason of 1 to {HOLD_REASON_CHARS} characters")
    _lock_exclusively(session, lock_timeout_ms)
    current = schedule_hold(session, now)
    if keep_other and current is not None and current.reason != reason:
        raise ScheduleHeldByOther(f"The schedule is already held until {current.until.isoformat()} ({current.reason})")
    until = now + dt.timedelta(minutes=minutes)
    upsert = insert(ScheduleHold).values(id=1, until=until, reason=reason)
    session.execute(
        upsert.on_conflict_do_update(
            index_elements=[ScheduleHold.id], set_={"until": until, "reason": reason, "created_at": func.now()}
        )
    )
    record(session, actor, "schedule_held", "schedule", minutes=minutes, reason=reason, until=until.isoformat())
    session.flush()
    return until


def release_schedule(
    session: Session,
    *,
    reason: str | None = None,
    lock_timeout_ms: int = HOLD_LOCK_TIMEOUT_MS,
    actor: int | None = None,
) -> bool:
    """Gỡ tạm dừng; có `reason` thì chỉ gỡ khi lý do đúng bằng nó. Trả về có gỡ gì không. Chỉ flush."""
    _lock_exclusively(session, lock_timeout_ms)
    removal = delete(ScheduleHold)
    if reason is not None:
        removal = removal.where(ScheduleHold.reason == reason.strip())
    removed = session.execute(removal.returning(ScheduleHold.reason)).scalars().all()
    if removed:
        record(session, actor, "schedule_released", "schedule", reason=removed[0])
    session.flush()
    return bool(removed)


def _of_dataset(slug: str):
    return (Job.kind == BUILD_JOB, Job.params["dataset"].astext == slug)


def _locked(session: Session, *conditions) -> list[DatasetDef]:
    """Các dataset thoả điều kiện, khoá dòng tới khi bên gọi commit: hai bên cùng xét một dataset thì lần lượt."""
    return list(session.scalars(select(DatasetDef).where(*conditions).order_by(DatasetDef.slug).with_for_update()))


def _has_waiting_build(session: Session, slug: str) -> bool:
    waiting = select(Job.id).where(*_of_dataset(slug), Job.status.in_(_WAITING)).limit(1)
    return session.scalar(waiting) is not None


# Dataset vừa được thấy là không đổi (hay không có mẫu) thì lịch không tính lại tập mẫu trong khoảng này (Phase 56):
# tính lại mỗi phút tốn máy mà giữ khoá các dòng `dataset_def`, trong khi lịch dựng lại vốn tính bằng ngày.
RECHECK_AFTER = dt.timedelta(minutes=60)
_SETTLED = (CheckOutcome.UNCHANGED.value, CheckOutcome.NO_SAMPLES.value)


def _check(
    session: Session, dataset: DatasetDef, now: dt.datetime, last: ScheduleCheck | None
) -> tuple[str, str | None, bool]:
    """Xét một dataset: (kết quả, hash của đầu vào nếu đã tính, có vừa tính tập mẫu không).

    Kết quả "due" nghĩa là phải xếp job; bên gọi ghi nó là `queued` sau khi xếp.
    """
    if not buildable(dataset):
        return CheckOutcome.NOT_BUILDABLE.value, None, False
    if _has_waiting_build(session, dataset.slug):
        return CheckOutcome.WAITING.value, None, False
    # Lần thử gần nhất tính theo cả job lẫn build: job hỏng trước khi chọn mẫu không để lại dòng build nào.
    last_job = session.scalar(select(func.max(Job.created_at)).where(*_of_dataset(dataset.slug)))
    last_build = session.scalar(select(func.max(Build.created_at)).where(Build.dataset_id == dataset.id))
    attempts = [moment for moment in (last_job, last_build) if moment is not None]
    if attempts and max(attempts) > now - dt.timedelta(hours=dataset.build_interval_hours):
        return CheckOutcome.TOO_SOON.value, None, False
    if (
        last is not None
        and last.outcome in _SETTLED
        and last.computed_at is not None
        and last.computed_at > now - RECHECK_AFTER
    ):
        return last.outcome, last.inputs_hash, False

    choices = select_samples(session, dataset)
    if not choices:
        return CheckOutcome.NO_SAMPLES.value, None, True
    # So với cây đang được phát, không phải với lần thử gần nhất: một lần build hỏng được thử lại ở chu kỳ sau.
    current = session.scalar(select(Build.inputs_hash).where(Build.dataset_id == dataset.id, Build.is_current))
    digest = inputs_hash(session, dataset, choices)
    return ("due" if current != digest else CheckOutcome.UNCHANGED.value), digest, True


def _record_check(
    session: Session,
    dataset: DatasetDef,
    now: dt.datetime,
    outcome: str,
    digest: str | None,
    computed: bool,
    last: ScheduleCheck | None,
) -> None:
    if last is None:
        last = ScheduleCheck(dataset_id=dataset.id)
        session.add(last)
    last.checked_at = now
    last.outcome = outcome
    if computed:
        last.computed_at = now
    last.inputs_hash = digest


def enqueue_due_builds(session: Session, now: dt.datetime) -> list[int]:
    """Xếp một job dựng cây cho mỗi dataset có lịch đã tới hạn; trả về mã các job vừa xếp. Chỉ flush.

    Mỗi dataset có lịch được ghi lại kết quả của lượt xét (`schedule_check`). Không xếp và không ghi gì khi lịch đang
    tạm dừng.
    """
    if not _schedule_open(session, now):
        return []
    queued = []
    for dataset in _locked(session, DatasetDef.build_interval_hours.is_not(None)):
        last = session.get(ScheduleCheck, dataset.id, populate_existing=True)
        # Dataset mà workflow không có đích (mầm bệnh không có cấu hình, gen lạ) bị bỏ qua; dataset khác vẫn được xét.
        outcome, digest, computed = _check(session, dataset, now, last)
        if outcome == "due":
            job = queue.enqueue(session, BUILD_JOB, {"dataset": dataset.slug})
            log.info("Scheduled build of %s as job %s", dataset.slug, job.id)
            queued.append(job.id)
            outcome = CheckOutcome.QUEUED.value
        _record_check(session, dataset, now, outcome, digest, computed, last)
    session.flush()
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

    Mốc là lần gần nhất giờ `hour` đã tới (hôm nay, hay hôm qua nếu chưa tới giờ): máy tắt lúc tới giờ thì lượt xét
    đầu tiên sau khi bật lại xếp lần nạp đã lỡ (Phase 56, B5). Chỉ flush. Không xếp gì khi lịch đang tạm dừng; lần nạp
    bị hoãn chạy ở lượt xét đầu tiên sau đó.
    """
    now = now.astimezone(dt.UTC)
    if hour is None:
        return []
    if not _schedule_open(session, now):
        return []
    mark = now.replace(hour=hour, minute=0, second=0, microsecond=0)
    if now.hour < hour:
        mark -= dt.timedelta(days=1)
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
