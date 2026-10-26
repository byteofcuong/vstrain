"""Kiểm một bản publish định dạng 2 với cây gốc, độc lập với mã publish (không gọi hàm nào của `app.build`).

Dựng lại từng node từ các file v2 rồi so với `auspice.json` (cùng thư mục) và `tip-frequencies.json` của build:
cấu trúc, tên, `div`, ngày và CI, đột biến mọi gen, nhãn nhánh, giá trị và độ tin cậy của mọi cột của workflow,
tần suất của mọi tip, entropy và số sự kiện (tính lại bằng cách đi từ gốc tới từng tip). Trả về số mục đã so.
"""

import json
import math
from pathlib import Path
from typing import Any

# Sai số cho phép: nửa đơn vị làm tròn của định dạng 2, cộng sai số dấu phẩy động (0,00095 làm tròn thành 0,0009
# lệch 5,000000000000002e-05).
_EPSILON = 1e-12
TOLERANCE = {
    "div": 5e-8 + _EPSILON,
    "date": 5e-5 + _EPSILON,
    "confidence": 5e-4 + _EPSILON,
    "entropy": 5e-5 + _EPSILON,
    "frequency": 5e-5 + _EPSILON,
}


def _read(folder: Path, name: str) -> Any:
    return json.loads((folder / name).read_text(encoding="utf-8"))


def _walk(tree: dict) -> list[tuple[dict, int]]:
    """(node, chỉ số cha) theo thứ tự duyệt trước; tự viết, không dùng mã của publish."""
    order: list[tuple[dict, int]] = []
    stack: list[tuple[dict, int]] = [(tree, -1)]
    while stack:
        node, parent = stack.pop()
        order.append((node, parent))
        position = len(order) - 1
        for child in reversed(node.get("children") or []):
            stack.append((child, position))
    return order


def _close(a: float | None, b: float | None, tolerance: float) -> bool:
    if a is None or b is None:
        return a is None and b is None
    return abs(a - b) <= tolerance


def _states(order: list[tuple[dict, int]], gene: str) -> tuple[list[dict[int, str]], dict[int, str], dict[int, int]]:
    """Trạng thái ở các vị trí đã đột biến của từng tip, trạng thái tổ tiên, số sự kiện; như Auspice."""
    unknown = set("N-") if gene == "nuc" else {"X"}
    state_at: list[dict[int, str]] = []
    ancestral: dict[int, str] = {}
    events: dict[int, int] = {}
    tips: list[dict[int, str]] = []
    for node, parent in order:
        state = dict(state_at[parent]) if parent >= 0 else {}
        for mutation in node.get("branch_attrs", {}).get("mutations", {}).get(gene, []):
            before, position, after = mutation[0], int(mutation[1:-1]), mutation[-1]
            if before in unknown or after in unknown:
                continue
            ancestral.setdefault(position, before)
            state[position] = after
            events[position] = events.get(position, 0) + 1
        state_at.append(state)
        if not node.get("children"):
            tips.append(state)
    return tips, ancestral, events


# Giá trị Auspice coi là không hợp lệ (`invalidStrings` của `auspice/src/util/globals.js`).
INVALID_VALUES = frozenset({"unknown", "?", "nan", "na", "n/a", "", "unassigned"})


