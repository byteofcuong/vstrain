"""Trường riêng của phòng, tìm, phân trang, tải TSV, lý do ẩn (Phase 59, `specs/SPEC-cong-cu-nguoi-nop.md`)."""

# Fixture dùng lại từ module test khác (`two_labs`) đứng trong tham số của test: ruff coi là định nghĩa lại.
# ruff: noqa: F811

import csv
import io
import json

import pytest
from sqlalchemy import delete, select

from app.build.metadata import input_rows, table
from app.build.publish import publish_build
from app.models import AuditLog, Sample, Submission
from app.pathogens.registry import PATHOGENS
from app.submissions.export import spreadsheet_safe
from tests.support import make_build
from tests.test_labs import BROWSER, log_in, member, submit_as, two_labs  # noqa: F401
from tests.test_submissions_api import (  # noqa: F401 (`prepared` là fixture tự dùng)
    aligned,
    dated_sample,
    make_dataset,
    payload,
    prepared,
    submit,
)

CANARY = {"district": "Huyện Canary7731", "labCode": "LAB-Canary7731", "sentBy": "Bệnh viện Canary7731"}


def rows_of(response) -> list[dict[str, str]]:
    # File mở đầu bằng BOM UTF-8 (Phase 68, G6); `DictReader` không tự bỏ nó.
    assert response.content.startswith(b"\xef\xbb\xbf")
    return list(csv.DictReader(io.StringIO(response.text.removeprefix("\ufeff")), delimiter="\t"))


# --- C10: ba trường riêng ---


def test_the_three_private_fields_are_kept_trimmed_and_given_back_to_the_lab(session, client, two_labs):
    log_in(client, two_labs["a1"])
    body = submit(client, district="  Huyện Diên Khánh ", labCode=" KH-17 ", sentBy="BV Đa khoa Khánh Hòa").json()

    assert (body["district"], body["labCode"], body["sentBy"]) == ("Huyện Diên Khánh", "KH-17", "BV Đa khoa Khánh Hòa")
    empty = submit(client, district="   ", labCode="", sentBy=None).json()
    assert (empty["district"], empty["labCode"], empty["sentBy"]) == (None, None, None)
    log_in(client, two_labs["a2"])
    assert client.get(f"/api/submissions/{body['internalId']}").json()["labCode"] == "KH-17"


@pytest.mark.parametrize(
    ("field", "value", "code"),
    [
        ("district", "x" * 101, "INVALID_DISTRICT"),
        ("district", "Huyện\nA", "INVALID_DISTRICT"),
        ("labCode", "x" * 61, "INVALID_LAB_CODE"),
        ("labCode", "A\u202eB", "INVALID_LAB_CODE"),
        ("sentBy", "x" * 201, "INVALID_SENT_BY"),
    ],
)
def test_a_private_field_too_long_or_with_control_characters_is_refused(session, client, two_labs, field, value, code):
    log_in(client, two_labs["a1"])

    response = submit(client, **{field: value})

    assert response.status_code == 422
    assert (field, code) in [(detail["field"], detail["code"]) for detail in response.json()["error"]["details"]]


def test_the_private_fields_are_corrected_like_the_other_fields(session, client, two_labs):
    log_in(client, two_labs["a1"])
    sample = submitted_sample(session, client, labCode="A-1")
    change = {
        "displayName": sample.display_name,
        "collectionDate": "2024-01-15",
        "unitCode": "vn63:ha-noi",
        "host": "Homo sapiens",
        "district": "Quận Ba Đình",
        "labCode": "A-2",
        "sentBy": None,
    }

    response = client.patch(f"/api/submissions/{sample.internal_id}", json=change, headers=BROWSER)

    assert response.status_code == 200
    assert (response.json()["district"], response.json()["labCode"], response.json()["sentBy"]) == (
        "Quận Ba Đình",
        "A-2",
        None,
    )
    logged = session.scalars(select(AuditLog.detail).where(AuditLog.action == "sample_edited")).one()
    assert logged == {"fields": ["district", "labCode"]}


