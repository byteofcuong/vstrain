import datetime as dt
import hashlib
import json
import os
import shutil
import time
from pathlib import Path

import pytest
from sqlalchemy import select

from app import cli
from app.build.columnar import tree_arrays
from app.build.publish import FORMAT_VERSION, publish_build
from app.geo.seed import seed_geo
from app.jobs.republish import queue_republish
from app.models import Build, BuildSample, DatasetDef, Job, Sample
from app.samples.visibility import change_visibility
from tests.publish_check import check_publication
from tests.support import BUILT_WITH_COMMIT, TOOL_VERSIONS, add_pathogen, add_sample, make_build, rich_tree

AWKWARD_NAME = 'Hà_Nội/01/2024 "mẫu" <b>'
GENBANK_META = {"authors": "Nguyen et al.", "institution": "Viện Pasteur", "url": "https://www.ncbi.nlm.nih.gov/x"}


@pytest.fixture
def dataset(session) -> DatasetDef:
    seed_geo(session)
    dataset = DatasetDef(
        slug="dengue-denv1",
        title="DENV1 Việt Nam",
        pathogen="dengue",
        lineage="denv1",
        serotype="denv1",
        gene="genome",
        min_length=5000,
        max_samples=10,
    )
    session.add(dataset)
    session.flush()
    return dataset


@pytest.fixture
def samples(session, dataset) -> list[Sample]:
    day = {"date_min": dt.date(2019, 3, 15), "date_max": dt.date(2019, 3, 15), "collection_date_raw": "2019-03-15"}
    return [
        add_sample(
            session,
            display_name=AWKWARD_NAME,
            admin_unit_code="vn63:khanh-hoa",
            region_code="vnr:north-central-and-central-coast",
            geo_status="province",
            host="Homo sapiens",
            meta=GENBANK_META,
            **day,
        ),
        # Mẫu nộp: kể cả khi `meta` có các khoá này, chúng không bao giờ được publish như của GenBank.
        add_sample(
            session,
            display_name="south",
            source="submission",
            accession=None,
            region_code="vnm:south",
            geo_status="region",
            meta={"authors": "Người nộp", "institution": "Phòng thí nghiệm X", "url": "https://example.org"},
            **day,
        ),
        add_sample(
            session, display_name="thai", country="Thailand", geo_status="foreign", meta={"authors": "Somchai"}, **day
        ),
    ]


@pytest.fixture
def root(tmp_path) -> Path:
    return tmp_path / "builds"


@pytest.fixture
def build(session, dataset, samples, root, tmp_path) -> Build:
    build = make_build(session, dataset, samples, root, tmp_path, rich=True)
    build.finished_at = dt.datetime(2026, 10, 23, 5, 0, tzinfo=dt.UTC)
    session.flush()
    return build


def read(folder: Path, name: str) -> dict:
    return json.loads((folder / name).read_text(encoding="utf-8"))


def ids(samples: list[Sample]) -> list[str]:
    return [sample.internal_id for sample in samples]


def test_a_sample_hidden_or_unpublished_after_the_build_chose_it_is_in_no_published_file(session, build, samples, root):
    # Phase 53 (B1): workflow chạy 9–90 phút; mẫu bị admin ẩn hay chưa công bố trong lúc đó không được lộ ra.
    samples[0].status = "hidden"
    samples[1].published_at = None
    session.flush()

    folder = root / publish_build(session, build, root)

    gone = [samples[0].internal_id, samples[0].accession, "Hà_Nội/01/2024", samples[1].internal_id]
    leaks = {
        path.name: found
        for path in folder.iterdir()
        if (found := [word for word in gone if word in path.read_text(encoding="utf-8")])
    }
    assert leaks == {}
    assert read(folder, "manifest.json")["counts"]["tips"] == 1
    assert read(folder, "tips.json")["displayName"] == ["thai"]
    # Số mẫu mà API báo cho build là số tip của bản đang phát (review P53, phát hiện 7).
    assert session.get(Build, build.id).sample_count == 1
    published = read(folder, "auspice.json")["tree"]
    assert [child["name"] for child in published["children"]] == [samples[2].internal_id]


