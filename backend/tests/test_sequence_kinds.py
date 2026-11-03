"""Loại chuỗi nộp và cây nó hợp (Phase 54, `specs/SPEC-gen-e.md`)."""

from dataclasses import dataclass

import pytest

from app.pathogens import get_pathogen
from app.submissions.kinds import (
    coverage_key,
    fits,
    gene_coverage,
    genome_min_length,
    kind_of,
    single_genes,
    submission_min_length,
    translation_coverage,
)

DENGUE = get_pathogen("dengue")


@dataclass
class Tree:
    serotype: str
    gene: str
    min_length: int


@pytest.mark.parametrize(
    ("translation", "coverage"),
    [
        (None, 0.0),  # Nextclade không dịch được gen: ingest điền 0
        ("", 0.0),
        ("MRCVGIGNRDFVEG", 1.0),
        ("MRX-", 0.5),  # X và - không phải axit amin chuẩn
        ("mr*", 0.667),  # chữ thường được tính; dấu dừng thì không; làm tròn 3 chữ số
        ("XXXX", 0.0),
        ("M" * 494 + "X", 0.998),  # như PV544489 ở ingest của Nextstrain
        ("BZJOU" + "M" * 5, 0.5),  # B, Z, J, O, U không nằm trong 20 axit amin chuẩn
    ],
)
def test_the_coverage_of_a_gene_is_counted_on_its_translation_as_the_ingest_does(translation, coverage):
    assert translation_coverage(translation) == coverage


@pytest.mark.parametrize(
    ("meta", "coverage"),
    [
        ({"E_coverage": "0.9"}, 0.9),
        ({"E_coverage": "1"}, 1.0),
        ({"E_coverage": "0"}, 0.0),
        ({"E_coverage": 0.95}, 0.95),
        ({"E_coverage": ""}, None),
        ({"E_coverage": "abc"}, None),
        ({"E_coverage": "-0.5"}, None),
        ({"E_coverage": True}, None),
        ({}, None),
        (None, None),
    ],
)
def test_a_stored_coverage_is_read_as_the_selection_reads_it(meta, coverage):
    assert gene_coverage(meta, "E") == coverage


def test_the_thresholds_are_those_of_the_dengue_trees():
    assert (submission_min_length(DENGUE), genome_min_length(DENGUE), DENGUE.min_gene_coverage) == (1000, 5000, 0.9)
    assert (single_genes(DENGUE), coverage_key("E")) == (("E",), "E_coverage")


@pytest.mark.parametrize(
    ("acgt", "coverage", "kind"),
    [
        (5000, None, "genome"),
        (10_700, "0.1", "genome"),  # genome khuyết gen E vẫn là genome
        (4999, "0.9", "E"),
        (1485, "1.0", "E"),
        (4999, "0.899", None),
        (4999, None, None),
        (1000, "0.5", None),
    ],
)
def test_a_sequence_is_a_genome_from_5000_letters_or_the_e_gene_from_90_percent_coverage(acgt, coverage, kind):
    meta = {} if coverage is None else {"E_coverage": coverage}
    assert kind_of(DENGUE, acgt, meta) == kind


@pytest.mark.parametrize(
    ("tree", "lineage", "acgt", "coverage", "expected"),
    [
        (Tree("denv1", "genome", 5000), "denv1", 5000, None, True),
        (Tree("denv1", "genome", 5000), "denv1", 4999, "1.0", False),
        (Tree("denv1", "E", 1000), "denv1", 1485, "0.9", True),
        (Tree("denv1", "E", 1000), "denv1", 10_700, "0.89", False),
        (Tree("denv1", "E", 1000), "denv1", 1485, None, False),
        (Tree("denv1", "E", 1000), "denv1", 999, "1.0", False),
        (Tree("denv2", "E", 1000), "denv1", 1485, "1.0", False),
        (Tree("all", "E", 1000), "denv1", 1485, "1.0", True),
        (Tree("all", "genome", 5000), "denv3", 10_700, None, True),
    ],
)
def test_a_sample_fits_a_tree_of_its_serotype_or_of_all_serotypes_when_its_kind_does(
    tree, lineage, acgt, coverage, expected
):
    meta = {} if coverage is None else {"E_coverage": coverage}
    assert fits(DENGUE, tree, lineage=lineage, acgt_count=acgt, meta=meta) is expected
