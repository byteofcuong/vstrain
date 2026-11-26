"""Đăng nhập, đăng xuất, và hai dependency kiểm tra quyền dùng chung cho mọi endpoint cần đăng nhập."""

import datetime as dt
from typing import Annotated

from fastapi import APIRouter, Cookie, Depends, Path, Response
from pydantic import Field
from sqlalchemy import select

from app.accounts import labs, passwords, service
from app.apimodel import ApiModel
from app.config import settings
from app.db import SessionDep
from app.errors import INVALID_PARAMETERS, ApiError
from app.models import AppUser, Lab, UserRole

router = APIRouter(prefix="/api/auth", tags=["auth"])
admin_router = APIRouter(prefix="/api/admin", tags=["admin"])

SESSION_COOKIE = "vs_session"
SessionToken = Annotated[str | None, Cookie(alias=SESSION_COOKIE)]
# Cookie của trình duyệt quen (Phase 57): chỉ gửi tới `/api/auth`, nơi đăng nhập và đổi mật khẩu đọc nó.
DEVICE_COOKIE = "vs_device"
DEVICE_PATH = "/api/auth"
DeviceToken = Annotated[str | None, Cookie(alias=DEVICE_COOKIE)]


class UserOut(ApiModel):
    """Những gì về một tài khoản được phép rời server. Không có chuỗi băm mật khẩu."""

    email: str
    display_name: str
    role: str
    lab_name: str | None = None  # phòng của tài khoản (Phase 58); admin có thể không có


def _user_out(session: SessionDep, user: AppUser) -> UserOut:
    name = labs.lab_names(session, {user.lab_id}).get(user.lab_id) if user.lab_id is not None else None
    return UserOut.model_validate(user).model_copy(update={"lab_name": name})


class Me(ApiModel):
    user: UserOut


class WhoIsHere(ApiModel):
    user: UserOut | None  # `null` là khách


class Credentials(ApiModel):
    email: str = Field(max_length=254)
    # Giới hạn ngay ở đây: chuỗi dài hơn mọi mật khẩu được nhận (kể cả ở dạng dấu rời) không tới được bước băm.
    password: str = Field(max_length=passwords.RAW_LIMIT)


class PasswordChange(ApiModel):
    current_password: str = Field(max_length=passwords.RAW_LIMIT)
    new_password: str = Field(max_length=passwords.RAW_LIMIT)


class AccountOut(ApiModel):
    """Một tài khoản như admin thấy nó. Không có chuỗi băm mật khẩu."""

    id: int
    email: str
    display_name: str
    role: str
    is_locked: bool
    created_at: dt.datetime
    # Lúc hết thời gian phải chờ vì nhập sai mật khẩu từ trình duyệt lạ (Phase 57); `null` khi không phải chờ.
    wait_until: dt.datetime | None = None
    lab_id: int | None = None
    lab_name: str | None = None


class AccountList(ApiModel):
    items: list[AccountOut]


class AccountIn(ApiModel):
    """Giới hạn ở đây chỉ chặn thứ quá cỡ; quy tắc thật nằm ở `service.account_problems`, mỗi lỗi một mã."""

    email: str = Field(max_length=1000)
    display_name: str = Field(max_length=1000)
    role: str = Field(max_length=100)
    password: str = Field(max_length=passwords.RAW_LIMIT)
    # Phòng của tài khoản (Phase 58): bắt buộc với người nộp, không bắt buộc với admin.
    lab_id: int | None = Field(default=None, ge=1, le=2**63 - 1)


class AccountEdit(ApiModel):
    """Sửa tài khoản (Phase 68): trường bỏ trống giữ nguyên. Quy tắc thật ở `service.update_user`."""

    email: str | None = Field(default=None, max_length=1000)
    display_name: str | None = Field(default=None, max_length=1000)


class LabIn(ApiModel):
    name: str = Field(max_length=1000)


class LabChoice(ApiModel):
    lab_id: int | None = Field(ge=1, le=2**63 - 1)


class LabOut(ApiModel):
    id: int
    name: str
    members: int = 0
    samples: int = 0


class LabList(ApiModel):
    items: list[LabOut]


class NewPassword(ApiModel):
    password: str = Field(max_length=passwords.RAW_LIMIT)


# Mã tài khoản là BIGINT: số lớn hơn thế bị từ chối ở đây, không tới được database.
UserId = Annotated[int, Path(ge=1, le=2**63 - 1)]


def _now() -> dt.datetime:
    return dt.datetime.now(dt.UTC)


def _session_user(session: SessionDep, token: str | None) -> AppUser | None:
    user = service.session_user(session, token, now=_now()) if token else None
    # Lưu lại lần dùng phiên vừa ghi nhận.
    session.commit()
    return user


