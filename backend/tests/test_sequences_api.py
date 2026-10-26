"""`POST /api/datasets/{slug}/sequences`: chuỗi của các mẫu đang hiện trên cây, chỉ mẫu công khai của build hiện hành
(`specs/SPEC-viewer-chia-se.md`, mục "FASTA của phần đang lọc")."""

import hashlib
import tempfile

import pytest
from sqlalchemy import select

from app.build.api import read_and_close
from app.config import settings
from app.models import Build, BuildSample, DatasetDef, SampleSequence
from tests.support import add_sample

WRITE = {"X-Requested-With": "test"}


def dataset(session, slug: str) -> DatasetDef:
    row = DatasetDef(
        slug=slug, title=slug, pathogen="dengue", serotype="denv1", gene="genome", min_length=5000, max_samples=2000
    )
    session.add(row)
    session.flush()
    return row


def sample(session, sequence: str, **fields):
    row = add_sample(session, **fields)
    session.add(
        SampleSequence(
            sample_id=row.id,
            sequence=sequence,
            length=len(sequence),
            sha256=hashlib.sha256(sequence.encode()).hexdigest(),
        )
    )
    session.flush()
    return row


def build(session, owner: DatasetDef, samples, *, current: bool = True) -> Build:
    row = Build(dataset_id=owner.id, sample_count=len(samples), is_current=current)
    session.add(row)
    session.flush()
    for one in samples:
        session.add(BuildSample(build_id=row.id, sample_id=one.id, role="home"))
    session.flush()
    return row


def current_build(session, owner: DatasetDef) -> int:
    return session.scalars(select(Build.id).filter_by(dataset_id=owner.id, is_current=True)).one()


def fasta(response) -> list[tuple[str, str]]:
    """Các cặp (tiêu đề, chuỗi) của một file FASTA; kiểm luôn mỗi dòng chuỗi dài tối đa 60 ký tự."""
    records: list[tuple[str, str]] = []
    for line in response.text.splitlines():
        if line.startswith(">"):
            records.append((line[1:], ""))
        else:
            assert len(line) <= 60
            name, sequence = records[-1]
            records[-1] = (name, sequence + line)
    return records


def ask(client, slug: str, samples: list[str]):
    return client.post(f"/api/datasets/{slug}/sequences", json={"samples": samples}, headers=WRITE)


def test_returns_the_sequences_of_the_samples_asked_for_in_that_order(session, client):
    denv1 = dataset(session, "dengue-denv1")
    first = sample(session, "ACGT" * 40, display_name="DENV1/VN/2019")
    second = sample(session, "TTGCA", display_name="DENV1/TH 2020")
    build(session, denv1, [first, second])

    response = ask(client, "dengue-denv1", [second.internal_id, first.internal_id])

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/x-fasta")
    assert response.headers["x-samples-returned"] == "2"
    assert fasta(response) == [("DENV1/TH 2020", "TTGCA"), ("DENV1/VN/2019", "ACGT" * 40)]
    assert response.text.splitlines()[3] == ("ACGT" * 40)[:60]


def test_only_public_samples_of_the_current_build_of_that_dataset_are_returned(session, client):
    denv1 = dataset(session, "dengue-denv1")
    denv2 = dataset(session, "dengue-denv2")
    shown = sample(session, "AAAA", display_name="shown")
    hidden = sample(session, "CCCC", display_name="hidden")
    rejected = sample(session, "GGGG", display_name="rejected", source="submission", accession=None)
    received = sample(session, "TTTT", display_name="received", source="submission", accession=None)
    old_build_only = sample(session, "ACAC", display_name="old build")
    other_dataset = sample(session, "GTGT", display_name="other dataset")
    no_build = sample(session, "CACA", display_name="in no build")
    # Build hiện hành nằm giữa một build cũ hơn và một build mới hơn (chưa publish): không build nào khác được dùng.
    build(session, denv1, [shown, old_build_only], current=False)
    build(session, denv1, [shown, hidden, rejected, received])
    build(session, denv1, [shown, old_build_only], current=False)
    build(session, denv2, [other_dataset])
    # Trạng thái đổi sau khi build: mẫu bị ẩn hay bị từ chối không còn công khai, dù vẫn nằm trong build.
    hidden.status = "hidden"
    rejected.status = "rejected"
    received.status = "received"
    session.flush()

    asked = [one.internal_id for one in (hidden, rejected, received, old_build_only, other_dataset, no_build, shown)]
    response = ask(client, "dengue-denv1", asked)

    assert response.status_code == 200
    assert fasta(response) == [("shown", "AAAA")]
    assert response.headers["x-samples-returned"] == "1"
    # Hỏi qua dataset kia: chỉ mẫu của cây hiện hành của nó.
    assert fasta(ask(client, "dengue-denv2", asked)) == [("other dataset", "GTGT")]


def test_a_sample_asked_for_twice_is_written_once(session, client):
    denv1 = dataset(session, "dengue-denv1")
    one = sample(session, "ACGT", display_name="one")
    build(session, denv1, [one])

    response = ask(client, "dengue-denv1", [one.internal_id, one.internal_id])

    assert fasta(response) == [("one", "ACGT")]
    assert response.headers["x-samples-returned"] == "1"


def test_control_characters_in_a_name_cannot_start_a_new_record(session, client):
    denv1 = dataset(session, "dengue-denv1")
    one = sample(session, "ACGT", display_name="a\nb\r>c\td\x01e\x7ff\x85g\u2028h\u2029i")
    blank = sample(session, "CC", display_name="   ")
    build(session, denv1, [one, blank])

    response = ask(client, "dengue-denv1", [one.internal_id, blank.internal_id])

    # Tên chỉ có khoảng trắng thì lấy mã nội bộ, để mỗi bản ghi vẫn có tên.
    assert response.text == f">a b >c d e f g h i\nACGT\n>{blank.internal_id}\nCC\n"


