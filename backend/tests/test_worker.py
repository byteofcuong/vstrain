import datetime as dt
import threading
import time
from contextlib import contextmanager

import pytest
from sqlalchemy import func, select, text, update

from app.jobs import queue
from app.jobs.steps import JobContext
from app.models import Job, JobStep
from app.scheduling.worker import Worker
from tests.test_run_tool import SPAWN_CHILD, is_running


def make_worker(session, tmp_path, handlers, **options) -> Worker:
    @contextmanager
    def same_session():
        yield session

    # Không bật luồng báo nhịp: nó sẽ dùng chung session của test từ một luồng khác.
    options.setdefault("heartbeat_seconds", None)
    return Worker(same_session, handlers, name="test-worker", work_root=tmp_path, **options)


def test_the_worker_runs_the_handler_of_the_job_kind_and_stores_its_result(session, tmp_path):
    seen = {}

    def count(context: JobContext) -> dict:
        seen["params"] = context.params
        with context.step("count"):
            pass
        return {"counted": 3}

    job = queue.enqueue(session, "count", {"dataset": "denv1"})
    worker = make_worker(session, tmp_path, {"count": count})

    assert worker.run_one() is True

    session.expire_all()
    assert seen["params"] == {"dataset": "denv1"}
    assert (job.status, job.result, job.worker) == ("succeeded", {"counted": 3}, "test-worker")
    assert session.scalars(select(JobStep.name).filter_by(job_id=job.id)).all() == ["count"]


def test_a_handler_error_fails_that_job_and_the_worker_keeps_going(session, tmp_path):
    def explode(_context: JobContext) -> dict:
        raise RuntimeError("reference file is missing")

    broken = queue.enqueue(session, "explode")
    fine = queue.enqueue(session, "ok")
    worker = make_worker(session, tmp_path, {"explode": explode, "ok": lambda _context: {"ok": True}})

    assert [worker.run_one(), worker.run_one(), worker.run_one()] == [True, True, False]

    session.expire_all()
    assert (broken.status, fine.status) == ("failed", "succeeded")
    assert broken.error == "RuntimeError: reference file is missing"
    assert broken.finished_at is not None


def test_an_unknown_job_kind_fails_the_job(session, tmp_path):
    job = queue.enqueue(session, "mine_bitcoin")

    make_worker(session, tmp_path, {}).run_one()

    session.expire_all()
    assert job.status == "failed"
    assert "mine_bitcoin" in job.error


def test_each_job_gets_its_own_work_directory(session, tmp_path):
    directories = []
    for _ in range(2):
        queue.enqueue(session, "where")
    worker = make_worker(session, tmp_path, {"where": lambda context: directories.append(context.work_dir)})

    worker.run_one()
    worker.run_one()

    assert len(set(directories)) == 2
    assert all(directory.is_dir() and directory.parent == tmp_path for directory in directories)


def test_a_work_directory_left_by_an_earlier_job_with_the_same_id_is_emptied_first(session, tmp_path):
    # Database khôi phục từ bản sao lưu (hay snapshot của stack e2e) đếm lại mã job, còn volume `/work` thì vẫn giữ
    # thư mục của lần trước: job mới không được thấy, hay vấp vào, file của job cũ.
    job = queue.enqueue(session, "where")
    left = tmp_path / f"job-{job.id}" / "workflow"
    left.mkdir(parents=True)
    (left / "stale.txt").write_text("old run")
    outside = tmp_path / "keep.txt"
    outside.write_text("not a job folder")
    seen = []
    worker = make_worker(session, tmp_path, {"where": lambda context: seen.append(sorted(context.work_dir.iterdir()))})

    worker.run_one()

    session.expire_all()
    assert job.status == "succeeded"
    assert seen == [[]]
    assert outside.read_text() == "not a job folder"


def test_a_job_abandoned_by_a_dead_worker_is_failed_when_the_next_worker_looks_for_work(session, tmp_path):
    abandoned = queue.enqueue(session, "noop")
    queue.claim(session, "dead-worker")
    session.execute(text("UPDATE job SET heartbeat_at = now() - interval '10 minutes'"))

    make_worker(session, tmp_path, {}, stale_after=dt.timedelta(seconds=90)).run_one()

    session.expire_all()
    assert abandoned.status == "failed"


