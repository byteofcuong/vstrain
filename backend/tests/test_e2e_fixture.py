"""Fixture của stack test đầu-cuối (`specs/SPEC-e2e-co-lap.md`, Phase 51): lớp chặn và luật chọn mẫu."""

import pytest

from e2e.fixture import choose_dengue, require_e2e_database, round_robin, synthetic_tree


@pytest.mark.parametrize(
    "url",
    [
        "postgresql+psycopg://vietstrain:vietstrain@db:5432/vietstrain",
        "postgresql+psycopg://vietstrain:vietstrain@db:5432/vietstrain_test",
        "postgresql+psycopg://vstrain_e2e:e2e@db:5432/vstrain_e2e_old",
    ],
)
def test_the_fixture_refuses_any_database_but_the_end_to_end_one(url):
    with pytest.raises(SystemExit, match="Refusing"):
        require_e2e_database(url)


def test_the_fixture_loads_into_the_end_to_end_database():
    require_e2e_database("postgresql+psycopg://vstrain_e2e:e2e@db:5432/vstrain_e2e")


def test_the_round_robin_is_the_same_every_time_and_spreads_over_groups():
    groups = {("Thailand", "2019"): ["A1", "A2", "A3"], ("Brazil", "2015"): ["B1"], ("India", "2010"): ["C1", "C2"]}
    first = round_robin(groups, 4)
    assert first == round_robin(dict(reversed(list(groups.items()))), 4)
    assert {"B1"} <= set(first)
    assert len(set(first)) == 4


def _row(accession, **values):
    row = {
        "accession": accession,
        "serotype_genbank": "denv1",
        "date": "2019-05-01",
        "length": "10500",
        "country": "Thailand",
        "region": "Asia",
        "division": "",
        "location": "",
        "E_coverage": "1.0",
    }
    return row | values


def test_the_dengue_fixture_takes_dated_genomes_and_a_few_e_gene_sequences():
    rows = [
        _row("VN1", country="Vietnam", division="Nha Trang"),
        _row("VN2", country="Vietnam", division="South", date="2006-XX-XX"),
        _row("VN3", country="Vietnam", division="Red River Delta", location="Hanoi", date="2020-03-XX"),
        _row("VNLATE", country="Vietnam", division="South", date="2025-XX-XX"),
        _row("VNNODATE", country="Vietnam", division="South", date="XXXX-XX-XX"),
        _row("NODATE", date="2019-XX-XX"),
        _row("LATE", date="2025-03-01"),
        _row("CTX"),
        _row("E1", length="1485", serotype_genbank="denv2"),
        _row("EVAGUE", length="1485", serotype_genbank="denv3", date="2019-XX-XX"),
        _row("SHORT", length="900", serotype_genbank="denv2"),
    ]
    chosen = choose_dengue(rows)
    # Mẫu Việt Nam chỉ cần biết năm; bối cảnh và chuỗi gen E cần ngày đủ.
    assert sorted(chosen["denv1-home"]) == ["VN1", "VN2", "VN3"]
    assert chosen["denv1-context"] == ["CTX"]
    assert chosen["e-gene-only"] == ["E1"]


def test_the_synthetic_tree_has_the_tips_it_promises():
    def tips(node):
        return (
            [node["name"]] if "children" not in node else [name for child in node["children"] for name in tips(child)]
        )

    tree = synthetic_tree(40)
    assert len(tips(tree["tree"])) == 40
    assert tree["version"] == "v2"
