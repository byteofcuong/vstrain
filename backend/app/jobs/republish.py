"""Xếp việc publish lại các build hiện hành có một mẫu đã đổi (Phase 53, B3). Ở hạ tầng hàng đợi vì nó chỉ cần model
và hàng đợi, mà nhiều gói nghiệp vụ gọi nó (ẩn, hiện, sửa địa danh, đổi tên phòng, nạp GenBank)."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.jobs import queue
from app.models import Build, BuildSample, DatasetDef, Job, JobStatus

PUBLISH_JOB = "publish_build"


def queue_republish(session: Session, sample_ids: list[int], *, superseded: bool = False) -> list[str]:
    """Xếp việc publish lại build hiện hành của mọi dataset có mẫu trong `sample_ids`; trả về slug các dataset đó.

    Publish lại chỉ viết lại các cột thuộc tính từ database; cây đã dựng được dùng lại.

    `superseded`: xếp cả build cũ (không hiện hành) còn bản publish có các mẫu đó (Phase 66, #2). Chỉ ẩn và rút cần
    cờ này: bản publish của build cũ vẫn được phát ở URL cũ tới khi build bị dọn, nên mẫu không còn công khai phải ra
    khỏi nó ngay; publish lại một build cũ không làm nó thành bản hiện hành.
    """
    if not sample_ids:
        return []
    holds_changed = (
        select(BuildSample.build_id).where(BuildSample.sample_id.in_(sample_ids)).distinct().scalar_subquery()
    )
    which = () if superseded else (Build.is_current,)
    builds = session.execute(
        select(Build.id, DatasetDef.slug)
        .join(DatasetDef, DatasetDef.id == Build.dataset_id)
        .where(Build.path.is_not(None), Build.id.in_(holds_changed), *which)
        # Bản hiện hành trước: publish lại của nó thay bản đang phát, rồi publish lại build cũ không còn gì để gỡ ở đó.
        .order_by(DatasetDef.slug, Build.is_current.desc(), Build.id)
    ).all()
    for build_id, _ in builds:
        # Job còn chờ thì chưa đọc gì, nên nó sẽ thấy thay đổi này. Job đang chạy có thể đã đọc rồi: xếp thêm.
        waiting = session.scalar(
            select(Job.id).where(
                Job.kind == PUBLISH_JOB,
                Job.status == JobStatus.QUEUED.value,
                # So bằng phép chứa: `as_integer()` trên mọi dòng hỏng khi một job có tham số khác kiểu (B7).
                Job.params.contains({"build_id": build_id}),
            )
        )
        if waiting is None:
            queue.enqueue(session, PUBLISH_JOB, {"build_id": build_id}, priority=queue.INTERACTIVE)
    return sorted({slug for _, slug in builds})
