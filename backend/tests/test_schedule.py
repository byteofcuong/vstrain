import argparse
import contextlib
import dataclasses
import datetime as dt
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import pytest
from pydantic import ValidationError
from sqlalchemy import select, text

from app import cli
from app.build import selection, workflow
from app.build.inputs import start_build
from app.build.selection import Choice, NotBuildable, inputs_hash, select_samples
from app.config import Settings
from app.jobs import queue
from app.models import Build, DatasetDef, Job, SampleAlignment, SampleSequence, ScheduleCheck
from app.pathogens import get_pathogen, registry
from app.scheduling import schedule, worker
from app.scheduling.schedule import (
    INGEST_JOB,
    BuildAlreadyWaiting,
    enqueue_due_builds,
    enqueue_due_ingests,
    request_build,
)
from tests.support import add_pathogen
from tests.test_build_selection import add_genome, add_submitted, make_dataset

NOW = dt.datetime(2026, 10, 13, 12, 0, tzinfo=dt.UTC)


def hours_ago(hours: float) -> dt.datetime:
    return NOW - dt.timedelta(hours=hours)


def scheduled(session, hours: int | None = 24, **fields) -> DatasetDef:
    return make_dataset(session, build_interval_hours=hours, **fields)


def build_jobs(session) -> list[Job]:
    return list(session.scalars(select(Job).where(Job.kind == "build_dataset").order_by(Job.id)))


def current_hash(session, dataset: DatasetDef) -> str:
    return inputs_hash(session, dataset, select_samples(session, dataset))


def past_build(
    session, dataset: DatasetDef, *, started: dt.datetime, inputs: str | None, published: bool = True
) -> Build:
    """Một lần build đã kết thúc: xong và đang là build hiện hành, hoặc hỏng (không có bản publish)."""
    job = Job(
        kind="build_dataset",
        params={"dataset": dataset.slug},
        status="succeeded" if published else "failed",
        created_at=started,
    )
    session.add(job)
    session.flush()
    build = Build(
        dataset_id=dataset.id,
        job_id=job.id,
        is_current=published,
        path=f"{dataset.slug}/b{job.id:06d}/p-000000000000" if published else None,
        inputs_hash=inputs,
        created_at=started,
    )
    session.add(build)
    session.flush()
    return build


# --- Hash của đầu vào ---


def test_the_inputs_hash_follows_which_samples_are_chosen_their_dates_and_their_sequences(session):
    dataset = make_dataset(session)
    first, second = add_genome(session, "Vietnam", 2019), add_genome(session, "Vietnam", 2020)
    choices = select_samples(session, dataset)
    before = inputs_hash(session, dataset, choices)

    # Thứ tự chọn không làm đổi hash; cùng dữ liệu cho cùng hash.
    assert inputs_hash(session, dataset, list(reversed(choices))) == before
    assert len(before) == 64

    # Tên hiển thị và địa danh không làm cây khác đi: publish lại là đủ.
    first.display_name, first.division_raw, first.admin_unit_code = "Tên mới", "Hà Nội", None
    session.flush()
    assert current_hash(session, dataset) == before

    first.date_max = dt.date(2019, 6, 30)
    session.flush()
    after_date = current_hash(session, dataset)
    session.get(SampleSequence, second.id).sha256 = "1" * 64
    session.flush()
    after_sequence = current_hash(session, dataset)
    add_genome(session, "Vietnam", 2021)
    after_sample = current_hash(session, dataset)

    assert len({before, after_date, after_sequence, after_sample}) == 4


@pytest.mark.parametrize(
    "change",
    [
        {"host": "Aedes aegypti"},
        {"meta": {"region": "Southeast Asia"}},
        {"meta": {"major_lineage": "V"}},
        {"meta": {"authors": "Nguyen et al."}},
    ],
    ids=["host", "region", "lineage", "authors"],
)
def test_the_inputs_hash_follows_the_metadata_the_workflow_reads(session, change):
    # Vùng, nước và các cột thuộc tính đi vào `traits` và vào bản publish của workflow: đổi chúng là đổi cây.
    dataset = make_dataset(session)
    sample = add_genome(session, "Vietnam", 2019)
    before = current_hash(session, dataset)

    if "host" in change:
        sample.host = change["host"]
    else:
        sample.meta = sample.meta | change["meta"]
    session.flush()

    assert current_hash(session, dataset) != before


