"""Worker: lấy job từ hàng đợi và chạy handler tương ứng. Chạy bằng `python -m app.scheduling.worker`.

Thêm `--lane fast` để worker chỉ nhận việc của làn nhanh (`queue.FAST_LANE`), hoặc `--only <loại job>...` để chỉ nhận
vài loại job. Bản triển khai chạy hai worker: một cái nhận mọi loại, một cái ở làn nhanh, để người nộp không phải chờ
một lần dựng cây đang chạy (Phase 56).
"""

import argparse
import datetime as dt
import logging
import os
import shutil
import signal
import socket
import threading
import time
from collections.abc import Callable, Iterator, Mapping
from contextlib import AbstractContextManager, contextmanager
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.accounts import service as accounts
from app.build.prune import prune_builds
from app.build.workflow import check_workflows
from app.jobs import presence, queue
from app.jobs.cleanup import purge_work_dirs
from app.jobs.hardening import forbid_inspection
from app.jobs.steps import Handler, JobContext, JobStopped
from app.scheduling.schedule import BUILD_JOB, enqueue_due_builds, enqueue_due_ingests

log = logging.getLogger(__name__)

SessionFactory = Callable[[], AbstractContextManager[Session]]
# Việc định kỳ nhận một session; worker commit sau khi nó chạy xong.
Chore = Callable[[Session], object]
# Giờ của database lúc worker xét job bỏ dở.
DatabaseClock = Callable[[Session], dt.datetime]

FAST_LANE_ROLE = "fast"
# Giờ của database trôi nhanh hơn đồng hồ đơn điệu của tiến trình quá chừng này giữa hai lần xét: đồng hồ đã nhảy.
CLOCK_JUMP = dt.timedelta(seconds=30)


def database_now(session: Session) -> dt.datetime:
    return session.scalar(select(func.now()))


class SleepGuard:
    """Giữ worker không đánh hỏng job còn sống ngay sau khi máy thức dậy (Phase 56, B9).

    Khi máy (hay máy ảo của Docker) ngủ, mọi tiến trình đứng yên và `time.monotonic()` không chạy, còn giờ của database
    nhảy tới trước khi máy thức. Lúc đó nhịp cuối của mọi job đều cũ, kể cả job mà luồng báo nhịp sắp báo lại. Thấy giờ
    database trôi nhanh hơn đồng hồ đơn điệu quá `CLOCK_JUMP`, worker chờ thêm `grace` rồi mới xét job bỏ dở.
    """

    def __init__(
        self, grace: dt.timedelta, *, jump: dt.timedelta = CLOCK_JUMP, monotonic: Callable[[], float] = time.monotonic
    ) -> None:
        self.grace = grace
        self.jump = jump
        self._monotonic = monotonic
        self._last: tuple[dt.datetime, float] | None = None
        self._quiet_until: dt.datetime | None = None

    def may_fail_stale(self, now: dt.datetime) -> bool:
        """Lần xét lúc `now` (giờ database) có được đánh hỏng job bỏ dở không."""
        ticks = self._monotonic()
        if self._last is not None:
            database_seconds = (now - self._last[0]).total_seconds()
            if database_seconds - (ticks - self._last[1]) > self.jump.total_seconds():
                self._quiet_until = now + self.grace
                log.warning(
                    "The clock jumped (the machine slept?); not failing silent jobs until %s", self._quiet_until
                )
        self._last = (now, ticks)
        return self._quiet_until is None or now >= self._quiet_until


