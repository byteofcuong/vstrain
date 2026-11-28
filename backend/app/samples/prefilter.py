"""Lọc trước một nguồn quá lớn để nạp nguyên (tập mở SARS-CoV-2 của Nextstrain: hàng triệu bộ gen).

Giữ mẫu của nước nhà, một kho ứng viên bối cảnh lấy đều theo (nước, tháng) từ chính nguồn đó, và vài mẫu bắt buộc
(gốc của workflow). Workflow chọn bối cảnh trong kho theo mức giống về di truyền với mẫu nước nhà (Phase 63,
`specs/SPEC-covid-proximity.md`). Mọi bước đọc thẳng file nén, không giải nén ra đĩa (bản giải nén của tập chuỗi lên
tới hàng trăm GB): `csvtk` và `seqkit` của image đọc thẳng `.zst`. Mỗi bước là một lệnh, không qua shell; giá trị chỉ
là tham số của lệnh.
"""

import csv
import hashlib
from collections import defaultdict
from collections.abc import Callable, Iterable, Mapping
from pathlib import Path

from app.pathogens.registry import Prefilter, Source

# Chạy một công cụ như một bước của job: (tên bước, lệnh).
Runner = Callable[[str, list[str | Path]], object]

# Số tên giữ cho mỗi ô (nước, tháng) trong lúc đọc. Tập mở có hơn 9 triệu dòng: giữ hết tên thì riêng phần này đã vài
# GB. Vòng tròn chỉ lấy tới độ sâu khoảng `kho / số ô` (P63 đo 2.531 ô; kho 25.000 từ Phase 70: khoảng 10), nên 64
# là thừa.
BUCKET_CAP = 64
# Cột cố định của tập mở ncov mà kho cần, ngoài các cột có tên trong `source.columns`.
REGION, LENGTH = "region", "length"


def _rows(path: Path) -> tuple[list[str], list[dict[str, str]]]:
    with path.open(encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle, delimiter="\t")
        return list(reader.fieldnames or []), list(reader)


def _rank(value: str) -> str:
    return hashlib.sha1(value.encode()).hexdigest()  # noqa: S324 - chỉ để xếp thứ tự, không bảo mật


def _qualifies(row: Mapping[str, str], rule: Prefilter, date: str, country: str) -> bool:
    """Như điều kiện của workflow và của bước chọn mẫu: ngày đủ, chuỗi đủ dài, có nước và vùng, không phải nước nhà."""
    day = row.get(date) or ""
    if len(day) != 10 or not day[:4].isdigit() or "X" in day:
        return False
    try:
        if int(row.get(LENGTH) or 0) < rule.min_length:
            return False
    except ValueError:
        return False
    place = row.get(country) or ""
    return bool(place) and place != rule.home_country and bool(row.get(REGION))


def context_pool(
    rows: Iterable[Mapping[str, str]], rule: Prefilter, columns: Mapping[str, str] | None = None
) -> list[str]:
    """Tên mẫu của kho ứng viên bối cảnh: lấy vòng tròn qua các ô (nước, tháng), mỗi vòng một mẫu mỗi ô, tới
    `rule.context_pool` mẫu.

    Thứ tự của ô và của mẫu trong ô theo SHA-1 của khoá và của tên, không theo thứ tự dòng: cùng dữ liệu cho cùng kho,
    và một bản nguồn thêm vài dòng chỉ đổi vài lựa chọn.
    """
    names = columns or {"strain": "strain", "date": "date", "country": "country"}
    strain, date, country = names["strain"], names["date"], names["country"]
    buckets: dict[str, list[tuple[str, str]]] = defaultdict(list)
    for row in rows:
        name = row.get(strain) or ""
        if not name or not _qualifies(row, rule, date, country):
            continue
        bucket = buckets[f"{row[country]}|{row[date][:7]}"]
        bucket.append((_rank(name), name))
        if len(bucket) > 2 * BUCKET_CAP:
            bucket.sort()
            del bucket[BUCKET_CAP:]
    queues = [sorted(members)[:BUCKET_CAP] for _, members in sorted(buckets.items(), key=lambda item: _rank(item[0]))]
    pool: list[str] = []
    depth = 0
    while len(pool) < rule.context_pool:
        layer = [queue[depth][1] for queue in queues if depth < len(queue)]
        if not layer:
            break
        pool.extend(layer[: rule.context_pool - len(pool)])
        depth += 1
    return pool


