"""Tín hiệu giám sát (Phase 75, `specs/SPEC-tin-hieu-giam-sat.md`, S1–S6)."""

import datetime as dt
import json
from pathlib import Path

import pytest
from sqlalchemy import delete, select, update

from app.accounts import passwords
from app.accounts import service as accounts
from app.build.publish import publish_build, store_tree
from app.config import settings
from app.geo.seed import seed_geo
from app.models import (
    Build,
    BuildSample,
    DatasetDef,
    LineageSeen,
    Sample,
    SignalKind,
    Submission,
    SurveillanceSignal,
)
from app.signals.service import MAX_LINEAGE, record_placement, tip_lineages
from app.submissions import service as submissions
from app.submissions.confidence import long_branch
from tests.support import add_sample

PASSWORD = "mật khẩu đủ dài"
BROWSER = {"X-Requested-With": "vstrain"}
KHANH_HOA = "vn63:khanh-hoa"
HA_NOI = "vn63:ha-noi"


@pytest.fixture(autouse=True)
def prepared(session, monkeypatch, tmp_path):
    monkeypatch.setattr(passwords, "N", 2**10)
    monkeypatch.setattr(settings, "data_dir", str(tmp_path))
    accounts.unknown_email_hash.cache_clear()
    seed_geo(session)
    yield
    accounts.unknown_email_hash.cache_clear()


def make_dataset(session, slug: str = "dengue-denv1", pathogen: str = "dengue") -> DatasetDef:
    dataset = DatasetDef(
        slug=slug,
        title=slug,
        pathogen=pathogen,
        lineage="denv1",
        serotype="denv1",
        gene="genome",
        min_length=5000,
        max_samples=2000,
    )
    session.add(dataset)
    session.flush()
    return dataset


def sample(session, unit: str | None, day: int = 1, **fields) -> Sample:
    date = dt.date(2024, 1, day)
    return add_sample(
        session,
        admin_unit_code=unit,
        geo_status="province" if unit else "missing",
        date_min=date,
        date_max=date,
        collection_date_raw=date.isoformat(),
        **fields,
    )


def lineage_tree(tips: dict[str, str | None], column: str = "major_lineage") -> dict:
    """Cây hình sao có cột dòng theo tip (`major_lineage` của dengue; `clade` của sởi và SARS-CoV-2)."""
    children = [
        {
            "name": name,
            "node_attrs": {
                "div": 0.01,
                "num_date": {"value": 2024.0},
                **({column: {"value": value}} if value else {}),
            },
        }
        for name, value in tips.items()
    ]
    return {
        "version": "v2",
        "meta": {"colorings": [{"key": column, "type": "categorical", "title": "Genotype"}]},
        "tree": {"name": "NODE_0000000", "node_attrs": {"div": 0, "num_date": {"value": 2020.0}}, "children": children},
    }


def build_of(
    session, dataset: DatasetDef, tips: dict[Sample, str | None], tmp_path: Path, column="major_lineage"
) -> Build:
    build = Build(dataset_id=dataset.id, sample_count=len(tips))
    session.add(build)
    session.flush()
    for one in tips:
        session.add(BuildSample(build_id=build.id, sample_id=one.id, role="home"))
    session.flush()
    source = tmp_path / f"auspice-{build.id}.json"
    tree = lineage_tree({one.internal_id: value for one, value in tips.items()}, column)
    source.write_text(json.dumps(tree), "utf-8")
    store_tree(dataset, build, source, tmp_path / "builds")
    return build


def publish(session, dataset, tips, tmp_path, column="major_lineage") -> Build:
    build = build_of(session, dataset, tips, tmp_path, column)
    publish_build(session, build, tmp_path / "builds")
    return build


def signals(session, dataset) -> list[tuple]:
    rows = session.execute(
        select(SurveillanceSignal.kind, SurveillanceSignal.unit_code, SurveillanceSignal.lineage, Sample.internal_id)
        .join(Sample, Sample.id == SurveillanceSignal.sample_id)
        .where(SurveillanceSignal.dataset_id == dataset.id)
        .order_by(SurveillanceSignal.id)
    ).all()
    return [tuple(row) for row in rows]


