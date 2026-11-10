"""Tạm dừng lịch trong một khoảng có hạn (Phase 46, `specs/SPEC-tam-dung-lich.md`)."""

import argparse
import contextlib
import datetime as dt
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import pytest
from sqlalchemy import func, select, text
from sqlalchemy.exc import OperationalError

from app import cli
from app.models import AuditLog, ScheduleHold
from app.pathogens import get_pathogen
from app.scheduling import schedule
from app.scheduling.schedule import (
    enqueue_due_builds,
    enqueue_due_ingests,
    hold_schedule,
    release_schedule,
    request_build,
    schedule_hold,
)
from tests.test_build_selection import add_genome
from tests.test_schedule import NOW, at, build_jobs, ingest_jobs, scheduled


@pytest.fixture
def dengue_only(monkeypatch):
    monkeypatch.setattr(schedule, "PATHOGENS", {"dengue": get_pathogen("dengue")})


def minutes(n: float) -> dt.timedelta:
    return dt.timedelta(minutes=n)


def audit(session) -> list[tuple[str, dict]]:
    rows = session.execute(select(AuditLog.action, AuditLog.detail).order_by(AuditLog.id)).all()
    return [(action, detail) for action, detail in rows if action.startswith("schedule_")]


def holds(session) -> int:
    return session.scalar(select(func.count()).select_from(ScheduleHold))


# --- H1: lịch không xếp gì khi đang tạm dừng ---


def test_a_held_schedule_queues_no_build_until_the_hold_runs_out(session):
    scheduled(session)
    add_genome(session, "Vietnam", 2019)
    until = hold_schedule(session, NOW, 30, "e2e")

    assert until == NOW + minutes(30)
    assert enqueue_due_builds(session, NOW + minutes(5)) == []
    assert build_jobs(session) == []
    # Hết hạn đúng lúc `until` thì lịch chạy lại.
    assert len(enqueue_due_builds(session, NOW + minutes(30))) == 1


def test_a_released_hold_lets_the_schedule_queue_again(session):
    scheduled(session)
    add_genome(session, "Vietnam", 2019)
    hold_schedule(session, NOW, 60, "e2e")
    assert enqueue_due_builds(session, NOW) == []

    assert release_schedule(session) is True

    assert len(enqueue_due_builds(session, NOW)) == 1


def test_a_held_schedule_queues_no_ingest_and_the_postponed_one_runs_right_after(session, dengue_only):
    hold_schedule(session, at(19, 50), 30, "e2e")

    assert enqueue_due_ingests(session, at(20, 0), 20) == []
    assert enqueue_due_ingests(session, at(20, 19), 20) == []
    assert ingest_jobs(session) == []
    # Lượt xét đầu tiên sau khi hết hạn: lần nạp của hôm nay chưa có, nên được xếp.
    assert len(enqueue_due_ingests(session, at(20, 20), 20)) == 1


def test_an_expired_hold_is_not_reported_and_stays_one_row(session):
    hold_schedule(session, NOW, 10, "e2e")

    assert schedule_hold(session, NOW + minutes(9)) is not None
    assert schedule_hold(session, NOW + minutes(10)) is None
    assert holds(session) == 1


# --- H2: người vận hành vẫn xếp được ---


def test_build_now_and_the_enqueue_command_still_queue_while_the_schedule_is_held(session):
    first = scheduled(session, hours=None, slug="dengue-denv1")
    second = scheduled(session, hours=None, slug="dengue-denv2", lineage="denv2", serotype="denv2")
    hold_schedule(session, NOW, 60, "e2e")

    by_hand = request_build(session, first.slug)
    command = cli.enqueue_job(session, "build_dataset", {"dataset": second.slug}, priority=0)

    assert {job.id for job in build_jobs(session)} == {by_hand.id, command.id}


# --- H3: lệnh dòng lệnh ---


@pytest.mark.parametrize("n", [0, -5, 121, 10_000])
def test_holding_refuses_a_length_outside_one_to_120_minutes_and_writes_nothing(session, n):
    with pytest.raises(ValueError, match="minutes"):
        hold_schedule(session, NOW, n, "e2e")
    assert holds(session) == 0
    assert audit(session) == []