def prefilter(run: Runner, folder: Path, files: dict[str, Path], source: Source) -> dict[str, Path]:
    """Viết `metadata.tsv` và `sequences.fasta` đã lọc vào `folder`; `files` có `metadata` và `sequences` (bản nén
    của nguồn). Trả về đường dẫn của hai file."""
    rule = source.prefilter
    if rule is None:
        raise ValueError("This source has no prefilter")
    strain, country, date = source.columns["strain"], source.columns["country"], source.columns["date"]
    home, columns, context = folder / "home.tsv", folder / "context-columns.tsv", folder / "context.tsv"
    keys, ids = folder / "context-keys.txt", folder / "ids.txt"
    metadata, sequences = folder / "metadata.tsv", folder / "sequences.fasta"

    # `-l`: nguồn có thể có dấu nháy kép lẻ trong ô; đọc thoải mái thay vì hỏng cả lần nạp.
    run(
        "prefilter_home",
        ["csvtk", "grep", "-t", "-l", "-f", country, "-p", rule.home_country, "-o", home, files["metadata"]],
    )
    # Năm cột của mọi dòng (vài trăm MB thay vì vài GB), rồi chọn kho trong Python, đọc từng dòng.
    fields = ",".join([strain, date, country, REGION, LENGTH])
    run("prefilter_context_columns", ["csvtk", "cut", "-t", "-l", "-f", fields, "-o", columns, files["metadata"]])
    try:
        with columns.open(encoding="utf-8", newline="") as handle:
            pool = context_pool(
                csv.DictReader(handle, delimiter="\t"), rule, {"strain": strain, "date": date, "country": country}
            )
    finally:
        columns.unlink(missing_ok=True)
    wanted = pool + list(rule.include_strains)
    keys.write_text("".join(f"{name}\n" for name in dict.fromkeys(wanted)), encoding="utf-8")
    run("prefilter_context", ["csvtk", "grep", "-t", "-l", "-f", strain, "-P", keys, "-o", context, files["metadata"]])

    # Ghép: mẫu nước nhà trước, rồi bối cảnh; mỗi tên mẫu một dòng.
    header, home_rows = _rows(home)
    _, context_rows = _rows(context)
    seen: set[str] = set()
    with metadata.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, header, delimiter="\t", lineterminator="\n", extrasaction="ignore")
        writer.writeheader()
        for row in [*home_rows, *context_rows]:
            name = row.get(strain) or ""
            if name and name not in seen:
                seen.add(name)
                writer.writerow(row)
    ids.write_text("".join(f"{name}\n" for name in seen), encoding="utf-8")
    run("prefilter_sequences", ["seqkit", "grep", "-f", ids, "-o", sequences, files["sequences"]])
    return {"metadata": metadata, "sequences": sequences}


def listed_accessions(run: Runner, folder: Path, metadata: Path, column: str, accessions: list[str]) -> set[str]:
    """Những accession trong `accessions` mà file metadata `metadata` (nén hay không) còn có ở cột `column`.

    Một lượt `csvtk grep` đọc thẳng file nén; danh sách rỗng thì không đọc gì.
    """
    if not accessions:
        return set()
    keys, found = folder / "withdrawal-keys.txt", folder / "withdrawal-listed.tsv"
    try:
        keys.write_text("".join(f"{accession}\n" for accession in accessions), encoding="utf-8")
        run("withdrawal_context", ["csvtk", "grep", "-t", "-l", "-f", column, "-P", keys, "-o", found, metadata])
        _, rows = _rows(found)
        return {row[column] for row in rows if row.get(column)} & set(accessions)
    finally:
        keys.unlink(missing_ok=True)
        found.unlink(missing_ok=True)
