"""Xoá mẫu nộp chưa vào build nào (Phase 59, `specs/SPEC-cong-cu-nguoi-nop.md`, C1–C3)."""

# Fixture dùng lại từ module test khác (`two_labs`) đứng trong tham số của test: ruff coi là định nghĩa lại.
# ruff: noqa: F811

import threading

import pytest
from sqlalchemy import delete, func, select, text, update

from app.build.inputs import start_build
from app.build.selection import choose, select_samples
from app.models import (
    AppUser,
    AuditLog,
    Base,
    Build,
    BuildSample,
    DatasetDef,
    Job,
    Lab,
    Sample,
    SamplePlacement,
    Submission,
    SubmissionOutcome,
)
from app.operations import jobs
from app.submissions import placement, service
from tests.test_labs import BROWSER, log_in, make_lab, member, submit_as, two_labs  # noqa: F401
from tests.test_submissions_api import (  # noqa: F401 (`prepared` là fixture tự dùng)
    aligned,
    dated_sample,
    make_dataset,
    place,
    prepared,
)


def accepted(session, client, user, *, publish: bool = False) -> Sample:
    """Mẫu đã đạt, job kiểm tra đã xong, do `user` nộp."""
    sample = submit_as(session, client, user, publish=publish)
    aligned(session, sample)
    return sample


def rows_pointing_at(session, sample_id: int) -> dict[str, int]:
    """Số dòng của mọi bảng có khoá ngoại tới `sample.id`, đọc từ metadata (bảng mới sau này cũng được đếm)."""
    found = {}
    for table in Base.metadata.sorted_tables:
        for column in table.columns:
            if any(key.column.table.name == "sample" for key in column.foreign_keys):
                found[f"{table.name}.{column.name}"] = session.scalar(
                    select(func.count()).select_from(table).where(column == sample_id)
                )
    return found


# --- C1: ai xoá được, cái gì mất ---


def test_a_lab_deletes_a_sample_that_never_entered_a_build_with_everything_hanging_from_it(session, client, two_labs):
    dataset = make_dataset(session)
    build = Build(dataset_id=dataset.id, inputs_hash="x")
    session.add(build)
    session.flush()
    sample = accepted(session, client, two_labs["a1"])
    place(session, sample, build)
    session.add(SubmissionOutcome(sample_id=sample.id, dataset_id=dataset.id, reason="no_room"))
    job_id = session.scalar(select(Submission.job_id).where(Submission.sample_id == sample.id))
    session.flush()
    assert set(rows_pointing_at(session, sample.id).values()) != {0}
    internal_id, sample_id = sample.internal_id, sample.id

    log_in(client, two_labs["a2"])
    response = client.delete(f"/api/submissions/{internal_id}", headers=BROWSER)

    assert response.status_code == 204
    session.expire_all()
    assert session.get(Sample, sample_id) is None
    assert set(rows_pointing_at(session, sample_id).values()) == {0}
    # Job kiểm tra còn lại cho nhật ký của worker.
    assert session.get(Job, job_id) is not None
    logged = session.scalars(select(AuditLog).where(AuditLog.action == "sample_deleted")).one()
    assert (logged.actor_id, logged.subject) == (two_labs["a2"].id, f"sample:{internal_id}")
    # Không ghi tên mẫu hay metadata: chỉ ai xoá và phòng nào.
    assert logged.detail == {"by": "lab", "lab_id": two_labs["a"].id}
    assert client.get(f"/api/submissions/{internal_id}").status_code == 404


def test_an_administrator_deletes_a_sample_of_any_lab(session, client, two_labs):
    admin = member(session, "admin@example.org", None, role="admin")
    sample = accepted(session, client, two_labs["b1"], publish=True)

    log_in(client, admin)
    assert client.delete(f"/api/submissions/{sample.internal_id}", headers=BROWSER).status_code == 204
    logged = session.scalars(select(AuditLog.detail).where(AuditLog.action == "sample_deleted")).one()
    assert logged == {"by": "admin", "lab_id": two_labs["b"].id}