def test_a_long_job_keeps_reporting_that_it_is_alive(committed, tmp_path):
    beats = []

    def slow(context: JobContext) -> None:
        for _ in range(3):
            time.sleep(0.3)
            with committed() as observer:
                beats.append(observer.scalar(select(Job.heartbeat_at).filter_by(id=context.job.id)))

    with committed.begin() as session:
        queue.enqueue(session, "slow")
    worker = Worker(committed, {"slow": slow}, name="w", work_root=tmp_path, heartbeat_seconds=0.1)

    worker.run_one()

    assert beats[0] < beats[-1]


def test_run_forever_stops_when_asked(session, tmp_path):
    import threading

    stop = threading.Event()
    handled = []

    def handler(_context: JobContext) -> None:
        handled.append(1)
        stop.set()

    queue.enqueue(session, "once")
    worker = make_worker(session, tmp_path, {"once": handler})

    worker.run_forever(poll_seconds=0.01, stop=stop)

    assert handled == [1]


@pytest.mark.tools
def test_tool_versions_handler_reports_the_tools_of_the_worker_image(session, tmp_path):
    from app.scheduling.handlers import HANDLERS

    job = queue.enqueue(session, "tool_versions")

    make_worker(session, tmp_path, HANDLERS).run_one()

    session.expire_all()
    assert job.status == "succeeded", job.error
    assert job.result["augur"].startswith("augur 34.")
    assert job.result["nextclade"].startswith("nextclade 3.")
    assert "IQ-TREE" in job.result["iqtree"]


def test_a_result_that_cannot_be_stored_fails_the_job_and_the_worker_keeps_going(session, tmp_path):
    broken = queue.enqueue(session, "bad_result")
    fine = queue.enqueue(session, "ok")
    handlers = {"bad_result": lambda _context: {"value": object()}, "ok": lambda _context: {"ok": True}}
    worker = make_worker(session, tmp_path, handlers)

    assert [worker.run_one(), worker.run_one()] == [True, True]

    session.expire_all()
    assert (broken.status, fine.status) == ("failed", "succeeded")
    assert broken.error


def test_run_forever_survives_an_error_outside_any_handler(session, tmp_path):
    import threading

    from sqlalchemy.exc import OperationalError

    stop = threading.Event()
    calls = {"count": 0}

    @contextmanager
    def flaky_sessions():
        calls["count"] += 1
        if calls["count"] == 1:
            raise OperationalError("SELECT 1", {}, ConnectionRefusedError("database restarting"))
        yield session

    job = queue.enqueue(session, "once")
    worker = Worker(
        flaky_sessions, {"once": lambda _context: stop.set()}, name="w", work_root=tmp_path, heartbeat_seconds=None
    )

    worker.run_forever(poll_seconds=0.01, stop=stop)

    session.expire_all()
    assert calls["count"] >= 2
    assert job.status == "succeeded"


def test_a_job_with_an_unknown_parameter_is_rejected(session, tmp_path):
    from app.scheduling.handlers import HANDLERS

    jobs = [
        queue.enqueue(session, "build_dataset", {"dataset": "dengue-denv1", "tree_builder_args": "; touch pwned"}),
        queue.enqueue(session, "place_pending", {"dataset": "dengue-denv1", "nextclade_args": "--x"}),
        queue.enqueue(session, "publish_build", {"build_id": 1, "root": "/etc"}),
        queue.enqueue(session, "tool_versions", {"tool": "sh"}),
    ]
    worker = make_worker(session, tmp_path, HANDLERS)

    for _ in jobs:
        worker.run_one()

    session.expire_all()
    assert [job.status for job in jobs] == ["failed"] * 4
    assert "tree_builder_args" in jobs[0].error and "Unknown job parameter" in jobs[0].error
    assert not list(tmp_path.rglob("pwned"))


def test_a_worker_limited_to_some_kinds_does_not_touch_the_others(session, tmp_path):
    ran = []
    handlers = {"quick": lambda _context: ran.append("quick"), "slow": lambda _context: ran.append("slow")}
    slow = queue.enqueue(session, "slow", priority=5)
    queue.enqueue(session, "quick")
    worker = make_worker(session, tmp_path, handlers, kinds=frozenset({"quick"}))

    assert [worker.run_one(), worker.run_one()] == [True, False]

    session.refresh(slow)
    assert (ran, slow.status) == (["quick"], "queued")


