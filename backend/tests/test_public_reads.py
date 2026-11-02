"""Mọi đường đọc công khai đi qua một cửa (Phase 53, Đ3).

Luật R2 (mẫu bị ẩn hay chưa công bố không lộ ra ngoài) từng chỉ được giữ nhờ mỗi chỗ nhớ thêm điều kiện `PUBLIC`.
Test này đọc mã: trong mọi module có route công khai, một truy vấn `Sample` không qua `public_sample()` hay
`public_or()` là lỗi, trừ các hàm được liệt kê dưới đây kèm lý do. Danh sách module lấy từ chính danh sách route, nên
một router công khai mới tự bị quét.
"""

import ast
import importlib
import inspect
import re
from pathlib import Path

from fastapi.routing import APIRoute

# Hàm được truy vấn `Sample` trực tiếp trong module công khai, và vì sao điều đó không làm lộ mẫu.
ALLOWED = {
    ("app.submissions.api", "_set_visibility"): "admin ẩn hay hiện lại một mẫu: route đòi quyền admin",
    ("app.samples.queries", "public_sample"): "chính cửa công khai: điều kiện được gắn ngay tại đây",
    ("app.samples.queries", "public_or"): "chính cửa công khai: điều kiện được gắn ngay tại đây",
}

# Module mà module công khai import và có truy vấn `Sample`, nhưng không tự trả mẫu ra ngoài.
PRIVATE_HELPERS = {
    "app.build.publish": "dựng bản publish; tập tip lọc bằng is_public() và có test riêng (test_publish.py)",
    "app.submissions.service": "việc của người nộp và admin; đường công khai duy nhất là chuỗi giống hệt (public_or)",
}

# Hàm phụ cũng công khai dù không định nghĩa route: route gọi chúng.
HELPER_MODULES = ("app.samples.queries",)

_RAW_SQL = re.compile(r"\bsample\b", re.IGNORECASE)


def _requires_login(route: APIRoute) -> bool:
    pending = [route.dependant]
    while pending:
        dependant = pending.pop()
        if getattr(dependant.call, "__name__", "") in {"current_user", "require_admin"}:
            return True
        pending.extend(dependant.dependencies)
    return False


def _routes(routes) -> list[APIRoute]:
    """Mọi route, kể cả của router được gắn vào (FastAPI giữ chúng trong `original_router` của một lớp bọc)."""
    found, pending = [], list(routes)
    while pending:
        route = pending.pop()
        if isinstance(route, APIRoute):
            found.append(route)
        elif hasattr(route, "original_router"):
            pending.extend(route.original_router.routes)
    return found


def public_modules() -> set[str]:
    from app.main import app

    modules = {route.endpoint.__module__ for route in _routes(app.routes) if not _requires_login(route)}
    return modules | set(HELPER_MODULES)


def _sample_names(tree: ast.Module) -> set[str]:
    """Tên trỏ tới bảng mẫu trong module: `Sample`, bí danh của nó (import ở bất kỳ đâu, kể cả trong hàm), và hằng của
    module dựng từ cột của nó."""
    names = {"Sample"}
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module == "app.models":
            names |= {alias.asname or alias.name for alias in node.names if alias.name == "Sample"}
    changed = True
    while changed:
        changed = False
        for node in tree.body:
            if isinstance(node, ast.Assign) and _mentions(node.value, names):
                for target in node.targets:
                    if isinstance(target, ast.Name) and target.id not in names:
                        names.add(target.id)
                        changed = True
    return names


def _select_names(tree: ast.Module) -> set[str]:
    """Tên gọi `select` của SQLAlchemy trong module, kể cả bí danh (`from sqlalchemy import select as q`)."""
    names = {"select", "Select"}
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and (node.module or "").startswith("sqlalchemy"):
            names |= {alias.asname for alias in node.names if alias.name in {"select", "Select"} and alias.asname}
    return names


def _mentions(node: ast.AST, names: set[str]) -> bool:
    for inner in ast.walk(node):
        if isinstance(inner, ast.Name) and inner.id in names:
            return True
        if isinstance(inner, ast.Attribute) and inner.attr == "Sample":  # `models.Sample`
            return True
    return False


