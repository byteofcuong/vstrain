import pytest

from app.build.deep_json import load_json
from app.pathogens import get_pathogen
from app.pathogens.lineage import GeneReference
from app.submissions.placement import Placement, nextclade_tree, node_names, read_placement, tree_reference


def node(name: str, div: float, *children: dict) -> dict:
    made: dict = {"name": name, "node_attrs": {"div": div}}
    if children:
        made["children"] = list(children)
    return made


def tree(root: dict) -> dict:
    return {"version": "v2", "meta": {}, "tree": root}


# Cây gốc dùng chung: ((A, B) N1, C) ROOT
BASE = tree(node("ROOT", 0.0, node("N1", 0.01, node("A", 0.02), node("B", 0.03)), node("C", 0.05)))
BASE_NAMES = node_names(BASE)


def test_the_names_of_a_tree_are_those_of_all_its_nodes():
    assert BASE_NAMES == {"ROOT", "N1", "A", "B", "C"}


def test_a_sample_hung_straight_on_an_existing_node_is_anchored_there():
    placed = tree(
        node("ROOT", 0.0, node("N1", 0.01, node("A", 0.02), node("B", 0.03), node("S0000009", 0.04)), node("C", 0.05))
    )

    assert read_placement(placed, BASE_NAMES, "S0000009") == Placement(
        parent_node="N1", branch_node=None, attach_div=0.01, div=0.04
    )


def test_a_sample_that_splits_the_branch_of_a_tip_names_that_tip_and_the_node_above():
    # Nextclade chẻ cành dẫn tới A bằng một node mới, rồi gắn mẫu vào node đó.
    split = node("nextclade__copy_of_A_for_placement_of_S0000009_#0", 0.015, node("A", 0.02), node("S0000009", 0.025))
    placed = tree(node("ROOT", 0.0, node("N1", 0.01, split, node("B", 0.03)), node("C", 0.05)))

    assert read_placement(placed, BASE_NAMES, "S0000009") == Placement(
        parent_node="N1", branch_node="A", attach_div=0.015, div=0.025
    )


def test_a_sample_that_splits_the_branch_of_an_inner_node_names_that_node():
    split = node("new", 0.004, node("N1", 0.01, node("A", 0.02), node("B", 0.03)), node("S0000009", 0.02))
    placed = tree(node("ROOT", 0.0, split, node("C", 0.05)))

    assert read_placement(placed, BASE_NAMES, "S0000009") == Placement(
        parent_node="ROOT", branch_node="N1", attach_div=0.004, div=0.02
    )


def test_the_order_of_the_children_does_not_matter():
    split = node("new", 0.015, node("S0000009", 0.025), node("A", 0.02))
    placed = tree(node("ROOT", 0.0, node("C", 0.05), node("N1", 0.01, node("B", 0.03), split)))

    assert read_placement(placed, BASE_NAMES, "S0000009") == Placement(
        parent_node="N1", branch_node="A", attach_div=0.015, div=0.025
    )


def test_new_nodes_stacked_on_each_other_still_lead_up_to_an_existing_node():
    inner = node("new-2", 0.018, node("A", 0.02), node("S0000009", 0.03))
    outer = node("new-1", 0.012, inner, node("S0000008", 0.02))
    placed = tree(node("ROOT", 0.0, node("N1", 0.01, outer, node("B", 0.03)), node("C", 0.05)))

    assert read_placement(placed, BASE_NAMES, "S0000009") == Placement(
        parent_node="N1", branch_node="A", attach_div=0.018, div=0.03
    )
    # Mẫu kia treo trên một node mới mà các con còn lại cũng đều mới: không có cành nào của cây gốc để chỉ.
    assert read_placement(placed, BASE_NAMES, "S0000008") == Placement(
        parent_node="N1", branch_node=None, attach_div=0.012, div=0.02
    )


def test_a_sample_that_is_not_in_the_tree_is_an_error():
    with pytest.raises(LookupError, match="S0000009"):
        read_placement(BASE, BASE_NAMES, "S0000009")


def test_a_sample_with_no_existing_node_above_it_is_an_error():
    placed = tree(node("new-root", 0.0, BASE["tree"], node("S0000009", 0.02)))

    with pytest.raises(ValueError, match="no node of the build above"):
        read_placement(placed, BASE_NAMES, "S0000009")


def test_a_sample_without_a_divergence_is_an_error():
    placed = tree(node("ROOT", 0.0, node("C", 0.05), {"name": "S0000009", "node_attrs": {}}))

    with pytest.raises(ValueError, match="divergence"):
        read_placement(placed, BASE_NAMES, "S0000009")


def test_a_sample_that_came_back_as_an_inner_node_is_an_error():
    placed = tree(node("ROOT", 0.0, node("S0000009", 0.02, node("C", 0.05))))

    with pytest.raises(ValueError, match="not a tip"):
        read_placement(placed, BASE_NAMES, "S0000009")