@pytest.mark.parametrize("column", ["genotype_nextclade", "institution"])
def test_the_inputs_hash_ignores_metadata_the_workflow_does_not_read(session, column):
    # Phase 52 (B11): workflow tự gán genotype và không đọc cơ quan nộp; đổi chúng không làm dựng lại cây.
    dataset = make_dataset(session)
    sample = add_genome(session, "Vietnam", 2019)
    before = current_hash(session, dataset)

    sample.meta = sample.meta | {column: "khác"}
    session.flush()

    assert current_hash(session, dataset) == before


def test_the_inputs_hash_follows_the_serotype_found_for_a_submitted_sample(session):
    dataset = make_dataset(session, slug="dengue-all", serotype="all", lineage=None)
    sample = add_submitted(session)
    before = current_hash(session, dataset)

    session.get(SampleAlignment, sample.id).lineage = "denv2"
    session.flush()

    assert current_hash(session, dataset) != before


@pytest.mark.parametrize("change", ["commit", "config", "overlay"])
def test_the_inputs_hash_follows_the_workflow_its_config_and_the_overlay(session, monkeypatch, change):
    dataset = make_dataset(session)
    add_genome(session, "Vietnam", 2019)
    before = current_hash(session, dataset)
    dengue = get_pathogen("dengue")
    if change == "commit":
        changed = dataclasses.replace(dengue, workflow=dataclasses.replace(dengue.workflow, commit="0" * 40))
        monkeypatch.setitem(registry.PATHOGENS, "dengue", changed)
    elif change == "config":
        monkeypatch.setitem(registry.PATHOGENS, "dengue", dataclasses.replace(dengue, config_sha256="0" * 64))
    else:
        monkeypatch.setattr(workflow, "SUBSAMPLE_MAX_SEQUENCES", "99999")

    assert current_hash(session, dataset) != before


def test_the_inputs_hash_counts_the_home_samples_the_overlay_of_the_build_is_written_from(session, monkeypatch):
    """K2b: phần bối cảnh là phần dư của trần, nên hash phải đếm đúng số mẫu trong nước (Phase 79, #25)."""
    dataset = make_dataset(session)
    one, other, context = (
        add_genome(session, "Vietnam", 2019),
        add_genome(session, "Vietnam", 2020),
        add_genome(session, "Thailand", 2019),
    )
    seen: list[int | None] = []
    real = selection.overlay

    def spy(chosen, **kwargs):
        seen.append(kwargs.get("home"))
        return real(chosen, **kwargs)

    monkeypatch.setattr(selection, "overlay", spy)

    inputs_hash(
        session,
        dataset,
        [Choice(one.id, "home"), Choice(other.id, "home"), Choice(context.id, "context")],
    )

    assert seen == [2]


def test_two_samples_that_look_alike_still_give_different_hashes(session):
    # Trong một ổ dịch, nhiều mẫu có cùng ngày lấy mẫu và cùng chuỗi. Thay mẫu này bằng mẫu kia vẫn là một cây khác:
    # tip mang mã khác, và tỉnh của nó có thể khác.
    one, other = add_genome(session, "Vietnam", 2019), add_genome(session, "Vietnam", 2019)

    dataset = make_dataset(session)

    def hashed(sample, role):
        return inputs_hash(session, dataset, [Choice(sample.id, role)])

    assert hashed(one, "home") != hashed(other, "home")
    # Vai trò của mẫu trong build cũng là đầu vào.
    assert hashed(one, "home") != hashed(one, "context")


def test_a_build_records_the_hash_of_what_it_was_built_from(session):
    dataset = make_dataset(session)
    add_genome(session, "Vietnam", 2019)
    job = queue.enqueue(session, "build_dataset", {"dataset": dataset.slug})

    build = start_build(session, dataset, job.id)

    assert build.inputs_hash == current_hash(session, dataset)


# --- Xét lịch ---


def test_a_scheduled_dataset_that_was_never_built_gets_a_build_once_it_has_samples(session):
    dataset = scheduled(session)
    assert enqueue_due_builds(session, NOW) == []

    add_genome(session, "Vietnam", 2019)
    # Dataset vừa được thấy không có mẫu thì một giờ sau lịch mới xét lại (Phase 56).
    assert enqueue_due_builds(session, NOW + schedule.RECHECK_AFTER - dt.timedelta(seconds=1)) == []
    queued = enqueue_due_builds(session, NOW + schedule.RECHECK_AFTER)

    (job,) = build_jobs(session)
    assert queued == [job.id]
    assert (job.status, job.params, job.priority) == ("queued", {"dataset": dataset.slug}, 0)


def test_a_dataset_without_a_schedule_is_never_built_on_its_own(session):
    scheduled(session, hours=None)
    add_genome(session, "Vietnam", 2019)

    assert enqueue_due_builds(session, NOW) == []
    assert build_jobs(session) == []


