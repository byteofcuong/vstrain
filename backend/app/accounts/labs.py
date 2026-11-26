"""Phòng xét nghiệm (Phase 58, `specs/SPEC-quyen-lab.md`): tạo, đổi tên, xoá (Phase 68), chuyển tài khoản sang
phòng khác.

Các hàm ở đây chỉ flush; bên gọi quyết định lúc commit.
"""

import unicodedata
from dataclasses import dataclass

from sqlalchemy import delete, func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.accounts.service import UserNotFound, record
from app.models import AppUser, Lab, UserRole
from app.ownership import sample_count_of_lab, samples_of
from app.samples.queries import lock_for_visibility_change

MAX_NAME = 100


class InvalidLabName(ValueError):
    """Tên phòng phải là 1–100 ký tự in được."""


class LabTaken(ValueError):
    """Đã có phòng mang tên này (không kể chữ hoa và cách dựng dấu)."""


class LabNotFound(LookupError):
    """Không có phòng mang mã này."""


class LabInUse(RuntimeError):
    """Phòng còn tài khoản hay đã có mẫu nộp: không xoá được."""


class LabRequired(ValueError):
    """Người nộp phải thuộc một phòng."""


def name_key(name: str) -> str:
    """Khoá so sánh tên phòng: NFC, `casefold`, rồi NFC lại (casefold có thể tách dấu)."""
    return unicodedata.normalize("NFC", unicodedata.normalize("NFC", name).casefold())


def clean_name(name: str) -> str:
    """Tên phòng đã cắt khoảng trắng hai đầu và chuẩn hoá NFC; ném `InvalidLabName` nếu không dùng được."""
    cleaned = unicodedata.normalize("NFC", name.strip())
    if not 0 < len(cleaned) <= MAX_NAME or not cleaned.isprintable():
        raise InvalidLabName("A lab name is 1 to 100 characters of readable text")
    return cleaned


def _insert(session: Session, name: str) -> Lab:
    lab = Lab(name=name, name_key=name_key(name))
    try:
        # Savepoint: tên trùng chỉ huỷ việc thêm dòng này, session của bên gọi vẫn dùng được.
        with session.begin_nested():
            session.add(lab)
            session.flush()
    except IntegrityError:
        raise LabTaken(f"There is already a lab named {name}") from None
    return lab


def create_lab(session: Session, actor_id: int | None, name: str) -> Lab:
    """Thêm một phòng; `actor_id` là admin (rỗng khi tạo từ dòng lệnh)."""
    lab = _insert(session, clean_name(name))
    record(session, actor_id, "lab_created", f"lab:{lab.id}", name=lab.name)
    session.flush()
    return lab


def find_or_create_lab(session: Session, name: str) -> Lab:
    """Phòng mang tên này (không kể chữ hoa, cách dựng dấu); chưa có thì tạo. Dùng cho CLI `create-user --lab`."""
    cleaned = clean_name(name)
    found = session.scalar(select(Lab).where(Lab.name_key == name_key(cleaned)))
    return found if found is not None else create_lab(session, None, cleaned)


def hold_lab(session: Session, lab_id: int) -> bool:
    """Khoá `FOR KEY SHARE` dòng phòng `lab_id` tới hết transaction; `False` nếu không có phòng này (Phase 68).

    Dùng trước khi gán phòng cho một tài khoản: lần xoá phòng (`FOR UPDATE`) chạy cùng lúc thì một bên chờ bên kia,
    và phòng vừa bị xoá thì ở đây là `False` chứ không phải lỗi khoá ngoại lúc ghi tài khoản.
    """
    held = select(Lab.id).where(Lab.id == lab_id).with_for_update(read=True, key_share=True)
    return session.scalar(held) is not None


def next_user_id(session: Session) -> int:
    """Lấy trước mã của tài khoản sắp tạo, để đặt tên phòng riêng của nó trước khi có dòng tài khoản."""
    return session.scalar(text("SELECT nextval(pg_get_serial_sequence('app_user', 'id'))"))


def own_lab(session: Session, user_id: int) -> Lab:
    """Phòng riêng của tài khoản `user_id`, tên "Phòng <id>" như migration `0023`; tên đã có thì thêm "-2", "-3"…

    Không lấy tên hay email của người dùng: tên phòng đi vào bản publish công khai.
    """
    base = f"Phòng {user_id}"
    for number in range(1, 1000):
        name = base if number == 1 else f"{base}-{number}"
        if session.scalar(select(Lab.id).where(Lab.name_key == name_key(name))) is None:
            try:
                lab = _insert(session, name)
            except LabTaken:
                continue  # một lần tạo khác vừa lấy tên này
            # Không có dòng nhật ký riêng: dòng `user_created` của tài khoản ghi `lab_id`.
            return lab
    raise RuntimeError(f"No free name for the lab of account {user_id}")


def _locked_lab(session: Session, lab_id: int) -> Lab:
    # FOR NO KEY UPDATE: lần nộp mẫu chỉ cần khoá KEY SHARE trên dòng này (khoá ngoại `submission.lab_id`), nên không
    # phải chờ lần đổi tên.
    lab = session.scalar(
        select(Lab).where(Lab.id == lab_id).with_for_update(key_share=True).execution_options(populate_existing=True)
    )
    if lab is None:
        raise LabNotFound(f"No lab with id {lab_id}")
    return lab


