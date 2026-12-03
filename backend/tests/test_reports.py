"""Báo cáo theo tỉnh và theo tuần (Phase 76, `specs/SPEC-bao-cao-tinh-tuan.md`, B1–B6)."""

import datetime as dt

import pytest
from sqlalchemy import false, update

from app.accounts import passwords
from app.accounts import service as accounts
from app.geo.seed import seed_geo
from app.models import DatasetDef, Sample, SampleAlignment, Submission
from app.reports.service import iso_label, weekly_report
from tests.support import add_pathogen, add_sample

PASSWORD = "mật khẩu đủ dài"
BROWSER = {"X-Requested-With": "vstrain"}
KHANH_HOA = "vn63:khanh-hoa"
HA_NOI = "vn63:ha-noi"
NINH_THUAN = "vn63:ninh-thuan"
KHANH_HOA_NEW = "vn34:khanh-hoa"


@pytest.fixture(autouse=True)
def prepared(session, monkeypatch):
    monkeypatch.setattr(passwords, "N", 2**10)
    accounts.unknown_email_hash.cache_clear()
    seed_geo(session)
    yield
    accounts.unknown_email_hash.cache_clear()


def make_dataset(session, slug: str = "dengue-denv1", **fields) -> DatasetDef:
    defaults = {
        "pathogen": "dengue",
        "serotype": "denv1",
        "gene": "genome",
        "lineage": "denv1",
        "min_length": 5000,
        "max_samples": 2000,
    }
    dataset = DatasetDef(slug=slug, title=slug, **(defaults | fields))
    session.add(dataset)
    session.flush()
    return dataset


def sample(
    session, unit: str | None, day: dt.date, *, last: dt.date | None = None, genotype="1V_A", **fields
) -> Sample:
    """Một mẫu GenBank Việt Nam của DENV1; `last` khác `day` là mẫu chỉ biết tháng hay năm."""
    meta = {"serotype_genbank": "denv1", "major_lineage": genotype} | fields.pop("meta", {})
    return add_sample(
        session,
        admin_unit_code=unit,
        geo_status=fields.pop("geo_status", "province" if unit else "region"),
        date_min=day,
        date_max=last or day,
        collection_date_raw=day.isoformat(),
        meta=meta,
        **fields,
    )


def report(session, dataset, *, weeks: int = 4, also=None):
    return weekly_report(session, dataset, also if also is not None else false(), weeks=weeks)


def test_the_week_label_follows_iso_8601_even_across_the_new_year():
    # 2025-12-29 là thứ Hai của tuần 1 năm ISO 2026; 2024-12-31 vẫn thuộc tuần 1 năm ISO 2025.
    assert iso_label(dt.date(2025, 12, 29)) == "2026-W01"
    assert iso_label(dt.date(2024, 12, 31)) == "2025-W01"
    assert iso_label(dt.date(2024, 4, 29)) == "2024-W18"


def test_the_table_counts_samples_by_province_and_iso_week(session):
    dataset = make_dataset(session)
    sample(session, KHANH_HOA, dt.date(2024, 4, 29))  # 2024-W18
    sample(session, KHANH_HOA, dt.date(2024, 5, 5))  # cùng tuần: Chủ nhật của W18
    sample(session, KHANH_HOA, dt.date(2024, 5, 6))  # W19
    sample(session, HA_NOI, dt.date(2024, 5, 6))
    sample(session, HA_NOI, dt.date(2024, 5, 12))  # ngày cuối của cửa sổ: Chủ nhật của W19

    found = report(session, dataset, weeks=3)
    assert found.weeks == ["2024-W17", "2024-W18", "2024-W19"]
    assert [(row.unit_code, row.counts, row.total) for row in found.rows] == [
        (KHANH_HOA, [0, 2, 1], 3),
        (HA_NOI, [0, 0, 2], 2),
    ]
    assert (found.total, found.no_unit.total, found.undated) == (5, 0, 0)


def test_the_window_ends_at_the_week_of_the_newest_sample_the_reader_sees(session):
    dataset = make_dataset(session)
    sample(session, KHANH_HOA, dt.date(2024, 5, 6))
    sample(session, KHANH_HOA, dt.date(2023, 1, 2))  # ngoài cửa sổ bốn tuần

    found = report(session, dataset, weeks=4)
    assert found.weeks == ["2024-W16", "2024-W17", "2024-W18", "2024-W19"]
    assert found.total == 1
    assert [row.total for row in found.rows] == [1]


def test_the_newest_sample_of_the_window_is_one_with_an_exact_day(session):
    """Mẫu chỉ biết tháng hay năm không kéo cửa sổ đi: nó không đặt được vào tuần nào, cửa sổ sẽ rỗng."""
    dataset = make_dataset(session)
    sample(session, KHANH_HOA, dt.date(2024, 5, 6))  # W19
    sample(session, HA_NOI, dt.date(2024, 6, 3), last=dt.date(2024, 6, 30))  # chỉ biết tháng, muộn hơn

    found = report(session, dataset, weeks=3)
    assert found.weeks == ["2024-W17", "2024-W18", "2024-W19"]
    assert (found.total, found.undated) == (1, 0)