def test_a_very_deep_tree_is_read_without_recursion():
    # Cây dạng chiếc lược sâu 20.000 tầng: đệ quy sẽ vượt giới hạn của Python.
    deep = node("T20000", 2.0)
    for level in range(19_999, 0, -1):
        deep = node(f"N{level}", level / 10_000, node(f"T{level}", level / 10_000), deep)
    base = tree(deep)
    names = node_names(base)
    assert len(names) == 39_999

    # Gắn mẫu vào node sâu nhất.
    cursor = base["tree"]
    while cursor["children"][1].get("children"):
        cursor = cursor["children"][1]
    cursor["children"].append(node("S0000009", 2.5))

    assert read_placement(base, names, "S0000009").parent_node == "N19999"


# --- Reference cho Nextclade khi gắn tạm ---

DENV1 = get_pathogen("dengue").lineages["denv1"]


def short_reference(folder, length: int = 20) -> GeneReference:
    """Reference giả dài `length` nt, để chuỗi gốc của cây thử dài bằng nó."""
    path = folder / "ref.fasta"
    path.write_text(">ref\n" + "A" * length + "\n", encoding="ascii")
    return GeneReference("genome", path, path, path, ())


def test_a_tree_with_an_inferred_root_is_placed_against_that_root(tmp_path):
    # Workflow của Nextstrain suy ra gốc cây (không cố định gốc bằng reference), và đột biến trên nhánh tính so với
    # gốc đó. Nextclade phải nhận đúng chuỗi gốc ấy, không thì nó báo đột biến mâu thuẫn và không gắn được.
    root = "ACGTN" * 4
    with_root = tree(node("ROOT", 0.0)) | {"root_sequence": {"nuc": root, "E": "MRCIG"}}
    folder = tmp_path / "work"
    folder.mkdir()

    reference = tree_reference(with_root, short_reference(tmp_path), folder)

    assert reference == folder / "root.fasta"
    assert reference.read_text(encoding="ascii") == f">root\n{root}\n"


def test_a_tree_without_a_root_sequence_is_placed_against_the_reference_of_its_gene(tmp_path):
    for gene in ("genome", "E"):
        assert tree_reference(BASE, DENV1.reference(gene), tmp_path) == DENV1.reference(gene).reference_fasta
    assert list(tmp_path.iterdir()) == []


def test_a_root_sequence_that_is_not_nucleotides_is_refused(tmp_path):
    with pytest.raises(ValueError, match="root sequence"):
        tree_reference(
            tree(node("ROOT", 0.0)) | {"root_sequence": {"nuc": "ACGT\n>x; touch pwned"}},
            DENV1.reference("genome"),
            tmp_path,
        )


@pytest.mark.parametrize("gene", ["genome", "E"])
def test_a_root_sequence_of_another_length_than_the_reference_of_the_gene_is_refused(tmp_path, gene):
    # Phase 54: cây gen E có chuỗi gốc 1.485 nt (DENV1); gắn nó theo reference genome, hay ngược lại, là sai toạ độ.
    reference = DENV1.reference(gene)
    other = 10_735 if gene == "E" else 1_485
    assert reference.reference_length != other
    with pytest.raises(ValueError, match=f"{other} nt long, but the {gene} reference is {reference.reference_length}"):
        tree_reference(tree(node("ROOT", 0.0)) | {"root_sequence": {"nuc": "A" * other}}, reference, tmp_path)
    exact = tree_reference(
        tree(node("ROOT", 0.0)) | {"root_sequence": {"nuc": "A" * reference.reference_length}}, reference, tmp_path
    )
    assert exact == tmp_path / "root.fasta"


# --- R3: chuỗi gốc có `-` (Nextclade bỏ dấu `-` của reference) ---


def reference_of(folder, text: str) -> GeneReference:
    path = folder / "ref.fasta"
    path.write_text(f">ref\n{text}\n", encoding="ascii")
    return GeneReference("E", path, path, path, ())


def mutated(name: str, nuc: list[str], *children: dict, amino: dict | None = None, div: float = 0.01) -> dict:
    made = node(name, div, *children)
    made["branch_attrs"] = {"mutations": {"nuc": nuc, **(amino or {})}, "labels": {"aa": name}}
    return made


def test_a_gap_in_the_root_is_given_to_nextclade_as_the_base_of_the_reference(tmp_path):
    # G1: Nextclade bỏ `-` khi đọc --input-ref; reference ngắn đi thì annotation vượt biên hay toạ độ dồn lệch.
    gapped = tree(node("ROOT", 0.0)) | {"root_sequence": {"nuc": "A-GT-CN", "E": "X"}}
    folder = tmp_path / "work"
    folder.mkdir()

    path = tree_reference(gapped, reference_of(tmp_path, "ACGTACG"), folder)

    assert path.read_text(encoding="ascii") == ">root\nACGTACN\n"