def rename_lab(session: Session, actor: AppUser, lab_id: int, name: str) -> Lab:
    """Đổi tên một phòng, rồi xếp publish lại mọi build hiện hành có mẫu của phòng làm tip: tên phòng là một cột của
    bản publish. Cây không được dựng lại."""
    # Import lúc gọi: `schedule` kéo theo cả hàng đợi job, mà module này được `service` import.
    from app.jobs.republish import queue_republish

    # Tên phòng là một cột của bản publish: khoá advisory trước mọi khoá dòng, như mọi việc đổi thứ publish đọc
    # (Phase 66, A2).
    lock_for_visibility_change(session)
    cleaned = clean_name(name)
    lab = _locked_lab(session, lab_id)
    if cleaned == lab.name:
        return lab
    old, key = lab.name, name_key(cleaned)
    taken = select(Lab.id).where(Lab.name_key == key, Lab.id != lab.id)
    if session.scalar(taken) is not None:
        raise LabTaken(f"There is already a lab named {cleaned}")
    try:
        with session.begin_nested():
            lab.name, lab.name_key = cleaned, key
            session.flush()
    except IntegrityError:
        # Một lần tạo hay đổi tên khác vừa lấy tên này; bỏ giá trị chưa ghi được khỏi đối tượng.
        session.expire(lab)
        raise LabTaken(f"There is already a lab named {cleaned}") from None
    record(session, actor.id, "lab_renamed", f"lab:{lab.id}", **{"from": old, "to": cleaned})
    queue_republish(session, list(session.scalars(samples_of(lab.id))))
    session.flush()
    return lab


def set_user_lab(session: Session, actor: AppUser, user_id: int, lab_id: int | None) -> None:
    """Chuyển một tài khoản sang phòng `lab_id` (`None`: bỏ phòng, chỉ admin). Mẫu ở lại phòng cũ.

    Khoá dòng tài khoản như lần nộp mẫu (`submissions.service.hold_limits`): lần nộp đang chạy ghi xong mẫu vào phòng
    cũ rồi việc chuyển mới làm; lần nộp sau đọc phòng mới.
    """
    user = session.scalar(
        select(AppUser)
        .where(AppUser.id == user_id)
        .with_for_update(key_share=True)
        .execution_options(populate_existing=True)
    )
    if user is None:
        raise UserNotFound(f"No account with id {user_id}")
    if lab_id is None and user.role != UserRole.ADMIN.value:
        raise LabRequired("A submitter must belong to a lab")
    if lab_id is not None and not hold_lab(session, lab_id):
        raise LabNotFound(f"No lab with id {lab_id}")
    if user.lab_id == lab_id:
        return
    old = user.lab_id
    user.lab_id = lab_id
    session.flush()
    record(session, actor.id, "user_lab_changed", f"user:{user.id}", **{"from": old, "to": lab_id})
    session.flush()


def delete_lab(session: Session, actor: AppUser, lab_id: int) -> None:
    """Xoá một phòng không còn tài khoản nào và chưa từng nộp mẫu (Phase 68, G11); chỉ flush.

    Ném `LabNotFound` hay `LabInUse`; khi đó chưa có gì bị xoá. Khoá dòng phòng `FOR UPDATE` trước khi đếm: lần
    chuyển tài khoản vào phòng, lần tạo tài khoản (`hold_lab`) và lần nộp mẫu (khoá ngoại `submission.lab_id`) đều
    lấy khoá chia sẻ trên dòng này, nên hoặc chúng chờ lần xoá rồi thấy phòng đã mất, hoặc lần xoá chờ chúng rồi
    đếm thấy người, thấy mẫu. Không có mẫu thì không có bản publish nào mang tên phòng: không phải publish lại.
    """
    lab = session.scalar(
        select(Lab).where(Lab.id == lab_id).with_for_update().execution_options(populate_existing=True)
    )
    if lab is None:
        raise LabNotFound(f"No lab with id {lab_id}")
    members = session.scalar(select(func.count()).select_from(AppUser).where(AppUser.lab_id == lab.id))
    if members or session.scalar(samples_of(lab.id).limit(1)) is not None:
        raise LabInUse(f"Lab {lab_id} still has accounts or samples")
    name = lab.name
    try:
        # Khoá ngoại RESTRICT là lưới cuối: lần đếm ở trên mà sót thì database từ chối, và đó vẫn là `LabInUse`.
        with session.begin_nested():
            session.execute(delete(Lab).where(Lab.id == lab.id))
    except IntegrityError:
        raise LabInUse(f"Lab {lab_id} still has accounts or samples") from None
    session.expunge(lab)
    record(session, actor.id, "lab_deleted", f"lab:{lab_id}", name=name)
    session.flush()


@dataclass(frozen=True)
class LabSummary:
    id: int
    name: str
    members: int
    samples: int


def list_labs(session: Session) -> list[LabSummary]:
    """Mọi phòng theo tên, kèm số tài khoản và số mẫu đã nộp."""
    members = select(func.count()).where(AppUser.lab_id == Lab.id).correlate(Lab).scalar_subquery()
    rows = session.execute(select(Lab.id, Lab.name, members, sample_count_of_lab()).order_by(Lab.name_key)).all()
    return [LabSummary(*row) for row in rows]


def lab_names(session: Session, lab_ids: set[int | None]) -> dict[int, str]:
    """Tên của các phòng `lab_ids`."""
    known = {lab_id for lab_id in lab_ids if lab_id is not None}
    if not known:
        return {}
    return dict(session.execute(select(Lab.id, Lab.name).where(Lab.id.in_(known))).all())
