import datetime as dt
import hashlib
import itertools
import json
import unicodedata
from pathlib import Path

import pytest
from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import object_session

from app.accounts import passwords
from app.accounts import service as accounts
from app.build.metadata import input_rows, table
from app.build.pipeline import republish_build
from app.build.publish import publish_build
from app.build.selection import inputs_hash, select_samples
from app.config import settings
from app.geo.seed import seed_geo
from app.jobs import queue
from app.jobs.steps import JobContext
from app.models import (
    AdminUnit,
    AuditLog,
    Build,
    BuildSample,
    DatasetDef,
    Job,
    JobStep,
    Sample,
    SampleAlignment,
    SamplePlacement,
    SampleSequence,
    Submission,
    SubmissionOutcome,
)
from app.pathogens import get_lineage
from app.pathogens.registry import PATHOGENS
from app.submissions import placement, service
from app.submissions.ingest import ingest_sample
from app.submissions.validate import MAX_FASTA_CHARS
from tests.support import add_sample, make_build

# Ngưỡng "vị trí không chắc" của cây gen E dengue (Phase 55, pathogen.toml).
E_THRESHOLD = 8

PASSWORD = "mật khẩu đủ dài"
BROWSER = {"X-Requested-With": "vstrain"}
GENOME = "ACGT" * 2650  # 10.600 nucleotide: nằm trong khoảng độ dài của một genome dengue
_variants = itertools.count(1)


def fresh_genome() -> str:
    """Một genome chưa ai nộp: 12 vị trí đầu ghi một số đếm bằng bốn chữ A, C, G, T.

    Hai lần nộp cùng một chuỗi bị hỏi lại (409), nên các test không thử điều đó dùng mỗi lần một chuỗi riêng.
    """
    number = next(_variants)
    head = "".join("ACGT"[(number >> (2 * place)) & 3] for place in range(12))
    return head + GENOME[12:]


@pytest.fixture(autouse=True)
def prepared(session, monkeypatch):
    monkeypatch.setattr(passwords, "N", 2**10)
    accounts.unknown_email_hash.cache_clear()
    seed_geo(session)
    yield
    accounts.unknown_email_hash.cache_clear()


def make_user(session, email: str, role: str = "submitter"):
    return accounts.create_user(session, email=email, display_name=f"Người dùng {email}", password=PASSWORD, role=role)


def log_in(client, email: str) -> None:
    response = client.post("/api/auth/login", json={"email": email, "password": PASSWORD}, headers=BROWSER)
    assert response.status_code == 200


@pytest.fixture
def lab(session, client):
    user = make_user(session, "lab@example.org")
    log_in(client, user.email)
    return user


def payload(**changes) -> dict:
    # Các test có sẵn nói về mẫu đã công bố; mặc định "chưa công bố" được kiểm ở mục Phase 38.
    body = {
        "publish": True,
        "displayName": "Hà_Nội/01/2024",
        "collectionDate": "2024-01-15",
        "unitCode": "vn63:ha-noi",
        "host": "Homo sapiens",
        "fasta": f">ten trong file\n{fresh_genome()}\n",
    }
    return body | changes


def submit(client, **changes):
    return client.post("/api/submissions", json=payload(**changes), headers=BROWSER)


def codes(response) -> list[tuple[str, str]]:
    return [(detail["field"], detail["code"]) for detail in response.json()["error"]["details"]]


def counts(session) -> tuple[int, int, int]:
    return tuple(session.scalar(select(func.count()).select_from(table)) for table in (Sample, Submission, Job))


# --- Nộp ---


def test_submitting_needs_a_login(session, client):
    response = submit(client)

    assert (response.status_code, response.json()["error"]["code"]) == (401, "NOT_AUTHENTICATED")
    assert counts(session) == (0, 0, 0)


def test_a_submission_is_stored_as_received_and_queued_for_checking(session, client, lab):
    # Một job dựng cây đã chờ sẵn trong hàng đợi từ trước khi mẫu được nộp.
    build_job = queue.enqueue(session, "build_dataset", {"dataset": "dengue-denv1"})

    response = submit(client, fasta=f">ten trong file\n{GENOME}\n")

    assert response.status_code == 201
    body = response.json()
    sample = session.scalars(select(Sample)).one()
    assert body["internalId"] == sample.internal_id and sample.internal_id.startswith("S")
    assert (body["status"], body["stage"]) == ("received", "processing")
    assert (body["displayName"], body["collectionDate"], body["unitCode"]) == (
        "Hà_Nội/01/2024",
        "2024-01-15",
        "vn63:ha-noi",
    )
    assert (body["sequenceLength"], body["placements"], body["inDatasets"]) == (len(GENOME), [], [])

    # Mẫu: của Việt Nam, đúng tỉnh và vùng của tỉnh đó, ngày thành một khoảng.
    assert (sample.source, sample.status, sample.pathogen, sample.country) == (
        "submission",
        "received",
        "dengue",
        "Vietnam",
    )
    assert (sample.admin_unit_code, sample.region_code, sample.geo_status) == (
        "vn63:ha-noi",
        "vnr:red-river-delta",
        "province",
    )
    assert (sample.date_min, sample.date_max, sample.host) == (
        dt.date(2024, 1, 15),
        dt.date(2024, 1, 15),
        "Homo sapiens",
    )
    stored = session.scalars(select(SampleSequence)).one()
    assert (stored.sample_id, stored.sequence, stored.length) == (sample.id, GENOME, len(GENOME))
    assert stored.sha256 == hashlib.sha256(GENOME.encode()).hexdigest()

    # Lần nộp ghi người nộp và job kiểm tra; job này vượt lên trước job dựng cây đã chờ sẵn.
    submission = session.scalars(select(Submission)).one()
    job = session.scalars(select(Job).where(Job.kind == "ingest_sample")).one()
    assert (submission.sample_id, submission.submitter_id, submission.job_id) == (sample.id, lab.id, job.id)
    assert (job.kind, job.params, job.status) == ("ingest_sample", {"sample_id": sample.id}, "queued")
    assert build_job.id < job.id
    assert queue.lock_next(session).id == job.id

    logged = session.execute(
        select(AuditLog.actor_id, AuditLog.subject).where(AuditLog.action == "sample_submitted")
    ).one()
    assert tuple(logged) == (lab.id, f"sample:{sample.internal_id}")


def test_the_name_typed_by_the_lab_never_becomes_the_id_the_tools_see(session, client, lab):
    name = "Hà_Nội/01/2024; touch pwned $(id) > 'x'"

    body = submit(client, displayName=name).json()

    assert body["displayName"] == name
    assert body["internalId"].isascii() and body["internalId"].isalnum()


def test_the_sample_name_is_stored_trimmed_and_in_one_unicode_form(session, client, lab):
    composed = unicodedata.normalize("NFC", "Hà_Nội/01/2024")
    typed = "  " + unicodedata.normalize("NFD", composed) + " "
    assert typed.strip() != composed

    body = submit(client, displayName=typed).json()

    assert body["displayName"] == composed
    assert session.scalars(select(Sample.display_name)).one() == composed


def test_a_sample_just_submitted_is_not_public_yet(client, lab):
    internal_id = submit(client).json()["internalId"]

    assert client.get(f"/api/samples/{internal_id}").status_code == 404
    assert client.get("/api/samples").json()["total"] == 0


def test_a_sequence_of_one_thousand_nucleotides_is_taken_in_for_the_check(session, client, lab):
    # Phase 54: ngưỡng nộp là `min_length` nhỏ nhất của các cây (gen E: 1.000), không còn 10.000.
    response = submit(client, fasta=">mau\n" + "ACGT" * 250)

    assert response.status_code == 201, response.json()
    assert counts(session) == (1, 1, 1)


@pytest.mark.parametrize(
    ("changes", "expected"),
    [
        ({"fasta": "đây không phải FASTA"}, ("fasta", "NOT_FASTA")),
        ({"fasta": ">mau\n" + "ACGT" * 100}, ("fasta", "SEQUENCE_TOO_SHORT")),
        # Từ Phase 54 chuỗi từ 1.000 nt được nhận (cây gen E của workflow); 999 thì không.
        ({"fasta": ">mau\n" + "ACG" * 333}, ("fasta", "SEQUENCE_TOO_SHORT")),
        ({"fasta": ">mau\n" + "ACGT" * 249 + "ACGN"}, ("fasta", "TOO_FEW_KNOWN_BASES")),
        ({"fasta": ">mau\n" + "ACGT" * 3000}, ("fasta", "SEQUENCE_TOO_LONG")),
        ({"fasta": ">mau\n" + GENOME[:5000] + "!" + GENOME[5000:]}, ("fasta", "INVALID_CHARACTERS")),
        ({"fasta": f">mot\n{GENOME}\n>hai\n{GENOME}\n"}, ("fasta", "MULTIPLE_SEQUENCES")),
        ({"fasta": ">mau\n" + "N" * 10_600}, ("fasta", "TOO_FEW_KNOWN_BASES")),
        ({"fasta": ">mau\n" + "A" * (MAX_FASTA_CHARS + 10)}, ("fasta", "FASTA_TOO_LARGE")),
        ({"displayName": "hai\ndòng"}, ("displayName", "INVALID_NAME")),
        ({"collectionDate": "2099-01-01"}, ("collectionDate", "DATE_IN_FUTURE")),
        ({"collectionDate": "15-13-2024"}, ("collectionDate", "INVALID_DATE")),
        ({"host": "Homo\nsapiens"}, ("host", "INVALID_HOST")),
        ({"unitCode": "vn63:atlantis"}, ("unitCode", "UNKNOWN_UNIT")),
        ({"unitCode": "vnr:red-river-delta"}, ("unitCode", "UNKNOWN_UNIT")),  # một vùng, không phải tỉnh
        ({"unitCode": "x\x00y"}, ("unitCode", "UNKNOWN_UNIT")),
        ({"unitCode": "'; DROP TABLE sample; --"}, ("unitCode", "UNKNOWN_UNIT")),
        # Bộ 34 đơn vị có hiệu lực từ 2025-07-01; bộ 63 tỉnh hết hiệu lực ngày 2025-06-30.
        ({"unitCode": "vn34:ha-noi", "collectionDate": "2024-01-15"}, ("unitCode", "UNIT_NOT_VALID_ON_DATE")),
        ({"unitCode": "vn34:ha-noi", "collectionDate": "2025-06-30"}, ("unitCode", "UNIT_NOT_VALID_ON_DATE")),
        ({"unitCode": "vn63:ha-noi", "collectionDate": "2025-07-01"}, ("unitCode", "UNIT_NOT_VALID_ON_DATE")),
        ({"unitCode": "vn63:ha-noi", "collectionDate": "2026"}, ("unitCode", "UNIT_NOT_VALID_ON_DATE")),
    ],
)
def test_a_bad_submission_is_refused_with_the_reason_and_nothing_is_stored(session, client, lab, changes, expected):
    response = submit(client, **changes)

    assert (response.status_code, response.json()["error"]["code"]) == (422, "VALIDATION_ERROR")
    assert codes(response) == [expected]
    assert counts(session) == (0, 0, 0)


@pytest.mark.parametrize(
    ("unit", "date"),
    [
        ("vn63:ha-noi", "2025-06-30"),
        ("vn34:ha-noi", "2025-07-01"),
        # Chỉ biết năm 2025: mẫu có thể được lấy trước hoặc sau ngày sáp nhập, nên cả hai bộ đều hợp lệ.
        ("vn63:ha-noi", "2025"),
        ("vn34:ha-noi", "2025"),
        ("vn63:ha-noi", "2025-06"),
        ("vn34:ha-noi", "2025-07"),
    ],
)
def test_a_province_is_accepted_when_it_existed_at_some_point_of_the_collection_date(client, lab, unit, date):
    response = submit(client, unitCode=unit, collectionDate=date)

    assert response.status_code == 201
    assert response.json()["unitCode"] == unit


def test_a_province_of_the_new_set_has_no_region_yet(session, client, lab):
    submit(client, unitCode="vn34:ha-noi", collectionDate="2025-08-01")

    sample = session.scalars(select(Sample)).one()
    assert (sample.admin_unit_code, sample.region_code, sample.geo_status) == ("vn34:ha-noi", None, "province")


def test_every_problem_of_a_submission_is_reported_together(session, client, lab):
    response = submit(client, displayName="", collectionDate="2099-01-01", unitCode="nowhere", fasta="x")

    assert sorted(codes(response)) == [
        ("collectionDate", "DATE_IN_FUTURE"),
        ("displayName", "INVALID_NAME"),
        ("fasta", "NOT_FASTA"),
        ("unitCode", "UNKNOWN_UNIT"),
    ]
    assert counts(session) == (0, 0, 0)


def test_the_refusal_does_not_copy_the_file_back(client, lab):
    response = submit(client, fasta=">mau\n" + GENOME[:5000] + "!" + GENOME[5000:])

    assert GENOME[:60] not in response.text


def test_a_field_missing_from_the_request_is_a_validation_error_too(session, client, lab):
    body = payload()
    del body["fasta"]

    response = client.post("/api/submissions", json=body, headers=BROWSER)

    assert (response.status_code, response.json()["error"]["code"]) == (422, "VALIDATION_ERROR")
    assert counts(session) == (0, 0, 0)


def test_a_request_body_over_the_limit_is_refused_before_it_is_read(session, client, lab):
    from app.main import MAX_BODY_BYTES

    headers = BROWSER | {"Content-Type": "application/json"}
    too_big = client.post("/api/submissions", content=b" " * (MAX_BODY_BYTES + 1), headers=headers)
    at_the_limit = client.post("/api/submissions", content=b" " * MAX_BODY_BYTES, headers=headers)

    assert (too_big.status_code, too_big.json()["error"]["code"]) == (413, "BODY_TOO_LARGE")
    # Đúng bằng trần thì được đọc, và bị từ chối vì lý do khác: nó không phải JSON.
    assert at_the_limit.status_code == 422
    assert counts(session) == (0, 0, 0)


def test_a_body_sent_in_chunks_without_a_length_is_refused(client, lab):
    def chunks():
        yield b'{"displayName": "x"}'

    response = client.post("/api/submissions", content=chunks(), headers=BROWSER | {"Content-Type": "application/json"})

    assert (response.status_code, response.json()["error"]["code"]) == (411, "LENGTH_REQUIRED")


