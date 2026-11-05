"""Quyền theo phòng xét nghiệm (Phase 58, `specs/SPEC-quyen-lab.md`)."""

import datetime as dt
import hashlib
import json
import threading

import pytest
from sqlalchemy import delete, select, text
from sqlalchemy.exc import IntegrityError

from app.accounts import labs
from app.accounts import service as accounts
from app.config import settings
from app.jobs import queue
from app.jobs.steps import JobContext
from app.models import AppUser, AuditLog, BuildSample, Job, Lab, Sample, Submission
from app.submissions import placement, service
from app.submissions.ingest import ingest_sample
from tests.test_submissions_api import (  # noqa: F401 (`prepared` là fixture tự dùng)
    BROWSER,
    GENOME,
    PASSWORD,
    aligned,
    dated_sample,
    fake_placing,
    identical,
    make_dataset,
    place,
    placed_samples,
    placing,
    prepared,
    published,
    submit,
    submitted,
    with_sequence,
)


@pytest.fixture
def data_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_dir", str(tmp_path))
    return tmp_path


def make_lab(session, name: str) -> Lab:
    return labs.create_lab(session, None, name)


def member(session, email: str, lab: Lab | None, role: str = "submitter") -> AppUser:
    return accounts.create_user(
        session,
        email=email,
        display_name=f"Người {email}",
        password=PASSWORD,
        role=role,
        lab_id=lab.id if lab else None,
    )


def log_in(client, user: AppUser) -> None:
    client.cookies.clear()
    response = client.post("/api/auth/login", json={"email": user.email, "password": PASSWORD}, headers=BROWSER)
    assert response.status_code == 200


@pytest.fixture
def two_labs(session, client):
    """Phòng A có hai người, phòng B có một người; chưa ai đăng nhập."""
    lab_a, lab_b = make_lab(session, "Viện Pasteur Nha Trang"), make_lab(session, "Viện Vệ sinh Dịch tễ")
    return {
        "a": lab_a,
        "b": lab_b,
        "a1": member(session, "a1@example.org", lab_a),
        "a2": member(session, "a2@example.org", lab_a),
        "b1": member(session, "b1@example.org", lab_b),
    }


def genome_of(session, user: AppUser, name: str) -> Sample:
    """Mẫu chưa công bố, đã đạt, mang chuỗi `GENOME`, do `user` nộp."""
    sample = service.submit(
        session,
        user,
        display_name=name,
        collection_date="2024-01-15",
        unit_code="vn63:ha-noi",
        host=None,
        fasta=f">x\n{GENOME}\n",
        today=dt.date(2026, 1, 1),
        allow_identical=True,
        publish=False,
    )
    sample.status = "accepted"
    session.flush()
    return sample


def submit_as(session, client, user: AppUser, *, publish: bool = False) -> Sample:
    log_in(client, user)
    return submitted(session, client, publish=publish)


# --- L2: dữ liệu ---


def test_a_lab_name_is_one_lab_whatever_its_case_or_the_way_its_marks_are_composed(session):
    make_lab(session, "Viện Pasteur")

    for same in ("viện pasteur", "VIỆN PASTEUR", "Viện Pasteur", "  Viện Pasteur  "):
        with pytest.raises(labs.LabTaken):
            make_lab(session, same)
    assert make_lab(session, "  Viện Pasteur HCM ").name == "Viện Pasteur HCM"


@pytest.mark.parametrize("name", ["", "   ", "x" * 101, "Phòng\tA", "Phòng\nA"])
def test_a_lab_needs_a_readable_name(session, name):
    with pytest.raises(labs.InvalidLabName):
        make_lab(session, name)


def test_the_longest_name_still_fits_its_comparison_key(session):
    # Review pha 2 (phát hiện 1): `name_key` là String(400). Một ký tự sau NFC rồi casefold dài nhiều nhất 3 ký tự
    # (đã quét mọi code point), nên tên 100 ký tự cho khoá nhiều nhất 300 ký tự.
    lab = make_lab(session, "ﬃ" * 100)

    assert (len(lab.name), len(lab.name_key)) == (100, 300)