def test_an_empty_dataset_gives_a_window_that_ends_this_week(session):
    dataset = make_dataset(session)
    found = report(session, dataset, weeks=2)
    assert found.weeks[-1] == iso_label(dt.date.today())
    assert (found.rows, found.total, found.lineages) == ([], 0, [])


def test_a_province_that_was_merged_is_reported_under_the_unit_in_force_on_the_collection_day(session):
    dataset = make_dataset(session)
    sample(session, NINH_THUAN, dt.date(2025, 8, 4))  # sau 2025-07-01: thuộc Khánh Hòa mới
    sample(session, KHANH_HOA_NEW, dt.date(2025, 8, 5))

    found = report(session, dataset, weeks=1)
    assert [(row.unit_code, row.total) for row in found.rows] == [(KHANH_HOA_NEW, 2)]


def test_a_province_keeps_its_old_unit_for_a_sample_taken_before_the_merger(session):
    dataset = make_dataset(session)
    sample(session, NINH_THUAN, dt.date(2024, 5, 6))

    found = report(session, dataset, weeks=1)
    assert [(row.unit_code, row.total) for row in found.rows] == [(NINH_THUAN, 1)]


def test_samples_without_a_province_and_samples_without_an_exact_day_are_counted_apart(session):
    dataset = make_dataset(session)
    sample(session, KHANH_HOA, dt.date(2024, 5, 6))
    sample(session, None, dt.date(2024, 5, 7))  # chỉ phân giải tới vùng
    sample(session, KHANH_HOA, dt.date(2024, 5, 1), last=dt.date(2024, 5, 31))  # chỉ biết tháng
    sample(session, KHANH_HOA, dt.date(2019, 1, 1), last=dt.date(2019, 12, 31))  # khoảng ngoài cửa sổ

    found = report(session, dataset, weeks=2)
    assert (found.total, found.no_unit.total, found.undated) == (2, 1, 1)
    # Dòng "không rõ tỉnh" có số theo từng tuần, nên tổng theo tuần cũng cộng lại đúng.
    assert found.no_unit.counts == [0, 1]
    # B5: Σ ô + "không rõ tỉnh" = tổng mẫu đặt được vào tuần; "ngày không đủ" nằm ngoài tổng đó.
    assert sum(sum(row.counts) for row in found.rows) + found.no_unit.total == found.total


def test_the_circulating_genotypes_are_counted_in_the_window_with_the_week_last_seen(session):
    dataset = make_dataset(session)
    sample(session, KHANH_HOA, dt.date(2024, 4, 29), genotype="1V_A")
    sample(session, KHANH_HOA, dt.date(2024, 5, 6), genotype="1V_A")
    sample(session, HA_NOI, dt.date(2024, 5, 1), genotype="1I_K.1")
    sample(session, HA_NOI, dt.date(2024, 5, 6), genotype=None)
    sample(session, HA_NOI, dt.date(2020, 5, 6), genotype="1V_OLD")  # ngoài cửa sổ

    found = report(session, dataset, weeks=3)
    assert [(row.lineage, row.total, row.last_week) for row in found.lineages] == [
        ("1V_A", 2, "2024-W19"),
        ("1I_K.1", 1, "2024-W18"),
    ]
    assert found.no_lineage == 1
    assert sum(row.total for row in found.lineages) + found.no_lineage == found.total


def test_a_pathogen_without_a_lineage_column_reports_no_genotypes(session):
    add_pathogen(session, "no-signals")
    dataset = make_dataset(session, slug="other", pathogen="no-signals", serotype="all", lineage=None)
    # Mẫu có ô `clade` trong `meta`: không khai cột thì báo cáo không tự chọn một cột nào để đếm.
    sample(session, KHANH_HOA, dt.date(2024, 5, 6), pathogen="no-signals", meta={"clade": "B3"})

    found = report(session, dataset, weeks=1)
    assert (found.total, found.lineages, found.no_lineage) == (1, [], 1)


def test_only_the_samples_of_the_serotype_of_the_dataset_are_counted(session):
    dataset = make_dataset(session)
    sample(session, KHANH_HOA, dt.date(2024, 5, 6))
    sample(session, KHANH_HOA, dt.date(2024, 5, 6), meta={"serotype_genbank": "denv2"})
    sample(session, KHANH_HOA, dt.date(2024, 5, 6), meta={"serotype_genbank": None})

    assert report(session, dataset, weeks=1).total == 1
    # Cây gộp mọi serotype đếm cả ba, kể cả mẫu chưa biết serotype.
    every = make_dataset(session, slug="dengue-all", serotype="all", lineage=None)
    assert report(session, every, weeks=1).total == 3


def test_samples_of_another_pathogen_or_another_country_are_not_in_the_report(session):
    dataset = make_dataset(session)
    sample(session, KHANH_HOA, dt.date(2024, 5, 6))
    sample(session, None, dt.date(2024, 5, 6), country="Thailand", geo_status="foreign")
    add_pathogen(session, "measles")
    sample(session, KHANH_HOA, dt.date(2024, 5, 6), pathogen="measles")

    assert report(session, dataset, weeks=1).total == 1