def sample_reads(source: str) -> list[tuple[str, int]]:
    """(hàm, dòng) của mọi truy vấn chạm bảng mẫu mà không đi qua `public_sample`/`public_or`."""
    tree = ast.parse(source)
    names = _sample_names(tree)
    selects = _select_names(tree)
    parent: dict[ast.AST, ast.AST] = {}
    owner: dict[ast.AST, str] = {}
    for node in ast.walk(tree):
        for child in ast.iter_child_nodes(node):
            parent[child] = node
    for function in ast.walk(tree):
        if isinstance(function, ast.FunctionDef | ast.AsyncFunctionDef):
            for inner in ast.walk(function):
                owner.setdefault(inner, function.name)

    found = []
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue
        func = node.func
        # `select(...)`, bí danh của nó, hay `sa.select(...)`.
        if (isinstance(func, ast.Name) and func.id in selects) or (
            isinstance(func, ast.Attribute) and func.attr in {"select", "Select"}
        ):
            # Cả chuỗi gọi nối tiếp: `select(...).join(Sample, ...).where(...)`.
            top: ast.AST = node
            while (up := parent.get(top)) is not None and (
                (isinstance(up, ast.Attribute) and up.value is top) or (isinstance(up, ast.Call) and up.func is top)
            ):
                top = up
            if _mentions(top, names):
                found.append((owner.get(node, "<module>"), node.lineno))
        elif isinstance(func, ast.Attribute) and func.attr in {"get", "query"}:
            if any(_mentions(argument, names) for argument in node.args):
                found.append((owner.get(node, "<module>"), node.lineno))
        elif isinstance(func, ast.Name) and func.id == "text":
            if any(isinstance(a, ast.Constant) and _RAW_SQL.search(str(a.value)) for a in node.args):
                found.append((owner.get(node, "<module>"), node.lineno))
    return sorted(found, key=lambda item: item[1])


def _source(module: str) -> str:
    return Path(inspect.getfile(importlib.import_module(module))).read_text(encoding="utf-8")


def test_the_public_routes_include_the_ones_that_list_samples_trees_and_provisional_tips():
    assert {"app.samples.api", "app.build.api", "app.submissions.api", "app.samples.queries"} <= public_modules()


def test_no_public_module_reads_samples_except_through_the_public_query():
    unexplained = [
        f"{module}:{line} ({function})"
        for module in sorted(public_modules())
        for function, line in sample_reads(_source(module))
        if (module, function) not in ALLOWED
    ]
    assert unexplained == []


def _imported_modules(module: str) -> set[str]:
    """Module `app.*` mà `module` import, kể cả `from app.x import y` khi `y` là một module con."""
    found = set()
    for node in ast.walk(ast.parse(_source(module))):
        if isinstance(node, ast.Import):
            found |= {alias.name for alias in node.names if alias.name.startswith("app.")}
        elif isinstance(node, ast.ImportFrom) and node.module and node.module.startswith("app."):
            found.add(node.module)
            found |= {f"{node.module}.{alias.name}" for alias in node.names}
    readable = set()
    for name in found:
        try:
            importlib.import_module(name)
        except ImportError:
            continue  # `from app.models import Sample`: `app.models.Sample` không phải module
        readable.add(name)
    return readable


def test_every_module_a_public_module_imports_that_reads_samples_is_classified():
    public = public_modules()
    unclassified = sorted(
        f"{module} -> {imported}"
        for module in public
        for imported in _imported_modules(module)
        if imported not in public and imported not in PRIVATE_HELPERS and sample_reads(_source(imported))
    )
    assert unclassified == []


def test_the_allow_lists_name_only_functions_and_modules_that_exist():
    for module, function in ALLOWED:
        assert function in {name for name, _ in sample_reads(_source(module))}, (module, function)
    for module in PRIVATE_HELPERS:
        assert sample_reads(_source(module)), module


# --- Bộ dò phải bắt được các cách viết khác nhau của cùng một truy vấn thô ---


def test_the_detector_sees_raw_queries_written_in_every_usual_way():
    source = """
from app.models import Sample as S
from app import models
SUMMARY = (S.internal_id, S.display_name)

def plain(session):
    return session.execute(select(S))

def through_columns(session):
    return session.execute(select(*SUMMARY))

def through_join(session):
    return session.execute(select(Other.id).join(S, S.id == Other.sample_id))

def by_module(session):
    return session.scalars(select(models.Sample.id))

def by_key(session, key):
    return session.get(S, key)

def old_style(session):
    return session.query(S).all()

def raw(session):
    return session.execute(text("SELECT * FROM sample"))

def through_the_package(session):
    return session.execute(sa.select(S.id))

def renamed_select(session):
    return session.execute(pick(S))

def imported_inside(session):
    from app.models import Sample as Inner
    return session.execute(select(Inner.id))

def fine(session):
    return session.execute(public_sample(S.internal_id).join(Other, Other.sample_id == S.id))
"""
    source = "from sqlalchemy import select as pick\nimport sqlalchemy as sa\n" + source
    assert [function for function, _ in sample_reads(source)] == [
        "plain",
        "through_columns",
        "through_join",
        "by_module",
        "by_key",
        "old_style",
        "raw",
        "through_the_package",
        "renamed_select",
        "imported_inside",
    ]