def test_older_publications_that_still_hold_a_withheld_sample_are_removed_at_once(
    session, dataset, samples, build, root, tmp_path
):
    # Review P53, phát hiện 3: bản publish cũ vẫn được phát ở URL cũ tới lần dọn kế tiếp (ít nhất một ngày); với một
    # mẫu bị ẩn vì quyền riêng tư thì phải gỡ ngay. Bản không chứa mẫu đó thì giữ, như mọi bản bị thay thế khác.
    without = make_build(session, dataset, samples[1:], root, tmp_path)
    clean = root / publish_build(session, without, root)
    old = root / publish_build(session, build, root)
    samples[0].status = "hidden"
    session.flush()

    new = root / publish_build(session, build, root)

    assert (new.is_dir(), old.exists(), clean.is_dir()) == (True, False, True)
    assert not [path for path in root.rglob("tree.json") if samples[0].internal_id in path.read_text(encoding="utf-8")]


def test_hiding_a_sample_held_only_by_a_superseded_build_removes_it_from_every_publication(
    session, dataset, samples, build, root, tmp_path, monkeypatch
):
    # Phase 66 (#2): mẫu chỉ nằm ở build cũ, không ở bản hiện hành. Trước đây không gì gỡ nó: bản publish của build cũ
    # còn được phát ở URL cũ tới khi build bị dọn.
    monkeypatch.setattr("app.build.publish.builds_root", lambda: root)
    old = root / publish_build(session, build, root)
    current = make_build(session, dataset, samples[1:], root, tmp_path)
    publish_build(session, current, root)

    change_visibility(session, samples[0], hide=True)
    queued = session.scalars(select(Job).where(Job.kind == "publish_build", Job.status == "queued")).all()
    for job in queued:
        publish_build(session, session.get(Build, job.params["build_id"]), root)

    assert [job.params for job in queued] == [{"build_id": build.id}]
    assert not old.exists()
    assert not [path for path in root.rglob("tree.json") if samples[0].internal_id in path.read_text(encoding="utf-8")]
    session.expire_all()
    assert (session.get(Build, current.id).is_current, session.get(Build, build.id).is_current) == (True, False)


def test_republishing_an_old_build_first_does_not_remove_what_the_current_build_serves(
    session, dataset, samples, build, root, tmp_path
):
    # Phase 66 (review pha 1): mẫu ở cả build cũ lẫn bản hiện hành. Publish lại build cũ chạy trước thì không được xoá
    # bản publish mà build hiện hành đang trỏ tới: viewer sẽ hỏng tới khi job của build hiện hành xong.
    publish_build(session, build, root)
    current = make_build(session, dataset, samples, root, tmp_path)
    serving = root / publish_build(session, current, root)

    change_visibility(session, samples[0], hide=True)
    queued = session.scalars(select(Job).where(Job.kind == "publish_build", Job.status == "queued")).all()
    assert [job.params["build_id"] for job in queued] == [current.id, build.id]  # bản hiện hành trước

    publish_build(session, build, root)  # thứ tự xấu nhất
    assert serving.is_dir()
    publish_build(session, current, root)
    assert not [path for path in root.rglob("tree.json") if samples[0].internal_id in path.read_text(encoding="utf-8")]


def test_a_change_that_is_not_about_privacy_republishes_only_the_current_build(
    session, dataset, samples, build, root, tmp_path
):
    publish_build(session, build, root)
    current = make_build(session, dataset, samples, root, tmp_path)
    publish_build(session, current, root)

    queue_republish(session, [samples[0].id])

    queued = session.scalars(select(Job).where(Job.kind == "publish_build", Job.status == "queued")).all()
    assert [job.params for job in queued] == [{"build_id": current.id}]


def test_a_job_whose_build_id_is_not_a_number_does_not_stop_a_republication(session, build, samples, root):
    # Phase 66 (B7): so bằng `as_integer()` trên mọi dòng job thì một tham số khác kiểu làm cả truy vấn hỏng.
    publish_build(session, build, root)
    session.add(Job(kind="publish_build", status="queued", params={"build_id": "x"}))
    session.flush()

    queue_republish(session, [samples[0].id])

    queued = session.scalars(select(Job.params).where(Job.kind == "publish_build", Job.status == "queued")).all()
    assert sorted(map(str, queued)) == sorted(map(str, [{"build_id": "x"}, {"build_id": build.id}]))