def test_the_tree_given_to_nextclade_starts_the_first_mutation_below_a_root_gap_from_the_base_of_the_reference(
    tmp_path,
):
    # G2: gốc "A-GT", reference "ACGT": vị trí 2 là `-` ở gốc, C ở reference.
    root = mutated(
        "ROOT",
        [],
        mutated(
            "N1",
            ["-2A", "G3T"],
            mutated("A", ["A2G", "T3C"], div=0.02),  # sau -2A: giữ nguyên
            node("B", 0.03),
            # Xoá thật rồi lấp lại: `-` ở H không còn là `-` của gốc, giữ nguyên.
            mutated("E1", ["A2-"], mutated("H", ["-2G"], div=0.05), div=0.04),
            amino={"E": ["X1K"]},
        ),
        mutated("C", ["-2C"], mutated("D", ["C2T"], div=0.06), div=0.05),  # đích bằng base mới: bỏ
        mutated("F", ["A1G"], mutated("G", ["-2T"], div=0.08), div=0.07),  # đột biến đầu tiên ở vị trí 2 nằm sâu hơn
        mutated("K", ["T2A"], div=0.09),  # cây tự mâu thuẫn (gốc là `-`): giữ nguyên để Nextclade báo
        div=0.0,
    )
    original = tree(root) | {"root_sequence": {"nuc": "A-GT", "E": "X"}}
    tree_path = tmp_path / "auspice.json"
    tree_path.write_text("{}", encoding="utf-8")
    folder = tmp_path / "work"
    folder.mkdir()

    path = nextclade_tree(original, tree_path, reference_of(tmp_path, "ACGT"), folder)

    assert path == folder / "tree.json"
    written = load_json(path.read_bytes())
    assert written["root_sequence"] == {"nuc": "ACGT"}
    assert (written["version"], written["meta"]) == ("v2", {})

    def mutations(name: str) -> dict:
        stack = [written["tree"]]
        while stack:
            current = stack.pop()
            if current["name"] == name:
                return (current.get("branch_attrs") or {}).get("mutations")
            stack.extend(current.get("children", []))
        raise KeyError(name)

    assert mutations("N1") == {"nuc": ["C2A", "G3T"]}  # không còn đột biến amino acid
    assert mutations("A") == {"nuc": ["A2G", "T3C"]}
    assert mutations("C") == {"nuc": []}
    assert mutations("D") == {"nuc": ["C2T"]}
    assert mutations("F") == {"nuc": ["A1G"]}
    assert mutations("G") == {"nuc": ["C2T"]}
    assert mutations("B") is None
    assert mutations("E1") == {"nuc": ["A2-"]}
    assert mutations("H") == {"nuc": ["-2G"]}
    assert mutations("K") == {"nuc": ["T2A"]}
    # Cấu trúc, tên, độ phân kỳ và nhãn của cây giữ nguyên.
    assert node_names(written) == node_names(original)
    assert [child["name"] for child in written["tree"]["children"]] == ["N1", "C", "F", "K"]
    assert [child["name"] for child in written["tree"]["children"][0]["children"]] == ["A", "B", "E1"]
    assert written["tree"]["children"][1]["node_attrs"] == {"div": 0.05}
    assert written["tree"]["children"][0]["branch_attrs"]["labels"] == {"aa": "N1"}
    # Cây của build không bị sửa.
    assert original["root_sequence"]["nuc"] == "A-GT"
    assert original["tree"]["children"][0]["branch_attrs"]["mutations"]["nuc"] == ["-2A", "G3T"]


def test_a_tree_whose_root_has_no_gap_is_given_to_nextclade_as_it_is(tmp_path):
    # G3
    whole = tree(mutated("ROOT", [], mutated("N1", ["A1G"], amino={"E": ["M1K"]}), div=0.0))
    whole |= {"root_sequence": {"nuc": "ACGT", "E": "M"}}
    tree_path = tmp_path / "auspice.json"
    folder = tmp_path / "work"
    folder.mkdir()

    assert nextclade_tree(whole, tree_path, reference_of(tmp_path, "ACGT"), folder) == tree_path
    assert nextclade_tree(BASE, tree_path, reference_of(tmp_path, "ACGT"), folder) == tree_path
    assert list(folder.iterdir()) == []


def test_a_deep_tree_with_a_root_gap_is_rewritten_without_recursion(tmp_path):
    # Cây thật sâu khoảng 500 tầng; đệ quy của Python 3.11 dừng ở 1.000 khung.
    deepest = node("T", 0.0)
    for level in range(3_000):
        deepest = mutated(f"N{level}", [], deepest)
    deepest["branch_attrs"]["mutations"]["nuc"] = ["-1G"]
    gapped = tree(deepest) | {"root_sequence": {"nuc": "-C"}}
    folder = tmp_path / "work"
    folder.mkdir()

    path = nextclade_tree(gapped, tmp_path / "auspice.json", reference_of(tmp_path, "AC"), folder)

    assert load_json(path.read_bytes())["tree"]["branch_attrs"]["mutations"] == {"nuc": ["A1G"]}
