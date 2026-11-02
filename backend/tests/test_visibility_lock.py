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
