"""Chuyển cây Auspice v2 (JSON lồng nhau) sang dạng cột: các mảng song song theo thứ tự duyệt trước.

Auspice nhận một cây lồng nhau rồi tự làm phẳng trong trình duyệt, bằng đệ quy và `push(...spread)`; đó là
chỗ nó sập ở khoảng 125 nghìn node (phép đo F9). Ở đây việc làm phẳng được làm một lần ở server:
- node cha luôn đứng trước node con, nên trình duyệt duyệt cây bằng một vòng lặp;
- mỗi thuộc tính là một mảng số hoặc một cột mã hoá từ điển, đọc thẳng vào typed array;
- thuộc tính của tip nằm ở file riêng, tải khi cần và cập nhật được mà không dựng lại cây.

Không hàm nào ở đây đệ quy: cây thật có thể sâu hàng nghìn tầng.
"""

import math
import re
from collections.abc import Sequence
from typing import Any

_DIV_DECIMALS = 7
# Trần, không phải độ chính xác thật: `augur export v2` đã làm tròn `num_date` 3 chữ số (0,001 năm là gần 9 giờ),
# và TreeTime đặt tip vào giữa ngày lấy mẫu. Viewer đổi sang ngày lịch bằng cách lấy ngày chứa thời điểm đó.
_DATE_DECIMALS = 4
_CONFIDENCE_DECIMALS = 3
# Giá trị Auspice coi là không hợp lệ (`invalidStrings`, `auspice/src/util/globals.js`), không phân biệt hoa thường.
_INVALID_VALUES = frozenset({"unknown", "?", "nan", "na", "n/a", "", "unassigned"})
# Số giá trị Auspice liệt kê khi rê chuột vào một node có trait suy luận (`hover.js`).
_ALTERNATIVES = 4
_ENTROPY_DECIMALS = 4
_FREQUENCY_DECIMALS = 4
_COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")
# Coloring không thành cột: ngày đã là mảng của cây; kiểu gen theo vị trí viewer tự tính từ đột biến.
_NOT_COLUMNS = frozenset({"num_date", "gt"})
_CATEGORICAL = frozenset({"categorical", "ordinal", "boolean"})
_NUMERIC = frozenset({"continuous", "temporal"})
# `clade_membership` giữ tên cột của định dạng 1.
_RENAMED = {"clade_membership": "clade"}
# Trạng thái mà Auspice bỏ qua khi tính entropy (`valid` trong `auspice/src/util/entropy.js`).
_UNKNOWN_NUC = frozenset("N-")
_UNKNOWN_AA = frozenset("X")


def _rounded(value: Any, decimals: int) -> float | None:
    return None if value is None else round(float(value), decimals)


def preorder(auspice: dict[str, Any]) -> tuple[list[dict[str, Any]], list[int]]:
    """Mọi node theo thứ tự duyệt trước, cùng chỉ số node cha (-1 ở gốc). Con giữ đúng thứ tự trong cây gốc."""
    nodes: list[dict[str, Any]] = []
    parents: list[int] = []
    pending: list[tuple[dict[str, Any], int]] = [(auspice["tree"], -1)]
    while pending:
        node, parent_index = pending.pop()
        index = len(nodes)
        nodes.append(node)
        parents.append(parent_index)
        # Đẩy ngược để con đầu tiên được lấy ra trước.
        pending.extend((child, index) for child in reversed(node.get("children") or []))
    return nodes, parents


def _is_tip(node: dict[str, Any]) -> bool:
    return not node.get("children")


def _descendants(nodes: list[dict[str, Any]], parents: list[int]) -> list[int]:
    """Số tip dưới mỗi node (tip tính là 1): cộng dồn ngược thứ tự duyệt trước, con luôn đứng sau cha."""
    counts = [1 if _is_tip(node) else 0 for node in nodes]
    for index in range(len(nodes) - 1, 0, -1):
        counts[parents[index]] += counts[index]
    return counts


def tree_arrays(auspice: dict[str, Any]) -> dict[str, Any]:
    """Các mảng song song của cây; chỉ số của node là vị trí của nó trong thứ tự duyệt trước."""
    nodes, parents = preorder(auspice)
    name, div, num_date, date_lower, date_upper, tip_node = [], [], [], [], [], []
    labels: dict[str, list[list[Any]]] = {"clade": [], "aa": []}
    for index, node in enumerate(nodes):
        attrs = node.get("node_attrs", {})
        date = attrs.get("num_date", {})
        confidence = date.get("confidence") or (None, None)
        name.append(node["name"])
        div.append(_rounded(attrs.get("div"), _DIV_DECIMALS))
        num_date.append(_rounded(date.get("value"), _DATE_DECIMALS))
        date_lower.append(_rounded(confidence[0], _DATE_DECIMALS))
        date_upper.append(_rounded(confidence[1], _DATE_DECIMALS))
        for kind, label in node.get("branch_attrs", {}).get("labels", {}).items():
            if kind in labels and label:
                labels[kind].append([index, label])
        if _is_tip(node):
            tip_node.append(index)
    return {
        "nodeCount": len(nodes),
        "tipCount": len(tip_node),
        "name": name,
        "parent": parents,
        "div": div,
        "numDate": num_date,
        "numDateLower": date_lower,
        "numDateUpper": date_upper,
        "tipNode": tip_node,
        "descendants": _descendants(nodes, parents),
        "branchLabels": labels,
    }