def test_the_private_fields_are_taken_from_the_columns_of_a_batch(session, client, two_labs):
    log_in(client, two_labs["a1"])
    fasta = payload()["fasta"].replace(">ten trong file", ">mot")
    metadata = (
        "name\tcollection_date\tprovince\tdistrict\tlab_code\tsent_by\n"
        "mot\t15/01/2024\tHa Noi\tQuận Hoàn Kiếm\tHN-9\tCDC Hà Nội\n"
    )

    response = client.post("/api/submissions/batch", json={"fasta": fasta, "metadata": metadata}, headers=BROWSER)

    (item,) = response.json()["items"]
    assert item["status"] == "submitted", item["problems"]
    made = item["submission"]
    assert (made["collectionDate"], made["unitCode"]) == ("2024-01-15", "vn63:ha-noi")
    assert (made["district"], made["labCode"], made["sentBy"]) == ("Quận Hoàn Kiếm", "HN-9", "CDC Hà Nội")


def submitted_sample(session, client, **changes) -> Sample:
    internal_id = submit(client, **changes).json()["internalId"]
    sample = session.scalars(select(Sample).where(Sample.internal_id == internal_id)).one()
    aligned(session, sample)
    return sample


def test_the_private_fields_never_leave_by_a_public_road(session, client, two_labs, tmp_path, monkeypatch):
    # Giá trị "canary" không được có trong bất kỳ câu trả lời công khai, file publish hay dòng metadata của workflow.
    from app.config import settings

    monkeypatch.setattr(settings, "data_dir", str(tmp_path))
    log_in(client, two_labs["a1"])
    sample = submitted_sample(session, client, publish=True, **CANARY)
    dataset = make_dataset(session)
    build = make_build(session, dataset, [sample, dated_sample(session)], tmp_path / "builds", tmp_path)
    folder = tmp_path / "builds" / publish_build(session, build)
    client.cookies.clear()

    answers = [
        client.get("/api/datasets/dengue-denv1/placements").text,
        client.get(f"/api/samples/{sample.internal_id}").text,
        client.get("/api/samples").text,
        client.get("/api/datasets").text,
    ]
    published = "".join(path.read_text(encoding="utf-8") for path in folder.iterdir() if path.suffix == ".json")
    columns, cells = table(PATHOGENS["dengue"])
    written = [cells(row) for row in session.execute(input_rows().where(Sample.id == sample.id)).all()]
    for text in [*answers, published, json.dumps(written, ensure_ascii=False)]:
        assert "Canary7731" not in text


def test_another_lab_never_sees_the_private_fields(session, client, two_labs):
    log_in(client, two_labs["a1"])
    sample = submitted_sample(session, client, publish=True, **CANARY)

    log_in(client, two_labs["b1"])
    assert client.get(f"/api/submissions/{sample.internal_id}").status_code == 404
    assert "Canary7731" not in client.get("/api/submissions/export").text


# --- C6: tìm và phân trang ---


def test_search_finds_by_name_without_marks_by_internal_id_and_by_the_lab_code(session, client, two_labs):
    log_in(client, two_labs["a1"])
    hanoi = submitted_sample(session, client, displayName="Hà_Nội/02/2024", labCode="LAB-77")
    other = submitted_sample(session, client, displayName="KH/2024/5", labCode="X-1")
    log_in(client, two_labs["b1"])
    submitted_sample(session, client, displayName="Hà_Nội/03/2024", labCode="LAB-77")  # phòng khác, cùng mã
    log_in(client, two_labs["a2"])

    def found(q: str) -> list[str]:
        return [item["internalId"] for item in client.get("/api/submissions", params={"q": q}).json()["items"]]

    assert found("ha_noi") == [hanoi.internal_id]
    assert found("HÀ NỘI".replace(" ", "_")) == [hanoi.internal_id]
    assert found(other.internal_id.lower()) == [other.internal_id]
    assert found("lab-77") == [hanoi.internal_id]
    # `%` và `_` là chữ, không phải ký tự đại diện.
    assert found("%") == []
    assert found("H_") == []
    assert client.get("/api/submissions", params={"q": "x" * 101}).status_code == 422


