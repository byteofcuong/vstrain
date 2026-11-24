"""Admin ẩn hay hiện lại một mẫu (Phase 53).

Ba việc phải đi cùng nhau trong một transaction:
- đổi trạng thái;
- khi ẩn: xoá dấu "bị rút khỏi nguồn" (`withdrawn_at`), để quyết định của admin thay cho việc rút tự động; không thì lần
  nạp sau thấy bản ghi trở lại nguồn và tự hiện nó (A6);
- xếp publish lại mọi build hiện hành có mẫu đó làm tip: file đã publish chỉ đổi khi publish lại (A4); khi ẩn, cả
  build cũ còn bản publish có nó (Phase 66).
"""

from sqlalchemy.orm import Session

from app.jobs.republish import queue_republish
from app.models import Sample, SampleStatus
from app.samples.queries import lock_for_visibility_change
from app.samples.source import WITHDRAWN


class WrongState(ValueError):
    """Mẫu không ở trạng thái cho phép việc này (chỉ `accepted` mới ẩn được, chỉ `hidden` mới hiện lại được)."""


def change_visibility(session: Session, sample: Sample, *, hide: bool, reason: str | None = None) -> list[str]:
    """Ẩn (`hide`) hay hiện lại `sample`; trả về slug các dataset được xếp publish lại. Chỉ flush, không commit.

    Hiện lại thì giữ dấu rút: bản ghi đã rút mà admin cho hiện lại không bị lần nạp sau ẩn lại. Bên gọi nên lấy
    `lock_for_visibility_change` trước khi khoá dòng của mẫu; lấy lại ở đây không sao (khoá theo transaction, lấy
    lại được).
    """
    lock_for_visibility_change(session)
    current, wanted = (
        (SampleStatus.ACCEPTED, SampleStatus.HIDDEN) if hide else (SampleStatus.HIDDEN, SampleStatus.ACCEPTED)
    )
    if sample.status != current.value:
        raise WrongState(f"Only a sample that is {current.value} can become {wanted.value}")
    sample.status = wanted.value
    # Lý do ẩn (Phase 59): chỉ phòng đã nộp và admin thấy; hiện lại thì xoá.
    sample.hidden_reason = reason if hide else None
    if hide and WITHDRAWN in (sample.meta or {}):
        sample.meta = {key: value for key, value in sample.meta.items() if key != WITHDRAWN}
    session.flush()
    # Ẩn thì cả build cũ còn bản publish có mẫu này cũng phải publish lại (Phase 66, #2); hiện lại thì chỉ cần bản
    # hiện hành.
    return queue_republish(session, [sample.id], superseded=hide)
