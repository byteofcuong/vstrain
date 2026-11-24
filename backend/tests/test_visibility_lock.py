"""Ẩn một mẫu không lọt qua một lần publish đang chạy (review P53, phát hiện 2).

Publish đọc tập mẫu bị giữ lại rồi mới commit vài giây sau. Nếu một mẫu bị ẩn trong khoảng đó và build đang publish
chưa là bản hiện hành, `queue_republish` không thấy build nào để xếp, và build commit thành bản hiện hành vẫn chứa mẫu
đó. Khoá advisory của PostgreSQL xếp hai việc thành trước sau: publish giữ khoá dùng chung từ lúc đọc tới lúc commit,
mọi việc đổi trạng thái công khai giữ khoá độc quyền. Việc nào tới sau thì thấy kết quả của việc trước.
"""

import datetime as dt

import pytest
from sqlalchemy import text
from sqlalchemy.exc import OperationalError

from app.build import publish
from app.samples import queries, source, visibility
from tests.support import add_sample


def test_a_change_of_visibility_waits_for_a_publication_in_progress_and_the_other_way_round(committed):
    with committed() as publishing, committed() as hiding:
        queries.lock_for_publish(publishing)
        hiding.execute(text("SET LOCAL lock_timeout = 200"))
        with pytest.raises(OperationalError, match="lock timeout"):
            queries.lock_for_visibility_change(hiding)
        hiding.rollback()
        publishing.rollback()

        queries.lock_for_visibility_change(hiding)
        publishing.execute(text("SET LOCAL lock_timeout = 200"))
        with pytest.raises(OperationalError, match="lock timeout"):
            queries.lock_for_publish(publishing)
        publishing.rollback()
        hiding.rollback()


def test_two_publications_do_not_wait_for_each_other(committed):
    with committed() as first, committed() as second:
        queries.lock_for_publish(first)
        second.execute(text("SET LOCAL lock_timeout = 200"))
        queries.lock_for_publish(second)  # khoá dùng chung: không chờ
        first.rollback()
        second.rollback()


def test_publishing_takes_the_lock_before_it_reads_which_samples_to_withhold(monkeypatch):
    calls: list[str] = []
    monkeypatch.setattr(publish, "lock_for_publish", lambda session: calls.append("lock"))

    def withheld(session, build):
        calls.append("read")
        raise RuntimeError("stop here")

    monkeypatch.setattr(publish, "_withheld_tips", withheld)
    monkeypatch.setattr(publish, "_files", lambda session, _dataset, build, _folder: withheld(session, build))
    monkeypatch.setattr(publish, "build_folder", lambda dataset, build: "x")
    fake = type("Session", (), {"get": lambda self, model, key: None})()

    with pytest.raises(RuntimeError, match="stop here"):
        publish.publish_build(fake, type("Build", (), {"dataset_id": 1})(), root=None)
    assert calls == ["lock", "read"]


def test_every_change_of_visibility_takes_the_lock_first(session, monkeypatch):
    taken: list[str] = []
    monkeypatch.setattr(visibility, "lock_for_visibility_change", lambda s: taken.append("hide"))
    monkeypatch.setattr(source, "lock_for_visibility_change", lambda s: taken.append("ingest"))
    sample = add_sample(session)

    visibility.change_visibility(session, sample, hide=True)
    source.restore_returned(session, "dengue", set())
    source.withdraw_missing(session, "dengue", set(), dt.datetime.now(dt.UTC))

    assert taken == ["hide", "ingest", "ingest"]


class _Stop(Exception):
    pass


def _stop(_session):
    raise _Stop


def test_every_change_to_what_a_publication_reads_takes_the_lock_before_anything_else(session, monkeypatch):
    # Phase 66 (A2): sửa mẫu, đổi tên phòng, thêm hay xoá tên thay thế, nạp GenBank đổi thứ mà bản publish đọc. Không
    # lấy khoá advisory thì một thay đổi xen giữa lúc publish đọc và lúc build mới thành bản hiện hành bị mất. Khoá
    # phải là việc đầu tiên: cái giả ở đây ném lỗi, nên hàm nào đọc hay khoá dòng trước sẽ ném lỗi khác.
    from app.accounts import labs
    from app.operations import places
    from app.samples import importer
    from app.submissions import service

    for module in (service, labs, places, importer):
        monkeypatch.setattr(module, "lock_for_visibility_change", _stop)
    nobody = type("User", (), {"id": 0, "role": "admin", "lab_id": None})()
    calls = [
        lambda: service.edit(
            session,
            nobody,
            "S0",
            display_name="x",
            collection_date="2024",
            unit_code="vn63:ha-noi",
            host=None,
            today=dt.date(2026, 11, 11),
        ),
        lambda: labs.rename_lab(session, nobody, 0, "Phòng mới"),
        lambda: places.add_alias(session, nobody, text="Ha Noi cu", unit_code="vn63:khong-co"),
        lambda: places.remove_alias(session, nobody, "khong-co"),
        lambda: importer._upsert(session, [], importer.ImportReport()),
    ]
    for call in calls:
        with pytest.raises(_Stop):
            call()