# --- C2: từ chối ---


def test_another_lab_a_guest_and_a_request_without_the_browser_header_delete_nothing(session, client, two_labs):
    sample = accepted(session, client, two_labs["a1"])
    path = f"/api/submissions/{sample.internal_id}"

    assert client.delete(path).status_code == 403  # thiếu header chống CSRF
    log_in(client, two_labs["b1"])
    response = client.delete(path, headers=BROWSER)
    assert (response.status_code, response.json()["error"]["code"]) == (404, "SUBMISSION_NOT_FOUND")
    client.cookies.clear()
    assert client.delete(path, headers=BROWSER).status_code == 401
    session.expire_all()
    assert session.get(Sample, sample.id) is not None
    assert session.scalars(select(AuditLog).where(AuditLog.action == "sample_deleted")).all() == []


def test_a_genbank_sample_cannot_be_deleted_even_by_an_administrator(session, client):
    admin = member(session, "admin@example.org", None, role="admin")
    genbank = dated_sample(session, source="genbank", accession="OQ000001")

    log_in(client, admin)
    response = client.delete(f"/api/submissions/{genbank.internal_id}", headers=BROWSER)

    assert response.status_code == 404
    assert session.get(Sample, genbank.id) is not None


def test_a_sample_still_being_checked_is_not_deleted(session, client, two_labs):
    sample = submit_as(session, client, two_labs["a1"])  # job kiểm tra còn chờ

    response = client.delete(f"/api/submissions/{sample.internal_id}", headers=BROWSER)

    assert (response.status_code, response.json()["error"]["code"]) == (409, "SAMPLE_BEING_CHECKED")
    assert session.get(Sample, sample.id) is not None


def test_a_sample_named_by_any_waiting_job_is_not_deleted(session, client, two_labs):
    sample = accepted(session, client, two_labs["a1"])
    # Một job khác (không phải job của lần nộp) còn chờ và nói tới mẫu này.
    session.add(Job(kind="ingest_sample", params={"sample_id": sample.id}, status="queued"))
    session.flush()

    response = client.delete(f"/api/submissions/{sample.internal_id}", headers=BROWSER)

    assert (response.status_code, response.json()["error"]["code"]) == (409, "SAMPLE_BEING_CHECKED")


def test_a_waiting_job_whose_sample_id_is_not_a_number_does_not_break_a_deletion(session, client, two_labs):
    # Review P59 pha 2, phát hiện 3: job xếp tay có `sample_id` là chuỗi; ép mọi dòng sang số thì mọi lần xoá ra 500.
    sample = accepted(session, client, two_labs["a1"])
    session.add(Job(kind="hand_queued", params={"sample_id": "S0000001"}, status="queued"))
    session.add(Job(kind="hand_queued", params={"sample_id": 1.5}, status="queued"))
    session.flush()

    response = client.delete(f"/api/submissions/{sample.internal_id}", headers=BROWSER)

    assert response.status_code == 204


@pytest.mark.parametrize("current", [True, False])
def test_a_sample_that_entered_any_build_is_not_deleted(session, client, two_labs, current):
    dataset = make_dataset(session)
    sample = accepted(session, client, two_labs["a1"], publish=True)
    build = Build(dataset_id=dataset.id, inputs_hash="x", is_current=current)
    session.add(build)
    session.flush()
    session.add(BuildSample(build_id=build.id, sample_id=sample.id, role="home"))
    session.flush()

    response = client.delete(f"/api/submissions/{sample.internal_id}", headers=BROWSER)

    assert (response.status_code, response.json()["error"]["code"]) == (409, "SAMPLE_IN_A_BUILD")
    assert session.get(Sample, sample.id) is not None


