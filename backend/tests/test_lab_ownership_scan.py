"""Mọi điều kiện "của tôi" tính theo phòng (Phase 58, L11).

`submission.submitter_id` chỉ còn để biết ai đã nộp. Test này đọc mã của `app/` và chỉ cho phép dùng nó ở đúng các chỗ
dưới đây; một điều kiện quyền mới viết theo người (`Submission.submitter_id == user.id`) làm test hỏng. Mọi phép so
`Submission.lab_id` nằm ở `app/ownership.py` (trước Phase 65: `app/submissions/ownership.py`), nơi tài khoản không có
phòng được xử lý một lần.
"""

import ast
from pathlib import Path

APP = Path(__file__).resolve().parents[1] / "app"

# (file, hàm hay lớp bao quanh) -> vì sao được dùng `submitter_id`.
SUBMITTER_ID_ALLOWED = {
    ("submissions/service.py", "_store"): "ghi ai đã nộp",
    ("submissions/service.py", "hold_limits"): "trần nộp tính theo tài khoản",
    ("submissions/service.py", "describe"): "tên người nộp ở danh sách",
}
LAB_COMPARISONS_ALLOWED = {"ownership.py"}


def _uses(tree: ast.AST):
    """(tên hàm hay lớp gần nhất bao quanh, node) cho mọi node của `tree`."""

    def walk(node: ast.AST, owner: str):
        for child in ast.iter_child_nodes(node):
            name = child.name if isinstance(child, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef) else owner
            yield name, child
            yield from walk(child, name)

    yield from walk(tree, "<module>")


def _sources():
    for path in sorted(APP.rglob("*.py")):
        yield path.relative_to(APP).as_posix(), ast.parse(path.read_text(encoding="utf-8"))


def _is_submission_lab(node: ast.AST) -> bool:
    return (
        isinstance(node, ast.Attribute)
        and node.attr == "lab_id"
        and isinstance(node.value, ast.Name)
        and node.value.id == "Submission"
    )


def _is_lab_id(node: ast.AST) -> bool:
    return (
        isinstance(node, ast.Attribute)
        and node.attr == "id"
        and isinstance(node.value, ast.Name)
        and node.value.id == "Lab"
    )


def test_submitter_id_is_used_only_to_record_and_name_who_submitted():
    found = set()
    for relative, tree in _sources():
        for owner, node in _uses(tree):
            named = (isinstance(node, ast.Attribute) and node.attr == "submitter_id") or (
                isinstance(node, ast.keyword) and node.arg == "submitter_id"
            )
            if named:
                found.add((relative, owner))

    assert found - SUBMITTER_ID_ALLOWED.keys() == set()
    # Danh sách không rộng hơn mã: chỗ nào hết dùng thì bỏ khỏi danh sách.
    assert SUBMITTER_ID_ALLOWED.keys() - found == set()


def test_the_lab_of_a_submission_is_compared_only_in_one_place():
    found = set()
    for relative, tree in _sources():
        for _, node in _uses(tree):
            sides = [node.left, *node.comparators] if isinstance(node, ast.Compare) else []
            # Nối sang bảng `lab` để lấy tên phòng (`Lab.id == Submission.lab_id`) không phải một điều kiện quyền.
            if any(map(_is_submission_lab, sides)) and not any(map(_is_lab_id, sides)):
                found.add(relative)
            if (
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Attribute)
                and node.func.attr in {"in_", "is_", "is_not", "not_in", "isnot_distinct_from", "is_not_distinct_from"}
                and _is_submission_lab(node.func.value)
            ):
                found.add(relative)

    assert found == LAB_COMPARISONS_ALLOWED