def test_the_report_counts_samples_that_the_tree_leaves_out(session):
    """Trần của cây là `max_samples`; báo cáo đếm mọi mẫu trong phạm vi, nên số của nó lớn hơn số tip."""
    dataset = make_dataset(session, max_samples=1)
    for day in (6, 7, 8):
        sample(session, KHANH_HOA, dt.date(2024, 5, day))

    assert report(session, dataset, weeks=1).total == 3


def test_a_hidden_or_unpublished_sample_is_in_no_number_of_the_public_report(session):
    dataset = make_dataset(session)
    public = sample(session, KHANH_HOA, dt.date(2024, 5, 6))
    hidden = sample(session, KHANH_HOA, dt.date(2024, 5, 6))
    session.execute(update(Sample).where(Sample.id == hidden.id).values(status="hidden"))
    unpublished = sample(
        session, KHANH_HOA, dt.date(2024, 5, 7), published_at=None, source="submission", accession=None
    )

    found = report(session, dataset, weeks=1)
    assert (found.total, found.no_unit.total) == (1, 0)
    assert [row.total for row in found.rows] == [1]
    assert {public.id} and unpublished.id and hidden.id  # các mẫu đã được tạo


# --- Đường đọc ---


def lab_user(session, email: str, role: str = "submitter"):
    return accounts.create_user(session, email=email, display_name=email, password=PASSWORD, role=role)


def submitted(session, user, day: dt.date, unit: str = KHANH_HOA, **fields) -> Sample:
    """Mẫu một phòng đã nộp: không có cột serotype của GenBank, serotype đọc từ kết quả gióng."""
    fields.setdefault("meta", {"serotype_genbank": None})
    one = sample(session, unit, day, source="submission", accession=None, published_at=None, **fields)
    session.add(
        SampleAlignment(
            sample_id=one.id,
            lineage="denv1",
            status="aligned",
            aligned_sequence="ACGT",
            sequence_sha256="0" * 64,
            tool="test",
        )
    )
    session.add(Submission(sample_id=one.id, submitter_id=user.id, lab_id=user.lab_id))
    session.flush()
    return one


def log_in(client, email: str) -> None:
    answer = client.post("/api/auth/login", json={"email": email, "password": PASSWORD}, headers=BROWSER)
    assert answer.status_code == 200


def fetch(client, scope: str = "public", weeks: int = 2):
    response = client.get(f"/api/datasets/dengue-denv1/report?scope={scope}&weeks={weeks}")
    assert response.status_code == 200, response.text
    return response.json()


def test_who_sees_a_number_is_who_sees_the_sample(session, client):
    dataset = make_dataset(session)
    first, second = lab_user(session, "a@example.org"), lab_user(session, "b@example.org")
    lab_user(session, "boss@example.org", role="admin")
    sample(session, KHANH_HOA, dt.date(2024, 5, 6))
    submitted(session, first, dt.date(2024, 5, 7))
    submitted(session, second, dt.date(2024, 5, 8), unit=HA_NOI)
    assert dataset.slug == "dengue-denv1"

    assert fetch(client)["total"] == 1
    refused = client.get("/api/datasets/dengue-denv1/report?scope=mine")
    assert (refused.status_code, refused.headers.get("cache-control")) == (401, "no-store")

    log_in(client, "a@example.org")
    mine = fetch(client, "mine")
    assert mine["total"] == 2
    assert [(row["unitCode"], row["total"]) for row in mine["rows"]] == [(KHANH_HOA, 2)]
    # Cùng phiên, `scope=public` vẫn chỉ là phần công khai: phòng khác không thấy số của phòng này.
    assert fetch(client)["total"] == 1

    log_in(client, "b@example.org")
    theirs = fetch(client, "mine")
    assert sorted((row["unitCode"], row["total"]) for row in theirs["rows"]) == [(HA_NOI, 1), (KHANH_HOA, 1)]
    assert theirs["total"] == 2

    log_in(client, "boss@example.org")
    assert fetch(client, "mine")["total"] == 3


def test_the_answer_names_the_window_and_is_never_stored_for_a_lab(session, client):
    make_dataset(session)
    lab_user(session, "a@example.org")
    sample(session, KHANH_HOA, dt.date(2024, 5, 6))

    public = client.get("/api/datasets/dengue-denv1/report?weeks=2")
    assert public.json()["weeks"] == ["2024-W18", "2024-W19"]
    assert public.headers.get("cache-control") != "no-store"

    log_in(client, "a@example.org")
    assert client.get("/api/datasets/dengue-denv1/report?scope=mine").headers["cache-control"] == "no-store"


def test_the_report_refuses_an_unknown_dataset_and_a_window_out_of_range(session, client):
    make_dataset(session)
    missing = client.get("/api/datasets/no-such-dataset/report")
    assert (missing.status_code, missing.json()["error"]["code"]) == (404, "DATASET_NOT_FOUND")
    for weeks in (0, 105, "many"):
        assert client.get(f"/api/datasets/dengue-denv1/report?weeks={weeks}").status_code == 422