def test_retrying_the_check_of_a_deleted_sample_is_refused(session, client, two_labs):
    admin = member(session, "admin@example.org", None, role="admin")
    sample = accepted(session, client, two_labs["a1"])
    job_id = session.scalar(select(Submission.job_id).where(Submission.sample_id == sample.id))
    session.execute(update(Job).where(Job.id == job_id).values(status="failed"))
    session.flush()
    assert client.delete(f"/api/submissions/{sample.internal_id}", headers=BROWSER).status_code == 204

    with pytest.raises(jobs.SampleGone):
        jobs.retry(session, admin, job_id)


# --- C3: đồng thời ---


def _cleanup(committed, user_ids, lab_ids, dataset_ids):
    with committed() as cleanup:
        cleanup.execute(
            delete(BuildSample).where(
                BuildSample.build_id.in_(select(Build.id).where(Build.dataset_id.in_(dataset_ids)))
            )
        )
        cleanup.execute(delete(Build).where(Build.dataset_id.in_(dataset_ids)))
        cleanup.execute(delete(DatasetDef).where(DatasetDef.id.in_(dataset_ids)))
        samples = select(Submission.sample_id).where(Submission.lab_id.in_(lab_ids))
        jobs_of = select(Submission.job_id).where(Submission.lab_id.in_(lab_ids))
        job_ids = list(cleanup.scalars(jobs_of))
        cleanup.execute(delete(Sample).where(Sample.id.in_(samples)))
        cleanup.execute(delete(Job).where(Job.id.in_([job for job in job_ids if job is not None])))
        cleanup.execute(delete(AuditLog).where(AuditLog.actor_id.in_(user_ids)))
        cleanup.execute(delete(AuditLog).where(AuditLog.action.in_(["sample_deleted", "user_created", "lab_created"])))
        cleanup.execute(delete(AppUser).where(AppUser.id.in_(user_ids)))
        cleanup.execute(delete(Lab).where(Lab.id.in_(lab_ids)))
        cleanup.commit()


def _published_sample(session, user) -> Sample:
    """Mẫu nộp đã công bố, đã đạt, đủ điều kiện vào cây DENV1, của phòng của `user`.

    Không qua `service.submit`: test chạy trên kết nối đã commit, mà danh mục tỉnh do fixture tự dùng nạp nằm trong một
    transaction chưa commit (nạp lại ở đây thì chờ nó mãi).
    """
    import hashlib

    from app.models import SampleSequence
    from tests.test_submissions_api import GENOME

    sample = dated_sample(session, source="submission", accession=None, meta={"E_coverage": 1.0})
    session.add(
        SampleSequence(
            sample_id=sample.id, sequence=GENOME, length=len(GENOME), sha256=hashlib.sha256(GENOME.encode()).hexdigest()
        )
    )
    session.add(Submission(sample_id=sample.id, submitter_id=user.id, lab_id=user.lab_id))
    session.flush()
    aligned(session, sample)
    return sample


def test_deleting_while_a_build_is_choosing_waits_then_finds_the_sample_in_the_build(committed):
    with committed() as setup:
        lab = make_lab(setup, "Phòng xoá khi chọn")
        user = member(setup, "deleter@example.org", lab)
        dataset = make_dataset(setup, "dengue-denv1-race", "denv1")
        sample = _published_sample(setup, user)
        setup.commit()
        ids = {
            "user": user.id,
            "lab": lab.id,
            "dataset": dataset.id,
            "sample": sample.id,
            "internal": sample.internal_id,
        }
    done = threading.Event()
    outcome = {}
    try:
        with committed() as builder:
            # `choose` giữ khoá chọn mẫu tới commit của bước chọn mẫu.
            chosen = choose(builder, builder.get(DatasetDef, ids["dataset"]))
            assert ids["sample"] in {choice.sample_id for choice in chosen.choices}

            def remove():
                with committed() as other:
                    try:
                        service.delete_submission(other, other.get(AppUser, ids["user"]), ids["internal"])
                        other.commit()
                        outcome["result"] = "deleted"
                    except service.InABuild:
                        outcome["result"] = "in a build"
                done.set()

            deleter = threading.Thread(target=remove)
            deleter.start()
            assert not done.wait(0.5)  # lần xoá chờ bước chọn mẫu
            start_build(builder, builder.get(DatasetDef, ids["dataset"]), None, chosen)
            builder.commit()
            deleter.join(5)
        assert outcome == {"result": "in a build"}
    finally:
        _cleanup(committed, [ids["user"]], [ids["lab"]], [ids["dataset"]])