def current_user(session: SessionDep, token: SessionToken = None) -> AppUser:
    """Tài khoản đang đăng nhập; 401 nếu không có phiên còn hiệu lực."""
    user = _session_user(session, token)
    if user is None:
        raise ApiError(401, "NOT_AUTHENTICATED", "Log in to use this")
    return user


CurrentUser = Annotated[AppUser, Depends(current_user)]


def require_admin(user: CurrentUser) -> AppUser:
    if user.role != UserRole.ADMIN.value:
        raise ApiError(403, "FORBIDDEN", "Only an administrator can do this")
    return user


AdminUser = Annotated[AppUser, Depends(require_admin)]


@router.post("/login")
def login(body: Credentials, response: Response, session: SessionDep, device: DeviceToken = None) -> Me:
    try:
        # Giữ một chỗ băm cho cả lần đăng nhập, từ trước câu truy vấn đầu tiên tới sau khi commit. Lần đang chờ
        # tới lượt chưa mở transaction nên không giữ kết nối database, và số lần cùng chờ khoá của một dòng
        # tài khoản không vượt quá số chỗ chạy.
        with passwords.hashing_slot():
            result = service.log_in(session, body.email, body.password, now=_now(), device_token=device)
            # Commit cả khi thất bại: số lần sai phải được lưu thì giới hạn số lần thử mới có nghĩa.
            session.commit()
    except passwords.TooBusy:
        # Quá nhiều lần đăng nhập cùng lúc: từ chối ngay, không tính là một lần sai, chưa có gì được ghi.
        raise ApiError(503, "LOGIN_BUSY", "Too many logins are being checked; try again in a moment") from None
    if result is None:
        raise ApiError(
            401, "INVALID_CREDENTIALS", "Wrong email or password, or the account is locked after too many attempts"
        )
    user, token, device_token = result
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=int(service.SESSION_LIFETIME.total_seconds()),
        httponly=True,  # JavaScript của trang không đọc được token
        samesite="lax",  # trang khác không gửi kèm được cookie trong request ghi
        secure=settings.cookie_secure,
        path="/",
    )
    response.set_cookie(
        DEVICE_COOKIE,
        device_token,
        max_age=int(service.DEVICE_LIFETIME.total_seconds()),
        httponly=True,
        samesite="strict",  # chỉ đi kèm request từ chính trang này
        secure=settings.cookie_secure,
        path=DEVICE_PATH,
    )
    return Me(user=_user_out(session, user))


@router.post("/logout", status_code=204)
def logout(response: Response, session: SessionDep, token: SessionToken = None) -> None:
    if token:
        service.log_out(session, token)
        session.commit()
    response.delete_cookie(SESSION_COOKIE, path="/", httponly=True, samesite="lax", secure=settings.cookie_secure)


@router.get("/me")
def me(user: CurrentUser, session: SessionDep) -> Me:
    return Me(user=_user_out(session, user))


@router.get("/session")
def who_is_here(session: SessionDep, token: SessionToken = None) -> WhoIsHere:
    """Ai đang dùng trang: tài khoản đang đăng nhập, hoặc `null` với khách.

    Trang nào mở ra cũng hỏi câu này, và với khách thì không có gì sai: câu trả lời là 200. Dùng `/me` cho việc
    đó thì trình duyệt ghi một dòng lỗi 401 vào console của mọi người xem. Endpoint này không thay cho việc kiểm
    tra quyền; mỗi endpoint cần đăng nhập vẫn tự kiểm tra.
    """
    user = _session_user(session, token)
    return WhoIsHere(user=_user_out(session, user) if user else None)


def _problem(field: str, code: str, message: str) -> ApiError:
    return ApiError(422, "VALIDATION_ERROR", INVALID_PARAMETERS, [{"field": field, "code": code, "message": message}])


_BUSY = (503, "LOGIN_BUSY", "Too many passwords are being checked; try again in a moment")


@router.post("/password", status_code=204)
def change_password(
    body: PasswordChange,
    user: CurrentUser,
    session: SessionDep,
    token: SessionToken = None,
    device: DeviceToken = None,
) -> None:
    """Đổi mật khẩu của chính mình. Cần mật khẩu hiện tại; đổi xong, các phiên khác và các trình duyệt quen khác của
    tài khoản bị quên."""
    try:
        # Giữ một chỗ băm quanh cả việc này, như với đăng nhập: hàng chờ khoá dòng tài khoản cũng nằm trong trần.
        with passwords.hashing_slot():
            try:
                service.change_password(
                    session,
                    user.id,
                    token,
                    current=body.current_password,
                    new=body.new_password,
                    now=_now(),
                    keep_device=device,
                )
            except (service.WrongPassword, service.TooManyAttempts):
                # Lần nhập sai phải được lưu thì bộ đếm mới có nghĩa. Lỗi nào khác thì không commit gì.
                session.commit()
                raise
            session.commit()
    except passwords.TooBusy:
        raise ApiError(*_BUSY) from None
    except service.TooManyAttempts:
        raise ApiError(429, "TOO_MANY_ATTEMPTS", "Too many wrong passwords; try again in a while") from None
    except service.WrongPassword:
        raise ApiError(403, "WRONG_PASSWORD", "The current password is wrong") from None
    except passwords.WeakPassword as error:
        raise _problem("newPassword", "WEAK_PASSWORD", str(error)) from None
    except service.SamePassword as error:
        raise _problem("newPassword", "SAME_PASSWORD", str(error)) from None


