"""Tài khoản và phiên đăng nhập.

Các hàm ở đây chỉ flush; bên gọi (API, CLI) quyết định lúc commit. Thời điểm hiện tại được truyền vào để test
đặt được đồng hồ.
"""

import datetime as dt
import functools
import hashlib
import re
import secrets

from sqlalchemy import delete, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.accounts.passwords import WeakPassword, check_policy, hash_password, same_password, verify_password
from app.audit import record
from app.models import AppUser, AuditLog, TrustedDevice, UserRole, UserSession

# Phiên hết hạn sau 7 ngày không dùng, và muộn nhất 30 ngày sau lúc đăng nhập dù vẫn đang dùng.
SESSION_IDLE = dt.timedelta(days=7)
SESSION_LIFETIME = dt.timedelta(days=30)
# Không ghi `last_seen_at` ở mọi request: một phút một lần là đủ chính xác cho hạn 7 ngày.
TOUCH_EVERY = dt.timedelta(minutes=1)

# Thời gian chờ tăng dần (Phase 57, `specs/SPEC-khoa-tai-khoan.md`): bốn lần sai đầu của một chuỗi không phải chờ; lần
# thứ năm chờ 1 phút, mỗi lần sau gấp đôi, trần 15 phút. Chuỗi về 0 khi đăng nhập đúng hay sau 24 giờ không sai.
FREE_FAILURES = 4
FIRST_WAIT = dt.timedelta(minutes=1)
MAX_WAIT = dt.timedelta(minutes=15)
STREAK_RESET = dt.timedelta(hours=24)
# Mọi khoá dòng `app_user` ở đây là FOR NO KEY UPDATE (review pha 2 của Phase 57): nó vẫn loại trừ nhau như
# FOR UPDATE, nhưng không chặn khoá chia sẻ mà khoá ngoại (`audit_log.actor_id`, `user_session.user_id`...) lấy trên
# dòng được tham chiếu. Với FOR UPDATE, admin X đặt lại mật khẩu của U (giữ dòng U, rồi ghi nhật ký với
# `actor_id = X`) và admin Y khoá U (giữ mọi dòng admin, rồi chờ dòng U) chờ nhau thành vòng.
#
# Trình duyệt quen: cookie sống chừng này kể từ lần dùng gần nhất, mỗi tài khoản giữ bấy nhiêu trình duyệt.
DEVICE_LIFETIME = dt.timedelta(days=180)
MAX_DEVICES = 10

_EMAIL = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")


class EmailTaken(ValueError):
    """Đã có tài khoản dùng email này."""


class InvalidAccount(ValueError):
    """Giá trị mới của một tài khoản sai luật; `problems` là các cặp (trường, mã) như `account_problems`."""

    def __init__(self, problems: list[tuple[str, str]]) -> None:
        super().__init__(", ".join(code for _, code in problems))
        self.problems = problems


class WrongPassword(ValueError):
    """Mật khẩu hiện tại nhập không đúng."""


class TooManyAttempts(RuntimeError):
    """Tài khoản đang bị khoá tạm vì nhập sai mật khẩu quá nhiều lần."""


class SamePassword(ValueError):
    """Mật khẩu mới chính là mật khẩu đang dùng."""


class UserNotFound(LookupError):
    """Không có tài khoản mang mã này."""


class CannotLockSelf(RuntimeError):
    """Admin không tự khoá tài khoản mình đang dùng."""


class UseOwnPasswordForm(RuntimeError):
    """Mật khẩu của chính mình chỉ đổi được qua form cần mật khẩu hiện tại."""


class LastAdmin(RuntimeError):
    """Khoá tài khoản này thì không còn admin nào dùng được."""


def normalize_email(email: str) -> str:
    return email.strip().lower()