class Worker:
    def __init__(
        self,
        session_factory: SessionFactory,
        handlers: Mapping[str, Handler],
        *,
        name: str,
        work_root: Path,
        heartbeat_seconds: float | None = 15,
        stale_after: dt.timedelta = dt.timedelta(seconds=90),
        work_retention: dt.timedelta | None = None,
        cleanup_seconds: float = 3600,
        kinds: frozenset[str] | None = None,
        schedule: Chore | None = None,
        schedule_seconds: float = 60,
        housekeeping: Chore | None = None,
        role: str | None = None,
        presence_seconds: float = 30,
        database_clock: DatabaseClock = database_now,
        monotonic: Callable[[], float] = time.monotonic,
    ) -> None:
        self.session_factory = session_factory
        self.handlers = handlers
        self.name = name
        self.work_root = work_root
        self.heartbeat_seconds = heartbeat_seconds
        self.stale_after = stale_after
        self.work_retention = work_retention  # `None`: không bao giờ xoá thư mục làm việc
        self.cleanup_seconds = cleanup_seconds
        self.kinds = kinds  # `None`: nhận mọi loại job
        self.schedule = schedule  # xét lịch build; chạy giữa các job, kể cả khi hàng đợi không lúc nào trống
        self.schedule_seconds = schedule_seconds
        self.housekeeping = housekeeping  # dọn dữ liệu quá hạn; chạy lúc rảnh, cùng nhịp với dọn thư mục làm việc
        self.role = role  # vai ghi vào `worker_presence`; `None`: không báo (test)
        self.presence_seconds = presence_seconds
        self.database_clock = database_clock
        self.sleep_guard = SleepGuard(stale_after, monotonic=monotonic)
        self._next_cleanup = 0.0
        self._next_schedule = 0.0
        self._next_presence = 0.0

    def run_one(self) -> bool:
        """Lấy và chạy một job; trả `False` khi hàng đợi trống."""
        with self.session_factory() as session:
            # Job mà worker trước bỏ dở (container bị dừng giữa chừng) không bao giờ tự kết thúc. Ngay sau khi máy thức
            # dậy thì chờ: nhịp của job còn sống chưa kịp báo lại.
            if self.sleep_guard.may_fail_stale(self.database_clock(session)):
                queue.fail_stale(session, self.stale_after)
            job = queue.claim(session, self.name, self.kinds)
            if job is None:
                return False

            log.info("Job %s (%s) started", job.id, job.kind)
            work_dir = self.work_root / f"job-{job.id}"
            # Chạy lại một job là tạo job mới, nên thư mục cùng tên đã có thì là của một job khác: database được khôi
            # phục từ bản sao lưu đếm lại mã job, còn volume `/work` vẫn giữ thư mục cũ.
            if work_dir.is_dir() and not work_dir.is_symlink():
                log.warning("Job %s: emptying the work directory left by an earlier job with the same id", job.id)
                shutil.rmtree(work_dir)
            work_dir.mkdir(parents=True, exist_ok=True)
            context = JobContext(session=session, job=job, work_dir=work_dir)
            with self._heartbeat(job.id, context.stop):
                try:
                    handler = self.handlers.get(job.kind)
                    if handler is None:
                        raise LookupError(f"No handler for job kind {job.kind!r}")
                    result = handler(context)
                    # Ghi kết quả nằm trong `try`: kết quả không lưu được (không phải JSON) cũng là job thất bại.
                    if queue.finish(session, job, result):
                        log.info("Job %s succeeded", job.id)
                    else:
                        log.warning("Job %s finished after it had been closed; result discarded", job.id)
                except JobStopped:
                    # Kết cục của job đã được ghi bởi người huỷ nó; ở đây chỉ còn việc bỏ phần đang làm dở.
                    log.warning("Job %s stopped: it was cancelled or given up on while it ran", job.id)
                    session.rollback()
                except Exception as error:
                    # Lỗi của một job không được làm worker dừng: ghi lại rồi lấy job kế tiếp.
                    log.exception("Job %s failed", job.id)
                    session.rollback()
                    queue.fail(session, job, f"{type(error).__name__}: {error}")
            return True

    def run_forever(self, *, poll_seconds: float = 1.0, stop: threading.Event | None = None) -> None:
        stop = stop or threading.Event()
        while not stop.is_set():
            self._report_presence_when_due()
            self._schedule_when_due()
            try:
                worked = self.run_one()
            except Exception:
                # Lỗi ngoài handler (mất kết nối database chẳng hạn) không được làm worker thoát.
                log.exception("Worker loop error; trying again")
                worked = False
            if not worked:
                self._cleanup_when_due()
                stop.wait(poll_seconds)

    def _report_presence_when_due(self) -> None:
        """Mỗi `presence_seconds` một lần, ghi rằng worker còn sống. Lỗi ở đây không được làm worker ngừng."""
        if self.role is None or time.monotonic() < self._next_presence:
            return
        self._next_presence = time.monotonic() + self.presence_seconds
        self._report_presence()

    def _report_presence(self) -> None:
        if self.role is None:
            return
        try:
            with self.session_factory() as session:
                presence.report(session, self.role, self.name)
                session.commit()
        except Exception:
            log.exception("Reporting that the worker is alive failed")

    def _schedule_when_due(self) -> None:
        """Mỗi `schedule_seconds` một lần, xét lịch build. Lỗi ở đây không được làm worker ngừng nhận job."""
        if self.schedule is None or time.monotonic() < self._next_schedule:
            return
        self._next_schedule = time.monotonic() + self.schedule_seconds
        try:
            with self.session_factory() as session:
                self.schedule(session)
                session.commit()
        except Exception:
            log.exception("Checking the build schedule failed")

    def _cleanup_when_due(self) -> None:
        """Lúc rảnh, mỗi `cleanup_seconds` một lần: xoá thư mục làm việc của job đã kết thúc quá lâu, rồi dọn dẹp."""
        if time.monotonic() < self._next_cleanup:
            return
        self._next_cleanup = time.monotonic() + self.cleanup_seconds
        if self.work_retention is not None:
            try:
                with self.session_factory() as session:
                    removed = purge_work_dirs(session, self.work_root, self.work_retention)
                if removed:
                    log.info("Removed %s old work directories", removed)
            except Exception:
                log.exception("Cleaning up work directories failed")
        if self.housekeeping is not None:
            try:
                with self.session_factory() as session:
                    self.housekeeping(session)
                    session.commit()
            except Exception:
                log.exception("Housekeeping failed")

    @contextmanager
    def _heartbeat(self, job_id: int, stop: threading.Event) -> Iterator[None]:
        """Luồng phụ báo nhịp bằng kết nối riêng, vì luồng chính đang bận chạy công cụ.

        Lần báo nhịp thấy job không còn đang chạy thì bật `stop`: công cụ đang chạy bị dừng, không bước nào bắt đầu.
        """
        if self.heartbeat_seconds is None:
            yield
            return

        done = threading.Event()

        def beat() -> None:
            while not done.wait(self.heartbeat_seconds):
                try:
                    with self.session_factory() as session:
                        still_running = queue.heartbeat(session, job_id)
                    if not still_running:
                        stop.set()
                        return
                except Exception:
                    log.exception("Heartbeat for job %s failed", job_id)
                # Vòng lặp không quay lại trong lúc job chạy: nhịp báo của job cũng là dấu hiệu của worker.
                self._report_presence()

        thread = threading.Thread(target=beat, name=f"heartbeat-{job_id}", daemon=True)
        thread.start()
        try:
            yield
        finally:
            done.set()
            thread.join()


