"""Phụ thuộc giữa các gói của `app/` (Phase 65, Đ5, specs/SPEC-don-dep.md).

Không gói nào phụ thuộc vòng vào gói khác, và hạ tầng job (`app.jobs`) không biết tới gói nghiệp vụ nào. Đếm cả import
trong thân hàm: import muộn vẫn là phụ thuộc.
"""

import ast
from collections import defaultdict
from pathlib import Path

APP = Path(__file__).resolve().parents[1] / "app"
# Tầng thấp mà mọi gói được dùng.
FOUNDATION = {"config", "db", "models", "errors", "apimodel", "pathogens", "audit", "ownership"}


def _package(module: str) -> str | None:
    parts = module.split(".")
    return parts[1] if parts[0] == "app" and len(parts) > 1 else None


def _edges() -> dict[str, dict[str, list[str]]]:
    edges: dict[str, dict[str, list[str]]] = defaultdict(lambda: defaultdict(list))
    for path in APP.rglob("*.py"):
        relative = path.relative_to(APP)
        source = relative.parts[0].removesuffix(".py")
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            names = []
            if isinstance(node, ast.ImportFrom) and node.module and node.level == 0:
                names = [node.module]
            elif isinstance(node, ast.Import):
                names = [alias.name for alias in node.names]
            for name in names:
                target = _package(name)
                if target and target != source:
                    edges[source][target].append(f"{relative.as_posix()}:{node.lineno}")
    return edges


def _cycles(edges: dict[str, dict[str, list[str]]]) -> list[list[str]]:
    """Mọi vòng (các thành phần liên thông mạnh có hơn một gói), theo Tarjan."""
    index: dict[str, int] = {}
    low: dict[str, int] = {}
    stack: list[str] = []
    found: list[list[str]] = []

    def visit(node: str) -> None:
        index[node] = low[node] = len(index)
        stack.append(node)
        for target in edges.get(node, {}):
            if target not in index:
                visit(target)
                low[node] = min(low[node], low[target])
            elif target in stack:
                low[node] = min(low[node], index[target])
        if low[node] == index[node]:
            component = []
            while True:
                member = stack.pop()
                component.append(member)
                if member == node:
                    break
            if len(component) > 1:
                found.append(sorted(component))

    for node in sorted(edges):
        if node not in index:
            visit(node)
    return found


def test_no_package_of_the_app_depends_on_itself_through_another():
    edges = _edges()
    cycles = _cycles(edges)
    described = [
        " -> ".join(cycle)
        + ": "
        + "; ".join(f"{a}->{b} {edges[a][b][0]}" for a in cycle for b in cycle if b in edges.get(a, {}))
        for cycle in cycles
    ]
    assert described == []


def test_the_job_infrastructure_knows_no_business_package():
    allowed = FOUNDATION | {"jobs"}
    reached = {target: places[0] for target, places in _edges().get("jobs", {}).items() if target not in allowed}
    assert reached == {}


def test_the_foundation_imports_no_business_package():
    edges = _edges()
    reached = {
        f"{source}->{target}": places[0]
        for source in FOUNDATION
        for target, places in edges.get(source, {}).items()
        if target not in FOUNDATION
    }
    assert reached == {}