def test_pages_cover_every_sample_once_and_say_the_total(session, client, two_labs):
    log_in(client, two_labs["a1"])
    made = [submit(client).json()["internalId"] for _ in range(5)]

    first = client.get("/api/submissions", params={"limit": 2}).json()
    second = client.get("/api/submissions", params={"limit": 2, "offset": 2}).json()
    third = client.get("/api/submissions", params={"limit": 2, "offset": 4}).json()
    beyond = client.get("/api/submissions", params={"limit": 2, "offset": 10}).json()

    assert first["total"] == second["total"] == 5
    seen = [item["internalId"] for page in (first, second, third) for item in page["items"]]
    assert seen == list(reversed(made))
    assert beyond["items"] == []


# --- C4: tải TSV ---


def test_the_lab_downloads_its_samples_as_tsv_with_every_column_and_nothing_cached(session, client, two_labs):
    log_in(client, two_labs["a1"])
    sample = submitted_sample(session, client, displayName="KH/2024/017", **CANARY)
    log_in(client, two_labs["b1"])
    submitted_sample(session, client, displayName="Của phòng B")
    log_in(client, two_labs["a2"])

    response = client.get("/api/submissions/export")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/tab-separated-values")
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["content-disposition"] == 'attachment; filename="vstrain-samples.tsv"'
    (row,) = rows_of(response)
    assert list(row) == [
        "internal_id",
        "lab_code",
        "name",
        "collection_date",
        "province_code",
        "province",
        "district",
        "sent_by",
        "host",
        "status",
        "published",
        "lineage",
        "kind",
        "stage",
        "clade",
        "in_trees",
        "not_in_tree",
        "reject_code",
        "hidden_reason",
        "submitted_at",
        "submitted_by",
        "lab",
    ]
    assert (row["internal_id"], row["name"], row["lab_code"], row["district"]) == (
        sample.internal_id,
        "KH/2024/017",
        "LAB-Canary7731",
        "Huyện Canary7731",
    )
    assert (row["province"], row["lab"], row["submitted_by"]) == (
        "Hà Nội",
        "Viện Pasteur Nha Trang",
        "Người a1@example.org",
    )


def test_only_an_administrator_downloads_every_lab_and_the_download_follows_the_search(session, client, two_labs):
    admin = member(session, "admin@example.org", None, role="admin")
    log_in(client, two_labs["a1"])
    submitted_sample(session, client, displayName="Mẫu A")
    log_in(client, two_labs["b1"])
    submitted_sample(session, client, displayName="Mẫu B")
    assert client.get("/api/submissions/export", params={"scope": "all"}).status_code == 403

    log_in(client, admin)
    assert sorted(row["name"] for row in rows_of(client.get("/api/submissions/export", params={"scope": "all"}))) == [
        "Mẫu A",
        "Mẫu B",
    ]
    searched = client.get("/api/submissions/export", params={"scope": "all", "q": "mau b"})
    assert [row["name"] for row in rows_of(searched)] == ["Mẫu B"]
    client.cookies.clear()
    assert client.get("/api/submissions/export").status_code == 401


def test_a_cell_that_a_spreadsheet_would_run_as_a_formula_is_made_harmless(session, client, two_labs):
    log_in(client, two_labs["a1"])
    submitted_sample(
        session, client, displayName='=HYPERLINK("http://x")', labCode="@SUM(A1)", district="+1-2", sentBy="-cmd"
    )

    (row,) = rows_of(client.get("/api/submissions/export"))

    assert (row["name"], row["lab_code"], row["district"], row["sent_by"]) == (
        '\'=HYPERLINK("http://x")',
        "'@SUM(A1)",
        "'+1-2",
        "'-cmd",
    )


def test_a_cell_opening_with_a_double_quote_stays_one_cell(session, client, two_labs):
    # Review P59 pha 2, phát hiện 5: bảng tính coi `"` ở đầu ô là mở một ô có nháy, nuốt cả tab và dòng sau vào đó.
    log_in(client, two_labs["a1"])
    submitted_sample(session, client, displayName='"KH" 017', labCode='a"b', district="Cam Lâm")

    response = client.get("/api/submissions/export")
    (row,) = rows_of(response)

    assert (row["name"], row["lab_code"], row["district"]) == ('"KH" 017', 'a"b', "Cam Lâm")
    assert None not in row and all(value is not None for value in row.values())
    assert '\t"""KH"" 017"\t' in response.text