def check_publication(folder: Path, frequencies_source: Path | None = None) -> dict[str, int]:
    auspice = json.loads((folder / "auspice.json").read_text(encoding="utf-8"))
    manifest = _read(folder, "manifest.json")
    tree = _read(folder, "tree.json")
    order = _walk(auspice["tree"])
    nodes = [node for node, _ in order]
    tips = [node for node in nodes if not node.get("children")]
    counts: dict[str, int] = {}

    def count(kind: str, amount: int = 1) -> None:
        counts[kind] = counts.get(kind, 0) + amount

    # Cấu trúc, tên, div, ngày.
    assert tree["nodeCount"] == len(nodes) == manifest["counts"]["nodes"]
    assert [tree["name"][index] for index in tree["tipNode"]] == [tip["name"] for tip in tips]
    for index, (node, parent) in enumerate(order):
        attrs = node.get("node_attrs", {})
        date = attrs.get("num_date", {})
        lower, upper = date.get("confidence") or (None, None)
        assert tree["name"][index] == node["name"] and tree["parent"][index] == parent, index
        assert _close(tree["div"][index], attrs.get("div"), TOLERANCE["div"]), index
        assert _close(tree["numDate"][index], date.get("value"), TOLERANCE["date"]), index
        assert _close(tree["numDateLower"][index], lower, TOLERANCE["date"]), index
        assert _close(tree["numDateUpper"][index], upper, TOLERANCE["date"]), index
        count("nodes")
    below = [0] * len(nodes)
    for index in range(len(nodes) - 1, -1, -1):
        below[index] += 0 if nodes[index].get("children") else 1
        if order[index][1] >= 0:
            below[order[index][1]] += below[index]
    assert tree["descendants"] == below

    # Nhãn nhánh và đột biến.
    labels = {kind: dict((index, label) for index, label in pairs) for kind, pairs in tree["branchLabels"].items()}
    published = {index: genes for index, genes in _read(folder, "mutations.json")["nodes"]}
    for index, node in enumerate(nodes):
        branch = node.get("branch_attrs", {})
        for kind in ("clade", "aa"):
            assert labels[kind].get(index) == branch.get("labels", {}).get(kind), (index, kind)
        mutations = {gene: list(values) for gene, values in branch.get("mutations", {}).items() if values}
        assert published.get(index, {}) == mutations, index
        count("mutations", sum(len(values) for values in mutations.values()))
    # Chuỗi gốc nằm trong cây (dengue, sởi) hoặc ở file riêng mà build giữ cạnh cây (ncov).
    beside = folder.parent / "root-sequence.json"
    root_sequence = auspice.get("root_sequence") or (
        json.loads(beside.read_text(encoding="utf-8")) if beside.is_file() else {}
    )
    assert _read(folder, "mutations.json")["rootSequence"] == root_sequence

    # Cột của workflow.
    for column in manifest["columns"]:
        if column["source"] != "workflow":
            continue
        content = _read(folder, column["file"]["path"])
        # Cột `clade` của bản publish là coloring `clade_membership` (dengue, ncov), hay coloring `clade` (sởi).
        keys = {coloring["key"] for coloring in auspice["meta"].get("colorings", [])}
        key = "clade_membership" if column["key"] == "clade" and "clade_membership" in keys else column["key"]
        carriers = nodes if column["scope"] == "node" else tips
        for position, node in enumerate(carriers):
            attr = node.get("node_attrs", {}).get(key) or {}
            if "numbers" in content:
                expected = attr.get("value")
                assert _close(content["numbers"][position], None if expected in (None, "") else float(expected), 0)
            else:
                code = content["codes"][position]
                assert (content["values"][code] if code >= 0 else None) == (attr.get("value") or None), (key, position)
            if "confidence" in content:
                confidence = attr.get("confidence")
                expected = confidence.get(attr.get("value"), 0.0) if isinstance(confidence, dict) else None
                assert _close(content["confidence"][position], expected, TOLERANCE["confidence"]), (key, position)
                assert _close(content["entropy"][position], attr.get("entropy"), TOLERANCE["entropy"]), (key, position)
            if "alternatives" in content:
                confidence = attr.get("confidence")
                got = content["alternatives"][position]
                if not isinstance(confidence, dict):
                    assert got is None, (key, position)
                else:
                    # Như `hover.js`: bốn giá trị hợp lệ có xác suất cao nhất, giảm dần.
                    valid = [(str(v), p) for v, p in confidence.items() if str(v).lower() not in INVALID_VALUES]
                    expected = sorted(valid, key=lambda item: (-item[1], item[0]))[:4]
                    assert [value for value, _ in got] == [value for value, _ in expected], (key, position)
                    for (_, value), (_, wanted) in zip(got, expected, strict=True):
                        assert _close(value, wanted, TOLERANCE["confidence"]), (key, position)
            count("trait values")

    # Tần suất.
    if frequencies_source is not None:
        source = json.loads(frequencies_source.read_text(encoding="utf-8"))
        table = _read(folder, "frequencies.json")
        assert table["pivots"] == source["pivots"]
        for tip, row in zip(tips, table["tips"], strict=True):
            expected = source[tip["name"]]["frequencies"]
            worst = max((abs(a - b), a, b) for a, b in zip(row, expected, strict=True))
            assert worst[0] <= TOLERANCE["frequency"], (tip["name"], worst)
            count("frequency values", len(row))

    # Entropy: đi từ gốc tới từng tip.
    entropy = _read(folder, "entropy.json")["genes"]
    for gene in {gene for node in nodes for gene in node.get("branch_attrs", {}).get("mutations", {})}:
        tip_states, ancestral, events = _states(order, gene)
        expected = {}
        for position in events:
            tally: dict[str, int] = {}
            for state in tip_states:
                value = state.get(position, ancestral[position])
                tally[value] = tally.get(value, 0) + 1
            total = len(tip_states)
            expected[position] = (-sum(n / total * math.log(n / total) for n in tally.values()), events[position])
        got = {position: (value, number) for position, value, number in entropy.get(gene, [])}
        assert got.keys() == expected.keys(), gene
        for position, (value, number) in expected.items():
            assert number == got[position][1] and _close(got[position][0], value, TOLERANCE["entropy"]), (
                gene,
                position,
            )
            count("entropy positions")
    return counts
