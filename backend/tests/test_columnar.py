import math
import random

import pytest

from app.build.columnar import (
    coloring_columns,
    encode_column,
    entropy_table,
    frequency_table,
    mutation_table,
    tree_arrays,
)
from tests.support import rich_tree, tip_frequencies


def node(name: str, div: float, date: float, children: list | None = None, clade: str | None = None) -> dict:
    attrs = {"div": div, "num_date": {"value": date, "confidence": [date - 0.5, date + 0.5]}}
    if clade:
        attrs["clade_membership"] = {"value": clade}
    result = {"name": name, "node_attrs": attrs}
    if children:
        result["children"] = children
    return result


def small_tree() -> dict:
    #  root ─┬─ A
    #        └─ N1 ─┬─ B
    #               └─ C
    inner = node("N1", 0.05, 2000.5, [node("B", 0.07, 2003.25, clade="II"), node("C", 0.09, 2004.0, clade="II")], "II")
    return {"tree": node("root", 0.0, 2000.0, [node("A", 0.1, 2001.123456, clade="I"), inner], "I")}


TIPS = ["S0000001", "S0000002", "S0000003"]


# --- Cây ---


def test_nodes_are_listed_parent_first_in_parallel_arrays():
    arrays = tree_arrays(small_tree())

    assert arrays["name"] == ["root", "A", "N1", "B", "C"]
    assert arrays["parent"] == [-1, 0, 0, 2, 2]
    assert arrays["div"] == [0.0, 0.1, 0.05, 0.07, 0.09]
    assert arrays["numDate"] == [2000.0, 2001.1235, 2000.5, 2003.25, 2004.0]
    assert (arrays["nodeCount"], arrays["tipCount"]) == (5, 3)
    assert "clade" not in arrays  # genotype là một cột như mọi coloring khác


def test_tips_are_listed_by_their_node_index_in_tree_order():
    arrays = tree_arrays(small_tree())

    assert arrays["tipNode"] == [1, 3, 4]
    assert [arrays["name"][index] for index in arrays["tipNode"]] == ["A", "B", "C"]


def test_date_confidence_of_every_node_is_kept():
    arrays = tree_arrays(small_tree())

    assert arrays["numDateLower"] == [1999.5, 2000.6235, 2000.0, 2002.75, 2003.5]
    assert arrays["numDateUpper"] == [2000.5, 2001.6235, 2001.0, 2003.75, 2004.5]


def test_each_node_knows_how_many_tips_lie_below_it():
    assert tree_arrays(small_tree())["descendants"] == [3, 1, 2, 1, 1]


def test_branch_labels_are_kept_as_pairs_of_node_and_label():
    arrays = tree_arrays(rich_tree(TIPS))

    assert arrays["branchLabels"] == {"clade": [[1, "DENV1/I"]], "aa": [[1, "E: K5R"], [4, "E: K5Q"]]}


def test_a_parent_always_comes_before_its_children_and_the_tree_can_be_rebuilt():
    arrays = tree_arrays(small_tree())

    children: dict[str, list[str]] = {}
    for index, parent in enumerate(arrays["parent"]):
        assert parent < index
        if parent >= 0:
            children.setdefault(arrays["name"][parent], []).append(arrays["name"][index])

    assert children == {"root": ["A", "N1"], "N1": ["B", "C"]}


def test_a_node_without_a_date_gets_null():
    arrays = tree_arrays(
        {"tree": {"name": "root", "node_attrs": {"div": 0}, "children": [{"name": "A", "node_attrs": {}}]}}
    )

    assert arrays["numDate"] == [None, None]
    assert arrays["numDateLower"] == [None, None]
    assert arrays["div"] == [0.0, None]


def deep_tree(depth: int) -> dict:
    """Cây "con sâu" `depth` tầng, mỗi tầng một đột biến ở cùng một vị trí và một nhãn."""
    tree = node("tip-0", 0.0, 2000.0)
    for level in range(1, depth):
        tree = node(f"node-{level}", 0.0, 2000.0, [node(f"tip-{level}", 0.0, 2000.0), tree])
        tree["branch_attrs"] = {"mutations": {"nuc": [f"A{level % 7 + 1}G"]}, "labels": {"aa": f"x{level}"}}
        tree["node_attrs"]["country"] = {"value": "Vietnam", "confidence": {"Vietnam": 1.0}, "entropy": 0.0}
    return {"meta": {"colorings": [{"key": "country", "type": "categorical", "title": "Country"}]}, "tree": tree}