def test_the_database_refuses_a_submitter_without_a_lab_but_not_an_administrator(session):
    member(session, "admin@example.org", None, role="admin")
    session.execute(
        text(
            "INSERT INTO app_user (email, display_name, password_hash, role) "
            "VALUES ('x@example.org', 'x', 'h', 'admin')"
        )
    )
    with pytest.raises(IntegrityError), session.begin_nested():
        session.execute(
            text(
                "INSERT INTO app_user (email, display_name, password_hash, role) "
                "VALUES ('y@example.org', 'y', 'h', 'submitter')"
            )
        )


def test_a_lab_with_accounts_or_samples_cannot_be_deleted(session, client, two_labs):
    with pytest.raises(IntegrityError), session.begin_nested():
        session.execute(delete(Lab).where(Lab.id == two_labs["a"].id))
    empty = make_lab(session, "Phòng trống")
    session.execute(delete(Lab).where(Lab.id == empty.id))


def test_a_submitter_created_without_a_lab_gets_a_lab_of_their_own_named_by_the_account(session):
    first = accounts.create_user(session, email="one@example.org", display_name="Nguyễn Văn A", password=PASSWORD)
    lab = session.get(Lab, first.lab_id)

    # Tên của phòng đi vào bản publish công khai: không lấy tên hay email của người dùng.
    assert lab.name == f"Phòng {first.id}"
    make_lab(session, f"Phòng {first.id + 1}")
    second = accounts.create_user(session, email="two@example.org", display_name="B", password=PASSWORD)
    assert session.get(Lab, second.lab_id).name == f"Phòng {second.id}-2"
    admin = accounts.create_user(session, email="ad@example.org", display_name="C", password=PASSWORD, role="admin")
    assert admin.lab_id is None


# --- L3, L4: ai thấy, ai sửa ---


def test_people_of_one_lab_see_the_samples_of_each_other_and_other_labs_do_not(session, client, two_labs):
    sample = submit_as(session, client, two_labs["a1"])

    log_in(client, two_labs["a2"])
    listed = client.get("/api/submissions").json()
    assert [item["internalId"] for item in listed["items"]] == [sample.internal_id]
    assert listed["items"][0]["submitterName"] == "Người a1@example.org"
    assert listed["items"][0]["labName"] == "Viện Pasteur Nha Trang"
    assert client.get(f"/api/submissions/{sample.internal_id}").status_code == 200

    log_in(client, two_labs["b1"])
    assert client.get("/api/submissions").json()["items"] == []
    response = client.get(f"/api/submissions/{sample.internal_id}")
    assert (response.status_code, response.json()["error"]["code"]) == (404, "SUBMISSION_NOT_FOUND")


def test_people_of_one_lab_can_correct_and_publish_the_samples_of_each_other(session, client, two_labs):
    sample = submit_as(session, client, two_labs["a1"])
    aligned(session, sample)
    path = f"/api/submissions/{sample.internal_id}"
    change = {"displayName": "Đổi tên", "collectionDate": "2024-01-15", "unitCode": "vn63:ha-noi", "host": None}

    log_in(client, two_labs["b1"])
    assert client.patch(path, json=change, headers=BROWSER).status_code == 404
    assert client.post(f"{path}/publish", headers=BROWSER).status_code == 404

    log_in(client, two_labs["a2"])
    assert client.patch(path, json=change, headers=BROWSER).status_code == 200
    assert client.post(f"{path}/publish", headers=BROWSER).status_code == 204
    session.refresh(sample)
    assert (sample.display_name, sample.published_at is not None) == ("Đổi tên", True)
    logged = session.scalars(select(AuditLog.detail).where(AuditLog.action == "sample_published")).one()
    assert logged == {"by": "lab"}


def test_an_administrator_outside_the_lab_publishes_its_samples_but_does_not_correct_them(session, client, two_labs):
    admin = member(session, "admin@example.org", None, role="admin")
    sample = submit_as(session, client, two_labs["a1"])
    aligned(session, sample)
    path = f"/api/submissions/{sample.internal_id}"
    change = {"displayName": "Đổi", "collectionDate": "2024-01-15", "unitCode": "vn63:ha-noi", "host": None}

    log_in(client, admin)
    assert client.get(path).status_code == 200
    assert [item["labName"] for item in client.get("/api/submissions?scope=all").json()["items"]] == [
        "Viện Pasteur Nha Trang"
    ]
    assert client.patch(path, json=change, headers=BROWSER).status_code == 403
    assert client.post(f"{path}/publish", headers=BROWSER).status_code == 204