def test_the_lineage_of_each_tip_is_read_from_the_published_column_by_tip_or_by_node():
    tree = {"name": ["root", "a", "b", "c"], "tipNode": [1, 2, 3]}
    by_tip = {"key": "x", "scope": "tip", "values": ["I", "II"], "codes": [0, -1, 1]}
    by_node = {"key": "x", "scope": "node", "values": ["I", ""], "codes": [-1, 1, 0, 0]}
    files = {"col.x.json": json.dumps(by_tip).encode()}
    assert tip_lineages(tree, files, "x") == {"a": "I", "c": "II"}
    files["col.x.json"] = json.dumps(by_node).encode()
    assert tip_lineages(tree, files, "x") == {"b": "I", "c": "I"}
    assert tip_lineages(tree, files, "missing") == {}


def test_the_first_publish_only_sets_the_baseline_and_a_new_pair_later_gives_exactly_one_signal(session, tmp_path):
    dataset = make_dataset(session)
    a, b = sample(session, KHANH_HOA), sample(session, HA_NOI)
    first = publish(session, dataset, {a: "1I_K.1", b: "1I_K.1"}, tmp_path)
    assert signals(session, dataset) == []
    seen = session.execute(select(LineageSeen.unit_code, LineageSeen.lineage, LineageSeen.first_build_id)).all()
    assert sorted(seen) == [(HA_NOI, "1I_K.1", first.id), (KHANH_HOA, "1I_K.1", first.id)]

    # Hai mẫu mang cặp mới: tín hiệu cho mẫu lấy sớm hơn; mẫu không có tỉnh hay không có dòng không sinh gì.
    late, early = sample(session, KHANH_HOA, day=20), sample(session, KHANH_HOA, day=3)
    nowhere, unknown = sample(session, None), sample(session, HA_NOI)
    second = publish(
        session,
        dataset,
        {a: "1I_K.1", b: "1I_K.1", late: "1V_A", early: "1V_A", nowhere: "1V_B", unknown: None},
        tmp_path,
    )
    assert signals(session, dataset) == [("new_lineage", KHANH_HOA, "1V_A", early.internal_id)]

    # Publish lại, và một build sau có cùng các cặp: không sinh thêm.
    publish_build(session, second, tmp_path / "builds")
    publish(session, dataset, {a: "1I_K.1", late: "1V_A", early: "1V_A"}, tmp_path)
    assert len(signals(session, dataset)) == 1


def test_republishing_an_older_build_gives_no_signal(session, tmp_path):
    dataset = make_dataset(session)
    a = sample(session, KHANH_HOA)
    old = build_of(session, dataset, {a: "1I_K.1", sample(session, HA_NOI): "1V_A"}, tmp_path)
    publish(session, dataset, {a: "1I_K.1"}, tmp_path)  # mốc
    publish_build(session, old, tmp_path / "builds")  # build cũ hơn bản hiện hành: không thành bản hiện hành
    assert signals(session, dataset) == []
    assert session.scalar(select(LineageSeen.lineage).where(LineageSeen.unit_code == HA_NOI)) is None


def test_a_current_build_without_any_pair_sets_no_baseline_so_the_next_one_is_the_baseline(session, tmp_path):
    dataset = make_dataset(session)
    publish(session, dataset, {sample(session, None): "1I_K.1"}, tmp_path)
    publish(session, dataset, {sample(session, KHANH_HOA): "1I_K.1", sample(session, HA_NOI): "1V_A"}, tmp_path)
    assert signals(session, dataset) == []
    assert session.scalar(select(LineageSeen.dataset_id).limit(1)) == dataset.id


def test_a_pathogen_without_a_lineage_column_records_nothing(session, tmp_path):
    # Cây có cột `clade` (cột dòng của sởi và SARS-CoV-2): mầm bệnh không khai `[signals]` vẫn không ghi gì.
    from tests.support import add_pathogen

    add_pathogen(session, "zika")
    dataset = make_dataset(session, slug="zika-x", pathogen="zika")
    publish(session, dataset, {sample(session, KHANH_HOA, pathogen="zika"): "A"}, tmp_path, column="clade")
    publish(session, dataset, {sample(session, HA_NOI, pathogen="zika"): "B"}, tmp_path, column="clade")
    assert session.scalar(select(LineageSeen.dataset_id).limit(1)) is None
    assert signals(session, dataset) == []