def test_every_target_of_the_workflow_is_on_the_schedule(session):
    # Từ Phase 24 cây gen E và cây gộp các serotype cũng được dựng (bằng workflow của Nextstrain).
    for slug, serotype, gene in [("dengue-all", "all", "genome"), ("dengue-denv1-e", "denv1", "E")]:
        scheduled(session, slug=slug, serotype=serotype, gene=gene, lineage=None, min_length=1000)
    scheduled(session, slug="dengue-denv1")
    add_genome(session, "Vietnam", 2019)

    enqueue_due_builds(session, NOW)

    assert sorted(job.params["dataset"] for job in build_jobs(session)) == [
        "dengue-all",
        "dengue-denv1",
        "dengue-denv1-e",
    ]


def test_a_build_that_just_ran_is_not_queued_again_when_its_inputs_are_the_same(session):
    # Hash tính trên mẫu được chọn, không trên tip của cây: mẫu bị workflow loại không làm lịch dựng lại mãi.
    dataset = scheduled(session, hours=1)
    add_genome(session, "Vietnam", 2019)
    past_build(session, dataset, started=hours_ago(2), inputs=current_hash(session, dataset))

    assert enqueue_due_builds(session, NOW) == []


def test_a_dataset_of_a_pathogen_without_a_config_is_left_out_of_the_schedule_without_stopping_it(session):
    # Sau review: một dòng `dataset_def` của mầm bệnh không có `pathogen.toml` (thêm tay, hay cấu hình bị gỡ) không
    # được làm hỏng cả lượt xét lịch.
    add_pathogen(session, "zika")
    scheduled(session, slug="zika-all", pathogen="zika", serotype="all", lineage=None)
    genome = scheduled(session, slug="dengue-denv1")
    add_genome(session, "Vietnam", 2019)

    queued = enqueue_due_builds(session, NOW)

    (job,) = build_jobs(session)
    assert (queued, job.params) == ([job.id], {"dataset": genome.slug})
    with pytest.raises(NotBuildable, match="zika-all"):
        request_build(session, "zika-all")


def test_the_enqueue_command_refuses_a_tree_that_cannot_be_built_with_a_message(session, monkeypatch):
    # Sau review: lệnh dòng lệnh in một dòng lý do (như với dataset không có), không in traceback.
    add_pathogen(session, "zika")
    scheduled(session, hours=None, slug="zika-all", pathogen="zika", serotype="all", lineage=None)
    monkeypatch.setattr(cli, "SessionLocal", SimpleNamespace(begin=lambda: contextlib.nullcontext(session)))
    args = argparse.Namespace(kind="build_dataset", params='{"dataset": "zika-all"}', priority=0)

    with pytest.raises(SystemExit, match="zika-all .* cannot be built"):
        cli.run_enqueue(args)
    assert build_jobs(session) == []


def test_nothing_is_queued_before_the_interval_has_passed(session):
    dataset = scheduled(session, hours=24)
    add_genome(session, "Vietnam", 2019)
    build = past_build(session, dataset, started=hours_ago(23.9), inputs="0" * 64)

    assert enqueue_due_builds(session, NOW) == []

    # Đủ 24 giờ kể từ lúc lần build trước bắt đầu.
    build.created_at = hours_ago(24)
    session.get(Job, build.job_id).created_at = hours_ago(24)
    session.flush()
    assert len(enqueue_due_builds(session, NOW)) == 1


def test_nothing_is_queued_while_the_tree_would_be_built_from_the_same_samples(session):
    dataset = scheduled(session)
    kept = add_genome(session, "Vietnam", 2019)
    removed = add_genome(session, "Vietnam", 2020)
    build = past_build(session, dataset, started=hours_ago(240), inputs=current_hash(session, dataset))

    assert enqueue_due_builds(session, NOW) == []
    checks_made = []

    def due_after(change) -> bool:
        change()
        session.flush()
        # Mỗi lần xét cách lần trước một giờ: dataset vừa được thấy không đổi thì không bị tính lại sớm hơn (Phase 56).
        checks_made.append(None)
        queued = enqueue_due_builds(session, NOW + len(checks_made) * schedule.RECHECK_AFTER)
        # Coi như lần build đó đã xong từ lâu với đúng đầu vào mới, để xét thay đổi kế tiếp.
        for job in build_jobs(session):
            job.status, job.created_at = "succeeded", hours_ago(240)
        build.inputs_hash = current_hash(session, dataset)
        session.flush()
        return bool(queued)

    # Một mẫu mới, một mẫu bị ẩn, một ngày lấy mẫu được sửa: cây sẽ khác, nên phải dựng lại.
    assert due_after(lambda: add_genome(session, "Thailand", 2019))
    assert due_after(lambda: setattr(removed, "status", "hidden"))
    assert due_after(lambda: setattr(kept, "date_max", dt.date(2019, 3, 1)))
    # Đổi tỉnh của một mẫu chỉ đổi cột thuộc tính của bản publish, không đổi cây.
    assert not due_after(lambda: setattr(kept, "division_raw", "Hà Nội"))