def test_a_very_deep_tree_is_converted_without_recursion():
    auspice = deep_tree(50_000)

    arrays = tree_arrays(auspice)
    columns, _ = coloring_columns(auspice)
    mutations = mutation_table(auspice)
    entropy = entropy_table(auspice)

    assert (arrays["nodeCount"], arrays["tipCount"]) == (99_999, 50_000)
    assert arrays["name"][:3] == ["node-49999", "tip-49999", "node-49998"]
    assert arrays["descendants"][0] == 50_000
    assert len(arrays["branchLabels"]["aa"]) == 49_999
    assert columns[0]["scope"] == "node" and len(columns[0]["codes"]) == 99_999
    assert len(mutations["nodes"]) == 49_999
    assert len(entropy["genes"]["nuc"]) == 7


# --- Cột từ coloring ---


def column(columns: list[dict], key: str) -> dict:
    (found,) = [item for item in columns if item["key"] == key]
    return found


def test_every_coloring_becomes_a_column_except_the_date_and_the_genotype_at_a_position():
    columns, skipped = coloring_columns(rich_tree(TIPS))

    assert [item["key"] for item in columns] == ["clade", "country", "region", "major_lineage", "coverage"]
    assert skipped == ["weird"]  # kiểu lạ: bỏ, và ghi tên lại


def test_an_inferred_trait_covers_every_node_with_the_confidence_of_its_own_value():
    country = column(coloring_columns(rich_tree(TIPS))[0], "country")

    assert (country["scope"], country["type"], country["title"]) == ("node", "categorical", "Country")
    assert country["values"] == ["Thailand", "Vietnam"]
    assert country["codes"] == [1, 1, 1, 1, 0]
    # Xác suất của chính giá trị được gán, không phải giá trị cao nhất; tip không có thì null.
    assert country["confidence"] == [0.7, 0.9, None, None, None]
    assert country["entropy"] == [0.5, 0.5, None, None, None]


def test_colors_come_from_the_workflow_scale_and_only_well_formed_ones_are_kept():
    columns, _ = coloring_columns(rich_tree(TIPS))

    assert column(columns, "country")["colors"] == {"Vietnam": "#aabbcc", "Thailand": "#112233"}
    # `values` xếp theo chữ cái; thứ tự của workflow (chú giải, kiểu ordinal) chỉ còn ở thứ tự khoá của `colors`.
    assert list(column(columns, "country")["colors"]) == ["Vietnam", "Thailand"]
    assert "colors" not in column(columns, "major_lineage")


def test_a_trait_only_tips_carry_is_a_tip_column_without_confidence():
    lineage = column(coloring_columns(rich_tree(TIPS))[0], "major_lineage")

    assert lineage["scope"] == "tip"
    assert (lineage["values"], lineage["codes"]) == (["1I", "1II"], [0, 1, 0])
    assert "confidence" not in lineage and "entropy" not in lineage


def test_a_continuous_coloring_is_a_column_of_numbers():
    coverage = column(coloring_columns(rich_tree(TIPS))[0], "coverage")

    assert (coverage["scope"], coverage["type"], coverage["numbers"]) == ("tip", "continuous", [0.95, 0.8, None])


def test_the_genotype_keeps_the_key_of_format_one_and_covers_every_node():
    clade = column(coloring_columns(rich_tree(TIPS))[0], "clade")

    assert (clade["scope"], clade["title"]) == ("node", "Genotype (Nextstrain)")
    assert [clade["values"][code] for code in clade["codes"]] == [
        "unassigned",
        "DENV1/I",
        "DENV1/I",
        "DENV1/I",
        "unassigned",
    ]


def test_a_column_is_dictionary_encoded_with_minus_one_for_missing():
    assert encode_column(["Vietnam", "Thailand", None, "Vietnam", "", "Brazil"]) == {
        "values": ["Brazil", "Thailand", "Vietnam"],
        "codes": [2, 1, -1, 2, -1, 0],
    }


def test_an_empty_column_has_no_values():
    assert encode_column([None, None]) == {"values": [], "codes": [-1, -1]}


