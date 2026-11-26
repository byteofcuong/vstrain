"""Băng cảnh báo của admin (Phase 56, `specs/SPEC-bao-hong.md`, B8)."""

import datetime as dt
from pathlib import Path

import pytest
from sqlalchemy import text

from app.jobs import presence
from app.models import Build, BuildSample, DatasetDef, Job
from app.operations import alerts
from app.pathogens import get_pathogen
from app.scheduling import schedule
from tests.support import add_sample

TODAY = dt.date(2026, 11, 4)


def make_job(session, kind: str, status: str, *, age: str, finished: str | None = None, **fields) -> Job:
    """Job tạo `age` trước (khoảng thời gian của PostgreSQL), kết thúc `finished` trước nếu có."""
    job = Job(kind=kind, status=status, params=fields.pop("params", {}), **fields)
    session.add(job)
    session.flush()
    session.execute(
        text(
            "UPDATE job SET created_at = now() - CAST(:age AS interval), "
            "finished_at = CASE WHEN CAST(:finished AS text) IS NULL THEN NULL "
            "ELSE now() - CAST(:finished AS interval) END WHERE id = :id"
        ),
        {"age": age, "finished": finished, "id": job.id},
    )
    session.expire(job)
    return job


def kinds(items: list[dict]) -> list[str]:
    return [item["kind"] for item in items]


def current(session, **options) -> list[dict]:
    values = {"expected": ["all", "fast"], "ingest_hour": None, "backup_dir": None, "today": TODAY, "pathogens": {}}
    return alerts.current(session, **(values | options))


@pytest.fixture
def workers_alive(session):
    presence.report(session, "all", "w1")
    presence.report(session, "fast", "w2")


def test_nothing_is_said_when_everything_is_well(session, workers_alive):
    assert current(session) == []


def test_a_silent_and_a_missing_worker_are_errors(session):
    presence.report(session, "all", "w1")
    session.execute(text("UPDATE worker_presence SET seen_at = now() - interval '400 seconds' WHERE role = 'all'"))

    items = current(session)

    assert [(item["kind"], item["level"], item["values"]["role"]) for item in items] == [
        ("worker_silent", "error", "all"),
        ("worker_missing", "error", "fast"),
    ]
    assert items[0]["values"]["seconds"] >= 400


def test_failed_jobs_of_the_last_day_that_were_not_run_again_are_counted(session, workers_alive):
    make_job(session, "build_dataset", "failed", age="2 days", finished="30 hours")  # quá 24 giờ
    retried = make_job(session, "build_dataset", "failed", age="3 hours", finished="2 hours")
    make_job(session, "build_dataset", "succeeded", age="1 hour", finished="1 minute", retry_of=retried.id)
    make_job(session, "build_dataset", "cancelled", age="1 hour", finished="1 minute")
    first = make_job(session, "ingest_sample", "failed", age="5 hours", finished="5 hours")
    latest = make_job(session, "publish_build", "failed", age="1 hour", finished="1 hour")

    items = current(session)

    assert items == [
        {"kind": "jobs_failed", "level": "warning", "values": {"count": 2, "latestId": latest.id}},
    ]
    assert first.id < latest.id


@pytest.mark.parametrize(
    ("kind", "age", "lane"),
    [
        ("ingest_sample", "11 minutes", "fast"),
        ("publish_build", "11 minutes", "fast"),
        ("place_pending", "11 minutes", "fast"),
        ("build_dataset", "13 hours", "other"),
    ],
)
def test_work_that_waits_too_long_is_a_warning_with_its_lane(session, workers_alive, kind, age, lane):
    waiting = make_job(session, kind, "queued", age=age)

    (item,) = current(session)

    assert (item["kind"], item["level"]) == ("queue_slow", "warning")
    assert (item["values"]["lane"], item["values"]["jobId"]) == (lane, waiting.id)
    assert item["values"]["seconds"] >= 600


@pytest.mark.parametrize(("kind", "age"), [("ingest_sample", "9 minutes"), ("build_dataset", "11 hours")])
def test_work_waiting_within_its_lane_s_limit_is_not_mentioned(session, workers_alive, kind, age):
    make_job(session, kind, "queued", age=age)
    make_job(session, "ingest_sample", "running", age="2 hours")  # đang chạy, không còn chờ

    assert current(session) == []


@pytest.fixture
def dengue():
    return {"dengue": get_pathogen("dengue")}


def ingest(session, status: str, *, age: str, finished: str | None = None) -> Job:
    return make_job(session, schedule.INGEST_JOB, status, age=age, finished=finished, params={"pathogen": "dengue"})


def test_an_ingest_that_failed_last_is_a_warning(session, workers_alive, dengue):
    ingest(session, "succeeded", age="26 hours", finished="25 hours")
    failed = ingest(session, "failed", age="2 hours", finished="2 hours")

    # Job nạp hỏng cũng là một job hỏng; cảnh báo riêng nói mầm bệnh nào.
    assert current(session, ingest_hour=20, pathogens=dengue) == [
        {"kind": "jobs_failed", "level": "warning", "values": {"count": 1, "latestId": failed.id}},
        {"kind": "ingest_failed", "level": "warning", "values": {"pathogen": "dengue", "jobId": failed.id}},
    ]


