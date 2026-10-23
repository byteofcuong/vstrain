"""Một lineage: reference mà mẫu nộp được gióng vào (ví dụ một serotype dengue)."""

from dataclasses import dataclass
from functools import cached_property
from pathlib import Path


@dataclass(frozen=True)
class Lineage:
    """Reference, annotation và ngưỡng để gióng một mẫu; đọc từ `pathogen.toml` (`app/pathogens/registry.py`).

    `refine_args`, `tree_seed`, `clade_prefix`, `clades` chỉ đường dựng cây cũ (augur từng bước) dùng; khi cây
    được dựng bằng workflow của Nextstrain (ADR-011) thì các tham số đó thuộc về workflow.
    """

    pathogen: str
    key: str
    title: str
    reference_fasta: Path
    reference_genbank: Path
    annotation: Path
    min_valid_nt: int  # số A, C, G, T tối thiểu sau khi gióng để một genome được vào build
    max_divergence: float  # tỉ lệ khác reference tối đa; xa hơn thì không phải lineage này
    nextclade_alignment_args: tuple[str, ...]
    clades: Path
    tree_seed: int = 1  # seed của IQ-TREE; không có thì hai lần build cùng đầu vào cho hai cây khác nhau

    @property
    def clade_prefix(self) -> str:
        """Phần đầu tên clade của lineage này trong file định nghĩa chung, ví dụ "DENV1/"."""
        return f"{self.key.upper()}/"

    @cached_property
    def reference_length(self) -> int:
        lines = self.reference_fasta.read_text(encoding="ascii").splitlines()
        return sum(len(line.strip()) for line in lines if not line.startswith(">"))

    @property
    def refine_args(self) -> tuple[str, ...]:
        """Tham số của `augur refine`, giữ đúng cấu hình đã đo ở baseline P1 (theo zika-tutorial của Nextstrain)."""
        return (
            "--timetree",
            "--coalescent=opt",
            "--date-confidence",
            "--date-inference=marginal",
            "--clock-filter-iqd=4",
            "--seed=1",
        )
