import datetime as dt
import json
from pathlib import Path

import pytest

from app.build.publish import publish_build
from app.config import settings
from app.geo.seed import seed_geo
from app.jobs import queue
from app.models import Build, DatasetDef
from app.pathogens import get_pathogen
from tests.support import add_pathogen, add_sample, make_build


@pytest.fixture
def data_dir(tmp_path, monkeypatch) -> Path:
    monkeypatch.setattr(settings, "data_dir", str(tmp_path))
    return tmp_path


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
        max_samples=2000,
    )
    session.add(dataset)
    session.flush()
    return dataset


def published(session, dataset: DatasetDef, data_dir: Path, tip_count: int = 2) -> Build:
    day = {"date_min": dt.date(2019, 3, 15), "date_max": dt.date(2019, 3, 15)}
    samples = [add_sample(session, **day) for _ in range(tip_count)]
    build = make_build(session, dataset, samples, data_dir / "builds", data_dir)
    publish_build(session, build)
    return build


def test_list_shows_each_dataset_with_its_current_build_and_manifest_address(session, client, dataset, data_dir):
    session.add(
        DatasetDef(
            slug="dengue-denv1-e",
            title="DENV1 E",
            pathogen="dengue",
            serotype="denv1",
            gene="E",
            min_length=1000,
            max_samples=2000,
            min_context_share=0.4,
            home_country="Laos",
        )
    )
    build = published(session, dataset, data_dir)

    body = client.get("/api/datasets").json()

    first, second = body["items"]
    assert (body["total"], body["limit"], body["offset"]) == (2, 50, 0)
    assert first == {
        "slug": "dengue-denv1",
        "title": "DENV1 Việt Nam",
        "pathogen": "dengue",
        # Tên mầm bệnh theo registry, để trang danh sách nhóm dataset theo mầm bệnh.
        "pathogenName": {"vi": "Sốt xuất huyết Dengue", "en": "Dengue virus"},
        # Mô tả cho thẻ của trang danh sách (Phase 78, #14), cũng theo registry.
        "pathogenDescription": {
            "vi": get_pathogen("dengue").description_vi,
            "en": get_pathogen("dengue").description_en,
        },
        "lineage": "denv1",
        "serotype": "denv1",
        "gene": "genome",
        # Đường dẫn của cây, theo cấu hình (Phase 60): trung tính, không ghép từ serotype và gen.
        "path": "/dengue/denv1/genome",
        "oldPaths": [],
        "maxSamples": 2000,
        # Phần trần dành cho mẫu nước khác: viewer nói Việt Nam được chọn tối đa bao nhiêu mẫu (Phase 35).
        "minContextShare": 0.25,
        # Nước nhà của dataset (Phase 36b): viewer tính mẫu nước nhà theo nó, không theo một hằng số.
        "homeCountry": "Vietnam",
        # Cách trình bày ngày (Phase 62b): cây một serotype mở ở trục thời gian, không có lý do riêng làm ngày yếu.
        "defaultAxis": "time",
        "dateCaveat": None,
        "globalTreeUrl": "https://nextstrain.org/dengue",
        "buildIntervalHours": None,
        "currentBuild": {
            "id": build.id,
            "sampleCount": 2,
            "publishedAt": first["currentBuild"]["publishedAt"],
            "contentHash": build.content_hash,
            "manifestUrl": f"/builds/{build.path}/manifest.json",
        },
    }
    assert first["currentBuild"]["publishedAt"] is not None
    # Cây gen E không có lineage: mẫu nộp không bao giờ được gắn vào nó.
    assert (second["slug"], second["currentBuild"]) == ("dengue-denv1-e", None)
    assert (second["lineage"], second["serotype"], second["gene"]) == (None, "denv1", "E")
    assert (second["minContextShare"], second["homeCountry"]) == (0.4, "Laos")


def test_a_dataset_of_a_pathogen_the_registry_no_longer_has_is_named_by_its_id(session, client, data_dir):
    add_pathogen(session, "zika")
    session.add(
        DatasetDef(
            slug="zika-x", title="Zika", pathogen="zika", serotype="x", gene="genome", min_length=1, max_samples=1
        )
    )
    session.flush()

    (item,) = client.get("/api/datasets").json()["items"]

    assert item["pathogenName"] == {"vi": "zika", "en": "zika"}
    # Không có trong cấu hình: đường dẫn ghép như Phase 44, viết thường.
    assert (item["path"], item["oldPaths"]) == ("/zika/x/genome", [])


def test_a_tree_whose_address_moved_lists_its_old_addresses(session, client, data_dir):
    # L4: sởi từ /measles/global/n450 sang /measles/n450; dataset cùng slug nhưng không có trong cấu hình thì không.
    for slug, pathogen, serotype, gene in [
        ("measles-n450", "measles", "global", "N450"),
        ("sars-cov-2-vietnam", "sars-cov-2", "vietnam", "genome"),
        ("synth-35000", "sars-cov-2", "synthetic", "Genome"),
    ]:
        session.add(
            DatasetDef(
                slug=slug, title=slug, pathogen=pathogen, serotype=serotype, gene=gene, min_length=1, max_samples=1
            )
        )
    session.flush()

    items = {item["slug"]: item for item in client.get("/api/datasets").json()["items"]}
    detail = client.get("/api/datasets/measles-n450").json()

    assert (items["measles-n450"]["path"], items["measles-n450"]["oldPaths"]) == (
        "/measles/n450",
        ["/measles/global/n450"],
    )
    assert (detail["path"], detail["oldPaths"]) == ("/measles/n450", ["/measles/global/n450"])
    assert items["sars-cov-2-vietnam"]["path"] == "/sars-cov-2/vietnam"
    assert items["sars-cov-2-vietnam"]["oldPaths"] == ["/sars-cov-2/vietnam/genome"]
    assert (items["synth-35000"]["path"], items["synth-35000"]["oldPaths"]) == ("/sars-cov-2/synthetic/genome", [])