@pytest.mark.parametrize("status", ["queued", "running"])
def test_a_build_that_is_waiting_or_running_is_not_doubled(session, status):
    dataset = scheduled(session)
    other = scheduled(session, slug="dengue-denv2", serotype="denv2", lineage="denv2")
    add_genome(session, "Vietnam", 2019)
    add_genome(session, "Vietnam", 2019, serotype="denv2")
    waiting = queue.enqueue(session, "build_dataset", {"dataset": dataset.slug})
    # Job đã chờ từ lâu (hàng đợi nghẽn): hạn đã qua, nên chỉ còn việc nó chưa xong là thứ cản lần build mới.
    waiting.status, waiting.created_at = status, hours_ago(240)
    session.flush()

    queued = enqueue_due_builds(session, NOW)

    # Job đang chờ của một dataset không cản dataset khác.
    assert [session.get(Job, job_id).params for job_id in queued] == [{"dataset": other.slug}]


def test_other_kinds_of_job_on_the_same_dataset_neither_block_a_build_nor_count_as_one(session):
    dataset = scheduled(session)
    add_genome(session, "Vietnam", 2019)
    # Sau mỗi build có một job gắn lại mẫu tạm mang cùng tham số `dataset`; nó có thể đang chờ, hoặc vừa chạy xong.
    queue.enqueue(session, "place_pending", {"dataset": dataset.slug})
    done = queue.enqueue(session, "place_pending", {"dataset": dataset.slug})
    done.status = "succeeded"
    session.flush()

    assert len(enqueue_due_builds(session, NOW)) == 1


def test_a_build_whose_job_is_gone_still_starts_the_interval(session):
    dataset = scheduled(session, hours=24)
    add_genome(session, "Vietnam", 2019)
    build = past_build(session, dataset, started=hours_ago(1), inputs="0" * 64)
    session.delete(session.get(Job, build.job_id))
    session.flush()

    assert enqueue_due_builds(session, NOW) == []


def test_a_build_that_failed_is_tried_again_at_the_next_interval(session):
    dataset = scheduled(session, hours=24)
    add_genome(session, "Vietnam", 2019)
    same = current_hash(session, dataset)
    past_build(session, dataset, started=hours_ago(72), inputs="0" * 64)
    past_build(session, dataset, started=hours_ago(25), inputs=same, published=False)

    # Lần gần nhất hỏng: build hiện hành vẫn là cây cũ, dựng từ đầu vào khác.
    assert len(enqueue_due_builds(session, NOW)) == 1


def test_a_job_that_failed_before_it_chose_samples_still_starts_the_interval(session):
    dataset = scheduled(session, hours=24)
    add_genome(session, "Vietnam", 2019)
    failed = queue.enqueue(session, "build_dataset", {"dataset": dataset.slug})
    failed.status, failed.created_at = "failed", hours_ago(1)
    session.flush()

    # Không có dòng build nào, nhưng vừa thử cách đây một giờ: không thử lại mỗi phút.
    assert enqueue_due_builds(session, NOW) == []

    failed.created_at = hours_ago(24)
    session.flush()
    assert len(enqueue_due_builds(session, NOW)) == 1


# --- Dựng ngay ---


def test_a_build_asked_for_by_hand_ignores_the_schedule_but_not_a_build_already_waiting(session):
    dataset = scheduled(session, hours=None)
    add_genome(session, "Vietnam", 2019)
    past_build(session, dataset, started=hours_ago(0.1), inputs=current_hash(session, dataset))

    job = request_build(session, dataset.slug)

    assert (job.kind, job.status, job.params) == ("build_dataset", "queued", {"dataset": dataset.slug})
    with pytest.raises(BuildAlreadyWaiting):
        request_build(session, dataset.slug)
    with pytest.raises(LookupError):
        request_build(session, "no-such-dataset")
    assert len([job for job in build_jobs(session) if job.status == "queued"]) == 1