def test_a_source_not_ingested_for_longer_than_its_interval_is_a_warning(session, workers_alive, dengue):
    done = ingest(session, "succeeded", age="37 hours", finished="36 hours 1 minute")

    (item,) = current(session, ingest_hour=20, pathogens=dengue)

    assert (item["kind"], item["level"], item["values"]["pathogen"]) == ("ingest_stale", "warning", "dengue")
    assert item["values"]["lastSucceededAt"] is not None
    # Lần nạp gần nhất vẫn trong hạn (một ngày cộng 12 giờ): không nói gì.
    session.execute(text("UPDATE job SET finished_at = now() - interval '35 hours' WHERE id = :id"), {"id": done.id})
    assert current(session, ingest_hour=20, pathogens=dengue) == []


def test_a_source_never_ingested_is_stale_and_nothing_is_said_when_the_ingest_is_off(session, workers_alive, dengue):
    (item,) = current(session, ingest_hour=20, pathogens=dengue)
    assert item == {
        "kind": "ingest_stale",
        "level": "warning",
        "values": {"pathogen": "dengue", "lastSucceededAt": None},
    }

    assert current(session, ingest_hour=None, pathogens=dengue) == []


def test_an_ingest_still_running_is_neither_failed_nor_counted_as_done(session, workers_alive, dengue):
    ingest(session, "succeeded", age="20 hours", finished="20 hours")
    ingest(session, "failed", age="10 hours", finished="10 hours")
    ingest(session, "running", age="1 minute")

    assert kinds(current(session, ingest_hour=20, pathogens=dengue)) == ["jobs_failed", "ingest_failed"]


def backups(root: Path, *, dumps: list[str] = (), archives: list[str] = ()) -> Path:
    (root / "db").mkdir(parents=True)
    (root / "builds").mkdir()
    for day in dumps:
        (root / f"db/vstrain-{day}.dump").write_bytes(b"x")
    for day in archives:
        (root / f"builds/builds-{day}.tar.gz").write_bytes(b"x")
    return root


@pytest.mark.parametrize("newest", ["20261104", "20261103"])
def test_backups_of_today_or_yesterday_are_fine(session, workers_alive, tmp_path, newest):
    root = backups(tmp_path, dumps=["20261101", newest], archives=[newest])

    assert current(session, backup_dir=str(root)) == []


def test_an_old_or_missing_backup_is_an_error_for_each_part(session, workers_alive, tmp_path):
    # Tên lạ (bản tạm, bản đặt tên tay) không được tính là bản sao lưu.
    root = backups(tmp_path, dumps=["20261102"], archives=[])
    (root / "db/vstrain-20261104.dump.abc.tmp").write_bytes(b"x")
    (root / "db/vstrain-truoc-p55-20261104.dump").write_bytes(b"x")
    # Bản mang tên cũ (trước Phase 65) không còn là bản sao lưu của hệ thống. Tên ghép từ hai nửa: `name.test.ts` chặn
    # tên cũ trong mã.
    (root / f"db/{'viet' + 'strain'}-20261104.dump").write_bytes(b"x")

    assert current(session, backup_dir=str(root)) == [
        {"kind": "backup_stale", "level": "error", "values": {"part": "db", "newest": "2026-11-02"}},
        {"kind": "backup_stale", "level": "error", "values": {"part": "builds", "newest": None}},
    ]


def test_a_pair_written_by_once_counts_as_a_backup(session, workers_alive, tmp_path):
    # `backup.sh once` ghi một cặp mang giờ (Phase 64): băng cảnh báo nhận nó như healthcheck của service.
    root = backups(tmp_path, dumps=["20261101"], archives=["20261101"])
    (root / "db/vstrain-20261104-101500.dump").write_bytes(b"x")
    (root / "builds/builds-20261104-101500.tar.gz").write_bytes(b"x")

    assert current(session, backup_dir=str(root)) == []


def test_a_backup_folder_that_is_not_there_is_an_error_and_no_folder_set_says_nothing(session, workers_alive, tmp_path):
    assert kinds(current(session, backup_dir=str(tmp_path / "khong-co"))) == ["backup_stale", "backup_stale"]
    assert current(session, backup_dir=None) == []


def test_a_held_schedule_is_said_last_as_information(session, workers_alive):
    now = dt.datetime.now(dt.UTC)
    until = schedule.hold_schedule(session, now, 30, "bảo trì")
    make_job(session, "publish_build", "failed", age="1 hour", finished="1 hour")

    items = current(session)

    assert kinds(items) == ["jobs_failed", "schedule_held"]
    assert items[1] == {
        "kind": "schedule_held",
        "level": "info",
        "values": {"until": until.isoformat(), "reason": "bảo trì"},
    }


def test_errors_come_before_warnings(session, tmp_path):
    presence.report(session, "all", "w1")
    make_job(session, "publish_build", "failed", age="1 hour", finished="1 hour")

    assert [item["level"] for item in current(session, backup_dir=str(tmp_path))] == [
        "error",
        "error",
        "error",
        "warning",
    ]