def test_a_publication_folder_left_half_removed_is_written_again(session, build, root):
    # Phase 66 (B6): `rmtree` ngắt giữa chừng để lại thư mục thiếu file; publish lại ra cùng hash không được coi
    # nó là đủ.
    folder = root / publish_build(session, build, root)
    assert (folder / ".complete").is_file()
    (folder / ".complete").unlink()
    (folder / "tips.json").unlink()

    again = root / publish_build(session, build, root)

    assert again == folder
    assert (folder / "tips.json").is_file() and (folder / ".complete").is_file()


def test_a_complete_folder_written_before_the_completion_mark_existed_is_marked_in_place(session, build, root):
    # Review P66 pha 2, phát hiện 1: dời thư mục đang phát đi rồi mới đặt bản mới vào là vài mili giây 404.
    folder = root / publish_build(session, build, root)
    (folder / ".complete").unlink()
    (folder / "sentinel").write_bytes(b"still the same folder")

    publish_build(session, build, root)

    assert (folder / ".complete").is_file()
    assert (folder / "sentinel").is_file()


def test_a_folder_another_job_completes_meanwhile_is_not_moved_away(session, build, root, monkeypatch):
    # Review P66 pha 2, phát hiện 1: một publish song song ghi xong cùng nội dung giữa lần kiểm đầu và lần dời.
    folder = root / publish_build(session, build, root)
    (folder / ".complete").unlink()
    (folder / "tips.json").unlink()
    real_write = Path.write_bytes

    def write_bytes(self, data):
        if self.name == ".complete" and self.parent.name.startswith(".tmp-"):
            real_write(folder / "tips.json", b"{}")  # job kia vừa xong
            real_write(folder / "sentinel", b"theirs")
            real_write(folder / ".complete", b"")
        return real_write(self, data)

    monkeypatch.setattr(Path, "write_bytes", write_bytes)

    publish_build(session, build, root)

    assert (folder / "sentinel").is_file()


def test_removing_withheld_publications_removes_the_completion_mark_first(
    session, dataset, samples, build, root, monkeypatch
):
    old = root / publish_build(session, build, root)
    samples[0].status = "hidden"
    session.flush()
    order: list[str] = []
    real_unlink, real_rmtree = Path.unlink, shutil.rmtree
    monkeypatch.setattr(
        Path, "unlink", lambda self, *a, **k: (order.append(f"unlink {self.name}"), real_unlink(self, *a, **k))
    )
    monkeypatch.setattr(
        shutil, "rmtree", lambda path, *a, **k: (order.append(f"rmtree {Path(path).name}"), real_rmtree(path, *a, **k))
    )

    publish_build(session, build, root)

    assert order.index("unlink .complete") < order.index(f"rmtree {old.name}")


def test_a_colour_kept_only_for_a_withheld_sample_leaves_the_publication_too(session, build, samples, root):
    # Review P53, phát hiện 5: workflow dựng thang màu từ đúng các giá trị có trong dữ liệu, nên một giá trị mà chỉ mẫu
    # bị giữ lại có (ở đây "Thailand" của tip thứ ba) vẫn nằm trong thang màu nếu không lọc.
    samples[2].status = "hidden"
    session.flush()

    folder = root / publish_build(session, build, root)

    published = read(folder, "auspice.json")["meta"]["colorings"]
    scale = next(coloring["scale"] for coloring in published if coloring["key"] == "country")
    assert [value for value, _ in scale] == ["Vietnam"]
    assert set(read(folder, "col.country.json")["colors"]) == {"Vietnam"}


def test_a_sample_shown_again_comes_back_because_the_stored_tree_was_never_cut(session, build, samples, root):
    samples[0].status = "hidden"
    session.flush()
    publish_build(session, build, root)
    samples[0].status = "accepted"
    session.flush()

    folder = root / publish_build(session, build, root)

    assert read(folder, "manifest.json")["counts"]["tips"] == 3
    stored = root / f"dengue-denv1/b{build.id:06d}" / "auspice.json"
    assert (folder / "auspice.json").read_bytes() == stored.read_bytes()


def test_a_build_whose_every_tip_is_hidden_is_not_published(session, build, samples, root):
    for sample in samples:
        sample.status = "hidden"
    session.flush()

    with pytest.raises(ValueError, match="no tip"):
        publish_build(session, build, root)
    assert session.get(Build, build.id).path is None


