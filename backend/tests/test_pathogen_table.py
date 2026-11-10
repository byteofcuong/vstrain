"""Bảng `pathogen` (Phase 65, Z7; review 2026-11-17, Đ5): `sample.pathogen` và `dataset_def.pathogen` là khoá ngoại tới
một bảng có tên của mầm bệnh, thay vì chuỗi tự do chỉ được registry kiểm lúc chạy."""

import argparse
import contextlib
from types import SimpleNamespace

import pytest
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError

from app import cli
from app.build.datasets import seed_pathogens
from app.models import DatasetDef, PathogenDef
from app.pathogens.registry import PATHOGENS
from tests.support import add_sample


def names(session) -> dict[str, tuple[str, str]]:
    rows = session.execute(select(PathogenDef.id, PathogenDef.name_vi, PathogenDef.name_en)).all()
    return {row.id: (row.name_vi, row.name_en) for row in rows}


def test_every_pathogen_of_the_registry_has_a_row_with_its_names(session):
    assert {key: (p.name_vi, p.name_en) for key, p in PATHOGENS.items()}.items() <= names(session).items()


def test_seeding_again_restores_the_names_and_keeps_a_pathogen_the_registry_no_longer_has(session):
    session.add(PathogenDef(id="zika", name_vi="Zika", name_en="Zika"))
    session.get(PathogenDef, "dengue").name_vi = "tên cũ"
    session.flush()

    assert seed_pathogens(session) == len(PATHOGENS)
    session.expire_all()

    rows = names(session)
    assert rows["dengue"] == (PATHOGENS["dengue"].name_vi, PATHOGENS["dengue"].name_en)
    # Mẫu và dataset cũ có thể còn trỏ tới nó: bỏ khỏi registry không xoá dòng.
    assert rows["zika"] == ("Zika", "Zika")


def test_a_sample_of_an_unknown_pathogen_is_refused(session):
    with pytest.raises(IntegrityError, match="fk_sample_pathogen_pathogen"), session.begin_nested():
        add_sample(session, pathogen="chikungunya")


def test_a_dataset_of_an_unknown_pathogen_is_refused(session):
    dataset = DatasetDef(
        slug="chik-all", title="x", pathogen="chikungunya", serotype="all", gene="genome", min_length=1, max_samples=1
    )
    with pytest.raises(IntegrityError, match="fk_dataset_def_pathogen_pathogen"), session.begin_nested():
        session.add(dataset)
        session.flush()


def test_a_pathogen_that_samples_still_use_cannot_be_deleted(session):
    add_sample(session, pathogen="dengue")
    with pytest.raises(IntegrityError, match="fk_sample_pathogen_pathogen"), session.begin_nested():
        session.execute(delete(PathogenDef).where(PathogenDef.id == "dengue"))


def test_init_db_writes_the_pathogens_before_the_datasets_that_point_to_them(session, monkeypatch):
    seen = []
    session.get(PathogenDef, "measles").name_en = "old"
    session.flush()
    monkeypatch.setattr(cli.schema, "upgrade", lambda: None)
    monkeypatch.setattr(cli, "run_seed_geo", lambda _args: None)
    monkeypatch.setattr(cli, "queue_gene_coverage", lambda _session: False)
    monkeypatch.setattr(cli, "SessionLocal", SimpleNamespace(begin=lambda: contextlib.nullcontext(session)))
    name = select(PathogenDef.name_en).where(PathogenDef.id == "measles")
    monkeypatch.setattr(cli, "seed_datasets", lambda s: seen.append(s.scalar(name)) or 0)

    cli.init_db(argparse.Namespace())

    assert seen == [PATHOGENS["measles"].name_en]