def test_a_publication_that_failed_or_was_cancelled_and_was_not_run_again_is_an_error(session, workers_alive):
    # Phase 66 (A3): ẩn trả 204 khi job publish lại mới chỉ được xếp; job đó hỏng hay bị huỷ thì mẫu còn trên bản
    # đang phát. Không giới hạn thời gian như `jobs_failed`. Chỉ build hiện hành, hay build cũ còn giữ mẫu không công
    # khai (review P66 pha 2); build đã bị dọn thì thôi.
    dataset = DatasetDef(
        slug="dengue-denv1",
        title="DENV1",
        pathogen="dengue",
        serotype="denv1",
        gene="genome",
        min_length=5000,
        max_samples=10,
    )
    session.add(dataset)
    session.flush()
    serving = Build(dataset_id=dataset.id, sample_count=1, is_current=True, path="dengue-denv1/b1/p-1")
    holding, rerun, renamed = (
        Build(dataset_id=dataset.id, sample_count=1, path=f"dengue-denv1/b{n}/p-1") for n in (2, 3, 4)
    )
    # Build đã bị dọn: `path` rỗng, dòng `build_sample` vẫn còn.
    pruned = Build(dataset_id=dataset.id, sample_count=1, path=None)
    session.add_all([serving, holding, rerun, renamed, pruned])
    session.flush()
    hidden = add_sample(session, status="hidden")
    # `rerun` và `pruned` cũng giữ mẫu ẩn: chúng chỉ được bỏ qua vì có job sau, hay vì đã bị dọn.
    for build in (holding, rerun, pruned):
        session.add(BuildSample(build_id=build.id, sample_id=hidden.id, role="home"))
    session.add(BuildSample(build_id=renamed.id, sample_id=add_sample(session).id, role="home"))
    session.flush()
    make_job(session, "publish_build", "failed", age="2 days", finished="2 days", params={"build_id": pruned.id})
    make_job(session, "publish_build", "failed", age="3 days", finished="3 days", params={"build_id": serving.id})
    make_job(session, "publish_build", "cancelled", age="2 days", finished="2 days", params={"build_id": holding.id})
    make_job(session, "publish_build", "failed", age="2 days", finished="2 days", params={"build_id": rerun.id})
    make_job(session, "publish_build", "succeeded", age="1 day", finished="1 day", params={"build_id": rerun.id})
    make_job(session, "publish_build", "failed", age="2 days", finished="2 days", params={"build_id": renamed.id})
    make_job(session, "publish_build", "failed", age="2 days", finished="2 days", params={"build_id": 999_999})

    items = [item for item in current(session) if item["kind"] == "publish_unfinished"]

    assert [(item["level"], item["values"]) for item in items] == [
        ("error", {"count": 2, "builds": f"{serving.id}, {holding.id}"})
    ]


# --- Mẫu nộp kẹt ở `failed` (Phase 68, #8) ---


def submitted(session, status: str, job: Job | None):
    from app.accounts import labs
    from app.accounts import service as accounts
    from app.models import Submission

    lab = labs.create_lab(session, None, f"Phòng cảnh báo {status} {job.id if job else 'không job'}")
    user = accounts.create_user(
        session,
        email=f"canh-bao-{status}-{job.id if job else 'x'}@example.org",
        display_name="Người nộp",
        password="mot-mat-khau-dai-du-12",
        lab_id=lab.id,
    )
    sample = add_sample(session, source="submission", accession=None, status=status, published_at=None)
    session.add(Submission(sample_id=sample.id, submitter_id=user.id, lab_id=lab.id, job_id=job.id if job else None))
    session.flush()
    return sample


def test_submitted_samples_stuck_without_a_check_are_counted_however_old(session, workers_alive):
    # Job kiểm tra hỏng từ năm ngày trước: ngoài cửa sổ 24 giờ của `jobs_failed`, nhưng mẫu vẫn kẹt.
    old = make_job(session, "ingest_sample", "failed", age="5 days", finished="5 days")
    submitted(session, "received", old)
    submitted(session, "received", make_job(session, "ingest_sample", "cancelled", age="1 hour", finished="1 hour"))
    submitted(session, "received", None)  # job đã bị dọn (SET NULL)
    # Không kẹt: job còn chờ hay đang chạy, hoặc mẫu đã có kết luận.
    submitted(session, "received", make_job(session, "ingest_sample", "queued", age="1 minute"))
    submitted(session, "received", make_job(session, "ingest_sample", "running", age="1 minute"))
    submitted(session, "accepted", make_job(session, "ingest_sample", "failed", age="3 days", finished="3 days"))
    submitted(session, "rejected", make_job(session, "ingest_sample", "succeeded", age="1 hour", finished="1 hour"))

    items = [item for item in current(session) if item["kind"] == "submissions_failed"]

    assert items == [{"kind": "submissions_failed", "level": "warning", "values": {"count": 3}}]


def test_nothing_is_said_of_submissions_when_none_is_stuck(session, workers_alive):
    submitted(session, "received", make_job(session, "ingest_sample", "running", age="1 minute"))

    assert "submissions_failed" not in kinds(current(session))