def test_the_kinds_a_worker_is_limited_to_must_be_ones_it_can_run():
    from app.scheduling.worker import selected_kinds

    handlers = {"quick": None, "slow": None}

    assert selected_kinds(None, handlers) is None
    assert selected_kinds(["quick"], handlers) == frozenset({"quick"})
    with pytest.raises(ValueError, match="no-such-kind"):
        selected_kinds(["quick", "no-such-kind"], handlers)


# --- Việc định kỳ: xét lịch build và dọn dẹp ---


def give_up_after(seconds: float, stop) -> None:
    """Giới hạn thời gian cho một vòng lặp của worker: điều test chờ không xảy ra thì test hỏng, không treo."""
    import threading

    timer = threading.Timer(seconds, stop.set)
    timer.daemon = True
    timer.start()


def test_the_worker_checks_the_schedule_between_jobs_and_runs_what_it_queued(session, tmp_path):
    import threading

    stop = threading.Event()
    ran = []

    def schedule(session) -> None:
        # Lịch chỉ xếp một lần, như khi tới hạn; job nó xếp phải được commit thì worker mới lấy được.
        if not ran and not session.scalars(select(Job)).all():
            queue.enqueue(session, "build")

    def build(_context: JobContext) -> None:
        ran.append("build")
        stop.set()

    worker = make_worker(session, tmp_path, {"build": build}, schedule=schedule, schedule_seconds=0)

    give_up_after(5, stop)
    worker.run_forever(poll_seconds=0.01, stop=stop)

    assert ran == ["build"]


def test_the_schedule_is_checked_no_more_often_than_asked(session, tmp_path):
    import threading

    stop = threading.Event()
    checks = []
    worker = make_worker(session, tmp_path, {}, schedule=lambda _session: checks.append(1), schedule_seconds=3600)

    threading.Timer(0.2, stop.set).start()
    worker.run_forever(poll_seconds=0.01, stop=stop)

    assert checks == [1]


def test_a_schedule_check_that_breaks_does_not_stop_the_worker(session, tmp_path):
    import threading

    stop = threading.Event()

    def broken(_session) -> None:
        raise RuntimeError("selection failed")

    job = queue.enqueue(session, "once")
    worker = make_worker(session, tmp_path, {"once": lambda _context: stop.set()}, schedule=broken, schedule_seconds=0)

    give_up_after(5, stop)
    worker.run_forever(poll_seconds=0.01, stop=stop)

    session.expire_all()
    assert job.status == "succeeded"


def test_an_idle_worker_does_its_housekeeping_and_keeps_what_it_changed(session, tmp_path):
    import threading

    stop = threading.Event()
    done = []

    def housekeeping(session) -> None:
        done.append(1)
        queue.enqueue(session, "marker")
        stop.set()

    worker = make_worker(session, tmp_path, {}, housekeeping=housekeeping, kinds=frozenset({"nothing"}))

    give_up_after(5, stop)
    worker.run_forever(poll_seconds=0.01, stop=stop)
    session.rollback()  # thứ việc dọn dẹp đã ghi phải được commit, không mất khi session bị huỷ

    assert done == [1]
    assert [job.kind for job in session.scalars(select(Job))] == ["marker"]


def test_only_a_worker_that_builds_trees_checks_the_build_schedule():
    from app.scheduling.worker import builds_trees

    assert builds_trees(None)
    assert builds_trees(frozenset({"build_dataset", "place_pending"}))
    assert not builds_trees(frozenset({"ingest_sample"}))


@pytest.mark.parametrize("builds", [True, False])
def test_the_schedule_of_a_worker_follows_the_build_schedule_setting(monkeypatch, builds):
    # Phase 51: stack e2e đặt `VS_BUILD_SCHEDULE=off`; lượt xét lịch của worker chung phải nhận đúng cờ đó.
    from app.scheduling import worker as worker_module

    calls = []
    monkeypatch.setattr(worker_module, "check_schedules", lambda session, hour, *, builds: calls.append((hour, builds)))

    schedule = worker_module.scheduler(True, ingest_hour=7, builds=builds)
    assert schedule is not None
    schedule(object())

    assert calls == [(7, builds)]
    assert worker_module.scheduler(False, ingest_hour=7, builds=builds) is None


