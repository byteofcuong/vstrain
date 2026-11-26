"""Băng cảnh báo của trang admin (Phase 56, `specs/SPEC-bao-hong.md`): những gì đang hỏng hay sắp hỏng mà không ai
được báo — worker vắng, job hỏng, việc chờ lâu, lần nạp quá hạn hay hỏng, sao lưu cũ, lịch đang tạm dừng; từ Phase 68
cả mẫu nộp kẹt vì việc kiểm tra hỏng.

Mỗi cảnh báo là `{"kind", "level", "values"}`; giao diện tự viết câu chữ theo `kind`. Tuổi của job tính theo giờ của
database, như `/api/health`.
"""

import datetime as dt
import re
from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, aliased

from app.jobs import presence
from app.jobs.queue import FAST_LANE
from app.jobs.republish import PUBLISH_JOB
from app.models import Build, BuildSample, Job, JobStatus, Sample, SampleStatus, Submission
from app.pathogens.registry import Pathogen
from app.samples.queries import is_public
from app.scheduling.schedule import INGEST_JOB, schedule_hold

FAILED_WINDOW = dt.timedelta(hours=24)
# Chờ lâu hơn thế là bất thường: việc của làn nhanh chạy trong vài giây; việc khác (dựng cây) có thể xếp hàng vài giờ
# sau một lần nạp đổi nhiều dataset.
SLOW_FAST_LANE = dt.timedelta(minutes=10)
SLOW_OTHER = dt.timedelta(hours=12)
# Lần nạp thành công gần nhất cũ hơn chu kỳ của nguồn cộng chừng này thì đã lỡ ít nhất một lần.
INGEST_SLACK = dt.timedelta(hours=12)
# Tên file (kèm thư mục con) mà `deploy/backup/backup.sh` ghi, cả cặp hằng ngày lẫn cặp mang giờ của `once` (Phase 64);
# ngày đọc từ tên như script đó.
BACKUP_PARTS = {
    "db": re.compile(r"^db/vstrain-(\d{8})(?:-\d{6})?\.dump$"),
    "builds": re.compile(r"^builds/builds-(\d{8})(?:-\d{6})?\.tar\.gz$"),
}
_LEVELS = {"error": 0, "warning": 1, "info": 2}


def _alert(kind: str, level: str, **values: Any) -> dict[str, Any]:
    return {"kind": kind, "level": level, "values": values}


def _seconds_since(column) -> Any:
    return func.extract("epoch", func.now() - column)


def _workers(session: Session, expected: Iterable[str]) -> list[dict[str, Any]]:
    found = []
    for role, state in presence.health(session, expected)["workers"].items():
        if state["status"] == "silent":
            found.append(_alert("worker_silent", "error", role=role, seconds=state["lastSeenSeconds"]))
        elif state["status"] == "missing":
            found.append(_alert("worker_missing", "error", role=role))
    return found


def _failed_jobs(session: Session) -> list[dict[str, Any]]:
    """Job hỏng trong `FAILED_WINDOW` mà chưa có lần chạy lại nào."""
    retry = aliased(Job)
    failed = (
        select(Job.id)
        .where(
            Job.status == JobStatus.FAILED.value,
            Job.finished_at > func.now() - FAILED_WINDOW,
            ~select(retry.id).where(retry.retry_of == Job.id).exists(),
        )
        .order_by(Job.finished_at.desc(), Job.id.desc())
    )
    ids = session.scalars(failed).all()
    return [_alert("jobs_failed", "warning", count=len(ids), latestId=ids[0])] if ids else []


def _stuck_submissions(session: Session) -> list[dict[str, Any]]:
    """Mẫu nộp còn `received` mà job kiểm tra không còn chờ hay chạy: stage `failed` của "Mẫu của phòng" (Phase 68,
    #8). Không giới hạn thời gian như `jobs_failed`: mẫu không tự ra khỏi trạng thái này, và người nộp được hứa là
    quản trị viên sẽ xem lại."""
    waiting = (JobStatus.QUEUED.value, JobStatus.RUNNING.value)
    count = session.scalar(
        select(func.count())
        .select_from(Submission)
        .join(Sample, Sample.id == Submission.sample_id)
        .outerjoin(Job, Job.id == Submission.job_id)
        .where(Sample.status == SampleStatus.RECEIVED.value, or_(Job.id.is_(None), Job.status.not_in(waiting)))
    )
    return [_alert("submissions_failed", "warning", count=count)] if count else []