def test_a_tree_the_workflow_cannot_make_cannot_be_asked_for_by_hand(session):
    dataset = scheduled(session, hours=None, slug="dengue-denv1-ns1", serotype="denv1", gene="NS1", lineage=None)
    add_genome(session, "Vietnam", 2019)

    with pytest.raises(NotBuildable, match="dengue-denv1-ns1"):
        request_build(session, dataset.slug)
    with pytest.raises(NotBuildable):
        cli.enqueue_job(session, "build_dataset", {"dataset": dataset.slug}, priority=0)
    assert build_jobs(session) == []


def test_the_enqueue_command_cannot_double_a_build_either(session):
    # Lệnh `python -m app.cli enqueue` là đường xếp job có từ trước khi có lịch; nó phải qua cùng một cửa.
    dataset = scheduled(session, hours=None)

    first = cli.enqueue_job(session, "build_dataset", {"dataset": dataset.slug}, priority=5)

    assert (first.params, first.priority, first.status) == ({"dataset": dataset.slug}, 5, "queued")
    with pytest.raises(BuildAlreadyWaiting):
        cli.enqueue_job(session, "build_dataset", {"dataset": dataset.slug}, priority=0)
    for params in ({"dataset": "no-such-dataset"}, {}, {"dataset": 7}):
        with pytest.raises(LookupError):
            cli.enqueue_job(session, "build_dataset", params, priority=0)
    for kind in ("build_dataset", "tool_versions"):
        with pytest.raises(ValueError, match="JSON object"):
            cli.enqueue_job(session, kind, ["dataset", dataset.slug], priority=0)
    assert len(build_jobs(session)) == 1
    other = cli.enqueue_job(session, "tool_versions", {"note": "x"}, priority=3)
    assert (other.kind, other.params, other.priority) == ("tool_versions", {"note": "x"}, 3)


def test_two_workers_checking_the_schedule_at_once_queue_one_build(committed, engine, monkeypatch):
    with committed.begin() as session:
        dataset = scheduled(session, slug="dengue-denv1-twice")
        add_genome(session, "Vietnam", 2019)
        slug = dataset.slug
    start = threading.Barrier(4)

    def slow_selection(session, dataset):
        # Giữ mọi bên ở giữa việc xét, sau khi đã thấy "chưa có job nào" và trước khi xếp job: không có khoá dòng
        # của dataset thì cả bốn bên cùng xếp.
        time.sleep(0.3)
        return select_samples(session, dataset)

    monkeypatch.setattr(schedule, "select_samples", slow_selection)

    def check(_: int) -> list[int]:
        with committed() as session:
            start.wait()
            queued = enqueue_due_builds(session, NOW)
            session.commit()
            return queued

    try:
        with ThreadPoolExecutor(max_workers=4) as pool:
            queued = [job_id for batch in pool.map(check, range(4)) for job_id in batch]
        with committed() as session:
            stored = build_jobs(session)

        assert len(queued) == 1
        assert [(job.id, job.params) for job in stored] == [(queued[0], {"dataset": slug})]
    finally:
        with engine.begin() as connection:
            connection.execute(text("TRUNCATE dataset_def, sample CASCADE"))


# --- Lịch nạp GenBank hằng ngày ---


def at(hour: int, minute: int = 0, day: int = 13) -> dt.datetime:
    return dt.datetime(2026, 10, day, hour, minute, tzinfo=dt.UTC)


def ingest_jobs(session) -> list[Job]:
    return list(session.scalars(select(Job).where(Job.kind == INGEST_JOB).order_by(Job.id)))


def past_ingest(session, created: dt.datetime, status: str) -> Job:
    job = Job(kind=INGEST_JOB, params={"pathogen": "dengue"}, status=status, created_at=created)
    session.add(job)
    session.flush()
    return job


@pytest.fixture
def dengue_only(monkeypatch):
    """Các test lịch nạp viết cho một mầm bệnh: chỉ dengue trong registry mà lịch đọc."""
    monkeypatch.setattr(schedule, "PATHOGENS", {"dengue": get_pathogen("dengue")})


def test_the_daily_ingest_is_queued_once_a_day_after_its_hour(session, dengue_only):
    yesterday = past_ingest(session, at(20, 0, day=12), "succeeded")
    assert enqueue_due_ingests(session, at(19, 59), 20) == []

    queued = enqueue_due_ingests(session, at(20, 0), 20)

    assert [(job.id, job.params) for job in ingest_jobs(session)] == [
        (yesterday.id, {"pathogen": "dengue"}),
        (queued[0], {"pathogen": "dengue"}),
    ]
    # Lượt xét kế tiếp, cùng ngày: không xếp thêm.
    assert enqueue_due_ingests(session, at(20, 1), 20) == []