def _is_email(email: str) -> bool:
    """Chuỗi đã chuẩn hoá có thể là email của một tài khoản không.

    Ký tự điều khiển và ký tự không in được bị loại ngay ở đây: PostgreSQL không nhận byte NUL, và nửa cặp
    surrogate lẻ không viết được thành UTF-8, nên chúng không được đi tới câu truy vấn.
    """
    return len(email) <= 254 and email.isprintable() and _EMAIL.fullmatch(email) is not None


def _is_name(name: str) -> bool:
    return 0 < len(name) <= 100 and name.isprintable()


def _is_role(role: str) -> bool:
    return role in {known.value for known in UserRole}


def account_problems(*, email: str, display_name: str, role: str, password: str) -> list[tuple[str, str]]:
    """Mọi lý do một tài khoản với các giá trị này không tạo được, mỗi lý do là (trường, mã). Không băm gì."""
    problems = []
    if not _is_email(normalize_email(email)):
        problems.append(("email", "INVALID_EMAIL"))
    if not _is_name(display_name.strip()):
        problems.append(("displayName", "INVALID_NAME"))
    if not _is_role(role):
        problems.append(("role", "UNKNOWN_ROLE"))
    try:
        check_policy(password)
    except WeakPassword:
        problems.append(("password", "WEAK_PASSWORD"))
    return problems


def create_user(
    session: Session,
    *,
    email: str,
    display_name: str,
    password: str,
    role: str = UserRole.SUBMITTER.value,
    created_by: int | None = None,
    lab_id: int | None = None,
) -> AppUser:
    """Tạo một tài khoản. `created_by` là admin đã tạo nó; để trống khi tạo từ dòng lệnh.

    `lab_id` là phòng của tài khoản (Phase 58); phòng không có thì ném `labs.LabNotFound`. Người nộp không được chỉ
    phòng thì có phòng riêng "Phòng <id>", như migration `0023`; admin thì không có phòng.
    """
    # Import lúc gọi: `labs` dùng `record` của module này.
    from app.accounts import labs

    email = normalize_email(email)
    name = display_name.strip()
    if not _is_email(email):
        raise ValueError("Not an email address")
    if not _is_role(role):
        raise ValueError(f"Unknown role {role!r}")
    if not _is_name(name):
        raise ValueError("The display name must be 1 to 100 characters of readable text")
    if session.scalar(select(AppUser.id).where(AppUser.email == email)) is not None:
        raise EmailTaken(f"There is already an account for {email}")
    # Khoá chia sẻ trên dòng phòng (Phase 68, G11): lần xoá phòng chạy cùng lúc chờ tới khi tài khoản được ghi, rồi
    # thấy phòng có người; phòng vừa bị xoá thì ở đây là `LabNotFound`, không phải lỗi khoá ngoại lúc ghi.
    if lab_id is not None and not labs.hold_lab(session, lab_id):
        raise labs.LabNotFound(f"No lab with id {lab_id}")
    user = AppUser(email=email, display_name=name, password_hash=hash_password(password), role=role, lab_id=lab_id)
    try:
        # Savepoint: nếu database từ chối dòng này thì chỉ việc thêm nó bị huỷ (kể cả phòng riêng vừa tạo cho nó),
        # session của bên gọi vẫn dùng được.
        with session.begin_nested():
            if lab_id is None and role == UserRole.SUBMITTER.value:
                user.id = labs.next_user_id(session)
                user.lab_id = labs.own_lab(session, user.id).id
            session.add(user)
            session.flush()
    except IntegrityError:
        # Một lần tạo khác cho cùng email đã commit sau bước kiểm tra ở trên.
        if session.scalar(select(AppUser.id).where(AppUser.email == email)) is None:
            raise
        raise EmailTaken(f"There is already an account for {email}") from None
    record(session, created_by, "user_created", f"user:{user.id}", role=role, lab_id=user.lab_id)
    session.flush()
    return user