def selected_kinds(only: list[str] | None, handlers: Mapping[str, object]) -> frozenset[str] | None:
    """Các loại job mà `--only` chọn; `None` khi không giới hạn. Loại không có handler là lỗi gõ nhầm."""
    if only is None:
        return None
    unknown = sorted(set(only) - set(handlers))
    if unknown:
        raise ValueError(f"No handler for job kind: {', '.join(unknown)}")
    return frozenset(only)


def builds_trees(kinds: frozenset[str] | None) -> bool:
    """Worker có nhận job dựng cây không. Chỉ worker như vậy mới xét lịch build và làm việc dọn dẹp chung."""
    return kinds is None or BUILD_JOB in kinds


def check_schedules(session: Session, ingest_hour: int | None, *, builds: bool = True) -> None:
    """Một lượt xét lịch của worker chung: dựng lại cây tới hạn (khi `builds`), và nạp GenBank hằng ngày.

    Hai lịch độc lập: lịch build hỏng (ví dụ một dataset lỗi) thì phần dở của nó bị huỷ, còn lịch nạp vẫn được xét.
    """
    now = dt.datetime.now(dt.UTC)
    if builds:
        try:
            with session.begin_nested():
                enqueue_due_builds(session, now)
        except Exception:
            log.exception("Checking the build schedule failed")
    enqueue_due_ingests(session, now, ingest_hour)