def test_one_lab_cannot_fill_the_queue(session, client, lab, monkeypatch):
    monkeypatch.setattr(service, "MAX_PENDING", 2)
    assert submit(client).status_code == 201
    assert submit(client).status_code == 201

    refused = submit(client)

    assert (refused.status_code, refused.json()["error"]["code"]) == (429, "TOO_MANY_PENDING")
    assert counts(session) == (2, 2, 2)
    # Mẫu mà job kiểm tra đã chạy xong không còn tính là đang chờ.
    session.scalars(select(Job).order_by(Job.id)).first().status = "succeeded"
    session.flush()
    assert submit(client).status_code == 201


def test_another_labs_waiting_samples_do_not_count_against_me(session, client, lab, monkeypatch):
    monkeypatch.setattr(service, "MAX_PENDING", 1)
    assert submit(client).status_code == 201
    make_user(session, "other@example.org")
    log_in(client, "other@example.org")

    assert submit(client).status_code == 201


def test_a_sample_whose_check_broke_down_does_not_hold_a_place_in_the_queue(session, client, lab, monkeypatch):
    # Job hỏng không tự chạy lại, và mẫu của nó ở lại trạng thái `received`. Nếu các mẫu đó vẫn bị tính là đang
    # chờ thì sau vài sự cố của worker, phòng xét nghiệm không nộp được nữa và không có cách nào tự gỡ.
    monkeypatch.setattr(service, "MAX_PENDING", 2)
    assert submit(client).status_code == 201
    assert submit(client).status_code == 201
    first, second = session.scalars(select(Job).order_by(Job.id)).all()
    first.status = "failed"
    session.flush()

    assert submit(client).status_code == 201
    assert submit(client).status_code == 429

    # Job đang chạy vẫn là đang chờ; job đã bị xoá khỏi hàng đợi thì không.
    second.status = "running"
    session.flush()
    assert submit(client).status_code == 429
    session.delete(second)
    session.flush()
    session.expire_all()
    assert submit(client).status_code == 201


def test_one_lab_cannot_submit_without_end_in_one_day(session, client, lab, monkeypatch):
    # Trần số mẫu đang chờ chỉ giữ nhịp: mẫu được kiểm tra trong khoảng một giây rồi thôi không bị tính. Trần theo
    # ngày chặn việc một tài khoản chất hàng nghìn mẫu tạm lên cây giữa hai lần build.
    monkeypatch.setattr(service, "MAX_PER_DAY", 2)
    assert submit(client).status_code == 201
    assert submit(client).status_code == 201
    session.execute(update(Sample).values(status="accepted"))

    refused = submit(client)

    assert (refused.status_code, refused.json()["error"]["code"]) == (429, "TOO_MANY_TODAY")
    assert counts(session) == (2, 2, 2)
    # Lần nộp cách đây 23 giờ vẫn được tính, cách đây 25 giờ thì không.
    oldest = session.scalars(select(Submission).order_by(Submission.sample_id)).first()
    oldest.created_at = func.now() - dt.timedelta(hours=23)
    session.flush()
    assert submit(client).status_code == 429
    oldest.created_at = func.now() - dt.timedelta(hours=25)
    session.flush()
    assert submit(client).status_code == 201
    # Trần là của từng tài khoản.
    make_user(session, "other@example.org")
    log_in(client, "other@example.org")
    assert submit(client).status_code == 201


def test_the_province_is_checked_against_the_date_even_when_the_file_is_bad(session, client, lab):
    response = submit(client, fasta="x", unitCode="vn34:ha-noi", collectionDate="2024-01-15")

    assert sorted(codes(response)) == [("fasta", "NOT_FASTA"), ("unitCode", "UNIT_NOT_VALID_ON_DATE")]


def test_a_content_length_that_is_not_a_number_is_a_bad_request(client, lab):
    headers = BROWSER | {"Content-Type": "application/json", "Content-Length": "abc"}

    response = client.post("/api/submissions", content=b"{}", headers=headers)

    assert (response.status_code, response.json()["error"]["code"]) == (400, "BAD_REQUEST")


def test_answers_about_submissions_are_not_to_be_stored(client, lab):
    created = submit(client)
    listing = client.get("/api/submissions")
    one = client.get(f"/api/submissions/{created.json()['internalId']}")

    assert [response.headers.get("cache-control") for response in (created, listing, one)] == ["no-store"] * 3


# --- Xem mẫu của mình ---


def test_a_lab_sees_which_trees_left_its_sample_out_at_the_last_build_and_why(session, client, lab):
    internal_id = submit(client).json()["internalId"]
    assert client.get("/api/submissions").json()["items"][0]["droppedFrom"] == []
    sample = session.scalars(select(Sample).filter_by(internal_id=internal_id)).one()
    genome = make_dataset(session)
    gene = make_dataset(session, slug="dengue-denv2", lineage="denv2")
    build = Build(dataset_id=genome.id)
    session.add(build)
    session.flush()
    session.add_all(
        [
            SubmissionOutcome(sample_id=sample.id, dataset_id=genome.id, build_id=build.id, reason="clock_filter"),
            SubmissionOutcome(sample_id=sample.id, dataset_id=gene.id, build_id=None, reason="no_room"),
        ]
    )
    session.flush()

    expected = [
        {"dataset": "dengue-denv1", "title": "Dengue denv1", "reason": "clock_filter", "buildId": build.id},
        {"dataset": "dengue-denv2", "title": "Dengue denv2", "reason": "no_room", "buildId": None},
    ]
    assert client.get("/api/submissions").json()["items"][0]["droppedFrom"] == expected
    assert client.get(f"/api/submissions/{internal_id}").json()["droppedFrom"] == expected

    # Dataset bị xoá thì dòng của nó đi theo (cascade).
    session.delete(gene)
    session.flush()
    assert client.get(f"/api/submissions/{internal_id}").json()["droppedFrom"] == expected[:1]


def test_a_lab_sees_its_own_submissions_newest_first_and_nobody_elses(session, client, lab):
    first = submit(client, displayName="mẫu thứ nhất").json()["internalId"]
    second = submit(client, displayName="mẫu thứ hai").json()["internalId"]
    make_user(session, "other@example.org")
    make_user(session, "boss@example.org", role="admin")

    mine = client.get("/api/submissions").json()
    assert [item["internalId"] for item in mine["items"]] == [second, first]
    assert (mine["total"], mine["items"][0]["submitterName"]) == (2, lab.display_name)
    assert client.get(f"/api/submissions/{first}").json()["displayName"] == "mẫu thứ nhất"

    # Người nộp khác: không thấy trong danh sách, không mở được, không xin được danh sách của mọi người.
    log_in(client, "other@example.org")
    assert client.get("/api/submissions").json() == {"items": [], "total": 0, "limit": 50, "offset": 0}
    assert client.get(f"/api/submissions/{first}").status_code == 404
    assert client.get("/api/submissions?scope=all").status_code == 403

    # Admin: danh sách riêng vẫn là của mình, nhưng mở được mọi mẫu và xin được danh sách chung.
    log_in(client, "boss@example.org")
    assert client.get("/api/submissions").json()["total"] == 0
    assert client.get(f"/api/submissions/{first}").status_code == 200
    everyone = client.get("/api/submissions?scope=all").json()
    assert [item["internalId"] for item in everyone["items"]] == [second, first]


def test_the_list_of_submissions_is_paged(client, lab):
    ids = [submit(client, displayName=f"mẫu {number}").json()["internalId"] for number in range(3)]

    page = client.get("/api/submissions?limit=2&offset=1").json()

    assert [item["internalId"] for item in page["items"]] == [ids[1], ids[0]]
    assert (page["total"], page["limit"], page["offset"]) == (3, 2, 1)


@pytest.mark.parametrize("internal_id", ["S9999999", "nothing", "S0000001%00", "S00000011111111111111111111"])
def test_a_submission_that_does_not_exist_is_not_found(client, lab, internal_id):
    response = client.get(f"/api/submissions/{internal_id}")

    assert (response.status_code, response.json()["error"]["code"]) == (404, "SUBMISSION_NOT_FOUND")


def test_a_genbank_sample_is_not_somebodys_submission(session, client, lab):
    imported = add_sample(session)

    assert client.get(f"/api/submissions/{imported.internal_id}").status_code == 404


# --- Chuỗi giống hệt một mẫu đã có ---


def identical(response) -> dict:
    error = response.json()["error"]
    assert (response.status_code, error["code"]) == (409, "IDENTICAL_SEQUENCE")
    return error


def with_sequence(sample: Sample, sequence: str = GENOME) -> Sample:
    sample_sequence = SampleSequence(
        sample_id=sample.id,
        sequence=sequence,
        length=len(sequence),
        sha256=hashlib.sha256(sequence.encode()).hexdigest(),
    )
    object_session(sample).add(sample_sequence)
    object_session(sample).flush()
    return sample


def submitted_by(session, user, *, name: str, status: str, publish: bool = True) -> Sample:
    sample = service.submit(
        session,
        user,
        display_name=name,
        collection_date="2024-01-15",
        unit_code="vn63:ha-noi",
        host=None,
        fasta=f">x\n{GENOME}\n",
        today=dt.date(2026, 1, 1),
        allow_identical=True,  # một phòng có thể có nhiều mẫu cùng chuỗi trong test
        publish=publish,
    )
    sample.status = status
    session.flush()
    return sample


def submissions_logged(session) -> list[dict]:
    query = select(AuditLog.detail).where(AuditLog.action == "sample_submitted").order_by(AuditLog.id)
    return list(session.scalars(query))


def test_sending_a_sequence_again_is_stopped_with_the_sample_it_matches_and_nothing_is_stored(
    session, client, lab, monkeypatch
):
    first = submit(client, fasta=f">a\n{GENOME}\n").json()
    monkeypatch.setattr(service, "MAX_PER_DAY", 2)

    again = submit(client, displayName="Một tên khác", fasta=f">b\n{GENOME}\n")

    error = identical(again)
    assert error["matchCount"] == 1
    assert error["matches"] == [
        {
            "internalId": first["internalId"],
            "displayName": "Hà_Nội/01/2024",
            "source": "submission",
            "accession": None,
            "mine": True,
        }
    ]
    assert counts(session) == (1, 1, 1)
    assert submissions_logged(session) == [{"publish": True}]
    # Lần bị hỏi lại không chiếm chỗ trong trần mỗi ngày: với trần 2, một mẫu nữa vẫn được nhận.
    assert submit(client).status_code == 201


def test_a_lab_that_says_it_is_another_sample_gets_it_taken_and_the_log_keeps_the_warning(session, client, lab):
    submit(client, fasta=f">a\n{GENOME}\n")

    taken = submit(client, fasta=f">b\n{GENOME}\n", allowIdentical=True)

    assert taken.status_code == 201
    assert taken.json()["status"] == "received"
    assert counts(session) == (2, 2, 2)
    assert submissions_logged(session) == [{"publish": True}, {"publish": True, "identical_to": 1}]


def test_allowing_an_identical_sequence_changes_nothing_when_there_is_none(session, client, lab):
    assert submit(client, allowIdentical=True).status_code == 201
    assert submissions_logged(session) == [{"publish": True}]


def test_a_sequence_already_in_genbank_is_named_by_its_accession_not_by_its_internal_id(session, client, lab):
    with_sequence(add_sample(session, display_name="DENV1/VN/2019", accession="OQ000001"))

    error = identical(submit(client, fasta=f">x\n{GENOME}\n"))

    assert error["matches"] == [
        {
            "internalId": None,
            "displayName": "DENV1/VN/2019",
            "source": "genbank",
            "accession": "OQ000001",
            "mine": False,
        }
    ]


@pytest.mark.parametrize("status", ["received", "rejected", "hidden"])
def test_a_sample_another_lab_has_not_made_public_is_never_mentioned(session, client, lab, status):
    other = make_user(session, "other@example.org")
    submitted_by(session, other, name="Mẫu chưa công khai của phòng khác", status=status)

    response = submit(client, fasta=f">y\n{GENOME}\n")

    assert response.status_code == 201
    assert "phòng khác" not in response.text


def test_the_unpublished_samples_of_other_labs_do_not_count_even_beside_a_public_one(session, client, lab):
    other = make_user(session, "other@example.org")
    for status in ["received", "rejected", "hidden"]:
        submitted_by(session, other, name=f"Mẫu {status} của phòng khác", status=status)
    with_sequence(add_sample(session, display_name="DENV1/VN/2019", accession="OQ000001"))

    error = identical(submit(client, fasta=f">y\n{GENOME}\n"))

    assert error["matchCount"] == 1
    assert [match["displayName"] for match in error["matches"]] == ["DENV1/VN/2019"]


def test_a_public_sample_of_another_lab_is_named_without_its_internal_id(session, client, lab):
    other = make_user(session, "other@example.org")
    submitted_by(session, other, name="Mẫu đã công khai của phòng khác", status="accepted")

    error = identical(submit(client, fasta=f">y\n{GENOME}\n"))

    assert error["matches"] == [
        {
            "internalId": None,
            "displayName": "Mẫu đã công khai của phòng khác",
            "source": "submission",
            "accession": None,
            "mine": False,
        }
    ]


def test_my_own_sample_is_named_whatever_became_of_it(session, client, lab):
    for status in ["rejected", "hidden"]:
        mine = submitted_by(session, lab, name=f"Mẫu {status}", status=status)
        error = identical(submit(client, fasta=f">y\n{GENOME}\n"))
        assert [match["internalId"] for match in error["matches"]] == [mine.internal_id]
        session.delete(mine)
        session.flush()


def test_sequences_are_compared_as_the_check_stores_them(client, lab):
    submit(client, fasta=f">a\n{GENOME}\n")
    lines = "\r\n".join(GENOME.lower().replace("t", "u")[start : start + 60] for start in range(0, len(GENOME), 60))

    assert identical(submit(client, fasta=f">mot ten hoan toan khac\r\n{lines}\r\n"))["matchCount"] == 1
    one_letter_off = GENOME[:100] + "T" + GENOME[101:]
    assert one_letter_off != GENOME
    assert submit(client, fasta=f">b\n{one_letter_off}\n").status_code == 201


def test_at_most_five_matches_are_named_mine_first_then_newest_first(session, client, lab):
    # Mẫu của mình có trước, bản ghi GenBank có sau (mã lớn hơn): chỉ xếp theo "mới nhất trước" thì GenBank đứng đầu.
    for number in range(3):
        assert (
            submit(client, displayName=f"mine-{number}", fasta=f">x\n{GENOME}\n", allowIdentical=True).status_code
            == 201
        )
    for number in range(4):
        with_sequence(add_sample(session, display_name=f"genbank-{number}"))

    error = identical(submit(client, fasta=f">x\n{GENOME}\n"))

    assert error["matchCount"] == 7
    assert [(match["displayName"], match["mine"]) for match in error["matches"]] == [
        ("mine-2", True),
        ("mine-1", True),
        ("mine-0", True),
        ("genbank-3", False),
        ("genbank-2", False),
    ]