def test_each_tree_says_how_it_shows_dates(session, client, data_dir):
    # W3 (Phase 62b): theo cấu hình; dataset không có trong cấu hình mở ở trục thời gian, link toàn cầu theo mầm bệnh.
    for slug, pathogen, serotype, gene in [
        ("dengue-all", "dengue", "all", "genome"),
        ("measles-n450", "measles", "global", "N450"),
        ("sars-cov-2-vietnam", "sars-cov-2", "vietnam", "genome"),
        ("synth-35000", "sars-cov-2", "synthetic", "genome"),
        ("zika-x", "zika", "x", "genome"),
    ]:
        add_pathogen(session, pathogen)
        session.add(
            DatasetDef(
                slug=slug, title=slug, pathogen=pathogen, serotype=serotype, gene=gene, min_length=1, max_samples=1
            )
        )
    session.flush()

    items = {item["slug"]: item for item in client.get("/api/datasets").json()["items"]}
    shown = {slug: (item["defaultAxis"], item["dateCaveat"], item["globalTreeUrl"]) for slug, item in items.items()}
    detail = client.get("/api/datasets/dengue-all").json()

    assert shown == {
        "dengue-all": ("div", "shared_clock", "https://nextstrain.org/dengue"),
        "measles-n450": ("div", "short_segment", "https://nextstrain.org/measles"),
        "sars-cov-2-vietnam": ("time", None, "https://nextstrain.org/ncov/open/global/6m"),
        "synth-35000": ("time", None, "https://nextstrain.org/ncov/open/global/6m"),
        "zika-x": ("time", None, None),
    }
    assert (detail["defaultAxis"], detail["dateCaveat"]) == ("div", "shared_clock")


def test_the_manifest_address_serves_the_published_file_and_lets_it_be_cached_forever(
    session, client, dataset, data_dir
):
    published(session, dataset, data_dir)
    manifest_url = client.get("/api/datasets").json()["items"][0]["currentBuild"]["manifestUrl"]

    response = client.get(manifest_url)
    tree = client.get(manifest_url.replace("manifest.json", "tree.json"))

    assert response.status_code == 200
    assert response.headers["content-type"] == "application/json"
    assert response.headers["cache-control"] == "public, max-age=31536000, immutable"
    assert response.json()["dataset"]["slug"] == "dengue-denv1"
    assert tree.json()["tipCount"] == 2


def test_one_dataset_lists_its_builds_with_a_status_derived_from_the_job(session, client, dataset, data_dir):
    done = published(session, dataset, data_dir)
    running_job = queue.enqueue(session, "build_dataset")
    queue.claim(session, "w1")
    failed_job = queue.enqueue(session, "build_dataset")
    queue.fail(session, queue.claim(session, "w1"), "iqtree exited with code 2")
    session.add_all(
        [Build(dataset_id=dataset.id, job_id=running_job.id), Build(dataset_id=dataset.id, job_id=failed_job.id)]
    )
    session.flush()

    body = client.get("/api/datasets/dengue-denv1").json()

    assert body["currentBuild"]["id"] == done.id
    assert [(build["status"], build["isCurrent"]) for build in body["builds"]] == [
        ("failed", False),
        ("running", False),
        ("succeeded", True),
    ]
    assert body["builds"][2]["sampleCount"] == 2


def test_an_unknown_dataset_gives_a_structured_404(client):
    response = client.get("/api/datasets/khong-co")

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "DATASET_NOT_FOUND"


@pytest.mark.parametrize(
    "path",
    [
        "/builds/dengue-denv1/b000001/auspice.json",  # cây gốc của build, không phải bản publish
        "/builds/khong-co/p-abc/manifest.json",
        "/builds/..%2F..%2Fsecret.json",
        "/builds/dengue-denv1/b000001/p-0123456789ab/a%00b.json",
        "/builds/dengue-denv1/b000001/.tmp-abc/manifest.json",
        "/builds/p-0123456789ab/secret.json",
        "/builds/dengue-denv1/b000001/p-0123456789ab/sub/manifest.json",
        "/builds/dengue-denv1",
    ],
)
def test_only_files_inside_a_publication_folder_are_served(session, client, dataset, data_dir, path):
    build = published(session, dataset, data_dir)
    (data_dir / "secret.json").write_text(json.dumps({"password": "x"}))
    for folder in ("builds/p-0123456789ab", f"builds/dengue-denv1/b{build.id:06d}/.tmp-abc"):
        (data_dir / folder).mkdir(parents=True)
        (data_dir / folder / "secret.json").write_text("{}")
        (data_dir / folder / "manifest.json").write_text("{}")
    assert (data_dir / "builds" / f"dengue-denv1/b{build.id:06d}/auspice.json").is_file()

    response = client.get(path.replace("b000001", f"b{build.id:06d}"))

    assert response.status_code == 404
    assert response.json()["error"]["code"] in ("FILE_NOT_FOUND", "NOT_FOUND")
