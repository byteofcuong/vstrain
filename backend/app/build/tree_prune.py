"""Cắt tip khỏi một cây Auspice trước khi publish (Phase 53).

Workflow chạy 9–90 phút trên tập mẫu đã chọn lúc bắt đầu. Mẫu bị admin ẩn trong lúc đó, hay chưa công bố, vẫn nằm trong
cây mà workflow trả về; nó phải ra khỏi mọi file của bản publish. Cây gốc của build giữ nguyên, để mẫu được hiện lại thì
publish lại là đủ.

Cắt tối thiểu: bỏ node lá, rồi bỏ node trong nào mất hết con (nếu ở lại, nó thành một "tip" không phải mẫu). Node trong
còn một con thì giữ nguyên, không gộp nhánh: `div`, ngày và đột biến của mọi node còn lại không đổi, không phải tính lại
gì. Auspice vẽ được node một con. Duyệt bằng ngăn xếp, vì cây có thể sâu hàng nghìn tầng.
"""

from typing import Any


def prune_tips(auspice: dict[str, Any], keep: set[str]) -> list[str]:
    """Bỏ khỏi `auspice` (sửa tại chỗ) mọi tip không có tên trong `keep`; trả về tên các tip đã bỏ.

    `ValueError` khi không còn tip nào, và khi đó cây không bị đụng tới.
    """
    root = auspice["tree"]
    # Lượt một: tìm tip phải bỏ và tip còn lại, không sửa gì.
    removed: list[str] = []
    kept = 0
    pending = [root]
    while pending:
        node = pending.pop()
        children = node.get("children")
        if children:
            pending.extend(reversed(children))
        elif node["name"] in keep:
            kept += 1
        else:
            removed.append(node["name"])
    if not removed:
        return []
    if not kept:
        raise ValueError("Removing the hidden samples would leave no tip in the tree")

    # Lượt hai: duyệt sau (con trước cha), giữ lại con nào còn tip bên dưới.
    has_tip: dict[int, bool] = {}
    stack: list[tuple[dict[str, Any], bool]] = [(root, False)]
    while stack:
        node, visited = stack.pop()
        children = node.get("children")
        if not children:
            has_tip[id(node)] = node["name"] in keep
        elif not visited:
            stack.append((node, True))
            stack.extend((child, False) for child in children)
        else:
            survivors = [child for child in children if has_tip[id(child)]]
            has_tip[id(node)] = bool(survivors)
            if len(survivors) != len(children):
                node["children"] = survivors
    return removed


def tip_names(auspice: dict[str, Any]) -> set[str]:
    """Tên các tip của một cây Auspice v2. Duyệt bằng ngăn xếp: cây thật có thể sâu hàng nghìn tầng."""
    names: set[str] = set()
    pending = [auspice["tree"]]
    while pending:
        node = pending.pop()
        children = node.get("children")
        if children:
            pending.extend(children)
        else:
            names.add(node["name"])
    return names


def trim_scales(auspice: dict[str, Any]) -> None:
    """Bỏ khỏi thang màu (`meta.colorings[].scale`) các giá trị không còn ở node nào của cây (sửa tại chỗ).

    Workflow dựng thang màu từ đúng các giá trị có trong dữ liệu; sau khi cắt tip, một giá trị mà chỉ mẫu bị giữ lại
    có (một nước, một dòng) không được còn trong bản publish (review P53, phát hiện 5). Chỉ gọi khi đã cắt tip: cây
    không cắt thì thang màu giữ nguyên như workflow viết.
    """
    present: dict[str, set[str]] = {}
    pending = [auspice["tree"]]
    while pending:
        node = pending.pop()
        pending.extend(node.get("children") or [])
        for key, attr in (node.get("node_attrs") or {}).items():
            if isinstance(attr, dict) and "value" in attr:
                present.setdefault(key, set()).add(str(attr["value"]))
    for coloring in (auspice.get("meta") or {}).get("colorings") or []:
        scale = coloring.get("scale")
        if isinstance(scale, list):
            seen = present.get(coloring.get("key"), set())
            coloring["scale"] = [
                entry for entry in scale if isinstance(entry, list) and entry and str(entry[0]) in seen
            ]
