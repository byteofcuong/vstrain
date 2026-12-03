"""Publish một build: ghép cây do công cụ dựng với thuộc tính của mẫu trong DB, ghi ra bộ file cho viewer.

Với Nextstrain, metadata được nướng vào file dataset lúc `augur export`; sửa một địa danh là phải chạy lại.
Ở đây cây (từ công cụ) và thuộc tính (từ DB) chỉ gặp nhau ở bước này, nên sửa địa danh hay tên mẫu rồi
publish lại mất chưa tới một giây và không dựng lại cây.

Mỗi lần publish là một thư mục đặt tên theo hash nội dung và không bao giờ bị sửa: URL của mọi file trong đó
có thể được cache vĩnh viễn, còn "bản hiện hành" chỉ là một con trỏ trong DB.
"""

import hashlib
import json
import shutil
import time
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.build.columnar import (
    coloring_columns,
    encode_column,
    entropy_table,
    frequency_table,
    mutation_table,
    tree_arrays,
)
from app.build.deep_json import dump_json, load_json
from app.build.tree_prune import prune_tips, tip_names, trim_scales
from app.config import settings
from app.jobs import queue
from app.models import AdminUnit, Build, BuildSample, DatasetDef, Lab, Sample, Submission
from app.pathogens.registry import PATHOGENS
from app.samples.importer import ACKNOWLEDGEMENTS
from app.samples.queries import is_public, lock_for_publish
from app.signals.service import lineage_column, record_publish, tip_lineages

FORMAT_VERSION = 2
# Thư mục tạm cũ hơn mức này chắc chắn không còn job nào đang ghi: một lần publish mất chưa tới một giây.
_STALE_TEMPORARY_SECONDS = 3600
# File rỗng đánh dấu một thư mục publish đã đủ file (Phase 66, B6); nginx không phát tên bắt đầu bằng dấu chấm.
COMPLETE = ".complete"


@dataclass(frozen=True)
class Attribute:
    key: str
    title_vi: str
    title_en: str


# Cột của webapp, theo tip, lấy từ database lúc publish: sửa địa danh rồi publish lại là đủ, không dựng lại cây.
WEBAPP_COLUMNS = (
    Attribute("unit", "Tỉnh, thành", "Province"),
    Attribute("vn_region", "Vùng (Việt Nam)", "Region (Viet Nam)"),
    Attribute("role", "Nhóm mẫu", "Sample group"),
)
# Phòng đã nộp mẫu (Phase 58, G6): tên hiện tại của phòng, chỉ ở cây của mầm bệnh nhận mẫu nộp; tip GenBank để trống.
LAB_COLUMN = Attribute("lab", "Phòng nộp mẫu", "Submitting lab")
# Lời ghi công của bản ghi GenBank; mẫu nộp không bao giờ có các trường này trong bản publish.
# File do `build_dataset` để lại cạnh cây trong thư mục build.
FREQUENCIES_SOURCE = "tip-frequencies.json"
# Chuỗi gốc, khi workflow ghi nó ra file riêng thay vì vào cây (ncov).
ROOT_SEQUENCE_SOURCE = "root-sequence.json"
VERSIONS_SOURCE = "versions.json"
WORKFLOW_SOURCE = "workflow.json"
# File chung của một bản publish, theo thứ tự trong manifest; cột nằm ở danh sách riêng.
_TOP_FILES = (
    "tree.json",
    "tips.json",
    "meta.json",
    "mutations.json",
    "entropy.json",
    "frequencies.json",
    "root-sequence.json",
    "auspice.json",
)


def builds_root() -> Path:
    return Path(settings.data_dir) / "builds"


def build_folder(dataset: DatasetDef, build: Build) -> str:
    """Thư mục của một build, tương đối so với thư mục gốc; slug đã được DB giới hạn ở chữ thường, số và gạch."""
    return f"{dataset.slug}/b{build.id:06d}"