def lab_user(session, email: str, role: str = "submitter"):
    return accounts.create_user(session, email=email, display_name=email, password=PASSWORD, role=role)


def submitted(session, user, unit: str | None = KHANH_HOA, *, published: bool = False, **fields) -> Sample:
    one = sample(
        session,
        unit,
        source="submission",
        accession=None,
        published_at=dt.datetime.now(dt.UTC) if published else None,
        **fields,
    )
    session.add(Submission(sample_id=one.id, submitter_id=user.id, lab_id=user.lab_id))
    session.flush()
    return one


def current_build(session, dataset, tmp_path) -> Build:
    return publish(session, dataset, {sample(session, HA_NOI): "1I_K.1"}, tmp_path)


def test_a_placed_submission_signals_a_long_branch_and_a_new_pair_once_and_never_writes_the_baseline(session, tmp_path):
    dataset = make_dataset(session)
    build = current_build(session, dataset, tmp_path)
    user = lab_user(session, "a@example.org")
    one = submitted(session, user, meta={"major_lineage": "1V_A"})

    assert record_placement(session, dataset, build, one.id, clade=None, branch_substitutions=80, long_branch=True) == 2
    assert record_placement(session, dataset, build, one.id, clade=None, branch_substitutions=80, long_branch=True) == 0
    assert sorted(signals(session, dataset)) == [
        ("long_branch", None, None, one.internal_id),
        ("new_lineage", KHANH_HOA, "1V_A", one.internal_id),
    ]
    assert session.scalar(select(LineageSeen.lineage).where(LineageSeen.unit_code == KHANH_HOA)) is None

    # Cặp đã thấy, mẫu không có tỉnh, cành ngắn: không gì. Build không hiện hành: không gì.
    other = submitted(session, user, HA_NOI, meta={"major_lineage": "1I_K.1"})
    nowhere = submitted(session, user, None, meta={"major_lineage": "1V_B"})
    for placed in (other, nowhere):
        assert (
            record_placement(session, dataset, build, placed.id, clade=None, branch_substitutions=3, long_branch=False)
            == 0
        )
    build.is_current = False
    late = submitted(session, user, meta={"major_lineage": "1V_C"})
    assert (
        record_placement(session, dataset, build, late.id, clade=None, branch_substitutions=99, long_branch=True) == 0
    )


def test_a_pathogen_whose_lineage_column_is_clade_takes_the_clade_of_the_placement(session, tmp_path, monkeypatch):
    # Sởi và SARS-CoV-2 khai `clade`: dòng của mẫu nộp là clade Nextclade của lần gắn, không phải một ô trong `meta`.
    from app.signals import service as signals_service

    dataset = make_dataset(session)
    build = current_build(session, dataset, tmp_path)
    user = lab_user(session, "a@example.org")
    one = submitted(session, user, meta={"major_lineage": "không dùng"})
    monkeypatch.setattr(signals_service, "lineage_column", lambda pathogen: "clade")

    assert record_placement(session, dataset, build, one.id, clade="G4", branch_substitutions=1, long_branch=False) == 1
    assert signals(session, dataset) == [("new_lineage", KHANH_HOA, "G4", one.internal_id)]
    # Không có clade (Nextclade không gán) thì không có tín hiệu "dòng lần đầu".
    other = submitted(session, user, HA_NOI, meta={"major_lineage": "không dùng"})
    assert (
        record_placement(session, dataset, build, other.id, clade=None, branch_substitutions=1, long_branch=False) == 0
    )


def test_the_long_branch_signal_uses_the_threshold_of_the_uncertain_label():
    from app.pathogens import get_lineage

    reference = get_lineage("dengue", "denv1").reference("genome")
    threshold = reference.uncertain_branch_substitutions
    assert threshold is not None
    per_site = 1 / reference.reference_length
    assert long_branch("dengue", "denv1", "genome", div=threshold * per_site, attach_div=0) == (threshold, True)
    assert long_branch("dengue", "denv1", "genome", div=(threshold - 1) * per_site, attach_div=0) == (
        threshold - 1,
        False,
    )