# --- Job bị huỷ trong lúc chạy ---


@pytest.mark.parametrize("closed_as", ["cancelled", "failed"])
def test_a_job_closed_while_its_tool_runs_is_stopped_and_the_worker_takes_the_next_job(committed, tmp_path, closed_as):
    # `cancelled`: admin huỷ job. `failed`: một worker khác coi job là bỏ dở vì nhịp báo tới muộn. Cả hai lần,
    # kết cục đã được ghi và việc đang chạy không còn ai cần.
    def slow(context: JobContext) -> dict:
        context.allowed_tools = frozenset({"python3"})
        context.run_tool("tree", ["python3", "-c", SPAWN_CHILD], timeout=30)
        return {"finished": True}

    with committed.begin() as session:
        job_id = queue.enqueue(session, "slow").id
        next_id = queue.enqueue(session, "quick").id
    pid_file = tmp_path / f"job-{job_id}" / "child.pid"

    def close_once_the_tool_runs() -> None:
        deadline = time.monotonic() + 10
        while not pid_file.exists() and time.monotonic() < deadline:
            time.sleep(0.02)
        time.sleep(0.1)
        with committed.begin() as other:
            other.execute(update(Job).where(Job.id == job_id).values(status=closed_as, finished_at=func.now()))

    closer = threading.Thread(target=close_once_the_tool_runs)
    worker = Worker(
        committed,
        {"slow": slow, "quick": lambda _context: {"ok": True}},
        name="w",
        work_root=tmp_path,
        heartbeat_seconds=0.1,
    )
    closer.start()
    started = time.monotonic()

    assert worker.run_one() is True

    closer.join()
    assert time.monotonic() - started < 10
    time.sleep(0.2)
    assert not is_running(int(pid_file.read_text()))
    with committed() as check:
        job = check.get(Job, job_id)
        assert (job.status, job.result) == (closed_as, None)
        assert check.scalars(select(JobStep.status).filter_by(job_id=job_id)).all() == ["cancelled"]
    assert worker.run_one() is True
    with committed() as check:
        assert check.get(Job, next_id).status == "succeeded"


def test_a_job_cancelled_between_two_steps_does_not_start_the_second(session, tmp_path):
    # Không có luồng báo nhịp ở đây: việc dừng phải đến từ chính lần hỏi lại trước mỗi bước.
    ran = []

    def two_steps(context: JobContext) -> dict:
        with context.step("select"):
            ran.append("select")
        context.session.execute(update(Job).where(Job.id == context.job.id).values(status="cancelled"))
        context.session.commit()
        with context.step("publish"):
            ran.append("publish")
        return {"published": True}

    job = queue.enqueue(session, "two_steps")
    after = queue.enqueue(session, "ok")
    worker = make_worker(session, tmp_path, {"two_steps": two_steps, "ok": lambda _context: {"ok": True}})

    assert [worker.run_one(), worker.run_one()] == [True, True]

    session.expire_all()
    assert ran == ["select"]
    assert (job.status, job.result, job.error) == ("cancelled", None, None)
    assert after.status == "succeeded"


def test_what_a_handler_returns_after_its_job_was_cancelled_is_dropped(session, tmp_path):
    def cancelled_at_the_end(context: JobContext) -> dict:
        context.session.execute(update(Job).where(Job.id == context.job.id).values(status="cancelled"))
        context.session.commit()
        return {"finished": True}

    job = queue.enqueue(session, "late")

    assert make_worker(session, tmp_path, {"late": cancelled_at_the_end}).run_one() is True

    session.expire_all()
    assert (job.status, job.result) == ("cancelled", None)


# --- Dấu hiệu còn sống (Phase 22) ---