def test_a_bad_file_or_a_full_queue_is_reported_before_an_identical_sequence(session, client, lab, monkeypatch):
    submit(client, fasta=f">a\n{GENOME}\n")

    bad = submit(client, fasta=f">a\n{GENOME}\n", collectionDate="2999-01-01")
    assert (bad.status_code, codes(bad)) == (422, [("collectionDate", "DATE_IN_FUTURE")])

    monkeypatch.setattr(service, "MAX_PENDING", 1)
    full = submit(client, fasta=f">a\n{GENOME}\n")
    assert (full.status_code, full.json()["error"]["code"]) == (429, "TOO_MANY_PENDING")


# --- Tình trạng của một mẫu đã nộp ---


@pytest.fixture
def data_dir(tmp_path, monkeypatch) -> Path:
    monkeypatch.setattr(settings, "data_dir", str(tmp_path))
    return tmp_path


def make_dataset(session, slug: str = "dengue-denv1", lineage: str = "denv1") -> DatasetDef:
    dataset = DatasetDef(
        slug=slug,
        title=f"Dengue {lineage}",
        pathogen="dengue",
        lineage=lineage,
        serotype=lineage,
        gene="genome",
        min_length=5000,
        max_samples=2000,
    )
    session.add(dataset)
    session.flush()
    return dataset


def published(session, dataset: DatasetDef, data_dir: Path, samples: list[Sample]):
    build = make_build(session, dataset, samples, data_dir / "builds", data_dir)
    publish_build(session, build)
    return build


def dated_sample(session, **fields) -> Sample:
    day = {"date_min": dt.date(2019, 3, 15), "date_max": dt.date(2019, 3, 15)}
    return add_sample(session, **(day | fields))


def submitted(session, client, *, publish: bool = True) -> Sample:
    internal_id = submit(client, publish=publish).json()["internalId"]
    return session.scalars(select(Sample).where(Sample.internal_id == internal_id)).one()


def aligned(session, sample: Sample, lineage: str = "denv1") -> None:
    session.add(
        SampleAlignment(
            sample_id=sample.id,
            lineage=lineage,
            status="aligned",
            aligned_sequence="ACGT",
            valid_nt=10_500,
            coverage=0.98,
            sequence_sha256="0" * 64,
            tool="nextclade 3.24.0",
        )
    )
    sample.status = "accepted"
    # Job kiểm tra của mẫu (nếu là mẫu nộp) đã chạy xong.
    session.execute(
        update(Job)
        .where(Job.id == select(Submission.job_id).where(Submission.sample_id == sample.id).scalar_subquery())
        .values(status="succeeded")
    )
    session.flush()


def place(session, sample: Sample, build, **fields) -> None:
    values = {
        "parent_node": "NODE_0000000",
        "attach_div": 0.01,
        "div": 0.02,
        "private_mutations": 3,
        "clade": "DENV1/I",
    }
    session.add(SamplePlacement(sample_id=sample.id, build_id=build.id, **(values | fields)))
    session.flush()


def stage_of(client, sample: Sample) -> str:
    return client.get(f"/api/submissions/{sample.internal_id}").json()["stage"]


def test_a_sample_whose_check_broke_down_is_reported_as_failed_not_as_still_processing(session, client, lab):
    sample = submitted(session, client)
    assert stage_of(client, sample) == "processing"

    job = session.scalars(select(Job)).one()
    job.status = "running"
    session.flush()
    assert stage_of(client, sample) == "processing"

    job.status = "failed"
    session.flush()
    assert stage_of(client, sample) == "failed"

    # Job đã bị xoá khỏi hàng đợi mà mẫu vẫn chưa có kết luận: cũng là hỏng.
    session.delete(job)
    session.flush()
    session.expire_all()
    assert stage_of(client, sample) == "failed"


def test_a_sample_that_passed_the_check_is_still_being_processed_until_its_job_has_tried_to_place_it(
    session, client, lab
):
    # Job ghi kết luận "đạt" trước, rồi mới gắn mẫu lên cây. Trong khoảng giữa đó, trang của người nộp phải tiếp tục
    # chờ: nếu báo "chưa có cây để gắn" thì nó ngừng tự cập nhật, và người nộp không bao giờ thấy mẫu lên cây.
    sample = submitted(session, client)
    job = session.scalars(select(Job)).one()
    job.status = "running"
    session.add(
        SampleAlignment(
            sample_id=sample.id,
            lineage="denv1",
            status="aligned",
            aligned_sequence="ACGT",
            valid_nt=10_500,
            sequence_sha256="0" * 64,
            tool="nextclade 3.24.0",
        )
    )
    sample.status = "accepted"
    session.flush()

    assert stage_of(client, sample) == "processing"

    job.status = "succeeded"
    session.flush()
    assert stage_of(client, sample) == "accepted"


def test_a_rejected_sample_says_why(session, client, lab):
    sample = submitted(session, client)
    sample.status = "rejected"
    submission = session.get(Submission, sample.id)
    submission.reject_code, submission.reject_message = "NOT_THIS_PATHOGEN", "No dengue reference is close enough"
    # Kết quả gióng tốt nhất vẫn được lưu để tra cứu, nhưng một lần gióng hỏng không nói mẫu thuộc serotype nào.
    session.add(
        SampleAlignment(
            sample_id=sample.id,
            lineage="denv2",
            status="failed",
            coverage=0.4,
            error="Too divergent",
            sequence_sha256="0" * 64,
            tool="nextclade 3.24.0",
        )
    )
    session.flush()

    body = client.get(f"/api/submissions/{sample.internal_id}").json()

    assert (body["status"], body["stage"]) == ("rejected", "rejected")
    assert (body["rejectCode"], body["rejectMessage"]) == ("NOT_THIS_PATHOGEN", "No dengue reference is close enough")
    assert (body["lineage"], body["coverage"], body["validNt"]) == (None, None, None)


def test_an_accepted_sample_moves_from_waiting_to_provisional_tip_to_the_tree(session, client, lab, data_dir):
    sample = submitted(session, client)
    aligned(session, sample)
    dataset = make_dataset(session)

    # Đạt kiểm tra, nhưng dataset của serotype này chưa có build nào để đặt lên.
    body = client.get(f"/api/submissions/{sample.internal_id}").json()
    assert (body["stage"], body["lineage"], body["validNt"], body["coverage"]) == ("accepted", "denv1", 10_500, 0.98)

    # Có build hiện hành và mẫu đã được gắn tạm vào cây của nó.
    old_build = published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    place(session, sample, old_build)
    body = client.get(f"/api/submissions/{sample.internal_id}").json()
    assert body["stage"] == "placed"
    assert body["placements"] == [
        {
            "dataset": "dengue-denv1",
            "title": "Dengue denv1",
            "clade": "DENV1/I",
            "privateMutations": 3,
            # Phase 55: `place` treo mẫu trên cành 0,01 thay thế mỗi vị trí (107 trên 10.735 nt), quá ngưỡng 60.
            "qcStatus": None,
            "branchSubstitutions": 107,
            "uncertain": True,
        }
    ]
    assert body["inDatasets"] == []

    # Build mới hơn không có mẫu này: chỗ đặt trên build cũ không còn nghĩa, mẫu lại chờ.
    newer = published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    assert stage_of(client, sample) == "accepted"

    # Build kế tiếp có mẫu: nó là một tip chính thức.
    session.add(BuildSample(build_id=newer.id, sample_id=sample.id, role="home"))
    session.flush()
    body = client.get(f"/api/submissions/{sample.internal_id}").json()
    assert (body["stage"], body["placements"]) == ("in_tree", [])
    assert body["inDatasets"] == [{"dataset": "dengue-denv1", "title": "Dengue denv1"}]


def test_a_hidden_sample_is_reported_as_hidden_to_its_lab(session, client, lab):
    sample = submitted(session, client)
    aligned(session, sample)
    sample.status = "hidden"
    session.flush()

    assert stage_of(client, sample) == "hidden"


def test_a_sample_that_passed_the_check_but_could_not_be_placed_says_so(session, client, lab, data_dir):
    # Job ghi kết luận "đạt" rồi hỏng ở bước gắn. "Chưa có cây để gắn" sẽ là nói sai lý do.
    sample = submitted(session, client)
    aligned(session, sample)
    job = session.scalars(select(Job)).one()
    job.status = "failed"
    session.flush()

    assert stage_of(client, sample) == "placement_failed"

    # Job bị admin huỷ giữa chừng cũng vậy: mẫu đã đạt, việc gắn chưa xong.
    job.status = "cancelled"
    session.flush()
    assert stage_of(client, sample) == "placement_failed"
    job.status = "failed"
    session.flush()

    # Job đã bị dọn khỏi hàng đợi thì không còn gì nói rằng lần gắn đã hỏng.
    session.delete(job)
    session.flush()
    session.expire_all()
    assert stage_of(client, sample) == "accepted"

    # Lần gắn lại sau build kế tiếp thành công: mẫu là một mẫu tạm như mọi mẫu khác.
    build = published(session, make_dataset(session), data_dir, [dated_sample(session), dated_sample(session)])
    place(session, sample, build)
    assert stage_of(client, sample) == "placed"


# --- Job gắn mẫu khi có mẫu không gắn được ---


def placing(session, work_dir: Path, kind: str, params: dict) -> JobContext:
    """Job `kind` vừa được worker lấy về, đứng trước mọi job kiểm tra còn chờ."""
    queue.enqueue(session, kind, params, priority=100)
    return JobContext(session=session, job=queue.claim(session, "w1"), work_dir=work_dir)


def fake_placing(monkeypatch, refuse) -> None:
    """Thay lần chạy Nextclade: ghi một chỗ gắn, trừ khi `refuse(dataset, sample)` đúng; khi đó hỏng giữa chừng."""

    def place_on_build(context, lineage, dataset, build, sample, *, name):
        if refuse(dataset, sample):
            # Hỏng sau khi đã ghi dở vào database: transaction của session không dùng tiếp được nếu không rollback.
            context.session.add(SamplePlacement(sample_id=sample.id, build_id=-1, parent_node="x", attach_div=0, div=0))
            context.session.flush()
        place(context.session, sample, build)
        return placement.Placement(parent_node="NODE_0000000", branch_node=None, attach_div=0.01, div=0.02)

    monkeypatch.setattr(placement, "place_on_build", place_on_build)


def placed_samples(session, build) -> list[int]:
    return list(
        session.scalars(
            select(SamplePlacement.sample_id).filter_by(build_id=build.id).order_by(SamplePlacement.sample_id)
        )
    )


def test_one_sample_that_cannot_be_placed_does_not_stop_the_ones_after_it(
    session, client, lab, data_dir, tmp_path, monkeypatch
):
    dataset = make_dataset(session)
    build = published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    samples = [submitted(session, client) for _ in range(3)]
    for sample in samples:
        aligned(session, sample)
    broken = samples[1]
    fake_placing(monkeypatch, lambda dataset, sample: sample.id == broken.id)

    with pytest.raises(placement.PlacementFailed) as error:
        placement.place_pending(placing(session, tmp_path / "1", "place_pending", {"dataset": "dengue-denv1"}))

    # Job vẫn kết thúc là hỏng, để người vận hành thấy; lỗi nói mẫu nào và vì sao.
    assert "1 of 3" in str(error.value) and broken.internal_id in str(error.value)
    assert "IntegrityError" in str(error.value)
    assert placed_samples(session, build) == [samples[0].id, samples[2].id]

    # Lần chạy sau chỉ còn phải gắn mẫu đã hỏng.
    fake_placing(monkeypatch, lambda dataset, sample: False)
    again = placement.place_pending(placing(session, tmp_path / "2", "place_pending", {"dataset": "dengue-denv1"}))
    assert (again["placed"], again["unplaced"]) == (1, 0)
    assert placed_samples(session, build) == [sample.id for sample in samples]


def test_a_tool_that_breaks_on_every_sample_fails_the_job_after_trying_them_all(
    session, client, lab, data_dir, tmp_path
):
    # Lần này là lần gắn thật, với công cụ không chạy được: mỗi mẫu để lại một bước hỏng có ghi lý do.
    published(session, make_dataset(session), data_dir, [dated_sample(session), dated_sample(session)])
    for _ in range(2):
        aligned(session, submitted(session, client))
    context = placing(session, tmp_path, "place_pending", {"dataset": "dengue-denv1"})
    context.allowed_tools = frozenset()

    with pytest.raises(placement.PlacementFailed, match="2 of 2 placements failed"):
        placement.place_pending(context)

    steps = session.execute(
        select(JobStep.name, JobStep.status, JobStep.log_tail)
        .filter_by(job_id=context.job.id)
        .order_by(JobStep.position)
    ).all()
    assert [(name, status) for name, status, _ in steps] == [("place-0001", "failed"), ("place-0002", "failed")]
    assert all("ToolNotAllowed" in log_tail for _, _, log_tail in steps)
    assert session.scalar(select(func.count()).select_from(SamplePlacement)) == 0


def gene_trees(session, data_dir) -> None:
    """Mọi kiểu cây mà một mẫu DENV1 có thể gặp, mỗi cây có một build đã publish."""
    datasets = [make_dataset(session), make_dataset(session, "dengue-denv2", "denv2")]
    for slug, serotype, gene in [
        ("dengue-denv1-e", "denv1", "E"),
        ("dengue-denv2-e", "denv2", "E"),
        ("dengue-all", "all", "genome"),
        ("dengue-all-e", "all", "E"),
    ]:
        min_length = 5000 if gene == "genome" else 1000
        dataset = DatasetDef(
            slug=slug,
            title=slug,
            pathogen="dengue",
            serotype=serotype,
            gene=gene,
            min_length=min_length,
            max_samples=2000,
        )
        session.add(dataset)
        datasets.append(dataset)
    session.flush()
    for dataset in datasets:
        published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])


def accepted_kind(session, client, fasta: str, coverage: str | None) -> Sample:
    """Mẫu nộp đã qua kiểm tra (serotype DENV1), với độ phủ gen E như job kiểm tra đã ghi."""
    sample = submitted(session, client) if fasta is None else submitted_fasta(session, client, fasta)
    aligned(session, sample)
    if coverage is not None:
        sample.meta = {**(sample.meta or {}), "E_coverage": coverage}
    session.flush()
    return sample