def jobs_seen_at_commit(session, monkeypatch) -> list[list[tuple]]:
    """Job đang chờ, đọc ngay trước mỗi lần commit của session."""
    seen: list[list[tuple]] = []
    real_commit = session.commit

    def commit():
        seen.append([tuple(row) for row in session.execute(select(Job.kind, Job.params).where(Job.status == "queued"))])
        real_commit()

    monkeypatch.setattr(session, "commit", commit)
    return seen


def test_a_build_that_becomes_current_queues_its_placements_in_the_same_commit(session, build, root, monkeypatch):
    # Phase 53 (B6): xếp sau commit thì worker chết giữa hai bước làm mất tip tạm của build mới.
    seen = jobs_seen_at_commit(session, monkeypatch)

    publish_build(session, build, root, queue_placement=True)

    assert seen == [[("place_pending", {"dataset": "dengue-denv1"})]]


def test_publishing_again_or_publishing_an_older_build_queues_no_placement(
    session, dataset, samples, build, root, tmp_path, monkeypatch
):
    newer = make_build(session, dataset, samples, root, tmp_path)
    publish_build(session, newer, root)
    seen = jobs_seen_at_commit(session, monkeypatch)

    publish_build(session, build, root, queue_placement=True)  # cũ hơn bản hiện hành: không thành bản hiện hành
    publish_build(session, newer, root)  # publish lại (sửa địa danh, ẩn mẫu): cây không đổi

    assert seen == [[], []]


def test_a_publication_holds_the_tree_the_tips_the_metadata_and_one_file_per_column(session, build, samples, root):
    folder = root / publish_build(session, build, root)

    # `.complete`: dấu thư mục đã đủ file (Phase 66, B6); nginx không phát tên bắt đầu bằng dấu chấm.
    assert sorted(path.name for path in folder.iterdir()) == [
        ".complete",
        "auspice.json",
        "col.clade.json",
        "col.country.json",
        "col.coverage.json",
        "col.lab.json",
        "col.major_lineage.json",
        "col.region.json",
        "col.role.json",
        "col.unit.json",
        "col.vn_region.json",
        "entropy.json",
        "frequencies.json",
        "manifest.json",
        "meta.json",
        "mutations.json",
        "tips.json",
        "tree.json",
    ]
    assert read(folder, "tree.json") == tree_arrays(rich_tree(ids(samples)))


def test_the_tip_file_has_the_acknowledgements_of_genbank_records_only(session, build, root):
    folder = root / publish_build(session, build, root)

    tips = read(folder, "tips.json")
    assert tips["displayName"] == [AWKWARD_NAME, "south", "thai"]
    assert tips["collectionDate"] == ["2019-03-15"] * 3
    assert tips["authors"] == ["Nguyen et al.", None, "Somchai"]
    assert tips["institution"] == ["Viện Pasteur", None, None]
    assert tips["url"] == ["https://www.ncbi.nlm.nih.gov/x", None, None]
    published = b"".join(path.read_bytes() for path in folder.iterdir())
    for private in ("Người nộp", "Phòng thí nghiệm X", "example.org"):
        assert private.encode() not in published


def test_the_webapp_columns_come_from_the_database(session, build, root):
    folder = root / publish_build(session, build, root)

    assert read(folder, "col.unit.json") == {
        "key": "unit",
        "scope": "tip",
        "type": "categorical",
        "values": ["vn63:khanh-hoa"],
        "labels": ["Khánh Hòa"],
        "codes": [0, -1, -1],
    }
    assert read(folder, "col.vn_region.json")["labels"] == ["Miền Nam", "Bắc Trung Bộ và Duyên hải miền Trung"]
    assert read(folder, "col.vn_region.json")["codes"] == [1, 0, -1]
    assert read(folder, "col.role.json")["codes"] == [1, 1, 0]


def test_the_workflow_columns_carry_scope_colours_and_confidence(session, build, root):
    folder = root / publish_build(session, build, root)

    country = read(folder, "col.country.json")
    assert (country["scope"], country["values"], country["colors"]) == (
        "node",
        ["Thailand", "Vietnam"],
        {"Vietnam": "#aabbcc", "Thailand": "#112233"},
    )
    assert country["confidence"] == [0.7, 0.9, None, None, None]
    assert read(folder, "col.coverage.json")["numbers"] == [0.95, 0.8, None]
    # Vùng của workflow là châu lục, theo node; vùng Việt Nam nằm ở `vn_region`.
    assert read(folder, "col.region.json")["values"] == ["Asia"]