def store_tree(dataset: DatasetDef, build: Build, auspice_path: Path, root: Path | None = None) -> Path:
    """Giữ lại cây do công cụ dựng (chỉ có mã nội bộ) ở chỗ bền vững, để publish lại được về sau."""
    folder = (root or builds_root()) / build_folder(dataset, build)
    folder.mkdir(parents=True, exist_ok=True)
    return Path(shutil.copyfile(auspice_path, folder / "auspice.json"))


def _dump(content: Any) -> bytes:
    return json.dumps(content, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def _entry(name: str, content: bytes) -> dict[str, Any]:
    return {"path": name, "bytes": len(content), "sha256": hashlib.sha256(content).hexdigest()}


def _tip_rows(session: Session, build: Build, tip_ids: list[str]) -> list[Any]:
    """Dữ liệu của từng tip, theo đúng thứ tự tip trong cây."""
    rows = session.execute(
        select(
            Sample.internal_id,
            Sample.source,
            Sample.display_name,
            Sample.accession,
            Sample.collection_date_raw,
            Sample.admin_unit_code,
            Sample.region_code,
            Sample.meta,
            BuildSample.role,
            Lab.name.label("lab_name"),
        )
        .join(BuildSample, BuildSample.sample_id == Sample.id)
        .outerjoin(Submission, Submission.sample_id == Sample.id)
        .outerjoin(Lab, Lab.id == Submission.lab_id)
        .where(BuildSample.build_id == build.id)
    ).all()
    by_id = {row.internal_id: row for row in rows}
    unknown = [tip for tip in tip_ids if tip not in by_id]
    if unknown:
        raise ValueError(f"Tree tips that are not samples of build {build.id}: {', '.join(unknown[:10])}")
    return [by_id[tip] for tip in tip_ids]


def _acknowledgement(tip: Any, field: str) -> str | None:
    return (tip.meta.get(field) or None) if tip.source == "genbank" else None


def webapp_columns(pathogen_id: str) -> tuple[Attribute, ...]:
    """Cột của webapp trong bản publish của một mầm bệnh: thêm cột phòng khi mầm bệnh nhận mẫu nộp (có `lineages`)."""
    known = PATHOGENS.get(pathogen_id)
    return (*WEBAPP_COLUMNS, LAB_COLUMN) if known is not None and known.lineages else WEBAPP_COLUMNS


def _optional_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else None


def _repository(pathogen: str) -> str | None:
    """Kho workflow của mầm bệnh; mầm bệnh registry không còn có (build cũ được publish lại) thì không biết."""
    known = PATHOGENS.get(pathogen)
    return known.workflow.repository if known else None


def _meta(
    auspice: dict[str, Any], build: Build, versions: dict[str, str], workflow: dict[str, Any], repository: str | None
) -> dict[str, Any]:
    meta = auspice.get("meta", {})
    return {
        "title": meta.get("title"),
        "updated": meta.get("updated"),
        "maintainers": meta.get("maintainers", []),
        "dataProvenance": meta.get("data_provenance", []),
        "description": meta.get("description"),
        "warning": meta.get("warning"),
        # Commit build ghi lúc dựng, không phải commit của registry lúc publish (có thể đã cập nhật); build cũ: None.
        # Kho thì theo mầm bệnh; build không có commit là build cũ, dựng bằng đường riêng của webapp.
        "workflow": {"commit": workflow.get("commit"), "repository": repository if workflow.get("commit") else None},
        "toolVersions": versions,
        # Lúc cây (và mọi thuộc tính suy luận) được tính; không dùng giờ publish, để publish lại cho cùng nội dung.
        "inferredAt": build.finished_at.isoformat() if build.finished_at else None,
        "genomeAnnotations": meta.get("genome_annotations", {}),
        "displayDefaults": meta.get("display_defaults", {}),
        "filters": meta.get("filters", []),
    }


def _withheld_tips(session: Session, build: Build) -> set[str]:
    """Mẫu của build không còn công khai lúc này: đọc lại mỗi lần publish, vì workflow chạy hàng chục phút sau lúc
    chọn mẫu. Tip không phải mẫu của build không nằm ở đây: nó vẫn là lỗi (`_tip_rows`), không bị cắt lặng lẽ."""
    return set(
        session.scalars(
            select(Sample.internal_id)
            .join(BuildSample, BuildSample.sample_id == Sample.id)
            .where(BuildSample.build_id == build.id, ~is_public())
        )
    )


def _files(
    session: Session, dataset: DatasetDef, build: Build, folder: Path
) -> tuple[dict[str, bytes], list[str], dict[str, Any]]:
    """Mọi file của bản publish, mã các mẫu đã bị cắt khỏi cây vì không còn công khai, và các mảng của `tree.json`."""
    auspice_bytes = (folder / "auspice.json").read_bytes()
    auspice = load_json(auspice_bytes)  # cây có thể sâu hơn giới hạn của `json.loads`
    # Mẫu bị ẩn hay chưa công bố ra khỏi cây trước mọi file khác (Phase 53); cây gốc của build giữ nguyên. Không cắt
    # gì thì `auspice.json` của bản publish vẫn đúng từng byte của workflow.
    withheld = prune_tips(auspice, tip_names(auspice) - _withheld_tips(session, build))
    if withheld:
        trim_scales(auspice)
        auspice_bytes = dump_json(auspice)
    root_sequence = _optional_json(folder / ROOT_SEQUENCE_SOURCE)
    if root_sequence is not None:
        auspice["root_sequence"] = root_sequence
    arrays = tree_arrays(auspice)
    tips = _tip_rows(session, build, [arrays["name"][index] for index in arrays["tipNode"]])
    unit_names = dict(session.execute(select(AdminUnit.code, AdminUnit.name_vi)).all())

    workflow_columns, skipped = coloring_columns(auspice)
    # Mỗi cột: (mô tả trong manifest, nội dung file).
    columns: list[tuple[dict[str, Any], dict[str, Any]]] = []
    for column in workflow_columns:
        content = {key: value for key, value in column.items() if key != "title"}
        title = {"vi": column["title"], "en": column["title"]}
        columns.append(({**content, "source": "workflow", "title": title}, content))
    webapp_values = {
        "unit": [tip.admin_unit_code for tip in tips],
        "vn_region": [tip.region_code for tip in tips],
        "role": [tip.role for tip in tips],
        "lab": [tip.lab_name for tip in tips],
    }
    for attribute in webapp_columns(dataset.pathogen):
        encoded = encode_column(webapp_values[attribute.key])
        content = {"key": attribute.key, "scope": "tip", "type": "categorical", "values": encoded["values"]}
        if attribute.key in ("unit", "vn_region"):
            # Giá trị là mã đơn vị; nhãn là tên để hiển thị.
            content["labels"] = [unit_names[code] for code in encoded["values"]]
        content["codes"] = encoded["codes"]
        title = {"vi": attribute.title_vi, "en": attribute.title_en}
        columns.append(({**content, "source": "webapp", "title": title}, content))

    files = {
        "tree.json": _dump(arrays),
        "tips.json": _dump(
            {
                "displayName": [tip.display_name for tip in tips],
                "accession": [tip.accession for tip in tips],
                "collectionDate": [tip.collection_date_raw for tip in tips],
                **{field: [_acknowledgement(tip, field) for tip in tips] for field in ACKNOWLEDGEMENTS},
            }
        ),
        "meta.json": _dump(
            _meta(
                auspice,
                build,
                _optional_json(folder / VERSIONS_SOURCE) or {},
                _optional_json(folder / WORKFLOW_SOURCE) or {},
                _repository(dataset.pathogen),
            )
        ),
        "mutations.json": _dump(mutation_table(auspice)),
        "entropy.json": _dump(entropy_table(auspice)),
        "auspice.json": auspice_bytes,
    }
    frequencies = _optional_json(folder / FREQUENCIES_SOURCE)
    if frequencies is not None:
        files["frequencies.json"] = _dump(frequency_table(auspice, frequencies))
    if root_sequence is not None:
        files["root-sequence.json"] = _dump(root_sequence)
    files.update({f"col.{content['key']}.json": _dump(content) for _, content in columns})

    manifest = {
        "format": FORMAT_VERSION,
        "dataset": {
            "slug": dataset.slug,
            "title": dataset.title,
            "pathogen": dataset.pathogen,
            "serotype": dataset.serotype,
            "gene": dataset.gene,
        },
        "build": {"id": build.id, "createdAt": build.created_at.isoformat()},
        "counts": {"nodes": arrays["nodeCount"], "tips": arrays["tipCount"]},
        "files": {name.removesuffix(".json"): _entry(name, files[name]) for name in _TOP_FILES if name in files},
        "columns": [
            {
                "key": described["key"],
                "scope": described["scope"],
                "type": described["type"],
                "source": described["source"],
                "title": described["title"],
                "valueCount": len(described["values"]) if "values" in described else None,
                "hasConfidence": "confidence" in described,
                "file": _entry(f"col.{described['key']}.json", files[f"col.{described['key']}.json"]),
            }
            for described, _ in columns
        ],
        "skippedColorings": skipped,
    }
    # Hash tính trên manifest chưa có hash; manifest liệt kê hash của mọi file khác, nên nó đại diện cho tất cả.
    manifest["contentHash"] = hashlib.sha256(_dump(manifest)).hexdigest()
    files["manifest.json"] = _dump(manifest)
    return files, withheld, arrays


def _purge_withheld(root: Path, dataset: DatasetDef, keep: set[str | None], withheld: list[str]) -> list[str]:
    """Xoá ngay mọi bản publish khác của dataset còn chứa một mẫu bị giữ lại; trả về các thư mục đã xoá.

    Bản bị thay thế thường được giữ ít nhất một ngày (`build/prune.py`) để trình duyệt đang tải nó không hỏng giữa
    chừng; với một mẫu bị ẩn hay rút thì quyền riêng tư đi trước (review P53, phát hiện 3). Chỉ xét thư mục thật dạng
    `b<id>/p-<hash>` của chính dataset; mẫu được nhận ra qua tên của nó trong `tree.json`.
    """
    needles = [f'"{name}"'.encode() for name in withheld]
    removed = []
    for publication in sorted((root / dataset.slug).glob("b*/p-*")):
        relative = publication.relative_to(root).as_posix()
        if relative in keep or publication.is_symlink() or not publication.is_dir():
            continue
        tree = publication / "tree.json"
        if tree.is_file() and any(needle in tree.read_bytes() for needle in needles):
            remove_publication(publication)
            removed.append(relative)
    return removed


def remove_publication(folder: Path, *, ignore_errors: bool = False) -> None:
    """Xoá một thư mục publish, file đánh dấu trước (Phase 66, B6): `rmtree` ngắt giữa chừng thì phần còn lại không
    còn được `_write_folder` coi là một bản đủ file."""
    (folder / COMPLETE).unlink(missing_ok=True)
    shutil.rmtree(folder, ignore_errors=ignore_errors)


def _remove_stale_temporaries(parent: Path) -> None:
    """Xoá thư mục tạm mà một lần publish bị ngắt giữa chừng (mất điện, container bị dừng) để lại."""
    limit = time.time() - _STALE_TEMPORARY_SECONDS
    for entry in parent.glob(".tmp-*"):
        if not entry.is_symlink() and entry.is_dir() and entry.stat().st_mtime < limit:
            shutil.rmtree(entry, ignore_errors=True)


def _write_folder(final: Path, files: dict[str, bytes]) -> None:
    """Ghi trọn bộ file vào một thư mục tạm rồi đổi tên: thư mục publish hoặc có đủ, hoặc không tồn tại.

    Thư mục đủ file mang file đánh dấu `COMPLETE`, ghi trong thư mục tạm (Phase 66, B6). Thư mục đích thiếu nó mà vẫn
    có đủ file đúng nội dung (ghi trước Phase 66) được đánh dấu tại chỗ, không dời đi: nó đang được phát. Thiếu file hay
    sai nội dung (bị xoá dở) thì được thay bằng bản mới.
    """
    _remove_stale_temporaries(final.parent)
    if (final / COMPLETE).is_file():
        return
    if final.is_dir() and all(
        (final / name).is_file() and (final / name).read_bytes() == content for name, content in files.items()
    ):
        (final / COMPLETE).write_bytes(b"")
        return
    temporary = final.parent / f".tmp-{uuid.uuid4().hex}"
    temporary.mkdir(parents=True)
    try:
        for name, content in files.items():
            (temporary / name).write_bytes(content)
        (temporary / COMPLETE).write_bytes(b"")
        # Kiểm lại ngay trước khi dời (review P66 pha 2): một publish song song có thể vừa ghi xong cùng nội dung.
        if (final / COMPLETE).is_file():
            return
        if final.exists():
            # Dời bản dở sang một tên tạm rồi xoá; một job khác dời trước thì thôi.
            stale = final.parent / f".tmp-{uuid.uuid4().hex}"
            try:
                final.rename(stale)
            except OSError:
                pass
            else:
                shutil.rmtree(stale, ignore_errors=True)
        try:
            temporary.rename(final)
        except OSError:
            # Một job khác vừa publish đúng nội dung này: thư mục đích đã có đủ, không còn gì phải làm.
            if not (final / COMPLETE).is_file():
                raise
    finally:
        # Thư mục tạm do chính hàm này tạo, tên ngẫu nhiên, nằm cạnh thư mục đích.
        shutil.rmtree(temporary, ignore_errors=True)


def publish_build(session: Session, build: Build, root: Path | None = None, *, queue_placement: bool = False) -> str:
    """Publish (hoặc publish lại) một build; trả về thư mục publish, tương đối so với thư mục gốc.

    Build trở thành bản hiện hành của dataset, trừ khi dataset đã có một build mới hơn đang hiện hành.
    `queue_placement`: build vừa dựng; nếu nó thành bản hiện hành thì việc gắn lại các mẫu nộp lên cây mới được xếp
    trong cùng commit với việc đổi bản hiện hành, nên không thể có cái này mà thiếu cái kia (Phase 53, B6).
    """
    root = root or builds_root()
    # Giữ tới commit: một mẫu bị ẩn trong lúc này chờ publish xong, rồi thấy build này là bản hiện hành và xếp publish
    # lại; ẩn xong trước thì publish này thấy nó (`_withheld_tips`).
    lock_for_publish(session)
    dataset = session.get(DatasetDef, build.dataset_id)
    folder = build_folder(dataset, build)
    files, withheld, arrays = _files(session, dataset, build, root / folder)
    manifest = json.loads(files["manifest.json"])
    content_hash = manifest["contentHash"]
    path = f"{folder}/p-{content_hash[:12]}"
    _write_folder(root / path, files)

    newer_is_current = session.scalar(
        select(func.count())
        .select_from(Build)
        .where(Build.dataset_id == dataset.id, Build.is_current, Build.id > build.id)
    )
    if not newer_is_current:
        # Bỏ cờ của bản cũ trước: DB chỉ cho phép một bản hiện hành mỗi dataset.
        session.execute(
            update(Build)
            .where(Build.dataset_id == dataset.id, Build.is_current, Build.id != build.id)
            .values(is_current=False)
        )
        build.is_current = True
        # Tín hiệu giám sát (Phase 75): cặp (tỉnh, dòng) mới của bản hiện hành, cùng transaction và cùng khoá.
        column = lineage_column(dataset.pathogen)
        if column is not None:
            record_publish(session, dataset, build, tip_lineages(arrays, files, column))
        if queue_placement:
            queue.enqueue(session, "place_pending", {"dataset": dataset.slug}, priority=queue.INTERACTIVE)
    build.path = path
    build.content_hash = content_hash
    # Số tip của bản đang phát, sau khi cắt mẫu không còn công khai (review P53, phát hiện 7).
    build.sample_count = manifest["counts"]["tips"]
    build.published_at = func.now()
    session.commit()
    if withheld:
        # Bản mà build hiện hành đang trỏ tới thì không xoá (Phase 66, review pha 1): publish lại một build cũ có thể
        # chạy trước publish lại của build hiện hành, và xoá nó là viewer hỏng tới khi job kia xong. Job kia tự thay nó.
        serving = session.scalar(select(Build.path).where(Build.dataset_id == dataset.id, Build.is_current))
        _purge_withheld(root, dataset, {path, serving}, withheld)
    return path