@pytest.mark.parametrize("reason", ["", "   ", "x" * 201])
def test_holding_refuses_an_empty_or_too_long_reason_and_writes_nothing(session, reason):
    with pytest.raises(ValueError, match="reason"):
        hold_schedule(session, NOW, 30, reason)
    assert holds(session) == 0
    assert audit(session) == []


def test_a_reason_of_200_letters_with_vietnamese_marks_is_accepted(session):
    reason = "ư" * 200  # 400 byte UTF-8, 200 ký tự
    hold_schedule(session, NOW, 30, reason)
    assert schedule_hold(session, NOW).reason == reason


def test_holding_again_replaces_the_end_and_the_reason_and_both_are_logged(session):
    hold_schedule(session, NOW, 30, "e2e")
    hold_schedule(session, NOW + minutes(5), 90, "bảo trì")

    hold = schedule_hold(session, NOW + minutes(6))
    assert (hold.until, hold.reason) == (NOW + minutes(95), "bảo trì")
    assert holds(session) == 1
    assert [action for action, _ in audit(session)] == ["schedule_held", "schedule_held"]
    assert audit(session)[-1][1] == {"minutes": 90, "reason": "bảo trì", "until": (NOW + minutes(95)).isoformat()}


def test_releasing_with_a_reason_leaves_a_hold_someone_else_placed(session):
    hold_schedule(session, NOW, 60, "bảo trì")

    assert release_schedule(session, reason="e2e") is False
    assert schedule_hold(session, NOW) is not None

    assert release_schedule(session, reason="bảo trì") is True
    assert schedule_hold(session, NOW) is None
    assert [action for action, _ in audit(session)] == ["schedule_held", "schedule_released"]


def test_a_hold_that_keeps_others_does_not_replace_one_with_another_reason(session):
    # Sau review: e2e đặt tạm dừng như thế này, để không rút ngắn lần bảo trì do người vận hành đặt.
    hold_schedule(session, NOW, 120, "bảo trì")

    with pytest.raises(schedule.ScheduleHeldByOther, match="bảo trì"):
        hold_schedule(session, NOW + minutes(1), 60, "e2e", keep_other=True)

    hold = schedule_hold(session, NOW + minutes(1))
    assert (hold.until, hold.reason) == (NOW + minutes(120), "bảo trì")
    assert [action for action, _ in audit(session)] == ["schedule_held"]
    # Lần tạm dừng cùng lý do (lượt e2e trước bị giết) thì được thay; lần đã hết hạn cũng vậy.
    hold_schedule(session, NOW + minutes(121), 60, "e2e", keep_other=True)
    hold_schedule(session, NOW + minutes(122), 60, "e2e", keep_other=True)
    assert schedule_hold(session, NOW + minutes(122)).until == NOW + minutes(182)


def test_the_hold_command_with_keep_other_refuses_with_one_line(session, monkeypatch):
    command_session(monkeypatch, session)
    hold_schedule(session, dt.datetime.now(dt.UTC), 60, "bảo trì")

    with pytest.raises(SystemExit, match="bảo trì"):
        cli.run_schedule_hold(argparse.Namespace(minutes=60, reason="e2e", keep_other=True))


def test_a_database_error_other_than_a_lock_timeout_is_not_reported_as_one(session, monkeypatch):
    # Sau review: chỉ SQLSTATE 55P03 (lock_not_available) là "lượt xét giữ khoá quá lâu".
    command_session(monkeypatch, session)
    lost = OperationalError("SELECT 1", {}, SimpleNamespace(sqlstate="08006"))

    def fail(*_args, **_kwargs):
        raise lost

    monkeypatch.setattr(schedule, "hold_schedule", fail)
    monkeypatch.setattr(schedule, "release_schedule", fail)
    with pytest.raises(OperationalError):
        cli.run_schedule_hold(argparse.Namespace(minutes=30, reason="e2e", keep_other=False))
    with pytest.raises(OperationalError):
        cli.run_schedule_release(argparse.Namespace(reason=None))


def test_the_ingest_part_still_sees_the_hold_after_the_build_part_rolls_back(session, dengue_only):
    # Sau review: phần build chạy trong một savepoint (`worker.check_schedules`); rollback nhả khoá của nó, và phần
    # nạp phải lấy lại khoá rồi đọc lại tạm dừng.
    scheduled(session)
    add_genome(session, "Vietnam", 2019)
    hold_schedule(session, at(19, 50), 30, "e2e")

    with pytest.raises(RuntimeError), session.begin_nested():
        assert enqueue_due_builds(session, at(20, 0)) == []
        raise RuntimeError("the build part failed")

    assert enqueue_due_ingests(session, at(20, 0), 20) == []
    assert build_jobs(session) == [] and ingest_jobs(session) == []