def encode_column(values: Sequence[str | None]) -> dict[str, Any]:
    """Mã hoá từ điển: danh sách giá trị khác nhau (xếp theo chữ cái) và mã của từng phần tử, -1 là thiếu."""
    distinct = sorted({value for value in values if value})
    code_of = {value: code for code, value in enumerate(distinct)}
    return {"values": distinct, "codes": [code_of.get(value, -1) if value else -1 for value in values]}


def _text(value: Any) -> str | None:
    return None if value is None or value == "" else str(value)


def _number(value: Any) -> float | None:
    try:
        return None if value is None or value == "" else float(value)
    except (TypeError, ValueError):
        return None


def _alternatives(confidence: Any) -> list[list[Any]] | None:
    """Tối đa bốn giá trị hợp lệ có xác suất cao nhất của một node, như Auspice liệt kê khi rê chuột."""
    if not isinstance(confidence, dict):
        return None
    valid = [
        (str(value), probability)
        for value, probability in confidence.items()
        if str(value).lower() not in _INVALID_VALUES and isinstance(probability, int | float)
    ]
    valid.sort(key=lambda item: (-item[1], item[0]))
    return [[value, _rounded(probability, _CONFIDENCE_DECIMALS)] for value, probability in valid[:_ALTERNATIVES]]


def coloring_columns(auspice: dict[str, Any]) -> tuple[list[dict[str, Any]], list[str]]:
    """Một cột cho mỗi coloring của workflow, theo thứ tự của nó; và tên các coloring bị bỏ vì kiểu lạ.

    Cột theo node khi có ít nhất một node trong mang giá trị (trait suy luận, clade), không thì theo tip. Trait có
    từ điển `confidence` có thêm `confidence` (xác suất của chính giá trị được gán) và `entropy`, theo node.
    """
    nodes, _ = preorder(auspice)
    tips = [node for node in nodes if _is_tip(node)]
    columns: list[dict[str, Any]] = []
    skipped: list[str] = []
    for coloring in auspice.get("meta", {}).get("colorings", []):
        key, kind = coloring.get("key"), coloring.get("type")
        if key in _NOT_COLUMNS:
            continue
        if kind not in _CATEGORICAL | _NUMERIC:
            skipped.append(str(key))
            continue
        on_inner = any(key in node.get("node_attrs", {}) for node in nodes if not _is_tip(node))
        attrs = [node.get("node_attrs", {}).get(key) or {} for node in (nodes if on_inner else tips)]
        values = [attr.get("value") for attr in attrs]
        column: dict[str, Any] = {
            "key": _RENAMED.get(key, key),
            "scope": "node" if on_inner else "tip",
            "type": kind,
            "title": coloring.get("title") or key,
        }
        if kind in _NUMERIC:
            column["numbers"] = [_number(value) for value in values]
        else:
            column.update(encode_column([_text(value) for value in values]))
            colors = {
                str(value): color.lower()
                for value, color in coloring.get("scale") or []
                if isinstance(color, str) and _COLOR.match(color)
            }
            if colors:
                column["colors"] = colors
        if any(isinstance(attr.get("confidence"), dict) for attr in attrs):
            column["confidence"] = [
                _rounded(attr["confidence"].get(attr.get("value"), 0.0), _CONFIDENCE_DECIMALS)
                if isinstance(attr.get("confidence"), dict)
                else None
                for attr in attrs
            ]
            column["entropy"] = [_rounded(attr.get("entropy"), _ENTROPY_DECIMALS) for attr in attrs]
            column["alternatives"] = [_alternatives(attr.get("confidence")) for attr in attrs]
        columns.append(column)
    # Genotype đứng đầu, như định dạng 1 (viewer tô màu theo nó mặc định); các cột khác giữ thứ tự của workflow.
    columns.sort(key=lambda column: column["key"] != "clade")
    return columns, skipped


def _genes(auspice: dict[str, Any], nodes: list[dict[str, Any]]) -> list[str]:
    """Các gen có đột biến, theo thứ tự chú thích gen của workflow (`nuc` trước), gen không chú thích ở cuối."""
    present: list[str] = []
    for node in nodes:
        for gene in node.get("branch_attrs", {}).get("mutations", {}):
            if gene not in present:
                present.append(gene)
    order = ["nuc", *auspice.get("meta", {}).get("genome_annotations", {})]
    known = [gene for gene in dict.fromkeys(order) if gene in present]
    return known + [gene for gene in present if gene not in known]