# --- Đột biến ---


def test_mutations_are_kept_per_node_and_gene_with_the_root_sequence():
    table = mutation_table(rich_tree(TIPS))

    assert table["genes"] == ["nuc", "E"]
    assert table["nodes"] == [
        [1, {"nuc": ["A10G", "C20T"], "E": ["K5R"]}],
        [2, {"nuc": ["G10A"]}],
        [3, {"nuc": ["N30A", "C40T"]}],
        [4, {"nuc": ["C20G"], "E": ["K5Q", "X7L"]}],
    ]
    assert table["rootSequence"] == {"nuc": "A" * 10 + "C" * 50, "E": "MKVLKRXTAG"}


# --- Entropy ---


def test_entropy_follows_auspice_on_a_hand_checked_tree():
    split = round(-(2 / 3) * math.log(2 / 3) - (1 / 3) * math.log(1 / 3), 4)

    table = entropy_table(rich_tree(TIPS))

    # nt 10: A→G rồi hồi biến G→A ở một tip: hai tip A, một tip G. nt 30: N30A bị bỏ qua.
    assert table["genes"]["nuc"] == [[10, split, 2], [20, split, 2], [40, split, 1]]
    # aa 7: X7L bị bỏ qua.
    assert table["genes"]["E"] == [[5, split, 2]]


def auspice_entropy(auspice: dict) -> dict[str, dict[int, tuple[float, int]]]:
    """Cách Auspice tính (`calcEntropy`, `calcMutationCounts`): đi từng tip từ gốc. Đệ quy, chỉ dùng cho cây nhỏ."""
    result: dict[str, dict[int, tuple[float, int]]] = {}
    genes = {gene for item in walk(auspice["tree"]) for gene in item.get("branch_attrs", {}).get("mutations", {})}
    for gene in genes:
        invalid = {"X"} if gene != "nuc" else {"N", "-"}
        ancestral: dict[int, str] = {}
        counts: dict[int, dict[str, int]] = {}
        events: dict[int, int] = {}
        tips = 0

        def visit(item, state, gene=gene, invalid=invalid, ancestral=ancestral, counts=counts, events=events):
            nonlocal tips
            for mutation in item.get("branch_attrs", {}).get("mutations", {}).get(gene, []):
                before, position, after = mutation[0], int(mutation[1:-1]), mutation[-1]
                if before in invalid or after in invalid:
                    continue
                ancestral.setdefault(position, before)
                state = {**state, position: after}
                events[position] = events.get(position, 0) + 1
            if item.get("children"):
                for child in item["children"]:
                    visit(child, state)
            else:
                tips += 1
                for position, value in state.items():
                    counts.setdefault(position, {}).setdefault(value, 0)
                    counts[position][value] += 1

        visit(auspice["tree"], {})
        result[gene] = {}
        for position, observed in counts.items():
            full = dict(observed)
            missing = tips - sum(observed.values())
            if missing:
                full[ancestral[position]] = full.get(ancestral[position], 0) + missing
            value = -sum(count / tips * math.log(count / tips) for count in full.values())
            result[gene][position] = (round(value, 4), events[position])
    return result


def walk(tree: dict):
    pending = [tree]
    while pending:
        item = pending.pop()
        yield item
        pending.extend(item.get("children", []))


def random_tree(seed: int) -> dict:
    """Cây ngẫu nhiên vài chục tip, đột biến dày ở ít vị trí (lồng nhau, hồi biến, cả N, -, X)."""
    generator = random.Random(seed)
    counter = iter(range(10_000))

    def grow(depth: int) -> dict:
        item: dict = {"name": f"n{next(counter)}", "node_attrs": {}}
        mutations: dict[str, list[str]] = {}
        for gene, letters in (("nuc", "ACGTN-"), ("E", "KRQX")):
            for _ in range(generator.randint(0, 2)):
                before, after = generator.sample(letters, 2)
                mutations.setdefault(gene, []).append(f"{before}{generator.randint(1, 6)}{after}")
        if mutations:
            item["branch_attrs"] = {"mutations": mutations}
        if depth == 0 or (depth < 5 and generator.random() < 0.7):
            item["children"] = [grow(depth + 1) for _ in range(generator.randint(2, 3))]
        return item

    return {"tree": grow(0)}