def test_unpublished_provisional_tips_are_seen_by_the_whole_lab_and_by_nobody_else(session, client, two_labs, data_dir):
    dataset = make_dataset(session)
    build = published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    shown = submit_as(session, client, two_labs["a1"])
    hidden = submit_as(session, client, two_labs["a1"])
    for sample in (shown, hidden):
        aligned(session, sample)
        place(session, sample, build)
    hidden.status = "hidden"
    session.flush()
    path = "/api/datasets/dengue-denv1/placements?scope=mine"

    log_in(client, two_labs["a2"])
    assert [tip["internalId"] for tip in client.get(path).json()["items"]] == [shown.internal_id]
    log_in(client, two_labs["b1"])
    assert client.get(path).json()["items"] == []


# --- L5: chuỗi giống hệt ---


def test_an_identical_sequence_names_the_samples_of_my_lab_but_never_the_unpublished_ones_of_another(
    session, client, two_labs
):
    fasta = f">x\n{GENOME}\n"
    mine = genome_of(session, two_labs["a1"], "Của phòng A")
    genome_of(session, two_labs["b1"], "Của phòng B")

    log_in(client, two_labs["a2"])
    error = identical(submit(client, fasta=fasta))
    assert error["matchCount"] == 1
    assert [(match["mine"], match["internalId"]) for match in error["matches"]] == [(True, mine.internal_id)]
    batch = client.post(
        "/api/submissions/batch",
        json={
            "fasta": fasta.replace(">x", ">mot"),
            "metadata": "name\tcollection_date\tprovince\nmot\t2024-01-15\tvn63:ha-noi\n",
            "publish": False,
        },
        headers=BROWSER,
    )
    (item,) = batch.json()["items"]
    assert (item["status"], item["matchCount"]) == ("identical", 1)


def test_an_administrator_without_a_lab_is_told_only_about_public_samples(session, client, two_labs):
    admin = member(session, "admin@example.org", None, role="admin")
    with_sequence(dated_sample(session, source="genbank", accession="OQ000001"))
    genome_of(session, two_labs["a1"], "Chưa công bố")

    matches, total = service.identical_samples(session, admin, hashlib.sha256(GENOME.encode()).hexdigest())

    # Mẫu GenBank không có dòng `submission`: so `lab_id IS NULL` thì nó thành "của phòng" của người không có phòng.
    assert total == 1
    assert [(match["mine"], match["internal_id"]) for match in matches] == [(False, None)]


# --- L6: chuyển phòng, nộp khi không có phòng ---


def test_a_sample_stays_with_its_lab_when_the_person_who_sent_it_moves(session, client, two_labs):
    sample = submit_as(session, client, two_labs["a1"])
    admin = member(session, "admin@example.org", None, role="admin")

    log_in(client, admin)
    response = client.post(
        f"/api/admin/users/{two_labs['a1'].id}/lab", json={"labId": two_labs["b"].id}, headers=BROWSER
    )
    assert response.status_code == 204

    log_in(client, two_labs["a1"])
    assert client.get(f"/api/submissions/{sample.internal_id}").status_code == 404
    log_in(client, two_labs["a2"])
    assert client.get(f"/api/submissions/{sample.internal_id}").status_code == 200
    logged = session.scalars(select(AuditLog).where(AuditLog.action == "user_lab_changed")).one()
    assert logged.detail == {"from": two_labs["a"].id, "to": two_labs["b"].id}


def test_an_administrator_without_a_lab_cannot_submit(session, client):
    admin = member(session, "admin@example.org", None, role="admin")
    log_in(client, admin)

    response = submit(client)

    assert (response.status_code, response.json()["error"]["code"]) == (403, "NO_LAB")
    assert session.scalars(select(Sample)).all() == []