@admin_router.get("/users")
def list_users(_admin: AdminUser, session: SessionDep) -> AccountList:
    now = _now()

    users = list(session.scalars(select(AppUser).order_by(AppUser.email)))
    names = labs.lab_names(session, {user.lab_id for user in users})

    def out(user: AppUser) -> AccountOut:
        return _account_out(user, names).model_copy(update={"wait_until": _waiting(user, now)})

    return AccountList(items=[out(user) for user in users])


def _waiting(user: AppUser, now: dt.datetime) -> dt.datetime | None:
    return user.locked_until if user.locked_until is not None and user.locked_until > now else None


def _account_out(user: AppUser, names: dict[int, str]) -> AccountOut:
    return AccountOut.model_validate(user).model_copy(update={"lab_name": names.get(user.lab_id)})


@admin_router.post("/users", status_code=201)
def create_user(body: AccountIn, admin: AdminUser, session: SessionDep) -> AccountOut:
    """Tạo một tài khoản với mật khẩu ban đầu do admin đặt; người dùng tự đổi sau lần đăng nhập đầu."""
    problems = service.account_problems(
        email=body.email, display_name=body.display_name, role=body.role, password=body.password
    )
    if body.lab_id is None and body.role == UserRole.SUBMITTER.value:
        problems.append(("labId", "LAB_REQUIRED"))
    elif body.lab_id is not None and session.get(Lab, body.lab_id) is None:
        problems.append(("labId", "UNKNOWN_LAB"))
    if problems:
        details = [{"field": field, "code": code, "message": "Not acceptable"} for field, code in problems]
        raise ApiError(422, "VALIDATION_ERROR", INVALID_PARAMETERS, details)
    try:
        user = service.create_user(
            session,
            email=body.email,
            display_name=body.display_name,
            password=body.password,
            role=body.role,
            created_by=admin.id,
            lab_id=body.lab_id,
        )
    except labs.LabNotFound:
        raise _problem("labId", "UNKNOWN_LAB", "No lab with this id") from None
    except service.EmailTaken:
        raise ApiError(409, "EMAIL_TAKEN", "There is already an account for this email") from None
    except passwords.TooBusy:
        raise ApiError(*_BUSY) from None
    session.commit()
    return _account_out(user, labs.lab_names(session, {user.lab_id}))


@admin_router.patch("/users/{user_id}")
def edit_user(user_id: UserId, body: AccountEdit, admin: AdminUser, session: SessionDep) -> AccountOut:
    """Sửa tên và email của một tài khoản (Phase 68, G11). Phiên của tài khoản giữ nguyên."""
    try:
        user = service.update_user(session, admin, user_id, display_name=body.display_name, email=body.email)
    except service.InvalidAccount as error:
        details = [{"field": field, "code": code, "message": "Not acceptable"} for field, code in error.problems]
        raise ApiError(422, "VALIDATION_ERROR", INVALID_PARAMETERS, details) from None
    except service.UserNotFound:
        raise ApiError(404, "USER_NOT_FOUND", "No account with this id") from None
    except service.EmailTaken:
        raise ApiError(409, "EMAIL_TAKEN", "There is already an account for this email") from None
    session.commit()
    out = _account_out(user, labs.lab_names(session, {user.lab_id}))
    return out.model_copy(update={"wait_until": _waiting(user, _now())})


def _set_locked(session: SessionDep, admin: AppUser, user_id: int, *, locked: bool) -> None:
    try:
        service.set_locked(session, admin, user_id, locked=locked)
    except service.UserNotFound:
        raise ApiError(404, "USER_NOT_FOUND", "No account with this id") from None
    except service.CannotLockSelf:
        raise ApiError(409, "CANNOT_LOCK_SELF", "You cannot lock the account you are using") from None
    except service.LastAdmin:
        raise ApiError(409, "LAST_ADMIN", "Locking this account would leave no administrator able to log in") from None
    session.commit()


@admin_router.post("/users/{user_id}/lock", status_code=204)
def lock_user(user_id: UserId, admin: AdminUser, session: SessionDep) -> None:
    """Khoá một tài khoản: nó không đăng nhập được nữa, và mọi phiên của nó kết thúc ngay."""
    _set_locked(session, admin, user_id, locked=True)


