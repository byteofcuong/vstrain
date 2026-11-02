"""Cắt tip khỏi cây Auspice trước khi publish (Phase 53, B1): mẫu bị ẩn hay chưa công bố không ở lại trong file nào."""

import copy

import pytest

from app.build.tree_prune import prune_tips


def node(name: str, *children: dict, **attrs) -> dict:
    result: dict = {"name": name, "node_attrs": {"div": attrs.get("div", 0.0)}}
    if "mutations" in attrs:
        result["branch_attrs"] = {"mutations": {"nuc": attrs["mutations"]}}
    if children:
        result["children"] = list(children)
    return result


# Cây thử:
#   root ─┬─ N1 ─┬─ a
#         │      └─ b
#         ├─ N2 ── N3 ── c        (N2, N3 chỉ còn đường tới c)
#         └─ d
def tree() -> dict:
    return {
        "version": "v2",
        "meta": {},
        "tree": node(
            "root",
            node("N1", node("a", div=0.2), node("b", div=0.3), div=0.1, mutations=["A1G"]),
            node("N2", node("N3", node("c", div=0.5, mutations=["C5T"]), div=0.4), div=0.3),
            node("d", div=0.1),
        ),
    }


def names(subtree: dict) -> list[str]:
    found, stack = [], [subtree]
    while stack:
        current = stack.pop()
        found.append(current["name"])
        stack.extend(reversed(current.get("children", [])))
    return found


def test_keeping_every_tip_changes_nothing():
    auspice = tree()

    assert prune_tips(auspice, {"a", "b", "c", "d"}) == []
    assert auspice == tree()


def test_a_removed_tip_leaves_its_parent_with_one_child_untouched():
    auspice = tree()

    assert prune_tips(auspice, {"a", "c", "d"}) == ["b"]
    # N1 giữ nguyên div và đột biến: không gộp nhánh, nên không có gì phải tính lại.
    n1 = auspice["tree"]["children"][0]
    assert n1 == node("N1", node("a", div=0.2), div=0.1, mutations=["A1G"])
    assert names(auspice["tree"]) == ["root", "N1", "a", "N2", "N3", "c", "d"]


def test_an_internal_node_left_without_children_goes_too_up_to_the_first_node_that_keeps_one():
    auspice = tree()

    assert prune_tips(auspice, {"a", "b", "d"}) == ["c"]
    # N3 rồi N2 mất hết con: nếu ở lại thì chúng thành tip không phải mẫu.
    assert names(auspice["tree"]) == ["root", "N1", "a", "b", "d"]


def test_only_the_named_tips_matter_internal_node_names_are_never_compared():
    auspice = tree()
    original = copy.deepcopy(auspice)

    # Tập giữ lại không chứa tên node trong nào, nhưng node trong chỉ bị bỏ khi mất hết con.
    prune_tips(auspice, {"a", "b", "c", "d"})

    assert auspice == original


def test_removing_every_tip_is_refused_and_the_tree_is_left_as_it_was():
    auspice = tree()

    with pytest.raises(ValueError, match="no tip"):
        prune_tips(auspice, set())
    assert auspice == tree()


def test_a_tree_thousands_of_levels_deep_is_pruned_without_recursion():
    depth = 5_000
    # Một chuỗi: mỗi tầng có một tip và một nhánh xuống tầng dưới; tip ở tầng sâu nhất bị cắt.
    deepest = node("tip-bottom")
    current = deepest
    for level in range(depth):
        current = node(f"N{level}", node(f"tip-{level}"), current)
    auspice = {"version": "v2", "meta": {}, "tree": current}
    keep = {f"tip-{level}" for level in range(depth)}

    assert prune_tips(auspice, keep) == ["tip-bottom"]

    bottom = auspice["tree"]
    while len(bottom.get("children", [])) == 2:
        bottom = bottom["children"][1]
    # N0 là tầng sâu nhất: còn đúng một con là tip của nó.
    assert bottom["name"] == "N0"
    assert [child["name"] for child in bottom["children"]] == ["tip-0"]