def test_only_an_administrator_may_be_left_without_a_lab(session, client, two_labs):
    admin = member(session, "admin@example.org", None, role="admin")
    log_in(client, admin)

    response = client.post(f"/api/admin/users/{two_labs['a1'].id}/lab", json={"labId": None}, headers=BROWSER)
    assert (response.status_code, response.json()["error"]["details"][0]["code"]) == (422, "LAB_REQUIRED")
    response = client.post(f"/api/admin/users/{two_labs['a1'].id}/lab", json={"labId": 10**9}, headers=BROWSER)
    assert (response.status_code, response.json()["error"]["details"][0]["code"]) == (422, "UNKNOWN_LAB")
    response = client.post(f"/api/admin/users/{admin.id}/lab", json={"labId": two_labs["a"].id}, headers=BROWSER)
    assert response.status_code == 204
    response = client.post(f"/api/admin/users/{admin.id}/lab", json={"labId": None}, headers=BROWSER)
    assert response.status_code == 204


def test_a_submission_racing_a_move_lands_in_the_lab_of_the_account_when_it_is_written(committed, engine):
    # Hai kết nối thật: lần nộp khoá dòng tài khoản; lần chuyển phòng chờ, rồi đổi phòng sau khi mẫu đã được ghi.
    with committed() as setup:
        lab_a, lab_b = make_lab(setup, "Phòng đua A"), make_lab(setup, "Phòng đua B")
        user = member(setup, "race@example.org", lab_a)
        admin = member(setup, "race-admin@example.org", None, role="admin")
        setup.commit()
        ids = (lab_a.id, lab_b.id, user.id, admin.id)
    lab_a_id, lab_b_id, user_id, admin_id = ids
    held = threading.Event()
    moved = threading.Event()
    try:
        with committed() as first:
            locked_lab = service.hold_limits(first, first.get(AppUser, user_id), 1)
            held.set()

            def move():
                with committed() as second:
                    labs.set_user_lab(second, second.get(AppUser, admin_id), user_id, lab_b_id)
                    second.commit()
                moved.set()

            mover = threading.Thread(target=move)
            mover.start()
            assert not moved.wait(0.5)  # lần chuyển phòng phải chờ khoá của lần nộp
            first.commit()
            mover.join(5)
        assert moved.is_set() and locked_lab == lab_a_id
    finally:
        with committed() as cleanup:
            cleanup.execute(delete(AuditLog).where(AuditLog.actor_id.in_([user_id, admin_id])))
            cleanup.execute(delete(AuditLog).where(AuditLog.subject.in_([f"user:{user_id}", f"user:{admin_id}"])))
            cleanup.execute(delete(AppUser).where(AppUser.id.in_([user_id, admin_id])))
            cleanup.execute(delete(Lab).where(Lab.id.in_([lab_a_id, lab_b_id])))
            cleanup.execute(delete(AuditLog).where(AuditLog.action.like("lab_%")))
            cleanup.commit()


# --- L7: trần tip tạm theo phòng ---


def test_one_lab_holding_its_limit_does_not_keep_another_labs_samples_off_the_tree(
    session, client, two_labs, data_dir, tmp_path, monkeypatch
):
    monkeypatch.setattr(settings, "max_placements_per_lab", 1)
    dataset = make_dataset(session)
    build = published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    # Mẫu chưa công bố của phòng A chiếm chỗ của riêng phòng A.
    held = submit_as(session, client, two_labs["a1"])
    aligned(session, held)
    place(session, held, build)
    waiting_a = submit_as(session, client, two_labs["a2"])
    waiting_b = submit_as(session, client, two_labs["b1"])
    for sample in (waiting_a, waiting_b):
        aligned(session, sample)
    fake_placing(monkeypatch, lambda dataset, sample: False)

    result = placement.place_pending(placing(session, tmp_path, "place_pending", {"dataset": "dengue-denv1"}))

    assert placed_samples(session, build) == sorted([held.id, waiting_b.id])
    assert (result["placed"], result["skipped"]) == (1, 1)