def test_mutations_frequencies_and_entropy_have_their_own_files(session, build, samples, root):
    folder = root / publish_build(session, build, root)

    assert read(folder, "mutations.json")["nodes"][0] == [1, {"nuc": ["A10G", "C20T"], "E": ["K5R"]}]
    assert read(folder, "mutations.json")["rootSequence"]["E"] == "MKVLKRXTAG"
    assert read(folder, "frequencies.json") == {
        "pivots": [2018.0, 2019.0, 2020.0],
        "tips": [[0.1235, 0.5, 0.0], [0.1235, 0.25, 0.0], [0.1235, 0.1667, 0.0]],
    }
    assert [row[0] for row in read(folder, "entropy.json")["genes"]["nuc"]] == [10, 20, 40]


def test_a_root_sequence_kept_beside_the_tree_is_used_and_published(session, build, root):
    # Workflow ncov ghi chuỗi gốc ra file riêng (`--include-root-sequence`), không nằm trong cây.
    stored = root / f"dengue-denv1/b{build.id:06d}"
    tree = json.loads((stored / "auspice.json").read_text(encoding="utf-8"))
    sequence = tree.pop("root_sequence")
    (stored / "auspice.json").write_text(json.dumps(tree), encoding="utf-8")
    (stored / "root-sequence.json").write_text(json.dumps(sequence), encoding="utf-8")

    folder = root / publish_build(session, build, root)

    assert read(folder, "mutations.json")["rootSequence"] == sequence
    assert read(folder, "root-sequence.json") == sequence
    assert read(folder, "manifest.json")["files"]["root-sequence"]["path"] == "root-sequence.json"
    # Bản tải về vẫn là đúng file của workflow.
    assert "root_sequence" not in read(folder, "auspice.json")


def test_a_build_of_a_pathogen_the_registry_no_longer_has_publishes_without_naming_a_repository(
    session, dataset, build, root
):
    add_pathogen(session, "zika")
    dataset.pathogen = "zika"
    session.flush()

    folder = root / publish_build(session, build, root)

    assert read(folder, "meta.json")["workflow"] == {"commit": BUILT_WITH_COMMIT, "repository": None}


def test_a_tree_that_holds_its_root_sequence_has_no_separate_file(session, build, root):
    folder = root / publish_build(session, build, root)

    assert not (folder / "root-sequence.json").exists()
    assert "root-sequence" not in read(folder, "manifest.json")["files"]


def test_the_metadata_names_the_workflow_the_tools_and_when_the_tree_was_inferred(session, build, root):
    folder = root / publish_build(session, build, root)

    meta = read(folder, "meta.json")
    assert meta["title"] == "Dengue virus 1"
    assert meta["updated"] == "2026-10-20"
    assert meta["maintainers"] == [{"name": "the Nextstrain team", "url": "https://nextstrain.org/team"}]
    assert meta["dataProvenance"][0]["name"] == "GenBank"
    assert (meta["description"], meta["warning"]) == ("Lời cảm ơn các phòng thí nghiệm.", "Cây thử")
    # Commit lúc dựng cây, không phải commit đang có trong registry lúc publish (publish lại sau khi cập nhật workflow).
    # Kho của workflow lấy theo mầm bệnh của dataset, để chân trang và ảnh xuất ra nêu đúng workflow.
    assert meta["workflow"] == {"commit": BUILT_WITH_COMMIT, "repository": "nextstrain/dengue"}
    assert meta["toolVersions"] == TOOL_VERSIONS
    assert meta["inferredAt"] == "2026-10-23T05:00:00+00:00"
    assert meta["genomeAnnotations"]["E"] == {"start": 11, "end": 40, "strand": "+", "type": "CDS"}
    assert meta["displayDefaults"] == {"color_by": "clade_membership", "tip_label": "strain"}
    assert meta["filters"] == ["country", "region", "author"]