def test_a_private_signal_of_one_lab_does_not_swallow_the_public_signal_of_the_same_pair(session, tmp_path):
    dataset = make_dataset(session)
    build = current_build(session, dataset, tmp_path)
    user = lab_user(session, "a@example.org")
    private = submitted(session, user, meta={"major_lineage": "1V_A"})
    record_placement(session, dataset, build, private.id, clade=None, branch_substitutions=1, long_branch=False)

    public = sample(session, KHANH_HOA, day=5)
    publish(session, dataset, {public: "1V_A"}, tmp_path)
    assert sorted(row[3] for row in signals(session, dataset)) == sorted([private.internal_id, public.internal_id])


def test_a_submission_signalled_when_placed_gives_no_second_signal_once_published_into_the_tree(session, tmp_path):
    dataset = make_dataset(session)
    build = current_build(session, dataset, tmp_path)
    user = lab_user(session, "a@example.org")
    one = submitted(session, user, meta={"major_lineage": "1V_A"})
    record_placement(session, dataset, build, one.id, clade=None, branch_substitutions=1, long_branch=False)
    session.execute(update(Sample).where(Sample.id == one.id).values(published_at=dt.datetime.now(dt.UTC)))

    publish(session, dataset, {one: "1V_A"}, tmp_path)
    assert signals(session, dataset) == [("new_lineage", KHANH_HOA, "1V_A", one.internal_id)]


def test_a_lineage_longer_than_the_column_is_left_out_instead_of_breaking_the_publish(session, tmp_path):
    # Cột `lineage` là `String(60)`: một giá trị dài hơn sẽ làm cả bước publish hỏng, nên bỏ qua cặp đó.
    assert MAX_LINEAGE == SurveillanceSignal.__table__.c.lineage.type.length
    dataset = make_dataset(session)
    current_build(session, dataset, tmp_path)  # mốc
    too_long = "X" * (MAX_LINEAGE + 1)
    skipped, kept = sample(session, KHANH_HOA, day=2), sample(session, KHANH_HOA, day=3)
    build = publish(session, dataset, {skipped: too_long, kept: "1V_A"}, tmp_path)
    assert signals(session, dataset) == [("new_lineage", KHANH_HOA, "1V_A", kept.internal_id)]
    assert session.scalar(select(LineageSeen.lineage).where(LineageSeen.lineage == too_long)) is None

    user = lab_user(session, "a@example.org")
    placed = submitted(session, user, HA_NOI, meta={"major_lineage": too_long})
    assert (
        record_placement(session, dataset, build, placed.id, clade=None, branch_substitutions=1, long_branch=False) == 0
    )


def test_publishing_a_sample_drops_its_first_time_signal_when_the_pair_is_already_known(session, tmp_path):
    # Tín hiệu của mẫu chưa công bố không chặn tín hiệu công khai (S2), nên lúc công bố phải xét lại: cặp đã có mốc
    # hay đã có tín hiệu công khai thì mẫu này không còn là "lần đầu". Cành dài là của riêng mẫu, vẫn còn.
    dataset = make_dataset(session)
    build = current_build(session, dataset, tmp_path)
    user = lab_user(session, "a@example.org")
    one = submitted(session, user, meta={"major_lineage": "1V_A"})
    assert record_placement(session, dataset, build, one.id, clade=None, branch_substitutions=80, long_branch=True) == 2

    public = sample(session, KHANH_HOA, day=5)
    publish(session, dataset, {public: "1V_A"}, tmp_path)
    submissions.publish(session, user, one.internal_id)
    assert sorted(signals(session, dataset)) == [
        ("long_branch", None, None, one.internal_id),
        ("new_lineage", KHANH_HOA, "1V_A", public.internal_id),
    ]