def test_a_new_sample_is_placed_while_another_lab_holds_its_limit_on_the_build(
    session, client, two_labs, data_dir, tmp_path, monkeypatch
):
    monkeypatch.setattr(settings, "max_placements_per_lab", 1)
    dataset = make_dataset(session)
    build = published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    theirs = submit_as(session, client, two_labs["b1"])
    aligned(session, theirs)
    place(session, theirs, build)
    mine = submit_as(session, client, two_labs["a1"])
    aligned(session, mine)
    session.execute(
        Job.__table__.update()
        .where(Job.id == select(Submission.job_id).where(Submission.sample_id == mine.id).scalar_subquery())
        .values(status="queued")
    )
    fake_placing(monkeypatch, lambda dataset, sample: False)

    result = ingest_sample(JobContext(session=session, job=queue.claim(session, "w1"), work_dir=tmp_path))

    assert (result["placed_on"], result["full"]) == (["dengue-denv1"], [])
    assert placed_samples(session, build) == sorted([theirs.id, mine.id])


def test_a_lab_holding_its_limit_gets_its_new_sample_left_off(
    session, client, two_labs, data_dir, tmp_path, monkeypatch
):
    monkeypatch.setattr(settings, "max_placements_per_lab", 1)
    dataset = make_dataset(session)
    build = published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    earlier = submit_as(session, client, two_labs["a1"])
    aligned(session, earlier)
    place(session, earlier, build)
    # Mẫu đã thành tip chính thức của build thì không còn là tip tạm, không chiếm chỗ.
    member_tip = submit_as(session, client, two_labs["a1"])
    aligned(session, member_tip)
    place(session, member_tip, build)
    session.add(BuildSample(build_id=build.id, sample_id=member_tip.id, role="home"))
    session.flush()
    later = submit_as(session, client, two_labs["a2"])
    aligned(session, later)
    session.execute(
        Job.__table__.update()
        .where(Job.id == select(Submission.job_id).where(Submission.sample_id == later.id).scalar_subquery())
        .values(status="queued")
    )
    fake_placing(monkeypatch, lambda dataset, sample: False)

    result = ingest_sample(JobContext(session=session, job=queue.claim(session, "w1"), work_dir=tmp_path))

    assert result["full"] == ["dengue-denv1"]


# --- L8: tên phòng trong bản publish ---


def lab_column(data_dir, build) -> dict | None:
    folder = data_dir / "builds" / build.path
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    for column in manifest["columns"]:
        if column["key"] == "lab":
            return json.loads((folder / "col.lab.json").read_text(encoding="utf-8")) | {"title": column["title"]}
    return None


def test_the_published_tree_names_the_lab_of_each_submitted_tip_and_nothing_for_genbank(
    session, client, two_labs, data_dir
):
    dataset = make_dataset(session)
    public = submit_as(session, client, two_labs["a1"], publish=True)
    unpublished = submit_as(session, client, two_labs["b1"])
    for sample in (public, unpublished):
        aligned(session, sample)
    genbank = dated_sample(session)
    build = published(session, dataset, data_dir, [public, unpublished, genbank])

    column = lab_column(data_dir, build)

    assert column["title"] == {"vi": "Phòng nộp mẫu", "en": "Submitting lab"}
    # Mẫu chưa công bố bị cắt khỏi cây trước mọi cột: tên phòng B không đi ra.
    assert column["values"] == ["Viện Pasteur Nha Trang"]
    tips = client.get("/api/datasets/dengue-denv1/placements").json()
    assert tips["items"] == []


def test_a_provisional_tip_carries_the_name_of_its_lab(session, client, two_labs, data_dir):
    dataset = make_dataset(session)
    build = published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    sample = submit_as(session, client, two_labs["a1"], publish=True)
    aligned(session, sample)
    place(session, sample, build)

    (tip,) = client.get("/api/datasets/dengue-denv1/placements").json()["items"]

    assert tip["attributes"]["lab"] == "Viện Pasteur Nha Trang"


