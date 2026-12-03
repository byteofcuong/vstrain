"""Hai publish song song của cùng dataset (Phase 75, S1, review pha 1). Module riêng: `test_signals.py` nạp danh mục
tỉnh trong một transaction chưa commit, mà `seed_geo` của phiên `committed` sẽ chờ nó."""

import threading

from sqlalchemy import delete, select, text, update

from app.build.publish import publish_build
from app.config import settings
from app.geo.seed import seed_geo
from app.models import Build, DatasetDef, LineageSeen, Sample, SurveillanceSignal
from tests.test_signals import HA_NOI, KHANH_HOA, build_of, make_dataset, publish, sample


def test_two_publishes_of_a_build_at_once_give_one_signal_for_a_new_pair(committed, tmp_path, monkeypatch):
    """Khoá publish là khoá chia sẻ: hai lần publish song song của cùng build (hai job publish lại) đều tới bước ghi
    tín hiệu. (Hai build khác nhau của một dataset publish cùng lúc thì một bên hỏng ở `uq_build_current_per_dataset`,
    lỗi có từ trước Phase 75.)"""
    monkeypatch.setattr(settings, "data_dir", str(tmp_path))
    with committed() as session:
        seed_geo(session)
        dataset = make_dataset(session, slug="signal-race")
        base = sample(session, HA_NOI)
        publish(session, dataset, {base: "1I_K.1"}, tmp_path)
        new = sample(session, KHANH_HOA)
        build = build_of(session, dataset, {base: "1I_K.1", new: "1V_A"}, tmp_path)
        session.commit()
        dataset_id, build_ids, ids = dataset.id, [build.id, build.id], [base.id, new.id]
    errors: list[BaseException] = []
    gate = threading.Barrier(2)

    def run(build_id: int) -> None:
        try:
            with committed() as other:
                build = other.get(Build, build_id)
                gate.wait(timeout=10)
                publish_build(other, build, tmp_path / "builds")
        except BaseException as error:  # noqa: BLE001 - báo lại ở luồng chính
            errors.append(error)

    threads = [threading.Thread(target=run, args=(build_id,)) for build_id in build_ids]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=60)
    try:
        assert errors == []
        with committed() as session:
            count = session.scalar(
                select(text("count(*)"))
                .select_from(SurveillanceSignal)
                .where(SurveillanceSignal.dataset_id == dataset_id)
            )
            assert count == 1
    finally:
        with committed() as session:
            session.execute(delete(SurveillanceSignal).where(SurveillanceSignal.dataset_id == dataset_id))
            session.execute(delete(LineageSeen).where(LineageSeen.dataset_id == dataset_id))
            session.execute(update(Build).where(Build.dataset_id == dataset_id).values(is_current=False))
            session.execute(delete(Build).where(Build.dataset_id == dataset_id))
            session.execute(delete(DatasetDef).where(DatasetDef.id == dataset_id))
            session.execute(delete(Sample).where(Sample.id.in_(ids)))
            session.commit()
