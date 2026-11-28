"""Loại của một chuỗi nộp (genome hay một gen) và các cây nó hợp (Phase 54).

Ngưỡng độ dài theo workflow: `min_length` của dataset (theo `filter.min_length` của workflow: dengue genome 5.000, gen
E 1.000). Số A, C, G, T tính trên chuỗi nộp, như `augur filter --min-length` và như điều kiện chọn mẫu
(`app/build/selection.py`, `_eligible`). Ngưỡng độ phủ gen `[selection] min_gene_coverage` (0,9) là của riêng VStrain,
chỉ cho mẫu nộp: workflow không có ngưỡng này, và từ Phase 70 bước chọn mẫu của cây gen E cũng không dùng nó.
"""

import re
from collections.abc import Mapping
from typing import Any, Protocol

from app.build.selection import ALL_SEROTYPES
from app.pathogens import Pathogen
from app.pathogens.lineage import GENOME

_NUMBER = re.compile(r"^[0-9]+(\.[0-9]+)?$")  # như cột độ phủ của ingest
# Axit amin chuẩn: ingest của Nextstrain đếm đúng các chữ này trong bản dịch của Nextclade
# (`ingest/scripts/calculate-gene-converage-from-nextclade-translation.py` của nextstrain/dengue).
_AMINO_ACIDS = re.compile(r"[ACDEFGHIKLMNPQRSTVWY]")


class Target(Protocol):
    serotype: str
    gene: str
    min_length: int


def coverage_key(gene: str) -> str:
    """Khoá của độ phủ một gen trong `sample.meta`, cùng tên với cột của ingest (`E_coverage`)."""
    return f"{gene}_coverage"


def translation_coverage(translation: str | None) -> float:
    """Độ phủ của một gen từ bản dịch Nextclade, đúng công thức của ingest: số axit amin chuẩn chia độ dài bản dịch,
    làm tròn 3 chữ số; không có bản dịch thì 0."""
    if not translation:
        return 0.0
    return round(len(_AMINO_ACIDS.findall(translation.upper())) / len(translation), 3)


def gene_coverage(meta: Mapping[str, Any] | None, gene: str) -> float | None:
    """Độ phủ đã ghi của một gen; `None` khi không có, hay không phải số (như điều kiện chọn mẫu)."""
    value = (meta or {}).get(coverage_key(gene))
    text = str(value) if isinstance(value, str | int | float) and not isinstance(value, bool) else ""
    return float(text) if _NUMBER.fullmatch(text) else None


def single_genes(pathogen: Pathogen) -> tuple[str, ...]:
    """Các gen của workflow khác genome, theo thứ tự khai báo (dengue: E)."""
    return tuple(gene for gene in pathogen.workflow.genes if gene != GENOME)


def submission_min_length(pathogen: Pathogen) -> int:
    """Độ dài tối thiểu khi nộp: `min_length` nhỏ nhất trong các dataset (dengue: 1.000, của cây gen E)."""
    return min(dataset.min_length for dataset in pathogen.datasets)


def genome_min_length(pathogen: Pathogen) -> int | None:
    """Số A, C, G, T tối thiểu của một genome: `min_length` nhỏ nhất của dataset cả bộ gen (dengue: 5.000)."""
    lengths = [dataset.min_length for dataset in pathogen.datasets if dataset.gene == GENOME]
    return min(lengths) if lengths else None


def _covered(pathogen: Pathogen, gene: str, meta: Mapping[str, Any] | None) -> bool:
    if pathogen.min_gene_coverage is None:
        return True
    coverage = gene_coverage(meta, gene)
    return coverage is not None and coverage >= pathogen.min_gene_coverage


def kind_of(pathogen: Pathogen, acgt_count: int, meta: Mapping[str, Any] | None) -> str | None:
    """`genome` nếu đủ ngưỡng genome; không thì gen đầu tiên đủ độ phủ; `None` nếu không loại nào."""
    genome = genome_min_length(pathogen)
    if genome is not None and acgt_count >= genome:
        return GENOME
    return next((gene for gene in single_genes(pathogen) if _covered(pathogen, gene, meta)), None)


def fits(
    pathogen: Pathogen, target: Target, *, lineage: str | None, acgt_count: int, meta: Mapping[str, Any] | None
) -> bool:
    """Một mẫu nộp đã nhận hợp một dataset: cùng serotype (hay cây `all`), đủ `min_length`, và với cây một gen thì đủ
    độ phủ gen đó. Cùng nghĩa với điều kiện về loại chuỗi của `_eligible`; gắn tạm và "Mẫu của tôi" dùng hàm này."""
    if target.serotype not in (lineage, ALL_SEROTYPES) or acgt_count < target.min_length:
        return False
    return target.gene == GENOME or _covered(pathogen, target.gene, meta)