@admin_router.post("/users/{user_id}/unlock", status_code=204)
def unlock_user(user_id: UserId, admin: AdminUser, session: SessionDep) -> None:
    """Mở khoá một tài khoản; cũng gỡ thời gian chờ vì nhập sai, của tài khoản và mọi trình duyệt quen của nó."""
    _set_locked(session, admin, user_id, locked=False)


@admin_router.post("/users/{user_id}/password", status_code=204)
def reset_password(user_id: UserId, body: NewPassword, admin: AdminUser, session: SessionDep) -> None:
    """Đặt mật khẩu mới cho một tài khoản khác; mọi phiên của tài khoản đó kết thúc."""
    try:
        service.reset_password(session, admin, user_id, body.password)
    except service.UserNotFound:
        raise ApiError(404, "USER_NOT_FOUND", "No account with this id") from None
    except service.UseOwnPasswordForm:
        raise ApiError(
            409, "USE_OWN_PASSWORD_FORM", "Change your own password with the form that asks for the current one"
        ) from None
    except passwords.WeakPassword as error:
        raise _problem("password", "WEAK_PASSWORD", str(error)) from None
    except passwords.TooBusy:
        raise ApiError(*_BUSY) from None
    session.commit()


# Mã phòng là BIGINT, như mã tài khoản.
LabId = Annotated[int, Path(ge=1, le=2**63 - 1)]


@admin_router.post("/users/{user_id}/lab", status_code=204)
def set_user_lab(user_id: UserId, body: LabChoice, admin: AdminUser, session: SessionDep) -> None:
    """Chuyển một tài khoản sang phòng khác (Phase 58). Mẫu ở lại phòng cũ; chỉ admin mới được không có phòng."""
    try:
        labs.set_user_lab(session, admin, user_id, body.lab_id)
    except service.UserNotFound:
        raise ApiError(404, "USER_NOT_FOUND", "No account with this id") from None
    except labs.LabRequired:
        raise _problem("labId", "LAB_REQUIRED", "A submitter must belong to a lab") from None
    except labs.LabNotFound:
        raise _problem("labId", "UNKNOWN_LAB", "No lab with this id") from None
    session.commit()


@admin_router.get("/labs")
def list_labs(_admin: AdminUser, session: SessionDep) -> LabList:
    """Mọi phòng xét nghiệm, kèm số tài khoản và số mẫu đã nộp."""
    return LabList(items=[LabOut.model_validate(lab, from_attributes=True) for lab in labs.list_labs(session)])


def _lab_problem(error: Exception) -> ApiError:
    if isinstance(error, labs.InvalidLabName):
        return _problem("name", "INVALID_LAB_NAME", str(error))
    return ApiError(409, "LAB_TAKEN", "There is already a lab with this name")


@admin_router.post("/labs", status_code=201)
def create_lab(body: LabIn, admin: AdminUser, session: SessionDep) -> LabOut:
    """Thêm một phòng xét nghiệm. Tên là thông tin công khai: nó đi vào bản publish cùng mẫu của phòng."""
    try:
        lab = labs.create_lab(session, admin.id, body.name)
    except (labs.InvalidLabName, labs.LabTaken) as error:
        raise _lab_problem(error) from None
    session.commit()
    return LabOut(id=lab.id, name=lab.name)


@admin_router.post("/labs/{lab_id}/name")
def rename_lab(lab_id: LabId, body: LabIn, admin: AdminUser, session: SessionDep) -> LabOut:
    """Đổi tên một phòng; các cây có mẫu của phòng được xếp publish lại để mang tên mới (cây không bị dựng lại)."""
    try:
        lab = labs.rename_lab(session, admin, lab_id, body.name)
    except labs.LabNotFound:
        raise ApiError(404, "LAB_NOT_FOUND", "No lab with this id") from None
    except (labs.InvalidLabName, labs.LabTaken) as error:
        raise _lab_problem(error) from None
    session.commit()
    # Cùng số tài khoản và số mẫu như danh sách (review pha 2 của Phase 58, phát hiện 5).
    (summary,) = [one for one in labs.list_labs(session) if one.id == lab.id]
    return LabOut.model_validate(summary, from_attributes=True)


@admin_router.delete("/labs/{lab_id}", status_code=204)
def delete_lab(lab_id: LabId, admin: AdminUser, session: SessionDep) -> None:
    """Xoá một phòng tạo nhầm (Phase 68, G11): chỉ phòng không còn tài khoản nào và chưa từng nộp mẫu."""
    try:
        labs.delete_lab(session, admin, lab_id)
    except labs.LabNotFound:
        raise ApiError(404, "LAB_NOT_FOUND", "No lab with this id") from None
    except labs.LabInUse:
        raise ApiError(409, "LAB_IN_USE", "This lab still has accounts or samples") from None
    session.commit()