def mutation_table(auspice: dict[str, Any]) -> dict[str, Any]:
    """Đột biến của từng node có đột biến (nguyên chuỗi của workflow), cùng chuỗi gốc theo gen."""
    nodes, _ = preorder(auspice)
    genes = _genes(auspice, nodes)
    rows = []
    for index, node in enumerate(nodes):
        mutations = node.get("branch_attrs", {}).get("mutations", {})
        found = {gene: list(mutations[gene]) for gene in genes if mutations.get(gene)}
        if found:
            rows.append([index, found])
    return {"genes": genes, "nodes": rows, "rootSequence": dict(auspice.get("root_sequence") or {})}


def _parse(mutation: str) -> tuple[str, int, str] | None:
    try:
        return mutation[0], int(mutation[1:-1]), mutation[-1]
    except (IndexError, ValueError):
        return None


def entropy_table(auspice: dict[str, Any]) -> dict[str, Any]:
    """Entropy Shannon và số sự kiện ở mọi vị trí có đột biến, như Auspice tính trên toàn bộ tip.

    Trạng thái của tip là trạng thái sau đột biến hợp lệ gần nhất trên đường từ gốc; tip không có đột biến nào ở vị
    trí đó mang trạng thái tổ tiên (trạng thái trước của đột biến hợp lệ đầu tiên theo thứ tự duyệt trước). Số tip
    mang trạng thái của một node = số tip dưới node trừ số tip dưới các node con cháu gần nhất cùng đột biến ở vị trí
    đó; con cháu được nhận ra nhờ khoảng chỉ số duyệt trước của cây con. Độ phức tạp theo số node cộng số đột biến.
    """
    nodes, parents = preorder(auspice)
    tips_below = _descendants(nodes, parents)
    subtree_end = list(range(len(nodes)))  # chỉ số node cuối cùng của cây con, theo thứ tự duyệt trước
    for index in range(len(nodes) - 1, 0, -1):
        subtree_end[parents[index]] = max(subtree_end[parents[index]], subtree_end[index])
    total = tips_below[0] if nodes else 0

    # gen -> vị trí -> danh sách (node, trạng thái trước, trạng thái sau), theo thứ tự duyệt trước.
    events: dict[str, dict[int, list[tuple[int, str, str]]]] = {}
    for index, node in enumerate(nodes):
        for gene, mutations in node.get("branch_attrs", {}).get("mutations", {}).items():
            unknown = _UNKNOWN_NUC if gene == "nuc" else _UNKNOWN_AA
            for mutation in mutations:
                parsed = _parse(mutation)
                if parsed is None or parsed[0] in unknown or parsed[2] in unknown:
                    continue
                before, position, after = parsed
                events.setdefault(gene, {}).setdefault(position, []).append((index, before, after))

    table: dict[str, list[list[Any]]] = {}
    for gene in _genes(auspice, nodes):
        rows = []
        for position, found in sorted(events.get(gene, {}).items()):
            # Một nhánh có thể mang hai đột biến ở cùng vị trí: trạng thái của nhánh là đột biến sau cùng.
            state_of: dict[int, str] = {}
            for index, _, after in found:
                state_of[index] = after
            carriers = sorted(state_of)
            own = {index: tips_below[index] for index in carriers}
            outside = total
            open_nodes: list[int] = []  # các node đột biến đang chứa node hiện tại, trong cùng ở cuối
            for index in carriers:
                while open_nodes and subtree_end[open_nodes[-1]] < index:
                    open_nodes.pop()
                if open_nodes:
                    own[open_nodes[-1]] -= tips_below[index]
                else:
                    outside -= tips_below[index]
                open_nodes.append(index)
            counts: dict[str, int] = {}
            for index in carriers:
                counts[state_of[index]] = counts.get(state_of[index], 0) + own[index]
            ancestral = found[0][1]
            counts[ancestral] = counts.get(ancestral, 0) + outside
            value = -sum(count / total * math.log(count / total) for count in counts.values() if count)
            rows.append([position, round(value, _ENTROPY_DECIMALS) + 0.0, len(found)])
        if rows:
            table[gene] = rows
    return {"genes": table}


def frequency_table(auspice: dict[str, Any], frequencies: dict[str, Any]) -> dict[str, Any]:
    """Tần suất của từng tip theo thứ tự tip của cây (file của workflow khoá theo tên tip)."""
    nodes, _ = preorder(auspice)
    tips = [node["name"] for node in nodes if _is_tip(node)]
    missing = [name for name in tips if name not in frequencies]
    if missing:
        raise ValueError(f"Tips without frequencies: {', '.join(missing[:10])}")
    pivots = frequencies["pivots"]
    uneven = [name for name in tips if len(frequencies[name]["frequencies"]) != len(pivots)]
    if uneven:
        raise ValueError(f"Tips whose frequencies do not match the {len(pivots)} pivots: {', '.join(uneven[:10])}")
    return {
        "pivots": [float(pivot) for pivot in pivots],
        "tips": [
            [round(float(value), _FREQUENCY_DECIMALS) for value in frequencies[name]["frequencies"]] for name in tips
        ],
    }