def test_an_ingest_that_failed_today_is_not_retried_until_the_next_day(session, dengue_only):
    past_ingest(session, at(20, 0), "failed")

    assert enqueue_due_ingests(session, at(23, 59), 20) == []
    assert enqueue_due_ingests(session, at(19, 0, day=14), 20) == []
    assert len(enqueue_due_ingests(session, at(20, 0, day=14), 20)) == 1


def test_an_ingest_run_by_hand_before_the_hour_does_not_stand_in_for_the_daily_one(session, dengue_only):
    past_ingest(session, at(9, 0), "succeeded")

    assert len(enqueue_due_ingests(session, at(20, 0), 20)) == 1


def test_an_ingest_still_waiting_from_yesterday_blocks_another(session, dengue_only):
    past_ingest(session, at(21, 0, day=12), "queued")

    assert enqueue_due_ingests(session, at(20, 0), 20) == []


def test_the_daily_ingest_can_be_switched_off(session):
    assert enqueue_due_ingests(session, at(23, 0), None) == []
    assert ingest_jobs(session) == []


@pytest.mark.parametrize(("value", "expected"), [("", None), ("0", 0), ("23", 23)])
def test_the_ingest_hour_is_an_hour_of_the_day_or_nothing(monkeypatch, value, expected):
    monkeypatch.setenv("VS_INGEST_HOUR_UTC", value)
    assert Settings().ingest_hour_utc == expected


@pytest.mark.parametrize(("value", "expected"), [(None, True), ("off", False), ("false", False), ("on", True)])
def test_the_build_schedule_is_on_unless_switched_off(monkeypatch, value, expected):
    # Stack của test đầu-cuối tắt lịch dựng cây (Phase 51); stack chính để mặc định.
    if value is None:
        monkeypatch.delenv("VS_BUILD_SCHEDULE", raising=False)
    else:
        monkeypatch.setenv("VS_BUILD_SCHEDULE", value)
    assert Settings().build_schedule is expected


@pytest.mark.parametrize("value", ["24", "-1", "noon"])
def test_an_ingest_hour_outside_the_day_stops_the_services_from_starting(monkeypatch, value):
    monkeypatch.setenv("VS_INGEST_HOUR_UTC", value)
    with pytest.raises(ValidationError):
        Settings()


def test_two_workers_checking_the_ingest_schedule_at_once_queue_one_ingest(committed, monkeypatch, dengue_only):
    start = threading.Barrier(4)
    due = schedule._ingest_due

    def slow_check(session, pathogen, since, mark):
        # Mọi bên cùng thấy "chưa có job nào" rồi mới xếp: không có khoá thì cả bốn cùng xếp.
        answer = due(session, pathogen, since, mark)
        time.sleep(0.3)
        return answer

    monkeypatch.setattr(schedule, "_ingest_due", slow_check)

    def check(_: int) -> list[int]:
        with committed() as session:
            start.wait()
            queued = enqueue_due_ingests(session, at(20, 0), 20)
            session.commit()
            return queued

    with ThreadPoolExecutor(max_workers=4) as pool:
        queued = [job_id for batch in pool.map(check, range(4)) for job_id in batch]
    with committed() as session:
        assert [job.id for job in ingest_jobs(session)] == queued
    assert len(queued) == 1


def test_a_broken_build_schedule_does_not_hold_back_the_daily_ingest(session, monkeypatch, dengue_only):
    def broken(session, now):
        session.add(Job(kind="build_dataset", params={"dataset": "nua-voi"}))
        session.flush()
        raise RuntimeError("lỗi khi xét lịch build")

    monkeypatch.setattr(worker, "enqueue_due_builds", broken)

    worker.check_schedules(session, 0)

    assert len(ingest_jobs(session)) == 1
    # Phần dở của lịch build bị huỷ, không lọt vào cùng lần commit với việc nạp.
    assert build_jobs(session) == []


def test_with_the_build_schedule_off_only_the_ingest_is_checked(session, monkeypatch, dengue_only):
    checked = []
    monkeypatch.setattr(worker, "enqueue_due_builds", lambda session, now: checked.append(now))

    worker.check_schedules(session, 0, builds=False)

    assert checked == []
    assert len(ingest_jobs(session)) == 1


def test_every_pathogen_gets_its_own_ingest(session):
    enqueue_due_ingests(session, at(20, 0), 20)

    assert [job.params for job in ingest_jobs(session)] == [
        {"pathogen": "dengue"},
        {"pathogen": "measles"},
        {"pathogen": "rsv"},
        {"pathogen": "sars-cov-2"},
    ]