def submitted_fasta(session, client, fasta: str) -> Sample:
    internal_id = submit(client, fasta=fasta).json()["internalId"]
    return session.scalars(select(Sample).where(Sample.internal_id == internal_id)).one()


E_ONLY = ">e\n" + "ACGT" * 371 + "A\n"  # 1.485 A, C, G, T: một gen E, không đủ một genome
ALMOST_GENOME = ">g\n" + "ACGT" * 1249 + "ACG\n"  # 4.999


@pytest.mark.parametrize(
    ("fasta", "coverage", "trees", "targets"),
    [
        # Genome phủ đủ gen E: cây genome và cây gen E cùng serotype; không cây `all` nào nhận tip tạm.
        (
            None,
            "1.0",
            ["dengue-denv1", "dengue-denv1-e"],
            ["dengue-all", "dengue-all-e", "dengue-denv1", "dengue-denv1-e"],
        ),
        # Genome khuyết gen E: chỉ cây genome.
        (None, "0.84", ["dengue-denv1"], ["dengue-all", "dengue-denv1"]),
        (None, "0.899", ["dengue-denv1"], ["dengue-all", "dengue-denv1"]),
        (
            None,
            "0.9",
            ["dengue-denv1", "dengue-denv1-e"],
            ["dengue-all", "dengue-all-e", "dengue-denv1", "dengue-denv1-e"],
        ),
        # Chỉ gen E: chỉ cây gen E, kể cả khi chuỗi chỉ thiếu một vị trí để là genome.
        (E_ONLY, "1.0", ["dengue-denv1-e"], ["dengue-all-e", "dengue-denv1-e"]),
        (ALMOST_GENOME, "0.95", ["dengue-denv1-e"], ["dengue-all-e", "dengue-denv1-e"]),
        # Thiếu độ phủ (chưa tính bù): không lên cây gen E.
        (E_ONLY, None, [], []),
    ],
    ids=["genome", "genome-without-e", "coverage-0.899", "coverage-0.9", "e-only", "4999-nt", "no-coverage"],
)
def test_a_sample_is_placed_on_the_trees_of_its_serotype_that_its_kind_fits(
    session, client, lab, data_dir, tmp_path, monkeypatch, fasta, coverage, trees, targets
):
    # Phase 54: genome lên cây genome và cây gen E; chuỗi chỉ có gen E chỉ lên cây gen E; cây gộp bốn serotype không có
    # reference chung nên không nhận tip tạm; serotype khác không bao giờ.
    gene_trees(session, data_dir)
    sample = accepted_kind(session, client, fasta, coverage)
    tried: list[str] = []
    fake_placing(monkeypatch, lambda dataset, sample: tried.append(dataset.slug) and False)

    placed = placement.place_sample(placing(session, tmp_path / "1", "place_pending", {"dataset": "x"}), sample.id)

    assert (placed.placed, placed.full, tried) == (trees, [], trees)
    described = service.describe(session, [sample.id])[0]
    assert [target["dataset"] for target in described["targets"]] == targets
    # Job gắn lại sau một lần dựng cây chọn đúng những mẫu đó, ở mọi cây.
    session.execute(delete(SamplePlacement))
    for slug in ("dengue-denv1", "dengue-denv1-e", "dengue-denv2-e", "dengue-all", "dengue-all-e"):
        result = placement.place_pending(placing(session, tmp_path / slug, "place_pending", {"dataset": slug}))
        assert result["placed"] == (1 if slug in trees else 0), slug
        assert (result["build_id"] is None) == slug.startswith("dengue-all"), slug


def test_the_api_tells_the_kind_of_a_sample_and_the_trees_it_will_join(session, client, lab, data_dir):
    gene_trees(session, data_dir)
    e_only = accepted_kind(session, client, E_ONLY, "1.0")
    genome = accepted_kind(session, client, None, "1.0")
    waiting = submitted(session, client)

    items = {item["internalId"]: item for item in client.get("/api/submissions").json()["items"]}

    assert (
        items[e_only.internal_id]["kind"],
        items[genome.internal_id]["kind"],
        items[waiting.internal_id]["kind"],
    ) == (
        "E",
        "genome",
        None,
    )
    assert items[e_only.internal_id]["targets"] == [
        {"dataset": "dengue-all-e", "title": "dengue-all-e"},
        {"dataset": "dengue-denv1-e", "title": "dengue-denv1-e"},
    ]
    assert items[waiting.internal_id]["targets"] == []
    # Mẫu bị ẩn vẫn có loại, nhưng không còn cây nào để vào.
    e_only.status = "hidden"
    session.flush()
    hidden = client.get(f"/api/submissions/{e_only.internal_id}").json()
    assert (hidden["kind"], hidden["targets"]) == ("E", [])


def test_a_tree_that_cannot_take_a_new_sample_does_not_stop_the_other_trees(
    session, client, lab, data_dir, tmp_path, monkeypatch
):
    builds = {
        slug: published(session, make_dataset(session, slug), data_dir, [dated_sample(session), dated_sample(session)])
        for slug in ("dengue-denv1-a", "dengue-denv1-b")
    }
    sample = submitted(session, client)
    aligned(session, sample)
    session.execute(update(Job).values(status="queued"))  # job kiểm tra của mẫu được chạy lại
    fake_placing(monkeypatch, lambda dataset, sample: dataset.slug == "dengue-denv1-a")
    context = JobContext(session=session, job=queue.claim(session, "w1"), work_dir=tmp_path)

    with pytest.raises(placement.PlacementFailed) as error:
        ingest_sample(context)

    assert "dengue-denv1-a" in str(error.value) and "dengue-denv1-b" not in str(error.value)
    assert placed_samples(session, builds["dengue-denv1-a"]) == []
    assert placed_samples(session, builds["dengue-denv1-b"]) == [sample.id]
    # Worker ghi job là hỏng. Mẫu đã có một chỗ gắn nên người nộp thấy nó là mẫu tạm.
    assert queue.fail(session, context.job, str(error.value))
    assert stage_of(client, sample) == "placed"


# --- Tip tạm của một dataset ---


def test_the_provisional_tips_of_a_dataset_are_public_and_carry_what_the_viewer_draws(session, client, lab, data_dir):
    dataset = make_dataset(session)
    build = published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    sample = submitted(session, client)
    aligned(session, sample)
    place(session, sample, build, parent_node="NODE_0000000", branch_node=None, attach_div=0.0, div=0.004)
    client.post("/api/auth/logout", headers=BROWSER)

    response = client.get("/api/datasets/dengue-denv1/placements")

    assert response.status_code == 200
    body = response.json()
    assert body["buildId"] == build.id
    (tip,) = body["items"]
    placed_at = tip.pop("placedAt")
    assert dt.datetime.fromisoformat(placed_at).tzinfo is not None
    # Thêm ở Phase 34; nội dung của `attributes` do test riêng kiểm.
    assert tip.pop("regionCode") == sample.region_code
    assert tip.pop("attributes")["unit"] == "vn63:ha-noi"
    assert tip == {
        "internalId": sample.internal_id,
        "displayName": "Hà_Nội/01/2024",
        "collectionDate": "2024-01-15",
        "dateMin": "2024-01-15",
        "dateMax": "2024-01-15",
        "unitCode": "vn63:ha-noi",
        "host": "Homo sapiens",
        "parentNode": "NODE_0000000",
        "parentIndex": 0,
        "branchNode": None,
        "branchIndex": None,
        "attachDiv": 0.0,
        "div": 0.004,
        "privateMutations": 3,
        "clade": "DENV1/I",
        # Phase 55: 0,004 thay thế mỗi vị trí trên 10.735 nt; gắn trước khi có QC.
        "qcStatus": None,
        "branchSubstitutions": 43,
        "uncertain": False,
        "published": True,
    }


def test_a_provisional_tip_points_at_its_nodes_by_their_place_in_the_published_tree(session, client, lab, data_dir):
    # Viewer giữ cây dưới dạng mảng số, không giữ tên node trong: API đổi tên node thành chỉ số trong tree.json
    # của đúng bản publish đang được phát.
    dataset = make_dataset(session)
    members = [dated_sample(session), dated_sample(session), dated_sample(session)]
    build = published(session, dataset, data_dir, members)
    tree = json.loads((data_dir / "builds" / build.path / "tree.json").read_text())
    on_a_tip = submitted(session, client)
    aligned(session, on_a_tip)
    place(session, on_a_tip, build, parent_node="NODE_0000000", branch_node=members[2].internal_id)
    lost = submitted(session, client)
    aligned(session, lost)
    place(session, lost, build, parent_node="no-such-node")

    items = client.get("/api/datasets/dengue-denv1/placements").json()["items"]

    # Chỗ đặt trỏ tới node mà bản publish không có thì không được trả về: viewer không vẽ được nó.
    (tip,) = items
    assert tip["internalId"] == on_a_tip.internal_id
    assert (tree["name"][tip["parentIndex"]], tree["name"][tip["branchIndex"]]) == (
        "NODE_0000000",
        members[2].internal_id,
    )


def test_only_accepted_samples_outside_the_current_build_are_provisional_tips(session, client, lab, data_dir):
    dataset = make_dataset(session)
    member = dated_sample(session)
    old_build = published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    build = published(session, dataset, data_dir, [member, dated_sample(session)])

    def placed(on, status: str = "accepted") -> Sample:
        sample = submitted(session, client)
        aligned(session, sample)
        sample.status = status
        place(session, sample, on)
        return sample

    shown = placed(build)
    placed(build, status="hidden")
    placed(build, status="rejected")
    placed(old_build)  # chỉ có chỗ đặt trên build cũ
    place(session, member, build)  # đã là tip chính thức của build này

    items = client.get("/api/datasets/dengue-denv1/placements").json()["items"]

    assert [item["internalId"] for item in items] == [shown.internal_id]


def test_a_dataset_without_a_build_has_no_provisional_tips_and_an_unknown_one_is_not_found(session, client):
    make_dataset(session)

    assert client.get("/api/datasets/dengue-denv1/placements").json() == {
        "buildId": None,
        "items": [],
        "total": 0,
        "limit": 500,
        "offset": 0,
    }
    missing = client.get("/api/datasets/no-such-dataset/placements")
    assert (missing.status_code, missing.json()["error"]["code"]) == (404, "DATASET_NOT_FOUND")


# Cột của workflow mà tip tạm biết giá trị: mọi ô của file metadata trừ mã mẫu và ngày (Phase 34).
_NOT_COLUMNS = {"vs_id", "strain", "accession", "date"}


def test_a_provisional_tip_carries_the_values_it_will_have_in_the_columns_of_the_build(session, client, lab, data_dir):
    # Tip tạm phải lọc như nó sẽ lọc khi đã là tip chính thức: giá trị lấy từ đúng các ô mà build ghi cho mẫu.
    dataset = make_dataset(session)
    build = published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    sample = submitted(session, client)
    aligned(session, sample)
    place(session, sample, build, clade="DENV1/I")

    (tip,) = client.get("/api/datasets/dengue-denv1/placements").json()["items"]

    assert tip["regionCode"] == sample.region_code is not None
    attributes = tip["attributes"]
    assert {key: attributes[key] for key in ("unit", "vn_region", "role", "clade")} == {
        "unit": "vn63:ha-noi",
        "vn_region": sample.region_code,
        "role": "home",
        "clade": "DENV1/I",
    }
    assert (attributes["country"], attributes["region"], attributes["serotype_genbank"]) == ("Vietnam", "Asia", "denv1")
    # Người nộp gõ vật chủ "Homo sapiens", nhưng vật chủ không vào file của workflow: ở tip chính thức nó là thiếu.
    assert sample.host == "Homo sapiens" and attributes["host"] is None
    columns, cells = table(PATHOGENS["dengue"])
    row = session.execute(input_rows().where(Sample.id == sample.id)).one()
    written = dict(zip(columns, cells(row), strict=True))
    assert {key: attributes[key] for key in written if key not in _NOT_COLUMNS} == {
        key: value or None for key, value in written.items() if key not in _NOT_COLUMNS
    }
    assert not _NOT_COLUMNS & attributes.keys()

    # Vai trò so nước của mẫu với nước nhà của dataset, như lúc chọn mẫu: ở dataset của nước khác mẫu là bối cảnh.
    dataset.home_country = "Cambodia"
    session.flush()
    (tip,) = client.get("/api/datasets/dengue-denv1/placements").json()["items"]
    assert tip["attributes"]["role"] == "context"


def test_the_provisional_tips_come_in_pages_like_every_list(session, client, lab, data_dir):
    dataset = make_dataset(session)
    build = published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    samples = [submitted(session, client) for _ in range(3)]
    for sample in samples:
        aligned(session, sample)
        place(session, sample, build)

    first = client.get("/api/datasets/dengue-denv1/placements?limit=2").json()
    rest = client.get("/api/datasets/dengue-denv1/placements?limit=2&offset=2").json()

    assert (first["total"], first["limit"], first["offset"], first["buildId"]) == (3, 2, 0, build.id)
    assert (rest["total"], rest["offset"]) == (3, 2)
    assert [tip["internalId"] for tip in first["items"] + rest["items"]] == [sample.internal_id for sample in samples]
    for query in ("limit=0", "limit=501", "offset=-1"):
        assert client.get(f"/api/datasets/dengue-denv1/placements?{query}").status_code == 422


def test_after_a_build_the_newest_samples_are_placed_first_up_to_the_limit_of_the_build(
    session, client, lab, data_dir, tmp_path, monkeypatch
):
    monkeypatch.setattr(settings, "max_placements_per_lab", 2)
    dataset = make_dataset(session)
    build = published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    samples = [submitted(session, client) for _ in range(3)]
    for sample in samples:
        aligned(session, sample)
    fake_placing(monkeypatch, lambda dataset, sample: False)

    result = placement.place_pending(placing(session, tmp_path, "place_pending", {"dataset": "dengue-denv1"}))

    assert placed_samples(session, build) == [samples[1].id, samples[2].id]
    assert (result["placed"], result["unplaced"], result["skipped"]) == (2, 0, 1)


def test_the_limit_of_a_build_counts_the_provisional_tips_it_already_has_but_not_hidden_ones(
    session, client, lab, data_dir, tmp_path, monkeypatch
):
    monkeypatch.setattr(settings, "max_placements_per_lab", 2)
    dataset = make_dataset(session)
    build = published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    shown, hidden = submitted(session, client), submitted(session, client)
    for sample in (shown, hidden):
        aligned(session, sample)
        place(session, sample, build)
    # Mẫu bị ẩn không là tip tạm (API không trả nó), nên không chiếm chỗ trong trần.
    hidden.status = "hidden"
    waiting = [submitted(session, client) for _ in range(2)]
    for sample in waiting:
        aligned(session, sample)
    fake_placing(monkeypatch, lambda dataset, sample: False)

    result = placement.place_pending(placing(session, tmp_path, "place_pending", {"dataset": "dengue-denv1"}))

    assert placed_samples(session, build) == [shown.id, hidden.id, waiting[1].id]
    assert (result["placed"], result["skipped"]) == (1, 1)