def test_an_idle_worker_reports_that_it_is_alive_at_start_and_then_no_more_often_than_asked(
    session, tmp_path, monkeypatch
):
    import threading

    from app.scheduling import worker as worker_module

    reports = []
    monkeypatch.setattr(worker_module.presence, "report", lambda _s, role, name: reports.append((role, name)))
    stop = threading.Event()
    worker = make_worker(session, tmp_path, {}, role="ingest_sample", presence_seconds=3600)

    threading.Timer(0.2, stop.set).start()
    worker.run_forever(poll_seconds=0.01, stop=stop)

    assert reports == [("ingest_sample", "test-worker")]


def test_an_idle_worker_keeps_reporting_while_it_waits(session, tmp_path, monkeypatch):
    import threading

    from app.scheduling import worker as worker_module

    reports = []
    monkeypatch.setattr(worker_module.presence, "report", lambda _s, role, _name: reports.append(role))
    stop = threading.Event()
    worker = make_worker(session, tmp_path, {}, role="all", presence_seconds=0.05)

    threading.Timer(0.3, stop.set).start()
    worker.run_forever(poll_seconds=0.01, stop=stop)

    assert len(reports) >= 3


def test_a_worker_without_a_role_does_not_report(session, tmp_path, monkeypatch):
    import threading

    from app.scheduling import worker as worker_module

    reports = []
    monkeypatch.setattr(worker_module.presence, "report", lambda *args: reports.append(args))
    stop = threading.Event()
    worker = make_worker(session, tmp_path, {})

    threading.Timer(0.1, stop.set).start()
    worker.run_forever(poll_seconds=0.01, stop=stop)

    assert reports == []


def test_a_worker_busy_with_a_long_job_is_still_seen_alive(committed, tmp_path):
    from app.models import WorkerPresence

    seen = []

    def slow(_context: JobContext) -> None:
        for _ in range(3):
            time.sleep(0.3)
            with committed() as observer:
                seen.append(observer.scalar(select(WorkerPresence.seen_at).filter_by(role="all")))

    with committed.begin() as session:
        queue.enqueue(session, "slow")
    # Nhịp của vòng lặp rất thưa: chỉ nhịp báo của job mới có thể làm mới dấu hiệu trong lúc job chạy.
    worker = Worker(
        committed,
        {"slow": slow},
        name="w",
        work_root=tmp_path,
        heartbeat_seconds=0.1,
        role="all",
        presence_seconds=3600,
    )
    try:
        worker.run_one()
    finally:
        with committed.begin() as session:
            session.execute(text("DELETE FROM worker_presence"))

    assert seen[0] is not None
    assert seen[0] < seen[-1]


def test_a_worker_without_a_role_does_not_report_while_a_job_runs_either(committed, tmp_path):
    from app.models import WorkerPresence

    with committed.begin() as session:
        queue.enqueue(session, "slow")
    worker = Worker(
        committed, {"slow": lambda _context: time.sleep(0.4)}, name="w", work_root=tmp_path, heartbeat_seconds=0.1
    )

    worker.run_one()

    with committed() as observer:
        assert observer.scalars(select(WorkerPresence)).all() == []


def test_a_failure_to_report_does_not_stop_the_worker(session, tmp_path, monkeypatch):
    import threading

    from app.scheduling import worker as worker_module

    def broken(*_args) -> None:
        raise RuntimeError("database went away")

    monkeypatch.setattr(worker_module.presence, "report", broken)
    stop = threading.Event()
    job = queue.enqueue(session, "once")
    worker = make_worker(session, tmp_path, {"once": lambda _context: stop.set()}, role="all", presence_seconds=0)

    give_up_after(5, stop)
    worker.run_forever(poll_seconds=0.01, stop=stop)

    session.expire_all()
    assert job.status == "succeeded"


@pytest.mark.parametrize(
    ("argv", "role", "kinds"),
    [
        ([], "all", None),
        (["--only", "ingest_sample"], "ingest_sample", {"ingest_sample"}),
        (["--lane", "fast"], "fast", {"ingest_sample", "publish_build", "place_pending"}),
    ],
)
def test_main_gives_each_worker_the_role_of_the_kinds_it_takes(monkeypatch, argv, role, kinds):
    from app.scheduling import worker as worker_module

    seen = {}

    class FakeWorker:
        def __init__(self, *_args, **options):
            seen.update(role=options["role"], presence_seconds=options["presence_seconds"], kinds=options["kinds"])

        name = "fake"

        def run_forever(self, **_options):
            return None

    monkeypatch.setattr(worker_module, "Worker", FakeWorker)
    monkeypatch.setattr(worker_module.signal, "signal", lambda *_args: None)

    worker_module.main(argv)

    assert seen == {"role": role, "presence_seconds": 30, "kinds": None if kinds is None else frozenset(kinds)}