def test_a_build_choosing_after_a_deletion_does_not_see_the_sample(committed):
    with committed() as setup:
        lab = make_lab(setup, "Phòng xoá trước")
        user = member(setup, "first@example.org", lab)
        dataset = make_dataset(setup, "dengue-denv1-race", "denv1")
        sample = _published_sample(setup, user)
        other = dated_sample(setup)  # để bước chọn mẫu còn mẫu
        setup.commit()
        ids = {
            "user": user.id,
            "lab": lab.id,
            "dataset": dataset.id,
            "sample": sample.id,
            "internal": sample.internal_id,
        }
        other_id = other.id
    try:
        with committed() as remover:
            service.delete_submission(remover, remover.get(AppUser, ids["user"]), ids["internal"])
            chosen = threading.Event()
            seen = {}

            def build():
                with committed() as builder:
                    selection = choose(builder, builder.get(DatasetDef, ids["dataset"]))
                    seen["ids"] = {choice.sample_id for choice in selection.choices}
                chosen.set()

            builder_thread = threading.Thread(target=build)
            builder_thread.start()
            assert not chosen.wait(0.5)  # bước chọn mẫu chờ lần xoá
            remover.commit()
            builder_thread.join(5)
        assert ids["sample"] not in seen["ids"]
    finally:
        with committed() as cleanup:
            cleanup.execute(delete(Sample).where(Sample.id == other_id))
            cleanup.commit()
        _cleanup(committed, [ids["user"]], [ids["lab"]], [ids["dataset"]])


def test_two_deletions_of_one_sample_at_once_give_one_deletion_and_one_not_found(committed):
    with committed() as setup:
        lab = make_lab(setup, "Phòng xoá hai lần")
        user = member(setup, "twice@example.org", lab)
        sample = _published_sample(setup, user)
        setup.commit()
        ids = {"user": user.id, "lab": lab.id, "internal": sample.internal_id}
    results = []
    try:
        with committed() as first:
            service.delete_submission(first, first.get(AppUser, ids["user"]), ids["internal"])
            finished = threading.Event()

            def again():
                with committed() as second:
                    try:
                        service.delete_submission(second, second.get(AppUser, ids["user"]), ids["internal"])
                        second.commit()
                        results.append("deleted")
                    except LookupError:
                        results.append("not found")
                finished.set()

            thread = threading.Thread(target=again)
            thread.start()
            assert not finished.wait(0.5)
            first.commit()
            thread.join(5)
        assert results == ["not found"]
    finally:
        _cleanup(committed, [ids["user"]], [ids["lab"]], [])


def test_a_placing_job_skips_a_sample_deleted_under_it_without_failing(
    session, client, two_labs, tmp_path, monkeypatch
):
    # Job gắn tạm đọc danh sách mẫu rồi gắn từng mẫu; mẫu bị xoá giữa chừng thì bỏ qua, job không hỏng.
    from app.config import settings
    from tests.test_submissions_api import placing, published

    monkeypatch.setattr(settings, "data_dir", str(tmp_path))
    dataset = make_dataset(session)
    build = published(session, dataset, tmp_path, [dated_sample(session), dated_sample(session)])
    both = {accepted(session, client, two_labs["a1"]).id, accepted(session, client, two_labs["a1"]).id}
    placed = []

    def place_on_build(context, lineage, dataset, build, sample, *, name):
        # Lúc gắn mẫu thứ nhất, mẫu kia bị xoá như bởi một request khác.
        if not placed:
            (other,) = both - {sample.id}
            context.session.execute(delete(Sample).where(Sample.id == other))
        placed.append(sample.id)
        place(context.session, sample, build)
        return placement.Placement(parent_node="NODE_0000000", branch_node=None, attach_div=0.01, div=0.02)

    monkeypatch.setattr(placement, "place_on_build", place_on_build)

    result = placement.place_pending(placing(session, tmp_path, "place_pending", {"dataset": "dengue-denv1"}))

    assert (result["placed"], result["unplaced"], result["gone"]) == (1, 0, 1)
    assert (
        session.scalars(select(SamplePlacement.sample_id).where(SamplePlacement.build_id == build.id)).all() == placed
    )


