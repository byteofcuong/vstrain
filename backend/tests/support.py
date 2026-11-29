"""Hàm dùng chung của các test: tạo và xoá database, thêm mẫu, dựng một build giả."""

import itertools
import json
from pathlib import Path
from typing import Any

from sqlalchemy import create_engine, func, make_url, text
from sqlalchemy.orm import Session

from app.build.publish import store_tree
from app.config import settings
from app.models import Build, BuildSample, DatasetDef, PathogenDef, Sample

TEST_DATABASE = "vstrain_test"


def database_url(name: str) -> str:
    return make_url(settings.database_url).set(database=name).render_as_string(hide_password=False)


def recreate_database(name: str) -> str:
    """Tạo lại một database trống và trả về URL của nó."""
    admin = create_engine(database_url("postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as connection:
        connection.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        connection.execute(text(f'CREATE DATABASE "{name}"'))
    admin.dispose()
    return database_url(name)


def drop_database(name: str) -> None:
    admin = create_engine(database_url("postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as connection:
        connection.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
    admin.dispose()


_sample_numbers = itertools.count(1)


def add_pathogen(session: Session, pathogen: str) -> None:
    """Thêm dòng `pathogen` cho một mầm bệnh không có trong registry (khoá ngoại, Phase 65); đã có thì để nguyên."""
    if session.get(PathogenDef, pathogen) is None:
        session.add(PathogenDef(id=pathogen, name_vi=pathogen, name_en=pathogen))
        session.flush()


def add_sample(session: Session, **fields: Any) -> Sample:
    """Thêm một mẫu với các trường bắt buộc đã điền sẵn; mỗi mẫu có accession riêng."""
    number = next(_sample_numbers)
    defaults = {
        "display_name": f"sample-{number}",
        "pathogen": "dengue",
        "source": "genbank",
        "accession": f"T{number:07d}",
        "country": "Vietnam",
        "geo_status": "missing",
        # Phase 53: hai cột này không còn mặc định trong database; mẫu thử mặc định là mẫu công khai.
        "status": "accepted",
        "published_at": func.now(),
    }
    sample = Sample(**(defaults | fields))
    session.add(sample)
    session.flush()
    session.refresh(sample)
    return sample


def star_tree(tips: list[str]) -> dict:
    """Cây hình sao: một gốc và mọi tip là con trực tiếp, đủ để thử việc publish."""
    children = [
        {
            "name": tip,
            "node_attrs": {
                "div": 0.01 * (i + 1),
                "num_date": {"value": 2019.5},
                "clade_membership": {"value": "DENV1/I"},
            },
        }
        for i, tip in enumerate(tips)
    ]
    root_attrs = {"div": 0, "num_date": {"value": 2010.0}, "clade_membership": {"value": "unassigned"}}
    return {
        "version": "v2",
        "meta": {},
        "tree": {"name": "NODE_0000000", "node_attrs": root_attrs, "children": children},
    }


def _trait(value: str, confidence: dict[str, float] | None = None, entropy: float | None = None) -> dict:
    trait: dict[str, Any] = {"value": value}
    if confidence is not None:
        trait["confidence"] = confidence
    if entropy is not None:
        trait["entropy"] = entropy
    return trait


def rich_tree(tips: list[str]) -> dict:
    """Cây ba tip mang đủ thứ mà workflow xuất: coloring kèm thang màu, trait suy luận có độ tin cậy, đột biến
    (cả hồi biến và đột biến có N, X mà Auspice bỏ qua), nhãn nhánh, chuỗi gốc, chú thích gen.

        root ─┬─ N1 ─┬─ tips[0]   (G10A: hồi biến của A10G trên N1)
              │      └─ tips[1]   (N30A bị bỏ qua; C40T)
              └─ tips[2]          (C20G; aa K5Q, X7L bị bỏ qua)
    """
    a, b, c = tips

    def attrs(div, date, country, conf, clade, **extra):
        return {
            "div": div,
            "num_date": {"value": date, "confidence": [date - 0.5, date + 0.25]},
            "country": _trait(country, conf, 0.5 if conf else None),
            "region": _trait("Asia", {"Asia": 1.0} if conf else None, 0.0 if conf else None),
            "clade_membership": {"value": clade},
            **{key: {"value": value} for key, value in extra.items()},
        }

    tip_extra = {"serotype_genbank": "denv1"}
    return {
        "version": "v2",
        "meta": {
            "title": "Dengue virus 1",
            "updated": "2026-10-20",
            "maintainers": [{"name": "the Nextstrain team", "url": "https://nextstrain.org/team"}],
            "data_provenance": [{"name": "GenBank", "url": "https://www.ncbi.nlm.nih.gov/genbank/"}],
            "description": "Lời cảm ơn các phòng thí nghiệm.",
            "warning": "Cây thử",
            "display_defaults": {"color_by": "clade_membership", "tip_label": "strain"},
            "filters": ["country", "region", "author"],
            "genome_annotations": {
                "nuc": {"start": 1, "end": 60, "strand": "+"},
                "E": {"start": 11, "end": 40, "strand": "+", "type": "CDS"},
            },
            "colorings": [
                {"key": "gt", "title": "Genotype", "type": "categorical"},
                {"key": "num_date", "title": "Date", "type": "continuous"},
                {"key": "clade_membership", "title": "Genotype (Nextstrain)", "type": "categorical"},
                {
                    "key": "country",
                    "title": "Country",
                    "type": "categorical",
                    "scale": [["Vietnam", "#AABBCC"], ["Thailand", "#112233"], ["Laos", "red"]],
                },
                {"key": "region", "title": "Region", "type": "categorical", "scale": [["Asia", "#447CCD"]]},
                {"key": "major_lineage", "title": "Major lineage", "type": "categorical"},
                {"key": "coverage", "title": "Coverage", "type": "continuous"},
                {"key": "weird", "title": "Weird", "type": "mystery"},
            ],
        },
        "tree": {
            "name": "NODE_0000000",
            "node_attrs": attrs(0.0, 2010.0, "Vietnam", {"Vietnam": 0.7, "Thailand": 0.3}, "unassigned"),
            "children": [
                {
                    "name": "NODE_0000001",
                    "node_attrs": attrs(0.01, 2015.0, "Vietnam", {"Vietnam": 0.9, "Thailand": 0.1}, "DENV1/I"),
                    "branch_attrs": {
                        "mutations": {"nuc": ["A10G", "C20T"], "E": ["K5R"]},
                        "labels": {"clade": "DENV1/I", "aa": "E: K5R"},
                    },
                    "children": [
                        {
                            "name": a,
                            "node_attrs": attrs(
                                0.02, 2019.2, "Vietnam", None, "DENV1/I", major_lineage="1I", coverage=0.95, **tip_extra
                            ),
                            "branch_attrs": {"mutations": {"nuc": ["G10A"]}},
                        },
                        {
                            "name": b,
                            "node_attrs": attrs(
                                0.025,
                                2019.6,
                                "Vietnam",
                                None,
                                "DENV1/I",
                                major_lineage="1II",
                                coverage=0.8,
                                **tip_extra,
                            ),
                            "branch_attrs": {"mutations": {"nuc": ["N30A", "C40T"]}},
                        },
                    ],
                },
                {
                    "name": c,
                    "node_attrs": attrs(0.03, 2018.0, "Thailand", None, "unassigned", major_lineage="1I", **tip_extra),
                    "branch_attrs": {"mutations": {"nuc": ["C20G"], "E": ["K5Q", "X7L"]}, "labels": {"aa": "E: K5Q"}},
                },
            ],
        },
        "root_sequence": {"nuc": "A" * 10 + "C" * 50, "E": "MKVLKRXTAG"},
    }


def tip_frequencies(tips: list[str]) -> dict:
    return {
        "generated_by": {"program": "augur"},
        "pivots": [2018.0, 2019.0, 2020.0],
        **{tip: {"frequencies": [0.123456, 0.5 / (index + 1), 0.0]} for index, tip in enumerate(tips)},
    }


TOOL_VERSIONS = {
    "augur": "augur 34.0.0",
    "nextclade": "nextclade 3.24.0",
    "iqtree": "IQ-TREE 2.4.0",
    "snakemake": "9.11.0",
}
# Commit của workflow lúc dựng: cố ý khác commit trong registry, để thấy bản publish đọc nó từ build.
BUILT_WITH_COMMIT = "0123456789abcdef0123456789abcdef01234567"


def make_build(
    session, dataset: DatasetDef, samples: list[Sample], root: Path, tmp_path: Path, *, rich: bool = False
) -> Build:
    """Một build đã dựng xong. `rich`: cây ba tip của `rich_tree`, kèm tần suất tip, phiên bản công cụ và commit
    workflow như `build_dataset` để lại; không thì cây hình sao, không có các file đó (như một build cũ)."""
    build = Build(dataset_id=dataset.id, sample_count=len(samples))
    session.add(build)
    session.flush()
    for sample in samples:
        role = "home" if sample.country == "Vietnam" else "context"
        session.add(BuildSample(build_id=build.id, sample_id=sample.id, role=role))
    session.flush()
    names = [sample.internal_id for sample in samples]
    source = tmp_path / f"auspice-{build.id}.json"
    source.write_text(json.dumps(rich_tree(names) if rich else star_tree(names)), encoding="utf-8")
    stored = store_tree(dataset, build, source, root)
    if rich:
        (stored.parent / "tip-frequencies.json").write_text(json.dumps(tip_frequencies(names)), encoding="utf-8")
        (stored.parent / "versions.json").write_text(json.dumps(TOOL_VERSIONS), encoding="utf-8")
        (stored.parent / "workflow.json").write_text(json.dumps({"commit": BUILT_WITH_COMMIT}), encoding="utf-8")
    return build


def with_root_gap(tree: dict, position: int, gene: str | None = None) -> dict:
    """Sửa `tree` (cây thật) thành cây mà `augur ancestral` suy ra gốc có `-` ở `position` (tính từ 1), như R3 gặp.

    Gốc mang `-`; mọi nhánh con của gốc có đột biến `-<position><base cũ>` (hay đổi đột biến sẵn có ở vị trí đó thành
    từ `-`), nên chuỗi của mọi node khác vẫn như cũ. `gene`: tên gen amino acid mà cả cây là gen đó (cây gen E), để
    codon ở gốc cũng thành `X` và nhánh con có đột biến từ `X`, như `augur translate` dịch gốc có `-`.
    """
    root = tree["root_sequence"]["nuc"]
    base = root[position - 1]
    assert base in "ACGT", base
    tree["root_sequence"]["nuc"] = root[: position - 1] + "-" + root[position:]
    codon = (position - 1) // 3
    amino = tree["root_sequence"][gene][codon] if gene else None
    if gene:
        protein = tree["root_sequence"][gene]
        tree["root_sequence"][gene] = protein[:codon] + "X" + protein[codon + 1 :]
    for child in tree["tree"]["children"]:
        mutations = child.setdefault("branch_attrs", {}).setdefault("mutations", {})
        for key, at, old, new in [("nuc", position, base, "-")] + ([(gene, codon + 1, amino, "X")] if gene else []):
            listed = mutations.get(key, [])
            same = [text for text in listed if int(text[1:-1]) == at]
            if same:
                listed = [new + text[1:] if text in same else text for text in listed]
            else:
                listed = [*listed, f"{new}{at}{old}"]
            mutations[key] = listed
    return tree