def _unfinished_publications(session: Session) -> list[dict[str, Any]]:
    """Build có job publish lại hỏng hay bị huỷ mà sau đó chưa có job publish nào cho nó (Phase 66, A3).

    Ẩn, rút, sửa tên trả lời ngay khi job publish lại được xếp; job đó không xong thì bản đang phát còn giá trị cũ, kể
    cả mẫu không còn công khai. Không giới hạn thời gian như `jobs_failed`: việc này không tự hết.
    """
    later = aliased(Job)
    stopped = (
        select(Job.params["build_id"].astext)
        .where(
            Job.kind == PUBLISH_JOB,
            Job.status.in_((JobStatus.FAILED.value, JobStatus.CANCELLED.value)),
            ~select(later.id)
            .where(
                later.kind == PUBLISH_JOB,
                later.id > Job.id,
                later.params["build_id"] == Job.params["build_id"],
                later.status != JobStatus.FAILED.value,
                later.status != JobStatus.CANCELLED.value,
            )
            .exists(),
        )
        .distinct()
    )
    wanted = {
        int(value) for value in session.scalars(stopped) if value is not None and value.isascii() and value.isdigit()
    }
    # Build đã bị dọn thì không còn gì được phát. Build cũ chỉ đáng báo khi nó còn giữ một mẫu không công khai: sửa tên
    # hay đổi tên phòng không tới được nó thì không sao, vì không ai mở nó từ danh sách (review P66 pha 2).
    withheld = (
        select(BuildSample.build_id)
        .join(Sample, Sample.id == BuildSample.sample_id)
        .where(BuildSample.build_id == Build.id, ~is_public())
        .exists()
    )
    builds = sorted(
        session.scalars(
            select(Build.id).where(Build.id.in_(wanted), Build.path.is_not(None), Build.is_current | withheld)
        )
    )
    if not builds:
        return []
    return [_alert("publish_unfinished", "error", count=len(builds), builds=", ".join(map(str, builds)))]


def _slow_queue(session: Session) -> list[dict[str, Any]]:
    found = []
    for lane, kinds, limit in (
        ("fast", Job.kind.in_(FAST_LANE), SLOW_FAST_LANE),
        ("other", ~Job.kind.in_(FAST_LANE), SLOW_OTHER),
    ):
        oldest = session.execute(
            select(Job.id, _seconds_since(Job.created_at))
            .where(Job.status == JobStatus.QUEUED.value, kinds)
            .order_by(Job.created_at, Job.id)
            .limit(1)
        ).first()
        if oldest is not None and oldest[1] > limit.total_seconds():
            found.append(_alert("queue_slow", "warning", lane=lane, seconds=round(float(oldest[1])), jobId=oldest[0]))
    return found


def _ingests(session: Session, pathogens: Mapping[str, Pathogen]) -> list[dict[str, Any]]:
    found = []
    for name in sorted(pathogens):
        of_pathogen = (Job.kind == INGEST_JOB, Job.params["pathogen"].astext == name)
        last_finished = session.execute(
            select(Job.id, Job.status)
            .where(*of_pathogen, Job.status.in_((JobStatus.SUCCEEDED.value, JobStatus.FAILED.value)))
            .order_by(Job.finished_at.desc().nulls_last(), Job.id.desc())
            .limit(1)
        ).first()
        if last_finished is not None and last_finished.status == JobStatus.FAILED.value:
            found.append(_alert("ingest_failed", "warning", pathogen=name, jobId=last_finished.id))
        succeeded = session.execute(
            select(Job.finished_at, _seconds_since(Job.finished_at))
            .where(*of_pathogen, Job.status == JobStatus.SUCCEEDED.value, Job.finished_at.is_not(None))
            .order_by(Job.finished_at.desc())
            .limit(1)
        ).first()
        limit = dt.timedelta(days=pathogens[name].source.interval_days) + INGEST_SLACK
        if succeeded is None or succeeded[1] > limit.total_seconds():
            when = None if succeeded is None else succeeded[0].isoformat()
            found.append(_alert("ingest_stale", "warning", pathogen=name, lastSucceededAt=when))
    return found


def _newest_backup(root: Path, part: str, pattern: re.Pattern[str]) -> dt.date | None:
    folder = root / part
    if not folder.is_dir():
        return None
    names = (f"{part}/{entry.name}" for entry in folder.iterdir())
    days = [match.group(1) for match in map(pattern.match, names) if match]
    return dt.datetime.strptime(max(days), "%Y%m%d").date() if days else None


def _backups(backup_dir: str, today: dt.date) -> list[dict[str, Any]]:
    """Như `backup.sh status`: bản mới nhất của mỗi phần phải là của hôm nay hay hôm qua (UTC)."""
    found = []
    for part, pattern in BACKUP_PARTS.items():
        newest = _newest_backup(Path(backup_dir), part, pattern)
        if newest is None or newest < today - dt.timedelta(days=1):
            found.append(
                _alert("backup_stale", "error", part=part, newest=None if newest is None else newest.isoformat())
            )
    return found


def _held(session: Session) -> list[dict[str, Any]]:
    hold = schedule_hold(session, dt.datetime.now(dt.UTC))
    return [] if hold is None else [_alert("schedule_held", "info", until=hold.until.isoformat(), reason=hold.reason)]


def current(
    session: Session,
    *,
    expected: Iterable[str],
    ingest_hour: int | None,
    backup_dir: str | None,
    today: dt.date,
    pathogens: Mapping[str, Pathogen],
) -> list[dict[str, Any]]:
    """Mọi cảnh báo lúc này, lỗi trước, rồi cảnh báo, rồi thông tin.

    `ingest_hour` là `None` (lịch nạp tắt) thì không xét lần nạp; `backup_dir` là `None` thì không xét sao lưu.
    """
    found = (
        _workers(session, expected)
        + _unfinished_publications(session)
        + _failed_jobs(session)
        + _stuck_submissions(session)
        + _slow_queue(session)
    )
    if ingest_hour is not None:
        found += _ingests(session, pathogens)
    if backup_dir is not None:
        found += _backups(backup_dir, today)
    found += _held(session)
    return sorted(found, key=lambda alert: _LEVELS[alert["level"]])