def test_releasing_when_nothing_is_held_is_quiet(session):
    assert release_schedule(session) is False
    assert audit(session) == []


def command_session(monkeypatch, session):
    monkeypatch.setattr(cli, "SessionLocal", SimpleNamespace(begin=lambda: contextlib.nullcontext(session)))


def test_the_hold_command_prints_the_end_and_refuses_bad_input_with_one_line(session, monkeypatch, capsys):
    command_session(monkeypatch, session)

    cli.run_schedule_hold(argparse.Namespace(minutes=45, reason="e2e", keep_other=False))
    assert "until" in capsys.readouterr().out
    assert schedule_hold(session, dt.datetime.now(dt.UTC)) is not None

    with pytest.raises(SystemExit, match="minutes"):
        cli.run_schedule_hold(argparse.Namespace(minutes=121, reason="e2e", keep_other=False))


def test_the_release_command_only_releases_the_matching_reason(session, monkeypatch, capsys):
    command_session(monkeypatch, session)
    hold_schedule(session, dt.datetime.now(dt.UTC), 30, "bảo trì")

    cli.run_schedule_release(argparse.Namespace(reason="e2e"))
    assert schedule_hold(session, dt.datetime.now(dt.UTC)) is not None

    cli.run_schedule_release(argparse.Namespace(reason=None))
    assert schedule_hold(session, dt.datetime.now(dt.UTC)) is None


# --- H4: thứ tự với một lượt xét đang chạy (hai kết nối, commit thật) ---


@pytest.fixture
def clean(engine):
    yield
    with engine.begin() as connection:
        connection.execute(text("TRUNCATE dataset_def, sample, schedule_hold, audit_log CASCADE"))


def test_holding_waits_for_a_scheduling_pass_in_progress_and_later_passes_queue_nothing(
    committed, engine, monkeypatch, clean
):
    with committed.begin() as session:
        scheduled(session, slug="dengue-denv1-held")
        add_genome(session, "Vietnam", 2019)
    selecting = threading.Event()
    real_selection = schedule.select_samples

    def slow_selection(session, dataset):
        # Lượt xét đã lấy khoá dùng chung và đang chọn mẫu.
        selecting.set()
        time.sleep(0.8)
        return real_selection(session, dataset)

    monkeypatch.setattr(schedule, "select_samples", slow_selection)
    moments: dict[str, float] = {}

    def scheduling_pass() -> list[int]:
        with committed() as session:
            queued = enqueue_due_builds(session, NOW)
            session.commit()
            moments["pass committed"] = time.monotonic()
            return queued

    def hold() -> None:
        assert selecting.wait(5)
        with committed() as session:
            hold_schedule(session, NOW, 30, "e2e")
            session.commit()
            moments["hold returned"] = time.monotonic()

    with ThreadPoolExecutor(max_workers=2) as pool:
        in_progress = pool.submit(scheduling_pass)
        pool.submit(hold).result(timeout=20)
        # Lượt xét đang dở vẫn được xong (nó đã kịp xếp job trước khi tạm dừng có hiệu lực).
        assert len(in_progress.result(timeout=20)) == 1
    assert moments["hold returned"] >= moments["pass committed"]

    monkeypatch.setattr(schedule, "select_samples", real_selection)
    with committed() as session:
        session.execute(text("DELETE FROM job"))
        session.commit()
        assert enqueue_due_builds(session, NOW + minutes(1)) == []
        session.commit()


def test_holding_gives_up_after_the_lock_timeout_and_writes_nothing(committed, engine, clean):
    with committed() as blocker:
        # Một lượt xét giữ khoá dùng chung mà không xong.
        blocker.execute(select(func.pg_advisory_xact_lock_shared(schedule.SCHEDULE_LOCK)))
        with committed() as session:
            with pytest.raises(OperationalError):
                hold_schedule(session, NOW, 30, "e2e", lock_timeout_ms=200)
            session.rollback()
        blocker.rollback()
    with committed() as session:
        assert holds(session) == 0