def _advisory_locks_held(session) -> int:
    query = "SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid()"
    return session.scalar(text(query))


def test_the_schedule_reads_the_selection_without_holding_the_selection_lock(session):
    # Review P59 pha 2, phát hiện 1: lượt xét lịch chọn mẫu cho mọi dataset trong một transaction; giữ khoá chọn mẫu ở
    # đó thì ẩn, hiện, xoá mẫu chờ cả lượt. Chỉ bước chọn mẫu của job dựng cây giữ khoá.
    dataset = make_dataset(session)
    before = _advisory_locks_held(session)

    select_samples(session, dataset)
    assert _advisory_locks_held(session) == before

    choose(session, dataset)
    assert _advisory_locks_held(session) == before + 1


def test_a_deletion_does_not_wait_for_a_placing_job_running_nextclade(committed, tmp_path, monkeypatch):
    # Review P59 pha 2, phát hiện 2: job gắn tạm không giữ khoá dòng mẫu suốt lần chạy Nextclade (vài chục giây); mẫu
    # bị xoá trong lúc đó thì lần ghi chỗ gắn hỏng vì khoá ngoại, và job coi là mẫu đã bị xoá, không hỏng.
    from app.config import settings
    from tests.test_submissions_api import placing, published

    monkeypatch.setattr(settings, "data_dir", str(tmp_path))
    with committed() as setup:
        lab = make_lab(setup, "Phòng xoá khi gắn")
        user = member(setup, "placing@example.org", lab)
        dataset = make_dataset(setup, "dengue-denv1-race", "denv1")
        context_samples = [dated_sample(setup), dated_sample(setup)]
        published(setup, dataset, tmp_path, context_samples)
        sample = _published_sample(setup, user)
        setup.commit()
        ids = {
            "user": user.id,
            "lab": lab.id,
            "dataset": dataset.id,
            "internal": sample.internal_id,
            "context": [one.id for one in context_samples],
        }
    outcome = {}

    def place_on_build(context, lineage, dataset, build, sample, *, name):
        def remove():
            with committed() as other:
                other.execute(text("SET LOCAL lock_timeout = '2s'"))
                try:
                    service.delete_submission(other, other.get(AppUser, ids["user"]), ids["internal"])
                    other.commit()
                    outcome["result"] = "deleted"
                except Exception as error:  # noqa: BLE001 (ghi lại để so)
                    outcome["result"] = type(error).__name__

        deleter = threading.Thread(target=remove)
        deleter.start()
        deleter.join(10)
        place(context.session, sample, build)  # mẫu đã bị xoá: khoá ngoại hỏng
        return placement.Placement(parent_node="NODE_0000000", branch_node=None, attach_div=0.01, div=0.02)

    monkeypatch.setattr(placement, "place_on_build", place_on_build)
    try:
        with committed() as worker:
            result = placement.place_pending(
                placing(worker, tmp_path, "place_pending", {"dataset": "dengue-denv1-race"})
            )
        assert outcome == {"result": "deleted"}
        assert (result["placed"], result["unplaced"], result["gone"]) == (0, 0, 1)
    finally:
        _cleanup(committed, [ids["user"]], [ids["lab"]], [ids["dataset"]])  # build trước: `build_sample` trỏ tới mẫu
        with committed() as cleanup:
            cleanup.execute(delete(Sample).where(Sample.id.in_(ids["context"])))
            cleanup.commit()