def update_user(
    session: Session, actor: AppUser, user_id: int, *, display_name: str | None = None, email: str | None = None
) -> AppUser:
    """Sửa tên và email của một tài khoản (Phase 68, G11); trường `None` giữ nguyên. Chỉ flush.

    Luật như lúc tạo: ném `InvalidAccount`, `EmailTaken`, `UserNotFound`; khi đó chưa có gì được ghi. Khoá dòng
    tài khoản `FOR NO KEY UPDATE` như mọi chỗ khác (không chặn khoá ngoại trỏ tới nó). Nhật ký `user_updated` chỉ
    ghi tên trường đã đổi, không ghi email cũ hay mới. Phiên của tài khoản giữ nguyên: email chỉ là tên đăng nhập,
    bộ đếm đăng nhập sai nằm trên dòng tài khoản.
    """
    problems = []
    if email is not None:
        email = normalize_email(email)
        if not _is_email(email):
            problems.append(("email", "INVALID_EMAIL"))
    if display_name is not None:
        display_name = display_name.strip()
        if not _is_name(display_name):
            problems.append(("displayName", "INVALID_NAME"))
    if problems:
        raise InvalidAccount(problems)
    user = session.scalar(
        select(AppUser)
        .where(AppUser.id == user_id)
        .with_for_update(key_share=True)
        .execution_options(populate_existing=True)
    )
    if user is None:
        raise UserNotFound(f"No account with id {user_id}")
    changed = []
    if display_name is not None and display_name != user.display_name:
        changed.append("displayName")
    if email is not None and email != user.email:
        if session.scalar(select(AppUser.id).where(AppUser.email == email, AppUser.id != user.id)) is not None:
            raise EmailTaken("There is already an account for this email")
        changed.append("email")
    if not changed:
        return user
    try:
        # Savepoint: một lần tạo hay sửa khác vừa lấy email này thì chỉ lần sửa này bị huỷ.
        with session.begin_nested():
            if "displayName" in changed:
                user.display_name = display_name
            if "email" in changed:
                user.email = email
            session.flush()
    except IntegrityError:
        session.expire(user)
        raise EmailTaken("There is already an account for this email") from None
    record(session, actor.id, "user_updated", f"user:{user.id}", fields=changed)
    session.flush()
    return user


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


@functools.cache
def unknown_email_hash() -> str:
    """Chuỗi băm của một mật khẩu không ai biết, để email không tồn tại cũng tốn một lần băm như email có thật.

    Tính một lần rồi giữ lại. API gọi hàm này lúc khởi động: nếu để lần đăng nhập đầu tiên với email lạ tự tính
    thì lần đó tốn hai lần băm, và độ chậm ấy nói rằng email không có tài khoản.
    """
    return hash_password(secrets.token_urlsafe(32))


def wait_after(failures: int) -> dt.timedelta:
    """Thời gian phải chờ sau lần sai thứ `failures` của một chuỗi."""
    if failures <= FREE_FAILURES:
        return dt.timedelta(0)
    doublings = failures - FREE_FAILURES - 1
    # Bốn lần gấp đôi đã quá trần: không tính lũy thừa lớn.
    return MAX_WAIT if doublings >= 4 else min(FIRST_WAIT * 2**doublings, MAX_WAIT)


# Bộ đếm lần sai: của tài khoản (trình duyệt lạ, form đổi mật khẩu) hoặc của một trình duyệt quen.
Counter = AppUser | TrustedDevice


def _waiting(counter: Counter, now: dt.datetime) -> bool:
    return counter.locked_until is not None and counter.locked_until > now


def _clear(counter: Counter) -> None:
    counter.failed_logins, counter.last_failed_at, counter.locked_until = 0, None, None