def test_a_signal_placed_before_the_baseline_goes_when_the_sample_is_published(session, tmp_path):
    # Cặp vào `lineage_seen` ở lần ghi mốc nên không có tín hiệu công khai nào; tín hiệu của mẫu nộp vẫn phải nhường.
    dataset = make_dataset(session)
    build = publish(session, dataset, {sample(session, None): "1V_A"}, tmp_path)  # không cặp nào: chưa có mốc
    user = lab_user(session, "a@example.org")
    one = submitted(session, user, meta={"major_lineage": "1V_A"})
    assert record_placement(session, dataset, build, one.id, clade=None, branch_substitutions=1, long_branch=False) == 1

    publish(session, dataset, {sample(session, KHANH_HOA, day=5): "1V_A"}, tmp_path)  # mốc: chỉ ghi mốc
    assert signals(session, dataset) == [("new_lineage", KHANH_HOA, "1V_A", one.internal_id)]
    submissions.publish(session, user, one.internal_id)
    assert signals(session, dataset) == []


def test_two_labs_that_submit_the_same_new_pair_leave_one_public_signal_for_it(session, tmp_path):
    dataset = make_dataset(session)
    build = current_build(session, dataset, tmp_path)
    first = lab_user(session, "a@example.org")
    second = lab_user(session, "b@example.org")
    mine = submitted(session, first, meta={"major_lineage": "1V_A"})
    theirs = submitted(session, second, meta={"major_lineage": "1V_A"})
    for one in (mine, theirs):
        assert (
            record_placement(session, dataset, build, one.id, clade=None, branch_substitutions=1, long_branch=False)
            == 1
        )

    submissions.publish(session, first, mine.internal_id)
    submissions.publish(session, second, theirs.internal_id)
    assert signals(session, dataset) == [("new_lineage", KHANH_HOA, "1V_A", mine.internal_id)]


def log_in(client, email: str) -> None:
    response = client.post("/api/auth/login", json={"email": email, "password": PASSWORD}, headers=BROWSER)
    assert response.status_code == 200


def listed(client, scope: str = "public") -> set[str]:
    response = client.get(f"/api/datasets/dengue-denv1/signals?scope={scope}")
    assert response.status_code == 200, response.text
    return {item["internalId"] for item in response.json()["items"]}


def test_who_sees_a_signal_is_who_sees_its_sample(session, client, tmp_path):
    dataset = make_dataset(session)
    build = current_build(session, dataset, tmp_path)
    lab_a, lab_b = lab_user(session, "a@example.org"), lab_user(session, "b@example.org")
    lab_user(session, "boss@example.org", role="admin")
    public = submitted(session, lab_a, published=True, meta={"major_lineage": "1V_P"})
    mine = submitted(session, lab_a, meta={"major_lineage": "1V_A"})
    theirs = submitted(session, lab_b, meta={"major_lineage": "1V_B"})
    hidden = submitted(session, lab_a, meta={"major_lineage": "1V_H"})
    rejected = submitted(session, lab_a, meta={"major_lineage": "1V_R"})
    for one in (public, mine, theirs, hidden, rejected):
        record_placement(session, dataset, build, one.id, clade=None, branch_substitutions=1, long_branch=False)
    session.execute(update(Sample).where(Sample.id == hidden.id).values(status="hidden"))
    session.execute(update(Sample).where(Sample.id == rejected.id).values(status="rejected"))

    assert listed(client) == {public.internal_id}
    refused = client.get("/api/datasets/dengue-denv1/signals?scope=mine")
    assert (refused.status_code, refused.headers.get("cache-control")) == (401, "no-store")

    log_in(client, "a@example.org")
    assert listed(client, "mine") == {public.internal_id, mine.internal_id}
    assert listed(client) == {public.internal_id}
    log_in(client, "b@example.org")
    assert listed(client, "mine") == {public.internal_id, theirs.internal_id}
    log_in(client, "boss@example.org")
    assert listed(client, "mine") == {public.internal_id, mine.internal_id, theirs.internal_id}

    # Nội dung một tín hiệu: mã tỉnh (viewer tra tên), không lộ trường riêng của lần nộp.
    item = client.get("/api/datasets/dengue-denv1/signals").json()["items"][0]
    assert (item["kind"], item["unitCode"], item["lineage"], item["published"]) == (
        "new_lineage",
        KHANH_HOA,
        "1V_P",
        True,
    )
    assert not {"district", "labCode", "sentBy", "lab", "labName"} & set(item)

    # Mẫu bị xoá thì tín hiệu của nó đi theo.
    session.execute(delete(Sample).where(Sample.id == mine.id))
    assert listed(client, "mine") == {public.internal_id, theirs.internal_id}
    assert session.scalar(select(SurveillanceSignal.id).where(SurveillanceSignal.sample_id == mine.id)) is None