def scheduler(general: bool, *, ingest_hour: int | None, builds: bool) -> Chore | None:
    """Lượt xét lịch mỗi phút của một worker: chỉ worker chung xét lịch; `builds` là `VS_BUILD_SCHEDULE`."""
    if not general:
        return None
    return lambda session: check_schedules(session, ingest_hour, builds=builds)


def _housekeeping(*, audit_retention: dt.timedelta, publication_retention: dt.timedelta, keep_builds: int) -> Chore:
    def purge(session: Session) -> None:
        now = dt.datetime.now(dt.UTC)
        removed = accounts.purge_stale(session, now=now, audit_retention=audit_retention)
        if any(removed.values()):
            log.info("Removed %(sessions)s expired sessions and %(audit_rows)s old audit rows", removed)
        forgotten = presence.purge_silent(session)
        if forgotten:
            log.info("Forgot %s worker roles that have been silent for a week", forgotten)
        # Phiên và nhật ký được lưu trước, để việc dọn file bên dưới có hỏng cũng không kéo chúng theo.
        session.commit()
        pruned = prune_builds(session, now=now, retention=publication_retention, keep=keep_builds)
        if any(pruned.values()):
            log.info("Removed %(publications)s replaced publications and %(builds)s old builds", pruned)

    return purge


def main(argv: list[str] | None = None) -> None:
    # Import ở đây để module này dùng được trong test mà không cần kết nối database chính.
    from app.config import settings
    from app.db import SessionLocal
    from app.scheduling.handlers import HANDLERS

    parser = argparse.ArgumentParser(prog="python -m app.scheduling.worker", description="Worker chạy job nền")
    chosen = parser.add_mutually_exclusive_group()
    chosen.add_argument("--only", nargs="+", metavar="KIND", help="chỉ nhận các loại job này")
    chosen.add_argument("--lane", choices=[FAST_LANE_ROLE], help="chỉ nhận việc của làn nhanh")
    arguments = parser.parse_args(argv)
    try:
        kinds = queue.FAST_LANE if arguments.lane else selected_kinds(arguments.only, HANDLERS)
    except ValueError as error:
        parser.error(str(error))

    # Trước khi nhận job nào: công cụ mà job chạy cùng UID không được đọc môi trường của worker (Đ4, Phase 64).
    forbid_inspection()
    # Mầm bệnh khai một kiểu workflow không có adapter thì dừng ở đây, không phải giữa một job dựng cây (Phase 78).
    check_workflows()
    general = builds_trees(kinds)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    stop = threading.Event()
    for signal_number in (signal.SIGTERM, signal.SIGINT):
        signal.signal(signal_number, lambda *_: stop.set())

    worker = Worker(
        SessionLocal,
        HANDLERS,
        name=f"{socket.gethostname()}:{os.getpid()}",
        work_root=Path(settings.work_dir),
        work_retention=dt.timedelta(days=settings.work_retention_days),
        kinds=kinds,
        role=FAST_LANE_ROLE if arguments.lane else presence.role_of(kinds),
        presence_seconds=30,
        schedule=scheduler(general, ingest_hour=settings.ingest_hour_utc, builds=settings.build_schedule),
        housekeeping=_housekeeping(
            audit_retention=dt.timedelta(days=settings.audit_retention_days),
            publication_retention=dt.timedelta(days=settings.publication_retention_days),
            keep_builds=settings.keep_builds,
        )
        if general
        else None,
    )
    log.info("Worker %s waiting for jobs: %s", worker.name, ", ".join(sorted(kinds or HANDLERS)))
    worker.run_forever(stop=stop)
    log.info("Worker %s stopped", worker.name)


if __name__ == "__main__":
    main()
