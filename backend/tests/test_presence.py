"""Dấu hiệu còn sống của worker và phần sức khoẻ của `/api/health`."""

import datetime as dt

import pytest
from sqlalchemy import func, select, text

from app.jobs import presence, queue
from app.models import WorkerPresence


def seen_ago(session, role: str, seconds: float) -> None:
    """Đặt lần thấy gần nhất của một vai về `seconds` giây trước, theo giờ của database."""
    presence.report(session, role, "test")
    session.execute(
        text("UPDATE worker_presence SET seen_at = now() - make_interval(secs => :s) WHERE role = :r"),
        {"s": seconds, "r": role},
    )
    session.flush()


def test_the_role_of_a_worker_is_all_or_the_sorted_kinds_it_is_limited_to():
    assert presence.role_of(None) == "all"
    assert presence.role_of(frozenset({"ingest_sample"})) == "ingest_sample"
    assert presence.role_of(frozenset({"place_pending", "build_dataset"})) == "build_dataset,place_pending"


def test_reporting_keeps_one_row_per_role_with_the_latest_name_and_time(session):
    presence.report(session, "all", "host:1")
    session.execute(text("UPDATE worker_presence SET seen_at = now() - interval '1 hour'"))
    before = session.scalar(select(WorkerPresence.seen_at))

    presence.report(session, "all", "host:2")

    rows = session.scalars(select(WorkerPresence)).all()
    assert [(row.role, row.name) for row in rows] == [("all", "host:2")]
    assert rows[0].seen_at > before


def test_roles_silent_for_longer_than_the_retention_are_removed_and_the_rest_kept(session):
    seen_ago(session, "all", 60)
    seen_ago(session, "ingest_sample", 8 * 86400)
    seen_ago(session, "old", 6 * 86400)

    removed = presence.purge_silent(session, dt.timedelta(days=7))

    assert removed == 1
    assert sorted(session.scalars(select(WorkerPresence.role))) == ["all", "old"]


def test_health_is_ok_when_every_role_was_seen_lately(client, session):
    presence.report(session, "all", "w1")
    presence.report(session, "fast", "w2")

    response = client.get("/api/health")

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["db"] == "ok"
    assert set(body["workers"]) == {"all", "fast"}
    assert all(worker["status"] == "ok" for worker in body["workers"].values())
    assert all(0 <= worker["lastSeenSeconds"] < 5 for worker in body["workers"].values())
    assert body["oldestQueuedSeconds"] is None


def test_health_is_degraded_and_answers_503_when_one_role_is_silent(client, session):
    # Phase 56 (N2): công cụ theo dõi chỉ cần đọc mã HTTP.
    presence.report(session, "all", "w1")
    seen_ago(session, "fast", 301)

    response = client.get("/api/health")

    assert response.status_code == 503
    body = response.json()
    assert body["status"] == "degraded"
    assert body["workers"]["all"]["status"] == "ok"
    assert body["workers"]["fast"]["status"] == "silent"
    assert body["workers"]["fast"]["lastSeenSeconds"] >= 301


def test_a_role_seen_just_inside_the_limit_is_still_ok(client, session):
    presence.report(session, "fast", "w2")
    seen_ago(session, "all", 295)

    body = client.get("/api/health").json()

    assert body["status"] == "ok"
    assert body["workers"]["all"]["status"] == "ok"


def test_health_is_degraded_when_no_worker_has_ever_reported(client):
    response = client.get("/api/health")
    assert response.status_code == 503
    body = response.json()

    assert body["status"] == "degraded"
    assert body["workers"] == {
        "all": {"status": "missing", "lastSeenSeconds": None},
        "fast": {"status": "missing", "lastSeenSeconds": None},
    }


def test_health_is_degraded_when_an_expected_worker_never_reported(client, session):
    # Worker của làn nhanh chết trước lần báo đầu tiên: không có dòng nào của nó, nhưng nó vẫn phải có mặt.
    presence.report(session, "all", "w1")

    response = client.get("/api/health")
    assert response.status_code == 503
    body = response.json()

    assert body["status"] == "degraded"
    assert body["workers"]["all"]["status"] == "ok"
    assert body["workers"]["fast"] == {"status": "missing", "lastSeenSeconds": None}


def test_a_forgotten_expected_worker_is_still_missed(client, session):
    # Worker im lặng một tuần thì dòng của nó bị dọn; nếu nó vẫn được chờ thì health không được quay về "ok".
    presence.report(session, "all", "w1")
    seen_ago(session, "fast", 8 * 86400)
    presence.purge_silent(session)

    body = client.get("/api/health").json()

    assert body["status"] == "degraded"
    assert body["workers"]["fast"]["status"] == "missing"


def test_the_expected_workers_come_from_the_settings(client, session, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "expected_workers", "all")
    presence.report(session, "all", "w1")

    body = client.get("/api/health").json()

    assert body["status"] == "ok"
    assert set(body["workers"]) == {"all"}


def test_with_no_expected_workers_a_deployment_without_any_worker_is_still_degraded(client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "expected_workers", "")

    body = client.get("/api/health").json()

    assert (body["status"], body["workers"]) == ("degraded", {})


def test_health_reports_the_age_of_the_oldest_queued_job(client, session):
    presence.report(session, "all", "w1")
    presence.report(session, "fast", "w2")
    old = queue.enqueue(session, "build_dataset")
    queue.enqueue(session, "fast")
    running = queue.enqueue(session, "noop")
    session.execute(text("UPDATE job SET created_at = now() - interval '2 hours' WHERE id = :id"), {"id": running.id})
    running.status = "running"
    session.execute(text("UPDATE job SET created_at = now() - interval '600 seconds' WHERE id = :id"), {"id": old.id})
    session.flush()

    body = client.get("/api/health").json()

    # Job đang chạy không còn chờ; tuổi tính theo job chờ lâu nhất.
    assert 600 <= body["oldestQueuedSeconds"] < 610
    # Hàng đợi chậm không làm hệ thống "degraded": một lần dựng cây dài làm job khác chờ là bình thường.
    assert body["status"] == "ok"


def test_health_does_not_tell_the_names_of_worker_processes(client, session):
    presence.report(session, "all", "secret-host:1234")

    assert "secret-host" not in client.get("/api/health").text


@pytest.mark.parametrize("limit", [presence.SILENT_AFTER])
def test_the_silence_limit_is_five_minutes(limit):
    assert limit == dt.timedelta(minutes=5)


def test_worker_presence_uses_the_clock_of_the_database(session):
    presence.report(session, "all", "w1")

    assert session.scalar(select(func.now() - WorkerPresence.seen_at)) < dt.timedelta(seconds=5)


def test_the_housekeeping_of_the_general_worker_forgets_roles_silent_for_a_week(session, tmp_path, monkeypatch):
    from app.config import settings
    from app.scheduling.worker import _housekeeping

    monkeypatch.setattr(settings, "data_dir", str(tmp_path))
    seen_ago(session, "gone", 7 * 86400 + 60)
    seen_ago(session, "quiet", 6 * 86400)
    seen_ago(session, "all", 10)

    _housekeeping(audit_retention=dt.timedelta(days=365), publication_retention=dt.timedelta(days=7), keep_builds=5)(
        session
    )

    assert sorted(session.scalars(select(WorkerPresence.role))) == ["all", "quiet"]
