"""Một lineage: reference mà mẫu nộp được gióng vào (ví dụ một serotype dengue)."""

from dataclasses import dataclass
from functools import cached_property
from pathlib import Path


@dataclass(frozen=True)
class Lineage:
    """Reference, annotation và ngưỡng để gióng và gắn tạm một mẫu nộp; đọc từ `pathogen.toml`.

    Cây do workflow của Nextstrain dựng (ADR-011), với tham số của workflow; lineage chỉ phục vụ mẫu nộp.
    """

    pathogen: str
    key: str
    title: str
    reference_fasta: Path
    reference_genbank: Path
    annotation: Path
    min_valid_nt: int  # số A, C, G, T tối thiểu sau khi gióng để mẫu nộp được nhận
    max_divergence: float  # tỉ lệ khác reference tối đa; xa hơn thì không phải lineage này
    nextclade_alignment_args: tuple[str, ...]

    @cached_property
    def reference_length(self) -> int:
        lines = self.reference_fasta.read_text(encoding="ascii").splitlines()
        return sum(len(line.strip()) for line in lines if not line.startswith(">"))