def _count_wrong_password(
    session: Session, counter: Counter, user_id: int, now: dt.datetime, action: str, subject: str | None = None
) -> None:
    """Ghi nhận một lần nhập sai vào `counter`; từ lần thứ năm của chuỗi thì phải chờ (`wait_after`).

    Bên gọi đã kiểm rằng `counter` không đang chờ: lần thử trong lúc chờ không được đếm. Đăng nhập từ trình duyệt lạ và
    form đổi mật khẩu dùng chung bộ đếm của tài khoản: người cầm được một phiên không có chỗ nào để dò mật khẩu mà không
    bị đếm.
    """
    if counter.last_failed_at is None or now - counter.last_failed_at > STREAK_RESET:
        counter.failed_logins = 0
    counter.failed_logins += 1
    counter.last_failed_at = now
    wait = wait_after(counter.failed_logins)
    counter.locked_until = now + wait if wait else None
    where = {"device": counter.id} if isinstance(counter, TrustedDevice) else {}
    if wait:
        record(session, user_id, "login_locked", subject, minutes=int(wait.total_seconds() // 60), **where)
    else:
        record(session, user_id, action, subject, **where)
    session.flush()


def _known_device(session: Session, user: AppUser, token: str | None, now: dt.datetime) -> TrustedDevice | None:
    """Trình duyệt quen của đúng tài khoản này, còn hạn, dòng đã khoá; cookie nào khác thì như không có."""
    if not token:
        return None
    known = select(TrustedDevice).where(
        TrustedDevice.token_hash == _token_hash(token),
        TrustedDevice.user_id == user.id,
        TrustedDevice.last_used_at > now - DEVICE_LIFETIME,
    )
    return session.scalar(known.with_for_update().execution_options(populate_existing=True))


def _remember_device(
    session: Session, user: AppUser, device: TrustedDevice | None, token: str | None, now: dt.datetime
) -> str:
    """Ghi nhận trình duyệt vừa đăng nhập đúng; trả về token cho cookie. Giữ `MAX_DEVICES` trình duyệt dùng gần nhất,
    không bao giờ xoá chính trình duyệt này."""
    if device is None or token is None:
        token = secrets.token_urlsafe(32)
        device = TrustedDevice(user_id=user.id, token_hash=_token_hash(token), created_at=now, last_used_at=now)
        session.add(device)
    else:
        device.last_used_at = now
    session.flush()
    older = (
        select(TrustedDevice.id)
        .where(TrustedDevice.user_id == user.id, TrustedDevice.id != device.id)
        .order_by(TrustedDevice.last_used_at.desc(), TrustedDevice.id.desc())
        .offset(MAX_DEVICES - 1)
    )
    session.execute(delete(TrustedDevice).where(TrustedDevice.id.in_(older.scalar_subquery())))
    return token


def log_in(
    session: Session, email: str, password: str, *, now: dt.datetime, device_token: str | None = None
) -> tuple[AppUser, str, str] | None:
    """Đăng nhập: trả về tài khoản, token của phiên mới và token của trình duyệt quen; hoặc `None`.

    Mọi lý do thất bại (email lạ, sai mật khẩu, đang phải chờ, bị admin khoá) cho cùng một kết quả, cùng một lần băm và
    cùng một dòng nhật ký, để câu trả lời và thời gian trả lời không cho biết email nào có tài khoản. Nhật ký không
    ghi email đã thử: người dùng hay gõ nhầm mật khẩu vào ô email.

    `device_token` là cookie của trình duyệt (Phase 57): nếu là trình duyệt quen của đúng tài khoản này thì lần thử dùng
    bộ đếm của trình duyệt ấy, không bị chặn bởi thời gian chờ của tài khoản.

    Bên gọi giữ `passwords.hashing_slot()` quanh lời gọi này và lần commit theo sau: khoá dòng dưới đây chỉ
    được chờ bởi số lần đăng nhập có trần, không phải bởi mọi request đang tới.
    """
    email = normalize_email(email)
    # Băm trước khi khoá (Phase 66, A4): khoá dòng rồi mới băm thì các lần thử song song vào một email có thật xếp hàng
    # sau nhau, vào email lạ thì không, nên thời gian trả lời cho biết email nào có tài khoản.
    stored = session.scalar(select(AppUser.password_hash).where(AppUser.email == email)) if _is_email(email) else None
    correct = verify_password(password, stored if stored is not None else unknown_email_hash())
    # Khoá dòng: các lần thử chạy song song không vượt được bộ đếm, và trình duyệt quen của tài khoản thêm lần lượt.
    locked_row = select(AppUser).where(AppUser.email == email).with_for_update(key_share=True)
    user = session.scalar(locked_row.execution_options(populate_existing=True)) if stored is not None else None
    if user is None:
        record(session, None, "login_failed")
        session.flush()
        return None
    if user.password_hash != stored:
        # Mật khẩu vừa đổi giữa hai lần đọc: băm lại với bản dưới khoá.
        correct = verify_password(password, user.password_hash)
    device = _known_device(session, user, device_token, now)
    counter: Counter = device if device is not None else user
    if _waiting(counter, now):
        # Đang chờ: lần thử này không được tính thêm và không kéo dài thời gian chờ.
        record(session, user.id, "login_refused")
        session.flush()
        return None
    if not correct:
        _count_wrong_password(session, counter, user.id, now, "login_failed")
        return None
    if user.is_locked:
        record(session, user.id, "login_refused")
        session.flush()
        return None

    # Đúng từ trình duyệt quen chỉ xoá bộ đếm của trình duyệt đó: bộ đếm của tài khoản là của các lần thử từ nơi khác.
    _clear(counter)
    device_token = _remember_device(session, user, device, device_token, now)
    expired = or_(UserSession.last_seen_at < now - SESSION_IDLE, UserSession.created_at < now - SESSION_LIFETIME)
    session.execute(delete(UserSession).where(UserSession.user_id == user.id, expired))
    # 256 bit ngẫu nhiên; mỗi lần đăng nhập một token mới, không dùng lại token cũ.
    token = secrets.token_urlsafe(32)
    session.add(UserSession(user_id=user.id, token_hash=_token_hash(token), created_at=now, last_seen_at=now))
    record(session, user.id, "login")
    session.flush()
    return user, token, device_token


def session_user(session: Session, token: str, *, now: dt.datetime) -> AppUser | None:
    """Tài khoản của một phiên còn hiệu lực; ghi nhận rằng phiên vừa được dùng."""
    row = session.execute(
        select(UserSession, AppUser)
        .join(AppUser, AppUser.id == UserSession.user_id)
        .where(UserSession.token_hash == _token_hash(token))
    ).first()
    if row is None:
        return None
    stored, user = row
    if user.is_locked or now - stored.last_seen_at > SESSION_IDLE or now - stored.created_at > SESSION_LIFETIME:
        return None
    if now - stored.last_seen_at > TOUCH_EVERY:
        stored.last_seen_at = now
        session.flush()
    return user


def log_out(session: Session, token: str) -> None:
    """Xoá phiên ở server, để token không còn dùng được dù ai đó vẫn giữ cookie."""
    stored = session.scalar(select(UserSession).where(UserSession.token_hash == _token_hash(token)))
    if stored is None:
        return
    record(session, stored.user_id, "logout")
    session.delete(stored)
    session.flush()


def purge_stale(session: Session, *, now: dt.datetime, audit_retention: dt.timedelta) -> dict[str, int]:
    """Xoá phiên đã hết hạn và dòng nhật ký cũ hơn `audit_retention`; trả về số dòng đã xoá của mỗi loại.

    Phiên hết hạn vốn đã không dùng được; trước đây chúng chỉ bị xoá khi chính tài khoản đó đăng nhập lại.
    """
    if audit_retention <= dt.timedelta(0):
        raise ValueError("The audit log must be kept for some time; a retention of zero would erase all of it")
    expired = or_(UserSession.last_seen_at < now - SESSION_IDLE, UserSession.created_at < now - SESSION_LIFETIME)
    sessions = session.execute(delete(UserSession).where(expired)).rowcount
    audit_rows = session.execute(delete(AuditLog).where(AuditLog.at < now - audit_retention)).rowcount
    stale_devices = delete(TrustedDevice).where(TrustedDevice.last_used_at <= now - DEVICE_LIFETIME)
    devices = session.execute(stale_devices).rowcount
    session.flush()
    return {"sessions": sessions, "audit_rows": audit_rows, "devices": devices}


def change_password(
    session: Session,
    user_id: int,
    keep_token: str | None,
    *,
    current: str,
    new: str,
    now: dt.datetime,
    keep_device: str | None = None,
) -> None:
    """Người dùng tự đổi mật khẩu: phải đưa đúng mật khẩu hiện tại. Chỉ flush.

    Đổi xong, mọi phiên khác của tài khoản bị kết thúc; phiên mang `keep_token` được giữ. Mọi trình duyệt quen khác bị
    quên; trình duyệt mang `keep_device` được giữ (Phase 57). Lần sai được đếm như khi đăng nhập: vào bộ đếm của trình
    duyệt quen nếu `keep_device` là cookie hợp lệ của tài khoản, không thì vào bộ đếm của tài khoản; kẻ lạ giữ tài khoản
    phải chờ không chặn được chủ đổi mật khẩu trên trình duyệt quen. Ném `TooManyAttempts`,
    `WrongPassword` (lần sai đã được đếm: bên gọi phải commit), `WeakPassword` hoặc `SamePassword`.
    Bên gọi giữ `passwords.hashing_slot()` quanh lời gọi này, như với `log_in`.
    """
    user = _account(session, user_id)
    subject = f"user:{user.id}"
    device = _known_device(session, user, keep_device, now)
    counter: Counter = device if device is not None else user
    if _waiting(counter, now):
        # Đang khoá vì nhập sai nhiều lần: không thử mật khẩu, không đếm thêm, không kéo dài thời gian khoá.
        record(session, user.id, "password_change_refused", subject)
        session.flush()
        raise TooManyAttempts("Too many wrong passwords; try again later")
    if not verify_password(current, user.password_hash):
        _count_wrong_password(session, counter, user.id, now, "password_change_failed", subject)
        raise WrongPassword("The current password is wrong")
    check_policy(new)
    if same_password(new, current):
        raise SamePassword("The new password is the one already in use")

    user.password_hash = hash_password(new)
    _clear(user)
    if device is not None:
        _clear(device)
    others = delete(UserSession).where(UserSession.user_id == user.id)
    if keep_token:
        others = others.where(UserSession.token_hash != _token_hash(keep_token))
    session.execute(others)
    devices = delete(TrustedDevice).where(TrustedDevice.user_id == user.id)
    if keep_device:
        devices = devices.where(TrustedDevice.token_hash != _token_hash(keep_device))
    session.execute(devices)
    record(session, user.id, "password_changed", subject)
    session.flush()


def _account(session: Session, user_id: int) -> AppUser:
    """Tài khoản mang mã này, với dòng của nó đã được khoá và các cột được đọc lại sau khi có khoá.

    Session của request thường đã nạp chính tài khoản này từ trước (để biết ai đang gọi). Không đọc lại thì bộ đếm
    số lần sai và thời hạn khoá là của lúc chưa chờ khoá: các request chạy song song cùng đếm từ một số cũ.
    """
    locked_row = select(AppUser).where(AppUser.id == user_id).with_for_update(key_share=True)
    user = session.scalar(locked_row.execution_options(populate_existing=True))
    if user is None:
        raise UserNotFound(f"No account with id {user_id}")
    return user


def _unlock(session: Session, actor_id: int | None, user: AppUser) -> None:
    """Gỡ khoá do admin, thời gian chờ và bộ đếm của tài khoản (dòng đã được khoá) và của mọi trình duyệt quen của nó.
    Không có gì để gỡ thì không ghi nhật ký."""
    owned = select(TrustedDevice).where(TrustedDevice.user_id == user.id).with_for_update()
    devices = session.scalars(owned.execution_options(populate_existing=True)).all()
    counters: list[Counter] = [user, *devices]
    changed = user.is_locked or any(counter.failed_logins or counter.locked_until is not None for counter in counters)
    user.is_locked = False
    for counter in counters:
        _clear(counter)
    if changed:
        record(session, actor_id, "user_unlocked", f"user:{user.id}")


def set_locked(session: Session, actor: AppUser, user_id: int, *, locked: bool) -> None:
    """Admin khoá hoặc mở khoá một tài khoản. Chỉ flush.

    Khoá thì mọi phiên của tài khoản kết thúc ngay. Không khoá được admin cuối cùng còn dùng được (`LastAdmin`): mọi
    dòng admin bị khoá theo thứ tự `id` trước dòng của tài khoản, nên hai admin khoá nhau cùng lúc thì lần sau chờ lần
    trước, rồi thấy chỉ còn mình. Mở khoá gỡ cả thời gian chờ vì nhập sai, của tài khoản và mọi trình duyệt quen. Làm
    lại việc đã làm rồi thì không ghi thêm nhật ký.
    """
    admins: list[AppUser] = []
    if locked:
        every_admin = select(AppUser).where(AppUser.role == UserRole.ADMIN.value).order_by(AppUser.id)
        locked_admins = every_admin.with_for_update(key_share=True).execution_options(populate_existing=True)
        admins = list(session.scalars(locked_admins))
    user = _account(session, user_id)
    if locked and user.id == actor.id:
        raise CannotLockSelf("An administrator cannot lock the account in use")
    if locked:
        if user.role == UserRole.ADMIN.value and not user.is_locked:
            if not any(not admin.is_locked and admin.id != user.id for admin in admins):
                raise LastAdmin("Locking this account would leave no administrator able to log in")
        session.execute(delete(UserSession).where(UserSession.user_id == user.id))
        if not user.is_locked:
            user.is_locked = True
            record(session, actor.id, "user_locked", f"user:{user.id}")
    else:
        _unlock(session, actor.id, user)
    session.flush()


def unlock_by_email(session: Session, email: str) -> AppUser:
    """Lệnh `unlock-user` của CLI: như admin bấm "Mở khoá", người làm là dòng lệnh. Chỉ flush."""
    email = normalize_email(email)
    by_email = select(AppUser).where(AppUser.email == email).with_for_update(key_share=True)
    user = session.scalar(by_email.execution_options(populate_existing=True))
    if user is None:
        raise UserNotFound(f"No account for {email}")
    _unlock(session, None, user)
    session.flush()
    return user


def reset_password(session: Session, actor: AppUser, user_id: int, password: str) -> None:
    """Admin đặt mật khẩu mới cho một tài khoản khác; mọi phiên của tài khoản đó kết thúc. Chỉ flush.

    Việc khoá tạm vì nhập sai được gỡ, để mật khẩu mới dùng được ngay; việc khoá do admin thì giữ nguyên. Mọi trình
    duyệt quen bị quên (Phase 57): admin đặt lại mật khẩu thường vì mật khẩu cũ đã lộ.
    """
    user = _account(session, user_id)
    if user.id == actor.id:
        raise UseOwnPasswordForm("Change your own password with the form that asks for the current one")
    user.password_hash = hash_password(password)
    _clear(user)
    session.execute(delete(UserSession).where(UserSession.user_id == user.id))
    session.execute(delete(TrustedDevice).where(TrustedDevice.user_id == user.id))
    record(session, actor.id, "password_reset", f"user:{user.id}")
    session.flush()