def test_renaming_a_lab_queues_a_new_publish_of_the_trees_holding_its_samples(session, client, two_labs, data_dir):
    dataset = make_dataset(session)
    other = make_dataset(session, "dengue-denv2", "denv2")
    sample = submit_as(session, client, two_labs["a1"], publish=True)
    aligned(session, sample)
    published(session, dataset, data_dir, [sample, dated_sample(session)])
    published(session, other, data_dir, [dated_sample(session), dated_sample(session)])
    session.execute(delete(Job).where(Job.kind == "publish_build"))
    admin = member(session, "admin@example.org", None, role="admin")

    log_in(client, admin)
    response = client.post(f"/api/admin/labs/{two_labs['a'].id}/name", json={"name": "Viện Pasteur"}, headers=BROWSER)

    assert response.status_code == 200
    assert (response.json()["name"], response.json()["members"], response.json()["samples"]) == ("Viện Pasteur", 2, 1)
    queued = session.scalars(select(Job.params).where(Job.kind == "publish_build")).all()
    assert [params["build_id"] for params in queued] == [
        session.scalar(select(text("id")).select_from(text("build")).where(text(f"dataset_id = {dataset.id}")))
    ]
    logged = session.scalars(select(AuditLog.detail).where(AuditLog.action == "lab_renamed")).one()
    assert logged == {"from": "Viện Pasteur Nha Trang", "to": "Viện Pasteur"}


# --- L9: API admin ---


def test_only_an_administrator_manages_labs(session, client, two_labs):
    log_in(client, two_labs["a1"])
    assert client.get("/api/admin/labs").status_code == 403
    assert client.post("/api/admin/labs", json={"name": "Mới"}, headers=BROWSER).status_code == 403
    assert (
        client.post(f"/api/admin/labs/{two_labs['a'].id}/name", json={"name": "X"}, headers=BROWSER).status_code == 403
    )


def test_an_administrator_lists_creates_and_renames_labs(session, client, two_labs):
    admin = member(session, "admin@example.org", None, role="admin")
    submit_as(session, client, two_labs["a1"])
    log_in(client, admin)

    created = client.post("/api/admin/labs", json={"name": " Phòng mới "}, headers=BROWSER)
    assert (created.status_code, created.json()["name"]) == (201, "Phòng mới")
    listed = {lab["name"]: (lab["members"], lab["samples"]) for lab in client.get("/api/admin/labs").json()["items"]}
    assert listed == {"Phòng mới": (0, 0), "Viện Pasteur Nha Trang": (2, 1), "Viện Vệ sinh Dịch tễ": (1, 0)}

    taken = client.post("/api/admin/labs", json={"name": "phòng MỚI"}, headers=BROWSER)
    assert (taken.status_code, taken.json()["error"]["code"]) == (409, "LAB_TAKEN")
    bad = client.post("/api/admin/labs", json={"name": ""}, headers=BROWSER)
    assert (bad.status_code, bad.json()["error"]["details"][0]["code"]) == (422, "INVALID_LAB_NAME")
    renamed = client.post(
        f"/api/admin/labs/{two_labs['b'].id}/name", json={"name": "Viện Pasteur Nha Trang"}, headers=BROWSER
    )
    assert (renamed.status_code, renamed.json()["error"]["code"]) == (409, "LAB_TAKEN")
    missing = client.post("/api/admin/labs/999999999/name", json={"name": "Z"}, headers=BROWSER)
    assert (missing.status_code, missing.json()["error"]["code"]) == (404, "LAB_NOT_FOUND")
    assert [action for (action,) in session.execute(select(AuditLog.action).where(AuditLog.action.like("lab_%")))] == [
        "lab_created",
        "lab_created",
        "lab_created",
    ]


def test_an_account_is_created_in_a_lab_and_a_submitter_must_have_one(session, client, two_labs):
    admin = member(session, "admin@example.org", None, role="admin")
    log_in(client, admin)
    body = {"email": "new@example.org", "displayName": "Mới", "role": "submitter", "password": PASSWORD}

    missing = client.post("/api/admin/users", json=body, headers=BROWSER)
    assert ("labId", "LAB_REQUIRED") in [(d["field"], d["code"]) for d in missing.json()["error"]["details"]]
    unknown = client.post("/api/admin/users", json=body | {"labId": 10**9}, headers=BROWSER)
    assert ("labId", "UNKNOWN_LAB") in [(d["field"], d["code"]) for d in unknown.json()["error"]["details"]]
    created = client.post("/api/admin/users", json=body | {"labId": two_labs["b"].id}, headers=BROWSER)
    assert created.status_code == 201
    assert (created.json()["labId"], created.json()["labName"]) == (two_labs["b"].id, "Viện Vệ sinh Dịch tễ")
    listed = {user["email"]: user["labName"] for user in client.get("/api/admin/users").json()["items"]}
    assert listed["admin@example.org"] is None and listed["new@example.org"] == "Viện Vệ sinh Dịch tễ"

    log_in(client, two_labs["a1"])
    assert client.get("/api/auth/me").json()["user"]["labName"] == "Viện Pasteur Nha Trang"