def test_a_weekly_source_is_ingested_once_a_week(session):
    weekly = Job(kind=INGEST_JOB, params={"pathogen": "sars-cov-2"}, status="succeeded", created_at=at(20, 0))
    session.add(weekly)
    session.flush()

    def queued_for_covid(day: int) -> bool:
        enqueue_due_ingests(session, at(20, 0, day=day), 20)
        return any(job.params == {"pathogen": "sars-cov-2"} and job.id != weekly.id for job in ingest_jobs(session))

    # Nguồn của SARS-CoV-2 nạp mỗi bảy ngày: ngày 14–19 không, ngày 20 thì có.
    assert [queued_for_covid(day) for day in range(14, 20)] == [False] * 6
    assert queued_for_covid(20) is True


def covid_ingests(session) -> list[Job]:
    return [job for job in ingest_jobs(session) if job.params == {"pathogen": "sars-cov-2"}]


@pytest.mark.parametrize("status", ["failed", "cancelled"])
def test_a_weekly_ingest_that_did_not_succeed_holds_back_only_the_rest_of_its_day(session, status):
    # Phase 69, B4: lần nạp hỏng của nguồn bảy ngày không chặn cả tuần; như nguồn hằng ngày, nó chờ tới mốc ngày sau.
    session.add(Job(kind=INGEST_JOB, params={"pathogen": "sars-cov-2"}, status=status, created_at=at(20, 0)))
    session.flush()

    enqueue_due_ingests(session, at(23, 59), 20)
    enqueue_due_ingests(session, at(19, 59, day=14), 20)
    assert len(covid_ingests(session)) == 1

    enqueue_due_ingests(session, at(20, 0, day=14), 20)
    assert len(covid_ingests(session)) == 2


def test_a_weekly_ingest_that_succeeded_after_a_failure_holds_the_rest_of_the_week(session):
    for day, status in ((13, "failed"), (14, "succeeded")):
        session.add(Job(kind=INGEST_JOB, params={"pathogen": "sars-cov-2"}, status=status, created_at=at(20, 0, day)))
    session.flush()

    for day in range(15, 21):
        enqueue_due_ingests(session, at(20, 0, day=day), 20)
    assert len(covid_ingests(session)) == 2

    enqueue_due_ingests(session, at(20, 0, day=21), 20)
    assert len(covid_ingests(session)) == 3


def test_a_weekly_ingest_still_waiting_holds_back_another_after_its_day(session):
    session.add(Job(kind=INGEST_JOB, params={"pathogen": "sars-cov-2"}, status="running", created_at=at(20, 0)))
    session.flush()

    enqueue_due_ingests(session, at(20, 0, day=15), 20)
    assert len(covid_ingests(session)) == 1


# --- Nạp bù (Phase 56, B6) ---


def test_an_ingest_missed_while_the_machine_was_off_is_caught_up_before_the_next_hour(session, dengue_only):
    # Máy tắt từ 19 giờ ngày 12 tới 10 giờ ngày 13 (UTC): lượt xét đầu tiên xếp lần nạp đã lỡ của ngày 12.
    past_ingest(session, at(20, 5, day=11), "succeeded")

    queued = enqueue_due_ingests(session, at(10, 0), 20)

    assert len(queued) == 1
    caught_up = session.get(Job, queued[0])
    caught_up.status, caught_up.created_at = "succeeded", at(10, 0)
    session.flush()
    # Không xếp lại trước giờ nạp; tới giờ thì là lần của hôm nay.
    assert enqueue_due_ingests(session, at(19, 59), 20) == []
    assert len(enqueue_due_ingests(session, at(20, 0), 20)) == 1


def test_an_ingest_of_yesterday_evening_stands_until_today_s_hour(session, dengue_only):
    past_ingest(session, at(20, 1, day=12), "failed")

    assert enqueue_due_ingests(session, at(0, 30), 20) == []
    assert enqueue_due_ingests(session, at(19, 59), 20) == []


def test_a_weekly_source_missed_is_caught_up_once(session):
    weekly = Job(kind=INGEST_JOB, params={"pathogen": "sars-cov-2"}, status="succeeded", created_at=at(20, 0, day=5))
    session.add(weekly)
    session.flush()

    def covid_jobs() -> int:
        return sum(job.params == {"pathogen": "sars-cov-2"} for job in ingest_jobs(session))

    # Mốc của ngày 12 lúc 20 giờ, lùi sáu ngày: lần nạp ngày 5 đã quá bảy ngày.
    enqueue_due_ingests(session, at(10, 0), 20)
    assert covid_jobs() == 2
    enqueue_due_ingests(session, at(20, 0), 20)
    assert covid_jobs() == 2


