"""Chỉ báo tin cậy của một tip tạm (Phase 55): QC của Nextclade, cành gắn, và nhãn "vị trí không chắc".

Tách khỏi `placement.py` vì đường đọc công khai dùng nó: module này không đọc mẫu nào (`test_public_reads.py`).
"""

from dataclasses import dataclass

from app.models import SamplePlacement
from app.pathogens import get_lineage


@dataclass(frozen=True)
class Confidence:
    """Tip tạm đáng tin tới đâu (Phase 55): QC của Nextclade, cành gắn, và nhãn "vị trí không chắc"."""

    qc_status: str | None
    branch_substitutions: int  # số thay thế ước lượng từ điểm gắn tới mẫu: (div - attach_div) x độ dài reference
    uncertain: bool


def confidence(pathogen: str, serotype: str, gene: str, placement: SamplePlacement) -> Confidence:
    """Chỉ báo tin cậy của một lần gắn lên cây (`pathogen`, `serotype`, `gene`).

    "Vị trí không chắc" khi cành gắn từ ngưỡng của cây đó (`uncertain_branch_substitutions`), hay khi QC không tốt.
    Ngưỡng chọn bằng phép đo 1b phân tầng (`specs/SPEC-tin-cay-tip-tam.md`).

    Giả định: `div` của cây tính theo từng vị trí (mặc định của `augur refine`), nên nhân với độ dài reference ra số
    thay thế. Cây có `div` là số đột biến (ncov, `divergence_unit: mutations`) sẽ cho số sai gấp độ dài reference; mầm
    bệnh như vậy không được nhận mẫu nộp (`submission_pathogen`, `WorkflowAdapter.divergence_per_site`; Phase 70, F7).
    """
    branch, long = long_branch(pathogen, serotype, gene, div=placement.div, attach_div=placement.attach_div)
    uncertain = long or placement.qc_status in ("mediocre", "bad")
    return Confidence(placement.qc_status, branch, uncertain)


def long_branch(pathogen: str, serotype: str, gene: str, *, div: float, attach_div: float) -> tuple[int, bool]:
    """Số thay thế ước lượng của cành gắn, và cành đó có từ ngưỡng của cây không.

    Ngưỡng là `uncertain_branch_substitutions` của reference gen (đo phân tầng ở Phase 55); không khai thì không cành
    nào là dài. Nhãn "vị trí không chắc" và tín hiệu giám sát "cành dài" (Phase 75) dùng chung phép tính này.
    """
    reference = get_lineage(pathogen, serotype).reference(gene)
    branch = round(max(0.0, div - attach_div) * reference.reference_length)
    threshold = reference.uncertain_branch_substitutions
    return branch, threshold is not None and branch >= threshold