def test_the_limit_of_a_build_does_not_count_a_sample_that_is_already_a_tip_of_it(
    session, client, lab, data_dir, tmp_path, monkeypatch
):
    # Trần đếm đúng những tip tạm mà API trả về; API bỏ mẫu đã nằm trong build, dù nó còn một chỗ gắn trên build đó.
    monkeypatch.setattr(settings, "max_placements_per_lab", 1)
    dataset = make_dataset(session)
    build = published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    member = submitted(session, client)
    aligned(session, member)
    place(session, member, build)
    session.add(BuildSample(build_id=build.id, sample_id=member.id, role="home"))
    session.flush()
    assert client.get("/api/datasets/dengue-denv1/placements").json()["total"] == 0
    waiting = submitted(session, client)
    aligned(session, waiting)
    fake_placing(monkeypatch, lambda dataset, sample: False)

    result = placement.place_pending(placing(session, tmp_path, "place_pending", {"dataset": "dengue-denv1"}))

    assert placed_samples(session, build) == [member.id, waiting.id]
    assert (result["placed"], result["skipped"]) == (1, 0)


def test_a_new_sample_is_not_placed_on_a_build_that_already_holds_its_limit(
    session, client, lab, data_dir, tmp_path, monkeypatch
):
    monkeypatch.setattr(settings, "max_placements_per_lab", 1)
    dataset = make_dataset(session)
    build = published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    earlier = submitted(session, client)
    aligned(session, earlier)
    place(session, earlier, build)
    sample = submitted(session, client)
    aligned(session, sample)
    session.execute(update(Job).values(status="queued"))  # job kiểm tra của mẫu được chạy lại
    fake_placing(monkeypatch, lambda dataset, sample: False)

    result = ingest_sample(JobContext(session=session, job=queue.claim(session, "w1"), work_dir=tmp_path))

    assert placed_samples(session, build) == [earlier.id]
    assert (result["placed_on"], result["full"]) == ([], ["dengue-denv1"])


# --- Admin ẩn mẫu ---


def test_only_an_admin_can_hide_a_sample(session, client, lab):
    sample = submitted(session, client)
    aligned(session, sample)
    path = f"/api/admin/samples/{sample.internal_id}/hide"

    assert client.post(path, headers=BROWSER).status_code == 403
    client.post("/api/auth/logout", headers=BROWSER)
    assert client.post(path, headers=BROWSER).status_code == 401
    session.refresh(sample)
    assert sample.status == "accepted"


def test_hiding_takes_a_sample_out_of_public_view_and_unhiding_brings_it_back(session, client, lab, data_dir):
    dataset = make_dataset(session)
    build = published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    sample = submitted(session, client)
    aligned(session, sample)
    place(session, sample, build)
    admin = make_user(session, "boss@example.org", role="admin")
    log_in(client, admin.email)
    public = (f"/api/samples/{sample.internal_id}", "/api/datasets/dengue-denv1/placements")

    assert client.post(f"/api/admin/samples/{sample.internal_id}/hide", headers=BROWSER).status_code == 204

    assert client.get(public[0]).status_code == 404
    assert client.get(public[1]).json()["items"] == []
    # Ẩn lần nữa là sai trạng thái, không phải thành công lặng lẽ.
    again = client.post(f"/api/admin/samples/{sample.internal_id}/hide", headers=BROWSER)
    assert (again.status_code, again.json()["error"]["code"]) == (409, "INVALID_STATE")

    assert client.post(f"/api/admin/samples/{sample.internal_id}/unhide", headers=BROWSER).status_code == 204

    assert client.get(public[0]).status_code == 200
    assert len(client.get(public[1]).json()["items"]) == 1
    logged = session.execute(
        select(AuditLog.action, AuditLog.actor_id, AuditLog.subject)
        .where(AuditLog.action.like("sample_%hidden"))
        .order_by(AuditLog.id)
    ).all()
    assert [tuple(row) for row in logged] == [
        ("sample_hidden", admin.id, f"sample:{sample.internal_id}"),
        ("sample_unhidden", admin.id, f"sample:{sample.internal_id}"),
    ]


def queued_publications(session) -> list[int]:
    return sorted(
        session.scalars(
            select(Job.params["build_id"].as_integer()).where(Job.kind == "publish_build", Job.status == "queued")
        )
    )


def test_hiding_or_showing_a_tip_queues_one_publication_of_every_current_tree_it_is_in(session, client, lab, data_dir):
    # Phase 53 (A4): file đã publish chỉ đổi khi publish lại; không xếp thì mẫu bị ẩn còn trên cây tới lần dựng sau.
    tip, other = dated_sample(session), dated_sample(session)
    genome = published(session, make_dataset(session), data_dir, [tip, other])
    gene_e = published(session, make_dataset(session, slug="dengue-denv1-e"), data_dir, [tip, other])
    outside = dated_sample(session)
    make_user(session, "boss@example.org", role="admin")
    log_in(client, "boss@example.org")

    assert client.post(f"/api/admin/samples/{outside.internal_id}/hide", headers=BROWSER).status_code == 204
    assert queued_publications(session) == []

    assert client.post(f"/api/admin/samples/{tip.internal_id}/hide", headers=BROWSER).status_code == 204
    assert queued_publications(session) == sorted([genome.id, gene_e.id])

    # Job còn chờ chưa đọc gì, nên nó sẽ thấy cả việc hiện lại: không xếp thêm.
    assert client.post(f"/api/admin/samples/{tip.internal_id}/unhide", headers=BROWSER).status_code == 204
    assert queued_publications(session) == sorted([genome.id, gene_e.id])


def test_after_the_republication_a_hidden_tip_is_gone_from_the_published_files(session, client, lab, data_dir):
    tip, other = dated_sample(session), dated_sample(session)
    build = published(session, make_dataset(session), data_dir, [tip, other])
    make_user(session, "boss@example.org", role="admin")
    log_in(client, "boss@example.org")
    client.post(f"/api/admin/samples/{tip.internal_id}/hide", headers=BROWSER)

    publish_build(session, build)

    session.refresh(build)
    tips = json.loads((data_dir / "builds" / build.path / "tree.json").read_text(encoding="utf-8"))["name"]
    assert tip.internal_id not in tips and other.internal_id in tips


def test_a_provisional_tip_hung_on_a_tip_that_gets_hidden_stays_on_the_tree(session, client, lab, data_dir):
    # Review P53, phát hiện 1: gắn tạm chạy trên cây gốc, nên mẫu có thể bám vào chính tip bị ẩn hay vào một node
    # trong chỉ dẫn tới tip bị ẩn. Sau khi cắt, nó bám vào node tổ tiên gần nhất còn trên cây, không biến mất.
    #   cây rich: NODE_0000000 ─┬─ NODE_0000001 ─┬─ a
    #                           │                └─ b
    #                           └─ c
    a, b, c = dated_sample(session), dated_sample(session), dated_sample(session)
    build = make_build(session, make_dataset(session), [a, b, c], data_dir / "builds", data_dir, rich=True)
    publish_build(session, build)
    sample = submitted(session, client)
    aligned(session, sample)
    place(session, sample, build, parent_node="NODE_0000001", branch_node=a.internal_id)

    def hung_on() -> list[tuple]:
        listed = client.get("/api/datasets/dengue-denv1/placements").json()["items"]
        return [(item["internalId"], item["parentNode"], item["branchNode"]) for item in listed]

    a.status = "hidden"  # nhánh nó chẻ không còn; node cha còn
    session.flush()
    publish_build(session, build)
    assert hung_on() == [(sample.internal_id, "NODE_0000001", None)]

    b.status = "hidden"  # node cha cũng mất: lùi lên gốc
    session.flush()
    publish_build(session, build)
    assert hung_on() == [(sample.internal_id, "NODE_0000000", None)]


def test_a_sample_still_being_checked_or_rejected_cannot_be_made_public_by_unhiding(session, client, lab):
    sample = submitted(session, client)
    make_user(session, "boss@example.org", role="admin")
    log_in(client, "boss@example.org")

    for status in ("received", "rejected"):
        sample.status = status
        session.flush()
        for action in ("hide", "unhide"):
            response = client.post(f"/api/admin/samples/{sample.internal_id}/{action}", headers=BROWSER)
            assert (response.status_code, response.json()["error"]["code"]) == (409, "INVALID_STATE")
    missing = client.post("/api/admin/samples/S9999999/hide", headers=BROWSER)
    assert (missing.status_code, missing.json()["error"]["code"]) == (404, "SAMPLE_NOT_FOUND")


# --- Danh mục đơn vị hành chính ---


def test_the_units_list_gives_the_form_both_province_sets_with_their_dates(client):
    everything = client.get("/api/units").json()["items"]
    provinces = client.get("/api/units?level=province").json()["items"]

    assert len(everything) == 3 + 6 + 63 + 34
    assert [len([unit for unit in provinces if unit["unitSet"] == name]) for name in ("vn63", "vn34")] == [63, 34]
    by_code = {unit["code"]: unit for unit in provinces}
    assert by_code["vn63:ha-noi"] == {
        "code": "vn63:ha-noi",
        "level": "province",
        "unitSet": "vn63",
        "nameVi": "Hà Nội",
        "nameEn": "Ha Noi",
        "parentCode": "vnr:red-river-delta",
        "successorCode": "vn34:ha-noi",
        "validFrom": None,
        "validTo": "2025-06-30",
    }
    assert (by_code["vn34:ha-noi"]["validFrom"], by_code["vn34:ha-noi"]["validTo"]) == ("2025-07-01", None)
    assert client.get("/api/units?level=planet").status_code == 422


# --- Sửa mẫu đã nộp ---


def correct(client, sample: Sample, **changes):
    """Gửi một lần sửa; không nói gì thêm thì gửi lại đúng các giá trị của lúc nộp."""
    body = {key: value for key, value in payload(**changes).items() if key not in ("fasta", "publish")}
    return client.patch(f"/api/submissions/{sample.internal_id}", json=body, headers=BROWSER)


def accepted(session, client, **changes) -> Sample:
    internal_id = submit(client, **changes).json()["internalId"]
    sample = session.scalars(select(Sample).where(Sample.internal_id == internal_id)).one()
    aligned(session, sample)
    return sample


def stored(session, sample: Sample) -> tuple:
    session.expire_all()
    return (
        sample.display_name,
        sample.collection_date_raw,
        sample.date_min,
        sample.date_max,
        sample.division_raw,
        sample.admin_unit_code,
        sample.region_code,
        sample.host,
        sample.status,
    )


def audit_rows(session) -> list[tuple[str, str | None, dict]]:
    return [(row.action, row.subject, row.detail) for row in session.scalars(select(AuditLog).order_by(AuditLog.id))]


def test_a_lab_corrects_the_name_date_province_and_host_of_its_sample(session, client, lab):
    sample = accepted(session, client)
    sequence = session.scalar(select(SampleSequence.sha256).where(SampleSequence.sample_id == sample.id))
    internal_id = sample.internal_id

    response = correct(
        client,
        sample,
        displayName="  Đà Nẵng/02/2023 ",
        collectionDate="2023-02",
        unitCode="vn63:da-nang",
        host="Aedes aegypti",
    )

    body = response.json()
    assert response.status_code == 200
    assert (body["internalId"], body["displayName"], body["collectionDate"], body["unitCode"], body["host"]) == (
        internal_id,
        "Đà Nẵng/02/2023",
        "2023-02-XX",
        "vn63:da-nang",
        "Aedes aegypti",
    )
    da_nang = session.get(AdminUnit, "vn63:da-nang")
    assert stored(session, sample) == (
        "Đà Nẵng/02/2023",
        "2023-02-XX",
        dt.date(2023, 2, 1),
        dt.date(2023, 2, 28),
        da_nang.name_vi,
        "vn63:da-nang",
        da_nang.parent_code,
        "Aedes aegypti",
        "accepted",
    )
    # Chuỗi không đổi, và không có việc kiểm tra mới nào được xếp.
    assert session.scalar(select(SampleSequence.sha256).where(SampleSequence.sample_id == sample.id)) == sequence
    assert session.scalar(select(func.count()).select_from(Job)) == 1
    assert audit_rows(session)[-1] == (
        "sample_edited",
        f"sample:{internal_id}",
        {"fields": ["collectionDate", "displayName", "host", "unitCode"]},
    )


def test_a_correction_names_only_the_fields_that_changed(session, client, lab):
    sample = accepted(session, client)

    assert correct(client, sample, host=None).status_code == 200

    assert stored(session, sample)[7] is None
    assert audit_rows(session)[-1][2] == {"fields": ["host"]}


def test_sending_back_the_values_a_sample_already_has_leaves_no_trace(session, client, lab, data_dir):
    sample = accepted(session, client)
    published(session, make_dataset(session), data_dir, [sample])
    before = (stored(session, sample), len(audit_rows(session)), session.scalar(select(func.count()).select_from(Job)))

    # Khoảng trắng hai đầu của tên bị bỏ như lúc nộp, nên đây vẫn là cùng một tên.
    response = correct(client, sample, displayName="  Hà_Nội/01/2024  ")

    assert response.status_code == 200
    after = (stored(session, sample), len(audit_rows(session)), session.scalar(select(func.count()).select_from(Job)))
    assert after == before


def test_only_the_lab_that_submitted_a_sample_can_correct_it(session, client, lab):
    sample = accepted(session, client)
    before = stored(session, sample)
    make_user(session, "other@example.org")
    make_user(session, "boss@example.org", role="admin")

    without_header = client.patch(f"/api/submissions/{sample.internal_id}", json=payload(displayName="của tôi"))
    assert (without_header.status_code, without_header.json()["error"]["code"]) == (403, "CSRF_HEADER_REQUIRED")

    log_in(client, "other@example.org")
    stranger = correct(client, sample, displayName="của tôi")
    assert (stranger.status_code, stranger.json()["error"]["code"]) == (404, "SUBMISSION_NOT_FOUND")

    # Admin xem được mọi mẫu, nhưng dữ liệu của một phòng xét nghiệm là do phòng đó khai.
    log_in(client, "boss@example.org")
    admin = correct(client, sample, displayName="của tôi")
    assert (admin.status_code, admin.json()["error"]["code"]) == (403, "FORBIDDEN")

    client.cookies.clear()
    guest = correct(client, sample, displayName="của tôi")
    assert (guest.status_code, guest.json()["error"]["code"]) == (401, "NOT_AUTHENTICATED")

    assert stored(session, sample) == before
    assert "sample_edited" not in [action for action, _, _ in audit_rows(session)]