def test_the_manifest_describes_the_dataset_and_every_file_with_its_size_and_hash(session, build, dataset, root):
    folder = root / publish_build(session, build, root)

    manifest = read(folder, "manifest.json")
    listed = {**manifest["files"], **{column["key"]: column["file"] for column in manifest["columns"]}}
    assert manifest["format"] == FORMAT_VERSION == 2
    assert manifest["dataset"] == {
        "slug": "dengue-denv1",
        "title": "DENV1 Việt Nam",
        "pathogen": "dengue",
        "serotype": "denv1",
        "gene": "genome",
    }
    assert manifest["counts"] == {"nodes": 5, "tips": 3}
    assert manifest["build"]["id"] == build.id
    assert manifest["skippedColorings"] == ["weird"]
    assert [column["key"] for column in manifest["columns"]] == [
        "clade",
        "country",
        "region",
        "major_lineage",
        "coverage",
        "unit",
        "vn_region",
        "role",
        "lab",
    ]
    by_key = {column["key"]: column for column in manifest["columns"]}
    assert by_key["unit"]["title"] == {"vi": "Tỉnh, thành", "en": "Province"}
    assert (by_key["country"]["source"], by_key["country"]["hasConfidence"]) == ("workflow", True)
    assert (by_key["coverage"]["type"], by_key["role"]["source"]) == ("continuous", "webapp")
    assert {entry["path"] for entry in listed.values()} == {path.name for path in folder.iterdir()} - {
        "manifest.json",
        ".complete",
    }
    for entry in listed.values():
        content = (folder / entry["path"]).read_bytes()
        assert (entry["bytes"], entry["sha256"]) == (len(content), hashlib.sha256(content).hexdigest())


def test_the_published_auspice_file_is_the_workflow_output_byte_for_byte(session, build, dataset, root):
    stored = root / f"dengue-denv1/b{build.id:06d}" / "auspice.json"

    folder = root / publish_build(session, build, root)

    assert (folder / "auspice.json").read_bytes() == stored.read_bytes()
    assert (
        read(folder, "manifest.json")["files"]["auspice"]["sha256"] == hashlib.sha256(stored.read_bytes()).hexdigest()
    )


def test_an_older_build_without_frequencies_tool_versions_or_workflow_commit_still_publishes(
    session, dataset, samples, root, tmp_path
):
    build = make_build(session, dataset, samples, root, tmp_path)

    folder = root / publish_build(session, build, root)

    assert not (folder / "frequencies.json").exists()
    assert "frequencies" not in read(folder, "manifest.json")["files"]
    assert read(folder, "meta.json")["toolVersions"] == {}
    # Không biết, không đoán: build cũ được dựng bằng đường riêng của webapp, không bằng workflow nào.
    assert read(folder, "meta.json")["workflow"] == {"commit": None, "repository": None}
    assert read(folder, "mutations.json") == {"genes": [], "nodes": [], "rootSequence": {}}


def test_the_folder_is_named_after_its_content_and_publishing_again_changes_nothing(session, build, root):
    first = publish_build(session, build, root)
    second = publish_build(session, build, root)

    session.expire_all()
    folder = root / first
    assert first == second == build.path
    assert folder.name == f"p-{build.content_hash[:12]}"
    assert read(folder, "manifest.json")["contentHash"] == build.content_hash
    assert [path.name for path in folder.parent.iterdir() if path.name.startswith("p-")] == [folder.name]
    assert not [path for path in folder.parent.iterdir() if path.name.startswith(".tmp")]


def test_fixing_a_place_and_publishing_again_changes_only_the_place_columns(session, build, samples, root):
    before = root / publish_build(session, build, root)
    samples[1].admin_unit_code = "vn63:ho-chi-minh"
    samples[1].region_code = "vnr:southeast"
    session.flush()

    after = root / publish_build(session, build, root)

    session.expire_all()
    assert after != before and build.path == after.relative_to(root).as_posix()
    changed = {path.name for path in before.iterdir() if path.read_bytes() != (after / path.name).read_bytes()}
    assert changed == {"col.unit.json", "col.vn_region.json", "manifest.json"}
    assert read(after, "col.unit.json")["values"] == ["vn63:ho-chi-minh", "vn63:khanh-hoa"]