@pytest.mark.parametrize("seed", range(30))
def test_entropy_and_events_match_a_direct_walk_from_the_root_to_every_tip(seed):
    auspice = random_tree(seed)
    expected = auspice_entropy(auspice)

    table = entropy_table(auspice)

    got = {
        gene: {position: (value, events) for position, value, events in rows} for gene, rows in table["genes"].items()
    }
    assert got == {gene: rows for gene, rows in expected.items() if rows}
    assert sum(len(rows) for rows in got.values()) > 0


# --- Tần suất ---


def test_tip_frequencies_follow_the_tip_order_of_the_tree():
    auspice = rich_tree(TIPS)
    frequencies = tip_frequencies(list(reversed(TIPS)))  # thứ tự khoá trong file không phải thứ tự tip

    table = frequency_table(auspice, frequencies)

    assert table["pivots"] == [2018.0, 2019.0, 2020.0]
    assert table["tips"] == [[0.1235, 0.1667, 0.0], [0.1235, 0.25, 0.0], [0.1235, 0.5, 0.0]]


def test_a_tip_without_frequencies_is_an_error():
    frequencies = tip_frequencies(TIPS[:2])

    with pytest.raises(ValueError, match=TIPS[2]):
        frequency_table(rich_tree(TIPS), frequencies)


def test_a_tip_whose_frequencies_do_not_match_the_pivots_is_an_error():
    frequencies = tip_frequencies(TIPS)
    frequencies[TIPS[1]]["frequencies"] = [0.5, 0.5]  # ba pivot, hai giá trị: viewer sẽ đọc lệch năm

    with pytest.raises(ValueError, match=TIPS[1]):
        frequency_table(rich_tree(TIPS), frequencies)


def test_the_confidence_is_that_of_the_assigned_value_even_when_another_is_more_likely():
    auspice = {
        "meta": {"colorings": [{"key": "country", "type": "categorical", "title": "Country"}]},
        "tree": {
            "name": "root",
            "node_attrs": {"country": {"value": "Laos", "confidence": {"Vietnam": 0.6, "Laos": 0.4}, "entropy": 0.67}},
            "children": [{"name": "A", "node_attrs": {"country": {"value": "Laos"}}}, {"name": "B", "node_attrs": {}}],
        },
    }

    (country,), _ = coloring_columns(auspice)

    assert country["confidence"] == [0.4, None, None]


def test_the_four_likeliest_valid_values_of_an_inferred_trait_are_kept_as_auspice_lists_them():
    # Như `hover.js`: bỏ giá trị không hợp lệ, xếp xác suất giảm dần, giữ tối đa bốn.
    confidence = {
        "Laos": 0.05,
        "?": 0.3,
        "Vietnam": 0.4,
        "China": 0.1,
        "Thailand": 0.1,
        "unknown": 0.02,
        "Cambodia": 0.03,
    }
    auspice = {
        "meta": {"colorings": [{"key": "country", "type": "categorical", "title": "Country"}]},
        "tree": {
            "name": "root",
            "node_attrs": {"country": {"value": "Vietnam", "confidence": confidence, "entropy": 1.5}},
            "children": [
                {"name": "A", "node_attrs": {"country": {"value": "Laos", "confidence": {"Laos": 1.0}}}},
                {"name": "B", "node_attrs": {"country": {"value": "Laos"}}},
            ],
        },
    }

    (country,), _ = coloring_columns(auspice)

    assert country["alternatives"] == [
        [["Vietnam", 0.4], ["China", 0.1], ["Thailand", 0.1], ["Laos", 0.05]],
        [["Laos", 1.0]],
        None,
    ]


def test_a_tip_column_has_no_alternatives():
    lineage = column(coloring_columns(rich_tree(TIPS))[0], "major_lineage")

    assert "alternatives" not in lineage


def test_the_genotype_column_comes_first_wherever_the_workflow_lists_it():
    # Workflow dengue liệt kê `clade_membership` sau cùng; viewer tô màu theo genotype mặc định.
    auspice = rich_tree(TIPS)
    colorings = auspice["meta"]["colorings"]
    colorings.append(colorings.pop(2))

    columns, _ = coloring_columns(auspice)

    assert [item["key"] for item in columns] == ["clade", "country", "region", "major_lineage", "coverage"]