@pytest.mark.parametrize(
    ("changes", "expected"),
    [
        ({"displayName": "   "}, [("displayName", "INVALID_NAME")]),
        ({"displayName": "hai\ndòng"}, [("displayName", "INVALID_NAME")]),
        ({"collectionDate": "15-13-2024"}, [("collectionDate", "INVALID_DATE")]),
        ({"collectionDate": "2099-01-01"}, [("collectionDate", "DATE_IN_FUTURE")]),
        ({"host": "Homo\nsapiens"}, [("host", "INVALID_HOST")]),
        ({"unitCode": "vn63:atlantis"}, [("unitCode", "UNKNOWN_UNIT")]),
        ({"unitCode": "vnr:red-river-delta"}, [("unitCode", "UNKNOWN_UNIT")]),
        ({"unitCode": "'; DROP TABLE sample; --"}, [("unitCode", "UNKNOWN_UNIT")]),
        # Ngày mới đưa mẫu sang bên kia ngày sáp nhập: tỉnh đang chọn không còn tồn tại vào ngày đó.
        ({"collectionDate": "2025-07-01"}, [("unitCode", "UNIT_NOT_VALID_ON_DATE")]),
        ({"unitCode": "vn34:ha-noi"}, [("unitCode", "UNIT_NOT_VALID_ON_DATE")]),
        (
            {"displayName": "", "collectionDate": "hôm qua", "unitCode": "vn63:atlantis", "host": "a\tb"},
            [
                ("displayName", "INVALID_NAME"),
                ("collectionDate", "INVALID_DATE"),
                ("host", "INVALID_HOST"),
                ("unitCode", "UNKNOWN_UNIT"),
            ],
        ),
    ],
)
def test_a_correction_that_is_wrong_is_refused_with_the_reason_and_nothing_changes(
    session, client, lab, changes, expected
):
    sample = accepted(session, client)
    before = (stored(session, sample), len(audit_rows(session)))

    response = correct(client, sample, **changes)

    assert (response.status_code, response.json()["error"]["code"]) == (422, "VALIDATION_ERROR")
    assert codes(response) == expected
    assert (stored(session, sample), len(audit_rows(session))) == before


def test_a_correction_must_carry_all_four_fields(session, client, lab):
    sample = accepted(session, client)

    response = client.patch(
        f"/api/submissions/{sample.internal_id}", json={"displayName": "chỉ có tên"}, headers=BROWSER
    )

    assert (response.status_code, response.json()["error"]["code"]) == (422, "VALIDATION_ERROR")
    assert stored(session, sample)[0] == "Hà_Nội/01/2024"


@pytest.mark.parametrize(
    ("state", "code"),
    [
        ("waiting for its check", "SAMPLE_BEING_CHECKED"),
        ("accepted, still being placed", "SAMPLE_BEING_CHECKED"),
        ("check broke down", "SAMPLE_NOT_EDITABLE"),
        ("rejected", "SAMPLE_NOT_EDITABLE"),
        ("hidden", "SAMPLE_NOT_EDITABLE"),
    ],
)
def test_a_sample_that_is_not_settled_as_accepted_cannot_be_corrected(session, client, lab, state, code):
    sample = submitted(session, client)
    job = session.get(Job, session.scalar(select(Submission.job_id).where(Submission.sample_id == sample.id)))
    if state == "accepted, still being placed":
        aligned(session, sample)
        job.status = "running"
    elif state == "check broke down":
        job.status = "failed"
    elif state == "rejected":
        job.status, sample.status = "succeeded", "rejected"
    elif state == "hidden":
        aligned(session, sample)
        sample.status = "hidden"
    session.flush()
    before = stored(session, sample)

    response = correct(client, sample, displayName="tên khác")

    assert (response.status_code, response.json()["error"]["code"]) == (409, code)
    assert stored(session, sample) == before


@pytest.mark.parametrize("internal_id", ["S9999999", "nothing", "S0000001%00"])
def test_correcting_a_submission_that_does_not_exist_is_not_found(client, lab, internal_id):
    body = {key: value for key, value in payload().items() if key != "fasta"}

    response = client.patch(f"/api/submissions/{internal_id}", json=body, headers=BROWSER)

    assert (response.status_code, response.json()["error"]["code"]) == (404, "SUBMISSION_NOT_FOUND")


def test_a_genbank_record_cannot_be_corrected_as_if_it_were_a_submission(session, client, lab):
    record = dated_sample(session, accession="OQ000001", display_name="bản ghi GenBank")

    response = correct(client, record, displayName="của tôi")

    assert response.status_code == 404
    session.expire_all()
    assert record.display_name == "bản ghi GenBank"


def test_a_provisional_tip_shows_the_corrected_values_at_once(session, client, lab, data_dir):
    other = dated_sample(session)
    dataset = make_dataset(session)
    build = published(session, dataset, data_dir, [other])
    sample = accepted(session, client)
    place(session, sample, build)

    correct(client, sample, displayName="Tên đã sửa", collectionDate="2023-05", unitCode="vn63:da-nang")

    (tip,) = client.get(f"/api/datasets/{dataset.slug}/placements").json()["items"]
    assert (tip["displayName"], tip["collectionDate"], tip["dateMin"], tip["dateMax"], tip["unitCode"]) == (
        "Tên đã sửa",
        "2023-05-XX",
        "2023-05-01",
        "2023-05-31",
        "vn63:da-nang",
    )
    # Tip tạm đọc thẳng từ database: không có bản publish nào phải viết lại.
    assert session.scalar(select(func.count()).select_from(Job).where(Job.kind == "publish_build")) == 0


def test_correcting_an_official_tip_republishes_its_tree_without_rebuilding_it(
    session, client, lab, data_dir, tmp_path
):
    sample = accepted(session, client)
    other = dated_sample(session)
    dataset = make_dataset(session)
    build = published(session, dataset, data_dir, [sample, other])
    elsewhere = published(session, make_dataset(session, "dengue-denv1-north"), data_dir, [other])
    before = build.path

    response = correct(client, sample, displayName="Tên đã sửa", unitCode="vn63:da-nang")

    assert response.status_code == 200
    waiting = session.scalars(select(Job).where(Job.status == "queued").order_by(Job.id)).all()
    assert [(job.kind, job.params, job.priority) for job in waiting] == [
        ("publish_build", {"build_id": build.id}, queue.INTERACTIVE)
    ]
    assert elsewhere.path is not None  # cây không có mẫu này thì không bị đụng tới

    republish_build(JobContext(session=session, job=queue.claim(session, "w1"), work_dir=tmp_path))

    session.expire_all()
    old, new = data_dir / "builds" / before, data_dir / "builds" / build.path
    assert build.path != before and build.is_current
    assert (new / "tree.json").read_bytes() == (old / "tree.json").read_bytes()
    assert "Tên đã sửa" in json.loads((new / "tips.json").read_text(encoding="utf-8"))["displayName"]
    assert "Tên đã sửa" not in json.loads((old / "tips.json").read_text(encoding="utf-8"))["displayName"]
    assert "vn63:da-nang" in json.loads((new / "col.unit.json").read_text(encoding="utf-8"))["values"]


def test_correcting_the_date_changes_what_the_next_tree_is_built_from_but_correcting_the_name_does_not(
    session, client, lab
):
    sample = accepted(session, client)
    dataset = make_dataset(session)

    def tree_inputs() -> str:
        session.expire_all()
        choices = select_samples(session, dataset)
        assert sample.id in {choice.sample_id for choice in choices}
        return inputs_hash(session, dataset, choices)

    before = tree_inputs()

    correct(client, sample, displayName="Tên đã sửa", host=None)
    assert tree_inputs() == before

    correct(client, sample, displayName="Tên đã sửa", host=None, collectionDate="2024-01-16")
    assert tree_inputs() != before


# --- Nộp nhiều chuỗi một lần (Phase 36) ---

HEADER = "name\tcollection_date\tprovince\thost"


def batch(client, records, rows, *, allow=None, header=HEADER, publish=None):
    """Gửi một lô: `records` là các cặp (tên, chuỗi) của file FASTA, `rows` là các dòng của file TSV."""
    body = {
        "fasta": "".join(f">{name} mô tả\n{sequence}\n" for name, sequence in records),
        "metadata": "\n".join([header, *rows]) + "\n",
    }
    if allow is not None:
        body["allowIdentical"] = allow
    if publish is not None:
        body["publish"] = publish
    return client.post("/api/submissions/batch", json=body, headers=BROWSER)


def rows_for(names, date="2024", province="vn63:ha-noi"):
    return [f"{name}\t{date}\t{province}\t" for name in names]


def outcome(response):
    assert response.status_code == 201, response.json()
    return [
        (item["name"], item["status"], [(problem["field"], problem["code"]) for problem in item["problems"]])
        for item in response.json()["items"]
    ]


def batches_logged(session):
    return list(session.scalars(select(AuditLog.detail).where(AuditLog.action == "batch_submitted")))


def test_a_batch_needs_a_login_and_the_header_of_the_app(session, client):
    assert batch(client, [("a", fresh_genome())], rows_for(["a"])).status_code == 401
    make_user(session, "lab@example.org")
    log_in(client, "lab@example.org")

    without_header = client.post("/api/submissions/batch", json={"fasta": ">a\nACGT\n", "metadata": HEADER})

    assert (without_header.status_code, without_header.json()["error"]["code"]) == (403, "CSRF_HEADER_REQUIRED")
    assert counts(session) == (0, 0, 0)


def test_each_good_row_of_a_batch_becomes_a_sample_with_its_own_check_and_a_bad_row_leaves_nothing(
    session, client, lab
):
    build_job = queue.enqueue(session, "build_dataset", {"dataset": "dengue-denv1"})

    response = batch(
        client,
        [("Hà_Nội/01/2024", fresh_genome()), ("hong", "ACGT" * 10), ("Đà_Nẵng/02/2024", fresh_genome())],
        [
            "Hà_Nội/01/2024\t2024-01-15\tvn63:ha-noi\tHomo sapiens",
            "hong\t2024-01-15\tvn63:ha-noi\t",
            "Đà_Nẵng/02/2024\t2024-02\tĐà Nẵng\t",
        ],
    )

    assert outcome(response) == [
        ("Hà_Nội/01/2024", "submitted", []),
        ("hong", "invalid", [("sequence", "SEQUENCE_TOO_SHORT")]),
        ("Đà_Nẵng/02/2024", "submitted", []),
    ]
    body = response.json()
    assert (body["submitted"], body["refused"]) == (2, 1)
    first, bad, third = body["items"]
    assert (bad["submission"], bad["matches"], bad["matchCount"]) == (None, [], 0)
    assert (first["submission"]["displayName"], first["submission"]["status"]) == ("Hà_Nội/01/2024", "received")
    assert first["submission"]["host"] == "Homo sapiens"
    assert (third["submission"]["unitCode"], third["submission"]["collectionDate"]) == ("vn63:da-nang", "2024-02-XX")
    # Mẫu trả về giống hệt thứ người nộp đọc lại được.
    assert client.get(f"/api/submissions/{first['submission']['internalId']}").json() == first["submission"]
    # Hai mẫu, hai lần nộp, hai chuỗi, hai job kiểm tra đứng trước job dựng cây; dòng hỏng không để lại gì.
    assert counts(session) == (2, 2, 3)
    assert session.scalar(select(func.count()).select_from(SampleSequence)) == 2
    ingest = session.scalars(select(Job).where(Job.kind == "ingest_sample")).all()
    assert len(ingest) == 2 and all(job.priority > build_job.priority for job in ingest)
    assert session.scalars(select(Submission.submitter_id)).all() == [lab.id, lab.id]
    # Lô không nói gì thì chưa công bố (Phase 38).
    assert submissions_logged(session) == [{"publish": False}, {"publish": False}]
    assert batches_logged(session) == [{"submitted": 2, "refused": 1}]


def test_a_batch_where_no_row_is_taken_still_answers_and_is_logged(session, client, lab):
    response = batch(client, [("hong", "ACGT")], rows_for(["hong"]))

    assert outcome(response) == [("hong", "invalid", [("sequence", "SEQUENCE_TOO_SHORT")])]
    assert (response.json()["submitted"], response.json()["refused"]) == (0, 1)
    assert counts(session) == (0, 0, 0)
    assert batches_logged(session) == [{"submitted": 0, "refused": 1}]


def test_every_rule_of_a_single_submission_holds_for_each_row(session, client, lab):
    response = batch(
        client,
        [(f"m{number}", fresh_genome()) for number in range(6)] + [("m6", fresh_genome().lower().replace("t", "u"))],
        [
            "m0\t2099-01-01\tvn63:ha-noi\t",
            "m1\t15-13-2024\tvn63:ha-noi\t",  # tháng 13 (dạng có gạch được nhận từ Phase 68)
            "m2\t2024\tvn63:khong-co\t",
            "m3\t2026-01-01\tvn63:ha-noi\t",  # bộ 63 đã hết hiệu lực từ 2025-07-01
            "m4\t2024\tvn63:ha-noi\t" + "x" * 200,
            "m5\t\tvn63:ha-noi\t",
            "m6\t2024\tvn63:ha-noi\t",  # chữ thường và U: như nộp lẻ, được nhận
        ],
    )

    assert [(name, problems) for name, _, problems in outcome(response)] == [
        ("m0", [("collection_date", "DATE_IN_FUTURE")]),
        ("m1", [("collection_date", "INVALID_DATE")]),
        ("m2", [("province", "UNKNOWN_UNIT")]),
        ("m3", [("province", "UNIT_NOT_VALID_ON_DATE")]),
        ("m4", [("host", "INVALID_HOST")]),
        ("m5", [("collection_date", "INVALID_DATE")]),
        ("m6", []),
    ]
    assert counts(session) == (1, 1, 1)


def test_a_name_that_a_single_submission_would_refuse_is_refused_on_its_row(session, client, lab):
    response = batch(
        client,
        [("tốt", fresh_genome()), ("ẩn\u202ekhuất", fresh_genome()), ("x" * 301, fresh_genome())],
        rows_for(["tốt", "ẩn\u202ekhuất", "x" * 301]),
    )

    assert outcome(response) == [
        ("tốt", "submitted", []),
        ("ẩn\u202ekhuất", "invalid", [("name", "INVALID_NAME")]),
        ("x" * 301, "invalid", [("name", "INVALID_NAME")]),
    ]