def test_the_newest_published_build_becomes_current_and_the_previous_one_stays_available(
    session, dataset, samples, root, tmp_path
):
    old = make_build(session, dataset, samples, root, tmp_path)
    new = make_build(session, dataset, samples[:2], root, tmp_path)

    old_path = publish_build(session, old, root)
    new_path = publish_build(session, new, root)

    session.expire_all()
    current = session.scalars(select(Build).filter_by(dataset_id=dataset.id, is_current=True)).all()
    assert [b.id for b in current] == [new.id]
    assert (old.path, old.is_current) == (old_path, False)
    assert (root / old_path / "manifest.json").is_file() and (root / new_path / "manifest.json").is_file()
    assert old.published_at is not None and new.published_at is not None


def test_publishing_an_older_build_again_does_not_take_over_from_a_newer_one(session, dataset, samples, root, tmp_path):
    old = make_build(session, dataset, samples, root, tmp_path)
    new = make_build(session, dataset, samples[:2], root, tmp_path)
    publish_build(session, old, root)
    publish_build(session, new, root)

    publish_build(session, old, root)

    session.expire_all()
    assert (old.is_current, new.is_current) == (False, True)


def test_a_tip_that_is_not_a_sample_of_the_build_is_an_error(session, dataset, samples, root, tmp_path):
    build = make_build(session, dataset, samples, root, tmp_path)
    session.query(BuildSample).filter_by(build_id=build.id, sample_id=samples[2].id).delete()
    session.flush()

    with pytest.raises(ValueError, match=samples[2].internal_id):
        publish_build(session, build, root)


def test_publishing_removes_what_an_interrupted_publication_left_behind(session, build, root):
    folder = root / f"dengue-denv1/b{build.id:06d}"
    stale, fresh = folder / ".tmp-interrupted", folder / ".tmp-in-progress"
    for temporary in (stale, fresh):
        temporary.mkdir()
        (temporary / "tree.json").write_text("{}")
    two_hours_ago = time.time() - 2 * 3600
    os.utime(stale, (two_hours_ago, two_hours_ago))

    path = publish_build(session, build, root)

    # Thư mục tạm còn mới có thể đang được một job khác ghi, nên được để yên.
    assert not stale.exists() and fresh.is_dir()
    assert (root / path / "manifest.json").is_file()


def test_the_republish_command_queues_one_publication_for_every_current_build(
    session, dataset, samples, root, tmp_path
):
    old = make_build(session, dataset, samples, root, tmp_path)
    current = make_build(session, dataset, samples, root, tmp_path)
    publish_build(session, old, root)
    publish_build(session, current, root)

    queued = cli.enqueue_republish(session)

    jobs = session.scalars(select(Job).where(Job.id.in_(queued))).all()
    assert [(job.kind, job.params) for job in jobs] == [("publish_build", {"build_id": current.id})]


def test_every_node_of_the_original_tree_can_be_rebuilt_from_the_publication(session, build, root):
    folder = root / publish_build(session, build, root)

    counts = check_publication(folder, root / f"dengue-denv1/b{build.id:06d}" / "tip-frequencies.json")

    assert counts == {
        "nodes": 5,
        "mutations": 9,
        "trait values": 5 + 5 + 5 + 3 + 3,
        "frequency values": 9,
        "entropy positions": 4,
    }


def test_a_tree_deeper_than_the_standard_json_parser_follows_is_published(session, dataset, root, tmp_path):
    # Cây gần như một chuỗi: `json.loads` của Python 3.11 (image worker) đã dừng ở khoảng 500 tầng.
    depth = 600
    samples = [add_sample(session) for _ in range(depth + 1)]
    # Viết bằng tay: `json.dumps` cũng đệ quy và cũng dừng ở độ sâu đó.
    text = json.dumps({"name": samples[0].internal_id, "node_attrs": {"div": 0.0}})
    for level, sample in enumerate(samples[1:], start=1):
        tip = json.dumps({"name": sample.internal_id, "node_attrs": {"div": float(level)}})
        text = f'{{"name": "NODE_{level:07d}", "node_attrs": {{"div": 0.0}}, "children": [{tip}, {text}]}}'
    build = make_build(session, dataset, samples, root, tmp_path)
    (root / f"dengue-denv1/b{build.id:06d}" / "auspice.json").write_text(
        f'{{"version": "v2", "meta": {{}}, "tree": {text}}}', encoding="utf-8"
    )

    folder = root / publish_build(session, build, root)

    assert read(folder, "manifest.json")["counts"] == {"nodes": 2 * depth + 1, "tips": depth + 1}