@pytest.mark.parametrize(
    ("value", "safe"),
    [
        ("=1+1", "'=1+1"),
        ("+1-2", "'+1-2"),
        ("+1", "+1"),
        ("-x", "'-x"),
        ("@x", "'@x"),
        ("\t=1", "'\t=1"),
        ("\r=1", "'\r=1"),
        ("  =1", "'  =1"),
        ("\uff1d1", "'\uff1d1"),
        ("-0.5", "-0.5"),
        ("+12", "+12"),
        ("1e-3", "1e-3"),
        ("Hà Nội", "Hà Nội"),
        ("", ""),
    ],
)
def test_spreadsheet_safe_marks_formulas_but_leaves_numbers(value, safe):
    assert spreadsheet_safe(value) == safe


# --- C11: ẩn kèm lý do ---


def test_the_lab_sees_why_an_administrator_hid_its_sample_and_the_public_never_does(session, client, two_labs):
    admin = member(session, "admin@example.org", None, role="admin")
    log_in(client, two_labs["a1"])
    sample = submitted_sample(session, client, publish=True)

    log_in(client, admin)
    response = client.post(
        f"/api/admin/samples/{sample.internal_id}/hide", json={"reason": "Trùng với mẫu đã nộp"}, headers=BROWSER
    )
    assert response.status_code == 204
    assert session.scalars(select(AuditLog.detail).where(AuditLog.action == "sample_hidden")).one() == {
        "reason": "Trùng với mẫu đã nộp"
    }

    log_in(client, two_labs["a2"])
    mine = client.get(f"/api/submissions/{sample.internal_id}").json()
    assert (mine["stage"], mine["hiddenReason"]) == ("hidden", "Trùng với mẫu đã nộp")
    client.cookies.clear()
    assert "Trùng với mẫu" not in client.get(f"/api/samples/{sample.internal_id}").text

    log_in(client, admin)
    assert client.post(f"/api/admin/samples/{sample.internal_id}/unhide", headers=BROWSER).status_code == 204
    log_in(client, two_labs["a2"])
    assert client.get(f"/api/submissions/{sample.internal_id}").json()["hiddenReason"] is None
    session.expire_all()
    assert session.get(Sample, sample.id).hidden_reason is None
    # Ẩn lại không lý do: lý do lần trước không hiện lại.
    log_in(client, admin)
    assert client.post(f"/api/admin/samples/{sample.internal_id}/hide", headers=BROWSER).status_code == 204
    log_in(client, two_labs["a2"])
    assert client.get(f"/api/submissions/{sample.internal_id}").json()["hiddenReason"] is None


def test_hiding_without_a_reason_still_works_and_a_reason_has_a_limit(session, client, two_labs):
    admin = member(session, "admin@example.org", None, role="admin")
    log_in(client, two_labs["a1"])
    sample = submitted_sample(session, client, publish=True)
    log_in(client, admin)
    path = f"/api/admin/samples/{sample.internal_id}/hide"

    too_long = client.post(path, json={"reason": "x" * 501}, headers=BROWSER)
    assert (too_long.status_code, too_long.json()["error"]["details"][0]["code"]) == (422, "INVALID_REASON")
    assert client.post(path, headers=BROWSER).status_code == 204
    session.expire_all()
    assert (session.get(Sample, sample.id).status, session.get(Sample, sample.id).hidden_reason) == ("hidden", None)
    _ = Submission


# --- C8: tên tỉnh viết theo kiểu Excel ---