def test_the_list_gives_the_newest_signals_first_and_says_which_samples_are_in_the_tree(session, client, tmp_path):
    dataset = make_dataset(session)
    build = current_build(session, dataset, tmp_path)
    user = lab_user(session, "a@example.org")
    # Ba mẫu công khai mang ba cặp mới, tín hiệu ghi cách nhau một ngày.
    made = []
    for day, lineage in enumerate(["1V_A", "1V_B", "1V_C"], start=2):
        one = submitted(session, user, published=True, meta={"major_lineage": lineage})
        record_placement(session, dataset, build, one.id, clade=None, branch_substitutions=1, long_branch=False)
        session.execute(
            update(SurveillanceSignal)
            .where(SurveillanceSignal.sample_id == one.id)
            .values(created_at=dt.datetime(2026, 12, day, tzinfo=dt.UTC))
        )
        made.append(one)
    # Mẫu cuối cũng là tip chính thức của bản hiện hành; hai mẫu kia chỉ là tip tạm.
    session.add(BuildSample(build_id=build.id, sample_id=made[-1].id, role="home"))
    session.flush()

    answer = client.get("/api/datasets/dengue-denv1/signals").json()
    assert [item["internalId"] for item in answer["items"]] == [one.internal_id for one in reversed(made)]
    assert [item["inTree"] for item in answer["items"]] == [True, False, False]
    assert (answer["total"], answer["limit"], answer["offset"]) == (3, 50, 0)

    page = client.get("/api/datasets/dengue-denv1/signals?limit=1&offset=1").json()
    assert [item["internalId"] for item in page["items"]] == [made[1].internal_id]
    assert (page["total"], page["limit"], page["offset"]) == (3, 1, 1)


def test_hiding_a_public_sample_takes_its_signal_off_every_reader(session, client, tmp_path):
    dataset = make_dataset(session)
    a = sample(session, HA_NOI)
    publish(session, dataset, {a: "1I_K.1"}, tmp_path)
    new = sample(session, KHANH_HOA)
    publish(session, dataset, {a: "1I_K.1", new: "1V_A"}, tmp_path)
    assert listed(client) == {new.internal_id}
    session.execute(update(Sample).where(Sample.id == new.id).values(status="hidden"))
    assert listed(client) == set()
    lab_user(session, "boss@example.org", role="admin")
    log_in(client, "boss@example.org")
    assert listed(client, "mine") == set()


def test_cleaning_up_an_old_build_keeps_its_signals_and_its_seen_pairs(session, tmp_path):
    # Build cũ được dọn (`prune_builds`): khoá ngoại `build_id` là SET NULL, nên tín hiệu và mốc không chặn việc dọn
    # và cũng không mất theo.
    dataset = make_dataset(session)
    one = sample(session, KHANH_HOA)
    publish(session, dataset, {one: "1I_K.1"}, tmp_path)  # mốc
    two = sample(session, HA_NOI, day=4)
    build = publish(session, dataset, {one: "1I_K.1", two: "1V_A"}, tmp_path)
    assert len(signals(session, dataset)) == 1

    build.is_current = False
    session.flush()
    session.execute(delete(Build).where(Build.id == build.id))
    assert signals(session, dataset) == [("new_lineage", HA_NOI, "1V_A", two.internal_id)]
    assert session.scalar(select(SurveillanceSignal.build_id)) is None
    assert session.scalar(select(LineageSeen.lineage).where(LineageSeen.unit_code == HA_NOI)) == "1V_A"


def test_the_signal_kinds_of_the_check_constraint_come_from_the_enum():
    constraint = next(c for c in SurveillanceSignal.__table__.constraints if c.name and "kind_known" in str(c.name))
    assert all(f"'{kind.value}'" in str(constraint.sqltext) for kind in SignalKind)
