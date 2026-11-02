"""Lọc trước một nguồn quá lớn để nạp nguyên (tập mở SARS-CoV-2 của Nextstrain: hàng triệu bộ gen).

Giữ mẫu của nước nhà, các mẫu của một tập bối cảnh mà Nextstrain đã chọn sẵn, và vài mẫu bắt buộc (gốc của workflow).
Mọi bước chạy trên file nén, không giải nén ra đĩa (bản giải nén của tập chuỗi lên tới hàng trăm GB): `csvtk` và
`seqkit` của image đọc thẳng `.zst` và `.xz`. Mỗi bước là một lệnh, không qua shell; giá trị chỉ là tham số của lệnh.
"""

import csv
from collections.abc import Callable
from pathlib import Path

from app.pathogens.registry import Source

# Chạy một công cụ như một bước của job: (tên bước, lệnh).
Runner = Callable[[str, list[str | Path]], object]


def _rows(path: Path) -> tuple[list[str], list[dict[str, str]]]:
    with path.open(encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle, delimiter="\t")
        return list(reader.fieldnames or []), list(reader)


def prefilter(run: Runner, folder: Path, files: dict[str, Path], source: Source) -> dict[str, Path]:
    """Viết `metadata.tsv` và `sequences.fasta` đã lọc vào `folder`; `files` có `metadata`, `sequences` (bản nén của
    nguồn) và `context` (metadata của tập bối cảnh). Trả về đường dẫn của hai file."""
    rule = source.prefilter
    if rule is None:
        raise ValueError("This source has no prefilter")
    strain, country = source.columns["strain"], source.columns["country"]
    home, names, context = folder / "home.tsv", folder / "context-names.tsv", folder / "context.tsv"
    keys, ids = folder / "context-keys.txt", folder / "ids.txt"
    metadata, sequences = folder / "metadata.tsv", folder / "sequences.fasta"

    # `-l`: nguồn có thể có dấu nháy kép lẻ trong ô; đọc thoải mái thay vì hỏng cả lần nạp.
    run(
        "prefilter_home",
        ["csvtk", "grep", "-t", "-l", "-f", country, "-p", rule.home_country, "-o", home, files["metadata"]],
    )
    run("prefilter_context_names", ["csvtk", "cut", "-t", "-l", "-f", strain, "-o", names, files["context"]])
    _, listed = _rows(names)
    wanted = [row[strain] for row in listed if row.get(strain)] + list(rule.include_strains)
    keys.write_text("".join(f"{name}\n" for name in dict.fromkeys(wanted)), encoding="utf-8")
    run("prefilter_context", ["csvtk", "grep", "-t", "-l", "-f", strain, "-P", keys, "-o", context, files["metadata"]])

    # Ghép: mẫu nước nhà trước, rồi bối cảnh; mỗi tên mẫu một dòng.
    columns, home_rows = _rows(home)
    _, context_rows = _rows(context)
    seen: set[str] = set()
    with metadata.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, columns, delimiter="\t", lineterminator="\n", extrasaction="ignore")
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