@pytest.mark.parametrize(
    ("written", "code"),
    [
        ("Ha Noi", "vn63:ha-noi"),
        ("khanh hoa", "vn63:khanh-hoa"),
        ("KHANH HOA", "vn63:khanh-hoa"),
        ("TP Hồ Chí Minh", "vn63:ho-chi-minh"),
        ("TP. Ho Chi Minh", "vn63:ho-chi-minh"),
        ("Thành phố Hà Nội", "vn63:ha-noi"),
        ("Tỉnh Khánh Hòa", "vn63:khanh-hoa"),
        # Bảng tên thay thế của bộ phân giải địa danh dùng chung với GenBank.
        ("Thua Thien Hue", "vn63:hue"),
        ("Saigon", "vn63:ho-chi-minh"),
        ("Ha", None),
    ],
)
def test_a_batch_names_a_province_without_marks_or_with_its_title(session, client, two_labs, written, code):
    log_in(client, two_labs["a1"])
    fasta = payload()["fasta"].replace(">ten trong file", ">mot")
    metadata = f"name\tcollection_date\tprovince\nmot\t2024-01-15\t{written}\n"

    (item,) = client.post(
        "/api/submissions/batch", json={"fasta": fasta, "metadata": metadata}, headers=BROWSER
    ).json()["items"]

    if code is None:
        assert [(p["field"], p["code"]) for p in item["problems"]] == [("province", "UNKNOWN_UNIT")]
    else:
        assert item["submission"]["unitCode"] == code


def test_a_name_without_marks_matches_even_when_the_place_aliases_lack_it(session, client, two_labs):
    # Khớp không dấu so thẳng với tên trong danh mục, không chỉ qua bảng tên thay thế (admin xoá được dòng của nó).
    from app.geo.normalize import place_key as province_key
    from app.models import PlaceAlias

    session.execute(delete(PlaceAlias).where(PlaceAlias.key == province_key("Khánh Hòa")))
    session.flush()
    log_in(client, two_labs["a1"])
    fasta = payload()["fasta"].replace(">ten trong file", ">mot")
    metadata = "name\tcollection_date\tprovince\nmot\t2024-01-15\tkhanh hoa\n"

    (item,) = client.post(
        "/api/submissions/batch", json={"fasta": fasta, "metadata": metadata}, headers=BROWSER
    ).json()["items"]

    assert item["submission"]["unitCode"] == "vn63:khanh-hoa"


def test_no_two_provinces_valid_at_once_share_a_name_without_marks(session):
    # Bảo đảm cho việc khớp không dấu: nếu hai tỉnh cùng hiệu lực trùng tên không dấu thì lô báo AMBIGUOUS_UNIT.
    from app.geo.normalize import place_key as province_key
    from app.models import AdminUnit

    for unit_set in ("vn63", "vn34"):
        names = session.scalars(
            select(AdminUnit.name_vi).where(AdminUnit.unit_set == unit_set, AdminUnit.level == "province")
        ).all()
        keys = [province_key(name) for name in names]
        assert len(set(keys)) == len(keys), unit_set


# --- Phase 68 (G6): cột cho biết mẫu đang ở đâu ---


def test_the_download_says_where_each_sample_stands_and_why():
    import datetime as dt

    from app.submissions.export import submissions_tsv

    when = dt.datetime(2026, 11, 26, 9, 0, tzinfo=dt.UTC)
    item = {
        "internal_id": "S000001",
        "lab_code": None,
        "display_name": "KH/1",
        "collection_date": "2024-01-15",
        "unit_code": None,
        "district": None,
        "sent_by": None,
        "host": None,
        "status": "accepted",
        "published_at": when,
        "lineage": "denv1",
        "kind": "genome",
        "stage": "placed",
        "placements": [
            {"dataset": "dengue-denv1-genome", "title": "DENV1", "clade": "1I"},
            {"dataset": "dengue-denv1-e", "title": "DENV1 E", "clade": "=x"},
        ],
        "in_datasets": [{"dataset": "dengue-all-genome", "title": "Mọi serotype"}],
        "dropped_from": [{"dataset": "dengue-all-e", "title": "E", "reason": "no_room", "build_id": 3}],
        "reject_code": None,
        "hidden_reason": "-trùng mẫu",
        "submitted_at": when,
        "submitter_name": "Người nộp",
        "lab_name": "Phòng A",
    }

    content = submissions_tsv([item], {})

    assert content.startswith("\ufeffinternal_id\t")
    (row,) = csv.DictReader(io.StringIO(content.removeprefix("\ufeff")), delimiter="\t")
    assert (row["stage"], row["clade"], row["in_trees"], row["not_in_tree"]) == (
        "placed",
        "dengue-denv1-genome: 1I; dengue-denv1-e: =x",
        "dengue-all-genome",
        "dengue-all-e: no_room",
    )
    assert (row["reject_code"], row["hidden_reason"]) == ("", "'-trùng mẫu")