def test_a_submission_does_not_hold_up_what_points_at_the_account_elsewhere(committed):
    # FOR NO KEY UPDATE (luật của Phase 57): khi lần nộp giữ dòng tài khoản, một dòng nhật ký trỏ tới tài khoản đó (lần
    # đăng nhập ở thẻ khác) chỉ cần khoá KEY SHARE nên không phải chờ.
    with committed() as setup:
        user = member(setup, "holder@example.org", make_lab(setup, "Phòng giữ khoá"))
        setup.commit()
        user_id, lab_id = user.id, user.lab_id
    try:
        with committed() as first:
            service.hold_limits(first, first.get(AppUser, user_id), 1)
            done = threading.Event()

            def log_elsewhere():
                with committed() as second:
                    accounts.record(second, user_id, "login")
                    second.commit()
                done.set()

            other = threading.Thread(target=log_elsewhere)
            other.start()
            assert done.wait(5)
            other.join(5)
            first.rollback()
    finally:
        with committed() as cleanup:
            cleanup.execute(delete(AuditLog).where(AuditLog.actor_id == user_id))
            cleanup.execute(delete(AuditLog).where(AuditLog.subject.in_([f"user:{user_id}", f"lab:{lab_id}"])))
            cleanup.execute(delete(AppUser).where(AppUser.id == user_id))
            cleanup.execute(delete(Lab).where(Lab.id == lab_id))
            cleanup.commit()


def test_only_the_trees_of_the_pathogen_that_takes_submissions_get_a_lab_column():
    from app.build.publish import webapp_columns

    assert "lab" in [column.key for column in webapp_columns("dengue")]
    for other in ("measles", "sars-cov-2", "không có"):
        assert "lab" not in [column.key for column in webapp_columns(other)]


def test_two_moves_at_once_log_where_each_account_really_came_from(committed):
    # Lần chuyển phòng khoá dòng tài khoản trước khi đọc phòng hiện tại: lần thứ hai chờ, rồi ghi "từ" phòng mà lần
    # thứ nhất vừa đặt, không ghi phòng cũ mà nó đọc trước khi chờ.
    with committed() as setup:
        start, middle, end = (make_lab(setup, f"Phòng chuyển {name}") for name in "ABC")
        user = member(setup, "mover@example.org", start)
        admin = member(setup, "mover-admin@example.org", None, role="admin")
        setup.commit()
        lab_ids = [start.id, middle.id, end.id]
        user_id, admin_id = user.id, admin.id
    finished = threading.Event()
    try:
        with committed() as first:
            labs.set_user_lab(first, first.get(AppUser, admin_id), user_id, lab_ids[1])

            def second_move():
                with committed() as second:
                    labs.set_user_lab(second, second.get(AppUser, admin_id), user_id, lab_ids[2])
                    second.commit()
                finished.set()

            mover = threading.Thread(target=second_move)
            mover.start()
            assert not finished.wait(0.5)
            first.commit()
            mover.join(5)
        assert finished.is_set()
        with committed() as check:
            moves = check.scalars(
                select(AuditLog.detail).where(AuditLog.action == "user_lab_changed").order_by(AuditLog.id)
            ).all()
        assert moves == [{"from": lab_ids[0], "to": lab_ids[1]}, {"from": lab_ids[1], "to": lab_ids[2]}]
    finally:
        with committed() as cleanup:
            cleanup.execute(delete(AuditLog).where(AuditLog.actor_id.in_([user_id, admin_id])))
            cleanup.execute(delete(AuditLog).where(AuditLog.subject.in_([f"user:{user_id}", f"user:{admin_id}"])))
            cleanup.execute(delete(AppUser).where(AppUser.id.in_([user_id, admin_id])))
            cleanup.execute(delete(AuditLog).where(AuditLog.subject.in_([f"lab:{lab}" for lab in lab_ids])))
            cleanup.execute(delete(Lab).where(Lab.id.in_(lab_ids)))
            cleanup.commit()