def test_a_province_is_found_by_its_code_or_its_vietnamese_name(session, client, lab):
    response = batch(
        client,
        [(f"m{number}", fresh_genome()) for number in range(7)],
        [
            "m0\t2024-01-15\tvn63:ha-noi\t",
            "m1\t2024-01-15\t  hà nội \t",  # không phân biệt hoa thường, bỏ khoảng trắng hai đầu
            "m2\t2025-08-01\tHà Nội\t",  # sau ngày sáp nhập: Hà Nội của bộ 34
            "m3\t2025\tHà Nội\t",  # năm 2025 có cả hai bộ: phải ghi mã
            "m4\t2024\tHa Noi\t",  # không dấu: được nhận từ Phase 59
            "m5\t2025\tvn34:ha-noi\t",  # mã thì không bao giờ mơ hồ
            "m6\t2024\tHa\u0300 No\u0302\u0323i\t",  # gõ dạng tổ hợp
        ],
    )

    assert [(name, status, problems) for name, status, problems in outcome(response)] == [
        ("m0", "submitted", []),
        ("m1", "submitted", []),
        ("m2", "submitted", []),
        ("m3", "invalid", [("province", "AMBIGUOUS_UNIT")]),
        ("m4", "submitted", []),
        ("m5", "submitted", []),
        ("m6", "submitted", []),
    ]
    items = response.json()["items"]
    assert [items[k]["submission"]["unitCode"] for k in (0, 1, 2, 4, 5, 6)] == [
        "vn63:ha-noi",
        "vn63:ha-noi",
        "vn34:ha-noi",
        "vn63:ha-noi",
        "vn34:ha-noi",
        "vn63:ha-noi",
    ]


def test_a_wrong_date_is_the_only_problem_reported_even_for_a_name_both_province_sets_have(session, client, lab):
    # Ngày sai thì không xét hiệu lực của tỉnh: lời báo chỉ nói về ngày, không nói tên tỉnh mơ hồ hay không tồn tại.
    response = batch(client, [("m", fresh_genome())], ["m\t2025-13\tHà Nội\t"])

    assert outcome(response) == [("m", "invalid", [("collection_date", "INVALID_DATE")])]


def test_a_province_name_that_existed_only_before_the_merger_means_its_successor_after_it(session, client, lab):
    # Phase 68 (#7): như bộ phân giải GenBank, tên cũ ghi cho mẫu lấy sau ngày sáp nhập đi theo tỉnh kế thừa.
    gone = session.scalars(
        select(AdminUnit).where(AdminUnit.unit_set == "vn63", AdminUnit.valid_to.is_not(None)).order_by(AdminUnit.code)
    ).all()
    kept = {name for (name,) in session.execute(select(AdminUnit.name_vi).where(AdminUnit.unit_set == "vn34"))}
    merged = next(unit for unit in gone if unit.name_vi not in kept)

    response = batch(
        client,
        [("truoc", fresh_genome()), ("sau", fresh_genome())],
        [f"truoc\t2024\t{merged.name_vi}\t", f"sau\t2026-01-01\t{merged.name_vi}\t"],
    )

    assert outcome(response) == [
        ("truoc", "submitted", []),
        ("sau", "submitted", []),
    ]
    items = response.json()["items"]
    assert items[0]["submission"]["unitCode"] == merged.code
    assert items[1]["submission"]["unitCode"] == merged.successor_code
    assert merged.successor_code.startswith("vn34:")


def test_an_old_province_code_after_the_merger_is_still_refused(session, client, lab):
    # Mã thì không đi theo kế thừa: ghi mã cũ cho ngày sau mốc là một lỗi rõ, như ở form một mẫu.
    response = batch(client, [("m", fresh_genome())], ["m\t2026-01-01\tvn63:khanh-hoa\t"])

    assert outcome(response) == [("m", "invalid", [("province", "UNIT_NOT_VALID_ON_DATE")])]


def test_an_old_name_also_used_by_the_new_set_means_the_new_province_after_the_merger(session, client, lab):
    # Tên mà bộ 34 cũng dùng (Hà Nội) đã ra tỉnh mới mà không cần kế thừa; dạng ngày có gạch (Phase 68, G10).
    response = batch(client, [("m", fresh_genome())], ["m\t15-08-2025\tHa Noi\t"])

    assert outcome(response) == [("m", "submitted", [])]
    assert response.json()["items"][0]["submission"]["unitCode"] == "vn34:ha-noi"


def test_rows_that_do_not_pair_are_refused_one_by_one_in_the_order_of_the_files(session, client, lab):
    response = batch(
        client,
        [("a", fresh_genome()), ("b", fresh_genome()), ("b", fresh_genome()), ("c", fresh_genome())],
        rows_for(["e", "a", "d", "c"]),
    )

    assert outcome(response) == [
        ("a", "submitted", []),
        ("b", "invalid", [("name", "DUPLICATE_NAME")]),
        ("b", "invalid", [("name", "DUPLICATE_NAME")]),
        ("c", "submitted", []),
        ("e", "invalid", [("name", "MISSING_SEQUENCE")]),
        ("d", "invalid", [("name", "MISSING_SEQUENCE")]),
    ]
    assert counts(session) == (2, 2, 2)


def test_a_batch_that_cannot_be_read_is_refused_whole(session, client, lab):
    good = [("a", fresh_genome())]

    not_fasta = client.post(
        "/api/submissions/batch", json={"fasta": "ACGT", "metadata": f"{HEADER}\na\t2024\tx\t\n"}, headers=BROWSER
    )
    no_column = batch(client, good, ["a\t2024"], header="name\tcollection_date")
    twice = batch(client, good, ["a\t2024\tx\ty"], header="name\tcollection_date\tprovince\tName")
    empty = batch(client, good, [])
    too_many = batch(client, [(f"m{n}", fresh_genome()) for n in range(21)], rows_for(["m0"]))
    too_big = client.post(
        "/api/submissions/batch",
        json={"fasta": f">a\n{GENOME}\n", "metadata": HEADER + "\n" + "x" * (256 * 1024)},
        headers=BROWSER,
    )
    wrong_type = client.post(
        "/api/submissions/batch", json={"fasta": 12, "metadata": None, "allowIdentical": "a"}, headers=BROWSER
    )
    too_many_names = batch(client, good, rows_for(["a"]), allow=[f"m{n}" for n in range(21)])

    assert codes(not_fasta) == [("fasta", "NOT_FASTA")]
    assert codes(no_column) == [("metadata", "MISSING_COLUMN")]
    assert codes(twice) == [("metadata", "DUPLICATE_COLUMN")]
    assert codes(empty) == [("metadata", "EMPTY_METADATA")]
    assert codes(too_many) == [("fasta", "TOO_MANY_SEQUENCES")]
    assert codes(too_big) == [("metadata", "METADATA_TOO_LARGE")]
    responses = (not_fasta, no_column, twice, empty, too_many, too_big, wrong_type, too_many_names)
    assert {response.status_code for response in responses} == {422}
    # Lời báo không chép lại nội dung người gửi lên.
    assert "12" not in json.dumps(wrong_type.json()["error"]["details"])
    assert counts(session) == (0, 0, 0)
    assert batches_logged(session) == []


def test_a_batch_counts_whole_against_the_waiting_limit(session, client, lab, monkeypatch):
    monkeypatch.setattr(service, "MAX_PENDING", 4)
    assert submit(client).status_code == 201

    # Đếm mọi bản ghi của lô, kể cả bản ghi sẽ bị từ chối (chuỗi hỏng, không có dòng metadata): 1 đang chờ + 4 > 4.
    over = batch(
        client, [("a", fresh_genome()), ("b", fresh_genome()), ("c", fresh_genome()), ("d", "ACGT")], rows_for("a")
    )
    assert (over.status_code, over.json()["error"]["code"]) == (429, "TOO_MANY_PENDING")
    assert counts(session) == (1, 1, 1)
    assert batches_logged(session) == []

    # Vừa đúng trần: 1 + 3 = 4.
    fits = batch(client, [(name, fresh_genome()) for name in "abc"], rows_for("abc"))
    assert fits.status_code == 201
    assert counts(session) == (4, 4, 4)


def test_a_batch_counts_whole_against_the_daily_limit(session, client, lab, monkeypatch):
    monkeypatch.setattr(service, "MAX_PER_DAY", 4)
    assert submit(client).status_code == 201
    session.execute(update(Job).values(status="succeeded"))

    over = batch(client, [(name, fresh_genome()) for name in "abcd"], rows_for("abcd"))
    assert (over.status_code, over.json()["error"]["code"]) == (429, "TOO_MANY_TODAY")
    assert counts(session) == (1, 1, 1)

    fits = batch(client, [(name, fresh_genome()) for name in "abc"], rows_for("abc"))
    assert fits.status_code == 201
    assert counts(session) == (4, 4, 4)


def test_a_batch_that_cannot_be_read_is_refused_before_the_limits_are_looked_at(session, client, lab, monkeypatch):
    monkeypatch.setattr(service, "MAX_PENDING", 0)

    response = batch(client, [(f"m{n}", fresh_genome()) for n in range(21)], rows_for(["m0"]))

    assert codes(response) == [("fasta", "TOO_MANY_SEQUENCES")]


def test_an_identical_sequence_in_a_batch_is_asked_about_row_by_row(session, client, lab):
    first = submit(client, fasta=f">a\n{GENOME}\n").json()
    twin = fresh_genome()

    asked = batch(
        client,
        [("cu", GENOME.lower()), ("moi", fresh_genome()), ("sinh-doi-1", twin), ("sinh-doi-2", twin)],
        rows_for(["cu", "moi", "sinh-doi-1", "sinh-doi-2"]),
    )

    assert [(name, status) for name, status, _ in outcome(asked)] == [
        ("cu", "identical"),
        ("moi", "submitted"),
        ("sinh-doi-1", "submitted"),
        # Giống hệt dòng trước của chính lô này, dòng vừa được lưu.
        ("sinh-doi-2", "identical"),
    ]
    old, _, saved_twin, second_twin = asked.json()["items"]
    assert (old["matchCount"], old["matches"][0]["internalId"], old["submission"]) == (1, first["internalId"], None)
    assert second_twin["matches"] == [
        {
            "internalId": saved_twin["submission"]["internalId"],
            "displayName": "sinh-doi-1",
            "source": "submission",
            "accession": None,
            "mine": True,
        }
    ]
    assert counts(session) == (3, 3, 3)

    # Xác nhận chỉ cho đúng tên được nêu: "cu" được nhận, "sinh-doi-2" (không nêu) vẫn bị hỏi; tên lạ bị bỏ qua.
    again = batch(client, [("cu", GENOME), ("sinh-doi-2", twin)], rows_for(["cu", "sinh-doi-2"]), allow=["cu", "khac"])
    assert [(name, status) for name, status, _ in outcome(again)] == [("cu", "submitted"), ("sinh-doi-2", "identical")]
    assert submissions_logged(session)[-1] == {"publish": False, "identical_to": 1}
    assert counts(session) == (4, 4, 4)


def test_a_refused_row_is_not_something_a_later_row_can_be_identical_to(session, client, lab):
    same = fresh_genome()

    response = batch(client, [("dau", same), ("sau", same)], ["dau\t2099\tvn63:ha-noi\t", *rows_for(["sau"])])

    assert outcome(response) == [("dau", "invalid", [("collection_date", "DATE_IN_FUTURE")]), ("sau", "submitted", [])]


def test_a_row_that_is_wrong_and_identical_is_wrong_and_names_no_sample(session, client, lab):
    submit(client, fasta=f">a\n{GENOME}\n")

    response = batch(client, [("cu", GENOME)], ["cu\t2099\tvn63:ha-noi\t"])

    assert outcome(response) == [("cu", "invalid", [("collection_date", "DATE_IN_FUTURE")])]
    assert (response.json()["items"][0]["matches"], response.json()["items"][0]["matchCount"]) == ([], 0)


def test_a_batch_does_not_reveal_that_another_lab_holds_the_same_unpublished_sequence(session, client, lab):
    other = make_user(session, "other@example.org")
    submitted_by(session, other, name="Của phòng khác", status="received")

    response = batch(client, [("cua-toi", GENOME)], rows_for(["cua-toi"]))

    assert outcome(response) == [("cua-toi", "submitted", [])]
    assert response.json()["items"][0]["matches"] == []


# --- Mầm bệnh và nước nhà của mẫu nộp (Phase 36b) ---


def test_a_submitted_sample_takes_its_pathogen_from_the_registry_and_its_country_from_the_settings(
    session, client, lab, monkeypatch
):
    monkeypatch.setattr(settings, "home_country", "Nước Thử")

    assert submit(client).status_code == 201

    sample = session.scalars(select(Sample)).one()
    assert (sample.pathogen, sample.country) == ("dengue", "Nước Thử")


def test_submissions_need_exactly_one_pathogen_that_takes_them(monkeypatch):
    dengue = PATHOGENS["dengue"]
    others = {key: pathogen for key, pathogen in PATHOGENS.items() if not pathogen.lineages}

    assert service.submission_pathogen() is dengue
    monkeypatch.setattr(service, "PATHOGENS", others)
    with pytest.raises(RuntimeError, match="0 pathogens"):
        service.submission_pathogen()
    monkeypatch.setattr(service, "PATHOGENS", {"a": dengue, "b": dengue})
    with pytest.raises(RuntimeError, match="2 pathogens"):
        service.submission_pathogen()


# --- Mẫu chưa công bố (Phase 38) ---


def unpublished(session, client, **changes) -> Sample:
    """Một mẫu nộp không chọn công bố, đã qua kiểm tra."""
    response = submit(client, publish=False, **changes)
    assert response.status_code == 201, response.json()
    sample = session.scalars(select(Sample).where(Sample.internal_id == response.json()["internalId"])).one()
    aligned(session, sample)
    return sample


def placement_ids(client, slug: str = "dengue-denv1", scope: str | None = None) -> dict[str, bool]:
    query = f"?scope={scope}" if scope else ""
    response = client.get(f"/api/datasets/{slug}/placements{query}")
    assert response.status_code == 200, response.json()
    body = response.json()
    assert body["total"] == len(body["items"])
    return {tip["internalId"]: tip["published"] for tip in body["items"]}


def publish(client, sample: Sample):
    return client.post(f"/api/submissions/{sample.internal_id}/publish", headers=BROWSER)