# --- Lưu lượt xét lịch (Phase 56, B5) ---


def checks(session) -> dict[str, tuple[str, str | None]]:
    rows = session.execute(
        select(DatasetDef.slug, ScheduleCheck.outcome, ScheduleCheck.inputs_hash).join(
            ScheduleCheck, ScheduleCheck.dataset_id == DatasetDef.id
        )
    )
    return {slug: (outcome, digest) for slug, outcome, digest in rows}


@pytest.fixture
def counted(monkeypatch):
    """Đếm số lần lịch tính lại tập mẫu."""
    calls = []
    real = schedule.select_samples

    def counting(session, dataset):
        calls.append(dataset.slug)
        return real(session, dataset)

    monkeypatch.setattr(schedule, "select_samples", counting)
    return calls


def test_every_pass_records_what_it_found_for_each_scheduled_dataset(session, counted):
    queued = scheduled(session, slug="dengue-denv1")
    unchanged = scheduled(session, slug="dengue-denv2", serotype="denv2", lineage="denv2")
    empty = scheduled(session, slug="dengue-denv3", serotype="denv3", lineage="denv3")
    soon = scheduled(session, slug="dengue-denv4", serotype="denv4", lineage="denv4")
    waiting = scheduled(session, slug="dengue-all", serotype="all", lineage=None)
    scheduled(session, None, slug="dengue-denv1-e", gene="E", lineage=None)  # không có lịch: không có dòng
    add_genome(session, "Vietnam", 2019)
    add_genome(session, "Vietnam", 2019, serotype="denv2")
    past_build(session, unchanged, started=hours_ago(30), inputs=current_hash(session, unchanged))
    past_build(session, soon, started=hours_ago(1), inputs="x" * 64)
    queue.enqueue(session, "build_dataset", {"dataset": waiting.slug})

    enqueue_due_builds(session, NOW)

    found = checks(session)
    assert {slug: outcome for slug, (outcome, _) in found.items()} == {
        queued.slug: "queued",
        unchanged.slug: "unchanged",
        empty.slug: "no_samples",
        soon.slug: "too_soon",
        waiting.slug: "waiting",
    }
    assert found[queued.slug][1] == current_hash(session, queued)
    assert found[unchanged.slug][1] == current_hash(session, unchanged)
    assert found[empty.slug][1] is None


def test_a_dataset_found_unchanged_is_not_worked_out_again_for_an_hour(session, counted):
    dataset = scheduled(session)
    add_genome(session, "Vietnam", 2019)
    past_build(session, dataset, started=hours_ago(30), inputs=current_hash(session, dataset))
    counted.clear()

    enqueue_due_builds(session, NOW)
    enqueue_due_builds(session, NOW + dt.timedelta(minutes=59))
    assert counted == [dataset.slug]
    seen = session.scalar(select(ScheduleCheck.checked_at))
    assert seen == NOW + dt.timedelta(minutes=59)

    # Sau một giờ thì tính lại, và thấy mẫu mới.
    add_genome(session, "Vietnam", 2020)
    queued = enqueue_due_builds(session, NOW + dt.timedelta(minutes=60))
    assert counted == [dataset.slug, dataset.slug]
    assert len(queued) == 1
    assert checks(session)[dataset.slug][0] == "queued"


def test_a_dataset_without_samples_is_also_left_alone_for_an_hour(session, counted):
    dataset = scheduled(session)

    enqueue_due_builds(session, NOW)
    enqueue_due_builds(session, NOW + dt.timedelta(minutes=30))

    assert counted == [dataset.slug]
    assert checks(session)[dataset.slug] == ("no_samples", None)


def test_a_dataset_the_workflow_cannot_build_is_recorded_as_such(session):
    add_pathogen(session, "zika")
    dataset = scheduled(session, slug="zika-all", pathogen="zika", serotype="all", lineage=None)

    enqueue_due_builds(session, NOW)

    assert checks(session)[dataset.slug] == ("not_buildable", None)


def test_a_held_schedule_records_nothing(session):
    dataset = scheduled(session)
    add_genome(session, "Vietnam", 2019)
    schedule.hold_schedule(session, NOW, 30, "bảo trì")

    assert enqueue_due_builds(session, NOW) == []
    assert checks(session) == {}
    assert dataset.id is not None