def test_a_sequence_whose_length_is_a_multiple_of_the_line_has_no_empty_line(session, client):
    denv1 = dataset(session, "dengue-denv1")
    one = sample(session, "A" * 120, display_name="one")
    build(session, denv1, [one])

    response = ask(client, "dengue-denv1", [one.internal_id])

    assert response.text == ">one\n" + "A" * 60 + "\n" + "A" * 60 + "\n"


def test_the_order_asked_for_holds_across_several_batches(session, client, monkeypatch):
    monkeypatch.setattr("app.build.api.SEQUENCE_BATCH", 2)
    denv1 = dataset(session, "dengue-denv1")
    samples = [sample(session, "ACGT", display_name=f"n{k}") for k in range(5)]
    build(session, denv1, samples)

    asked = [samples[k].internal_id for k in (3, 0, 4, 1, 2)]
    response = ask(client, "dengue-denv1", asked)

    assert [name for name, _ in fasta(response)] == ["n3", "n0", "n4", "n1", "n2"]


@pytest.mark.parametrize(
    "body",
    [
        {"samples": []},
        {"samples": ["S123"]},
        {"samples": ["S000001"]},
        {"samples": ["S0000001x"]},
        {"samples": ["s0000001"]},
        {"samples": ["S" + "1" * 19]},
        {"samples": [1]},
        {"samples": [None]},
        {"samples": ["S0000001\n"]},
        {"samples": ["S١٢٣٤٥٦٧"]},
        {"samples": [" S0000001"]},
        {"samples": "S0000001"},
        {},
    ],
)
def test_a_malformed_list_is_refused(session, client, body):
    denv1 = dataset(session, "dengue-denv1")
    build(session, denv1, [])

    response = client.post("/api/datasets/dengue-denv1/sequences", json=body, headers=WRITE)

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"


def test_more_samples_than_the_limit_are_refused(session, client, monkeypatch):
    monkeypatch.setattr(settings, "fasta_max_samples", 3)
    denv1 = dataset(session, "dengue-denv1")
    build(session, denv1, [])

    response = ask(client, "dengue-denv1", [f"S{n:07d}" for n in range(1, 5)])

    assert response.status_code == 422
    # Đúng bằng trần thì được.
    assert ask(client, "dengue-denv1", [f"S{n:07d}" for n in range(1, 4)]).status_code == 200
    # Mã trùng không làm vượt trần: bốn lần cùng một mã là một mẫu.
    assert ask(client, "dengue-denv1", ["S0000001"] * 4).status_code == 200


def test_more_sequence_than_the_byte_limit_is_refused_whole(session, client, monkeypatch):
    monkeypatch.setattr(settings, "fasta_max_bytes", 10)
    denv1 = dataset(session, "dengue-denv1")
    small = sample(session, "ACGT", display_name="small")
    large = sample(session, "ACGTACGT", display_name="large")
    build(session, denv1, [small, large])

    response = ask(client, "dengue-denv1", [small.internal_id, large.internal_id])

    assert response.status_code == 413
    assert response.json()["error"]["code"] == "FASTA_TOO_LARGE"
    assert ">" not in response.text
    # Đúng bằng trần thì được: 4 + 8 vượt 10, còn 8 + 2 vừa bằng 10.
    exact = sample(session, "AC", display_name="exact")
    session.add(BuildSample(build_id=current_build(session, denv1), sample_id=exact.id, role="home"))
    session.flush()
    assert ask(client, "dengue-denv1", [large.internal_id, exact.internal_id]).status_code == 200


def test_unknown_dataset_and_dataset_without_a_build(session, client):
    dataset(session, "dengue-denv1")

    assert ask(client, "dengue-nope", ["S0000001"]).status_code == 404
    response = ask(client, "dengue-denv1", ["S0000001"])
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "NO_CURRENT_BUILD"


def test_the_request_needs_the_write_header_like_every_other_post(session, client):
    denv1 = dataset(session, "dengue-denv1")
    build(session, denv1, [])

    response = client.post("/api/datasets/dengue-denv1/sequences", json={"samples": ["S0000001"]})

    assert response.status_code == 403


def test_the_spooled_file_is_closed_even_when_the_client_stops_reading():
    spool = tempfile.SpooledTemporaryFile()
    spool.write(b"x" * 10)
    spool.seek(0)
    chunks = read_and_close(spool, 4)

    assert next(chunks) == b"xxxx"
    # Người tải ngắt kết nối: server bỏ dở generator.
    chunks.close()
    assert spool.closed


def test_a_sample_that_is_not_published_is_never_returned_even_from_the_current_build(session, client):
    # Phase 38: mẫu chưa công bố không bao giờ được chọn vào build; nếu có (dữ liệu lạ), FASTA vẫn không trả nó.
    denv1 = dataset(session, "dengue-denv1")
    shown = sample(session, "AAAA", display_name="shown")
    private = sample(session, "CCCC", display_name="private", source="submission", accession=None)
    private.published_at = None
    session.flush()
    build(session, denv1, [shown, private])

    response = ask(client, "dengue-denv1", [shown.internal_id, private.internal_id])

    assert (response.status_code, response.headers["x-samples-returned"]) == (200, "1")
    assert fasta(response) == [("shown", "AAAA")]