# --- Làn nhanh và đồng hồ nhảy (Phase 56) ---


def test_the_fast_lane_takes_the_work_someone_is_waiting_for():
    assert queue.FAST_LANE == frozenset({"ingest_sample", "publish_build", "place_pending"})


def test_a_worker_is_given_a_lane_or_kinds_but_not_both(monkeypatch, capsys):
    from app.scheduling import worker as worker_module

    monkeypatch.setattr(worker_module.signal, "signal", lambda *_args: None)
    with pytest.raises(SystemExit):
        worker_module.main(["--lane", "fast", "--only", "ingest_sample"])
    with pytest.raises(SystemExit):
        worker_module.main(["--lane", "slow"])


def test_the_workers_expected_by_default_are_the_general_one_and_the_fast_lane(monkeypatch):
    from app.config import Settings

    monkeypatch.delenv("VS_EXPECTED_WORKERS", raising=False)
    assert Settings().expected_workers == "all;fast"


T0 = dt.datetime(2026, 11, 4, 10, 0, tzinfo=dt.UTC)


def guard_after(steps: list[tuple[float, float]]) -> list[bool]:
    """Câu trả lời của `SleepGuard` cho từng lần xét: (giây của database, giây đơn điệu) tính từ lần đầu."""
    from app.scheduling.worker import SleepGuard

    ticks = iter(monotonic for _, monotonic in steps)
    guard = SleepGuard(grace=dt.timedelta(seconds=90), monotonic=lambda: next(ticks))
    return [guard.may_fail_stale(T0 + dt.timedelta(seconds=database)) for database, _ in steps]


def test_without_a_jump_of_the_clock_abandoned_jobs_may_be_failed_at_every_look():
    assert guard_after([(0, 0), (1, 1), (60, 60), (61.5, 61)]) == [True, True, True, True]


def test_after_the_clock_jumps_no_job_is_failed_until_the_grace_has_passed():
    # Máy ngủ ba giờ: giờ của database nhảy, đồng hồ đơn điệu thì không chạy trong lúc đó.
    steps = [(0, 0), (3 * 3600, 1), (3 * 3600 + 60, 61), (3 * 3600 + 89, 90), (3 * 3600 + 90, 91)]
    assert guard_after(steps) == [True, False, False, False, True]


def test_a_small_drift_of_the_clock_is_not_a_jump():
    assert guard_after([(0, 0), (31, 1.5)]) == [True, True]
    assert guard_after([(0, 0), (32, 1)]) == [True, False]


def test_a_job_still_alive_after_the_machine_slept_is_not_failed_but_an_abandoned_one_is_after_the_grace(
    session, tmp_path
):
    job = queue.enqueue(session, "noop")
    queue.claim(session, "sleeping-worker")
    database = iter([T0, T0 + dt.timedelta(hours=3), T0 + dt.timedelta(hours=3, seconds=60)])
    ticks = iter([0.0, 1.0, 61.0])
    worker = make_worker(
        session,
        tmp_path,
        {},
        stale_after=dt.timedelta(seconds=90),
        database_clock=lambda _session: next(database),
        monotonic=lambda: next(ticks),
    )

    worker.run_one()  # lần xét đầu: mốc để so
    # Máy ngủ: lúc thức dậy, nhịp cuối của job đã cũ ba giờ.
    session.execute(text("UPDATE job SET heartbeat_at = now() - interval '3 hours'"))
    session.commit()
    worker.run_one()
    session.expire_all()
    assert job.status == "running"
    worker.run_one()  # một phút sau: vẫn trong thời gian chờ
    session.expire_all()
    assert job.status == "running"

    # Hết thời gian chờ mà nhịp vẫn không tới: job thật sự bị bỏ dở.
    database = iter([T0 + dt.timedelta(hours=3, seconds=91)])
    ticks = iter([92.0])
    worker.run_one()
    session.expire_all()
    assert job.status == "failed"
