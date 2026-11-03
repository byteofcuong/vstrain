"""Một lineage: reference mà mẫu nộp được gióng vào (ví dụ một serotype dengue), và reference của từng gen."""

from dataclasses import dataclass, field
from functools import cached_property
from pathlib import Path

GENOME = "genome"  # gen "cả bộ gen" của workflow


def fasta_length(path: Path) -> int:
    lines = path.read_text(encoding="ascii").splitlines()
    return sum(len(line.strip()) for line in lines if not line.startswith(">"))


@dataclass(frozen=True)
class GeneReference:
    """Reference, annotation và tham số Nextclade để gắn mẫu lên cây của một gen (`genome` hay một gen như E)."""

    gene: str
    reference_fasta: Path
    reference_genbank: Path
    annotation: Path
    nextclade_alignment_args: tuple[str, ...]

    @cached_property
    def reference_length(self) -> int:
        return fasta_length(self.reference_fasta)


@dataclass(frozen=True)
class Lineage:
    """Reference, annotation và ngưỡng để gióng và gắn tạm một mẫu nộp; đọc từ `pathogen.toml`.

    Cây do workflow của Nextstrain dựng (ADR-011), với tham số của workflow; lineage chỉ phục vụ mẫu nộp. Ngưỡng nhận
    mẫu lấy từ `min_length` của dataset và `min_gene_coverage`, như workflow (Phase 54), không ở đây.
    """

    pathogen: str
    key: str
    title: str
    reference_fasta: Path
    reference_genbank: Path
    annotation: Path
    max_divergence: float  # tỉ lệ khác reference tối đa; xa hơn thì không phải lineage này
    nextclade_alignment_args: tuple[str, ...]
    # Reference của từng gen khác genome (`<lineage>/<gen>/`), sinh bằng script của workflow (Phase 54).
    genes: dict[str, GeneReference] = field(default_factory=dict)

    @cached_property
    def reference_length(self) -> int:
        return fasta_length(self.reference_fasta)

    def reference(self, gene: str) -> GeneReference:
        """Reference để gắn lên cây của `gene`; `KeyError` nếu lineage không có reference cho gen đó."""
        if gene == GENOME:
            return GeneReference(
                GENOME, self.reference_fasta, self.reference_genbank, self.annotation, self.nextclade_alignment_args
            )
        return self.genes[gene]