def published_logged(session) -> list[tuple]:
    rows = session.execute(
        select(AuditLog.actor_id, AuditLog.subject, AuditLog.detail)
        .where(AuditLog.action == "sample_published")
        .order_by(AuditLog.id)
    ).all()
    return [tuple(row) for row in rows]


def test_a_submission_is_unpublished_unless_the_lab_asks_to_publish_it(session, client, lab):
    body = payload()
    del body["publish"]
    quiet = client.post("/api/submissions", json=body, headers=BROWSER)
    loud = submit(client, publish=True)
    stringy = submit(client, publish="false")

    assert (quiet.status_code, loud.status_code) == (201, 201)
    assert (quiet.json()["publishedAt"], loud.json()["publishedAt"] is not None) == (None, True)
    # Chữ "false" là "không", không phải một giá trị khác rỗng bị coi là "có".
    assert (stringy.status_code, stringy.json()["publishedAt"]) == (201, None)
    stored = dict(session.execute(select(Sample.internal_id, Sample.published_at)).all())
    assert stored[quiet.json()["internalId"]] is None
    assert stored[loud.json()["internalId"]] is not None
    assert [entry.get("publish") for entry in submissions_logged(session)] == [False, True, False]


def test_a_batch_takes_one_publish_flag_for_every_row(session, client, lab):
    quiet = batch(client, [("mot", fresh_genome()), ("hai", fresh_genome())], rows_for(["mot", "hai"]))
    loud = batch(client, [("ba", fresh_genome())], rows_for(["ba"]), publish=True)

    assert [item["submission"]["publishedAt"] for item in quiet.json()["items"]] == [None, None]
    assert [item["submission"]["publishedAt"] is not None for item in loud.json()["items"]] == [True]


def test_an_unpublished_sample_is_checked_and_placed_but_only_its_lab_and_an_admin_see_it(
    session, client, lab, data_dir
):
    dataset = make_dataset(session)
    build = published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    public = accepted(session, client)
    private = unpublished(session, client)
    for sample in (public, private):
        place(session, sample, build)
    other = make_user(session, "other@example.org")
    make_user(session, "boss@example.org", role="admin")

    # Phòng nộp: mẫu của mình đã gắn tạm như mọi mẫu, kể cả khi chưa công bố.
    assert stage_of(client, private) == "placed"
    assert placement_ids(client, scope="mine") == {public.internal_id: True, private.internal_id: False}
    # Đường công khai không đổi theo phiên: kể cả phòng nộp cũng chỉ thấy mẫu đã công bố ở đó.
    assert placement_ids(client) == {public.internal_id: True}

    log_in(client, other.email)
    assert placement_ids(client, scope="mine") == {public.internal_id: True}
    assert client.get(f"/api/samples/{private.internal_id}").status_code == 404
    assert client.get(f"/api/submissions/{private.internal_id}").status_code == 404

    log_in(client, "boss@example.org")
    assert placement_ids(client, scope="mine") == {public.internal_id: True, private.internal_id: False}

    client.post("/api/auth/logout", headers=BROWSER)
    assert placement_ids(client) == {public.internal_id: True}
    listing = client.get("/api/samples").json()
    assert private.internal_id not in {item["internalId"] for item in listing["items"]}
    assert client.get(f"/api/samples/{private.internal_id}").status_code == 404


def test_the_tips_of_scope_mine_need_a_login_and_are_never_stored(session, client, data_dir):
    dataset = make_dataset(session)
    published(session, dataset, data_dir, [dated_sample(session)])

    refused = client.get("/api/datasets/dengue-denv1/placements?scope=mine")
    assert (refused.status_code, refused.json()["error"]["code"]) == (401, "NOT_AUTHENTICATED")
    assert refused.headers.get("cache-control") == "no-store"

    make_user(session, "lab@example.org")
    log_in(client, "lab@example.org")
    mine = client.get("/api/datasets/dengue-denv1/placements?scope=mine")
    assert (mine.status_code, mine.headers.get("cache-control")) == (200, "no-store")
    unknown = client.get("/api/datasets/dengue-denv1/placements?scope=all")
    assert unknown.status_code == 422


def test_publishing_makes_the_provisional_tip_public_at_once_and_is_logged(session, client, lab, data_dir):
    dataset = make_dataset(session)
    build = published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    sample = unpublished(session, client)
    place(session, sample, build)

    response = publish(client, sample)

    assert response.status_code == 204
    assert placement_ids(client) == {sample.internal_id: True}
    assert client.get(f"/api/submissions/{sample.internal_id}").json()["publishedAt"] is not None
    assert published_logged(session) == [(lab.id, f"sample:{sample.internal_id}", {"by": "lab"})]


def test_only_the_lab_that_submitted_a_sample_or_an_admin_can_publish_it(session, client, lab):
    first = unpublished(session, client)
    second = unpublished(session, client)
    other = make_user(session, "other@example.org")
    admin = make_user(session, "boss@example.org", role="admin")

    log_in(client, other.email)
    refused = publish(client, first)
    assert (refused.status_code, refused.json()["error"]["code"]) == (404, "SUBMISSION_NOT_FOUND")
    client.post("/api/auth/logout", headers=BROWSER)
    assert publish(client, first).status_code == 401

    log_in(client, admin.email)
    assert publish(client, second).status_code == 204

    session.expire_all()
    assert (first.published_at, second.published_at is not None) == (None, True)
    assert published_logged(session) == [(admin.id, f"sample:{second.internal_id}", {"by": "admin"})]


def test_a_sample_is_published_once_and_only_after_it_passed_the_check(session, client, lab):
    sample = unpublished(session, client)
    assert publish(client, sample).status_code == 204
    again = publish(client, sample)
    assert (again.status_code, again.json()["error"]["code"]) == (409, "ALREADY_PUBLISHED")

    for status in ("received", "rejected"):
        waiting = submitted(session, client, publish=False)
        waiting.status = status
        session.flush()
        refused = publish(client, waiting)
        assert (refused.status_code, refused.json()["error"]["code"]) == (409, "INVALID_STATE"), status
    for missing in ("S9999999", "khong-phai-ma"):
        assert publish(client, Sample(internal_id=missing)).status_code == 404
    genbank = add_sample(session)
    assert publish(client, genbank).status_code == 404
    assert len(published_logged(session)) == 1


def test_a_hidden_sample_can_be_published_and_stays_hidden(session, client, lab, data_dir):
    dataset = make_dataset(session)
    build = published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    sample = unpublished(session, client)
    place(session, sample, build)
    sample.status = "hidden"
    session.flush()

    assert publish(client, sample).status_code == 204
    assert placement_ids(client) == {}


def test_an_unpublished_sample_can_still_be_corrected_hidden_and_unhidden_without_becoming_public(
    session, client, lab, data_dir
):
    dataset = make_dataset(session)
    build = published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    sample = unpublished(session, client)
    place(session, sample, build)

    assert correct(client, sample, displayName="Tên đã sửa").status_code == 200
    make_user(session, "boss@example.org", role="admin")
    log_in(client, "boss@example.org")
    for action in ("hide", "unhide"):
        assert client.post(f"/api/admin/samples/{sample.internal_id}/{action}", headers=BROWSER).status_code == 204

    session.expire_all()
    assert (sample.status, sample.published_at) == ("accepted", None)
    assert placement_ids(client) == {}
    assert placement_ids(client, scope="mine") == {sample.internal_id: False}


def test_an_unpublished_sample_of_another_lab_is_never_named_as_identical(session, client, lab):
    other = make_user(session, "other@example.org")
    theirs = submitted_by(session, other, name="của phòng khác", status="accepted", publish=False)

    # Phòng này nộp đúng chuỗi đó mà không bị hỏi lại: chuỗi của phòng kia chưa công bố.
    response = submit(client, fasta=f">x\n{GENOME}\n")
    assert response.status_code == 201

    theirs.published_at = func.now()
    session.flush()
    again = identical(submit(client, fasta=f">x\n{GENOME}\n"))
    assert again["matchCount"] == 2  # mẫu vừa nộp của chính mình, và mẫu nay đã công bố của phòng kia
    assert {match["displayName"] for match in again["matches"]} == {"Hà_Nội/01/2024", "của phòng khác"}


def test_my_own_unpublished_sample_is_named_as_identical(session, client, lab):
    mine = submitted_by(session, lab, name="mẫu của tôi", status="accepted", publish=False)

    error = identical(submit(client, fasta=f">x\n{GENOME}\n"))

    assert error["matches"][0]["internalId"] == mine.internal_id


def test_a_record_stored_without_saying_whether_it_is_published_is_public(session, client):
    # Bản ghi GenBank và mọi mẫu có trước Phase 38 không ghi gì vào cột này: chúng là công khai.
    record = add_sample(session)

    assert record.published_at is not None
    assert client.get(f"/api/samples/{record.internal_id}").status_code == 200


# --- Chỉ báo tin cậy của tip tạm (Phase 55) ---


@pytest.mark.parametrize(
    ("gene", "branch", "qc_status", "uncertain"),
    [
        ("genome", 59, "good", False),
        ("genome", 60, "good", True),  # ngưỡng của cây genome: 60 thay thế
        ("genome", 0, "mediocre", True),
        ("genome", 0, "bad", True),
        ("genome", 59, None, False),  # gắn trước khi có QC
        ("E", E_THRESHOLD - 1, "good", False),
        ("E", E_THRESHOLD, "good", True),  # cây gen E có ngưỡng riêng, trên 1.485 nt
    ],
)
def test_a_provisional_tip_says_how_long_its_branch_is_and_whether_its_place_is_uncertain(
    session, client, lab, data_dir, gene, branch, qc_status, uncertain
):
    dataset = make_dataset(session) if gene == "genome" else e_dataset(session)
    build = published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    sample = submitted(session, client)
    aligned(session, sample)
    length = get_lineage("dengue", "denv1").reference(gene).reference_length
    place(session, sample, build, attach_div=0.01, div=0.01 + branch / length, qc_status=qc_status)

    (tip,) = client.get(f"/api/datasets/{dataset.slug}/placements").json()["items"]
    (placed_on,) = client.get(f"/api/submissions/{sample.internal_id}").json()["placements"]

    for one in (tip, placed_on):
        assert (one["qcStatus"], one["branchSubstitutions"], one["uncertain"]) == (qc_status, branch, uncertain)


def e_dataset(session) -> DatasetDef:
    dataset = DatasetDef(
        slug="dengue-denv1-e",
        title="Dengue denv1 gen E",
        pathogen="dengue",
        serotype="denv1",
        gene="E",
        min_length=1000,
        max_samples=2000,
    )
    session.add(dataset)
    session.flush()
    return dataset


def test_a_placement_with_a_qc_status_nextclade_does_not_use_is_refused_by_the_database(session, client, lab, data_dir):
    dataset = make_dataset(session)
    build = published(session, dataset, data_dir, [dated_sample(session)])
    sample = submitted(session, client)
    aligned(session, sample)
    with pytest.raises(IntegrityError):
        with session.begin_nested():
            place(session, sample, build, qc_status="excellent")


# --- Phase 68: stage `full` (G5), mẫu ẩn không có link tới cây (G9) ---


def test_a_sample_waiting_because_its_lab_is_full_on_the_tree_says_so(session, client, lab, data_dir, monkeypatch):
    monkeypatch.setattr(settings, "max_placements_per_lab", 1)
    dataset = make_dataset(session)
    build = published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    first, second = submitted(session, client), submitted(session, client)
    for sample in (first, second):
        aligned(session, sample)
    place(session, first, build)

    assert stage_of(client, first) == "placed"
    assert stage_of(client, second) == "full"

    # Chỗ được giải phóng (mẫu kia thành tip chính thức): không còn đầy.
    session.add(BuildSample(build_id=build.id, sample_id=first.id, role="home"))
    session.flush()
    assert stage_of(client, second) == "accepted"


def test_another_lab_being_full_does_not_make_a_sample_full(session, client, lab, data_dir, monkeypatch):
    monkeypatch.setattr(settings, "max_placements_per_lab", 1)
    dataset = make_dataset(session)
    build = published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    stranger = make_user(session, "phong-khac-day@example.org")
    theirs = submitted_by(session, stranger, name="của phòng khác", status="accepted")
    aligned(session, theirs)
    place(session, theirs, build)
    mine = submitted(session, client)
    aligned(session, mine)

    assert stage_of(client, mine) == "accepted"


def test_a_full_lab_does_not_hide_a_check_still_running_or_a_failed_placement(
    session, client, lab, data_dir, monkeypatch
):
    monkeypatch.setattr(settings, "max_placements_per_lab", 0)
    dataset = make_dataset(session)
    published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    sample = submitted(session, client)
    aligned(session, sample)
    job = session.get(Job, session.get(Submission, sample.id).job_id)

    job.status = "running"
    session.flush()
    assert stage_of(client, sample) == "processing"
    job.status = "failed"
    session.flush()
    assert stage_of(client, sample) == "placement_failed"
    job.status = "succeeded"
    session.flush()
    assert stage_of(client, sample) == "full"


def test_a_hidden_sample_has_no_way_to_the_tree(session, client, lab, data_dir):
    dataset = make_dataset(session)
    build = published(session, dataset, data_dir, [dated_sample(session), dated_sample(session)])
    placed_one, member = submitted(session, client), submitted(session, client)
    for sample in (placed_one, member):
        aligned(session, sample)
    place(session, placed_one, build)
    session.add(BuildSample(build_id=build.id, sample_id=member.id, role="home"))
    for sample in (placed_one, member):
        sample.status = "hidden"
    session.flush()

    for sample in (placed_one, member):
        body = client.get(f"/api/submissions/{sample.internal_id}").json()
        assert (body["stage"], body["placements"], body["inDatasets"]) == ("hidden", [], [])


def test_submissions_are_refused_for_a_pathogen_whose_tree_counts_divergence_in_whole_mutations(monkeypatch):
    # F7 (Phase 70): chỉ báo tin cậy của tip tạm nhân `div` với độ dài reference, nên chỉ đúng với `div` theo từng vị
    # trí. ncov ghi `div` là số đột biến (`divergence_unit: mutations`): mở nộp mẫu cho nó phải bị chặn.
    import dataclasses

    dengue = PATHOGENS["dengue"]
    covid = dataclasses.replace(PATHOGENS["sars-cov-2"], lineages=dengue.lineages)
    monkeypatch.setattr(service, "PATHOGENS", {"sars-cov-2": covid})
    with pytest.raises(RuntimeError, match="per site"):
        service.submission_pathogen()
