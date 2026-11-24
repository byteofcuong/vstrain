"""Thời gian chờ tăng dần, trình duyệt quen, mở khoá, admin cuối cùng (Phase 57, `specs/SPEC-khoa-tai-khoan.md`)."""

import argparse
import contextlib
import datetime as dt
import hashlib
import threading
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import sessionmaker

from app import cli
from app.accounts import passwords, service
from app.models import AppUser, AuditLog, TrustedDevice, UserSession

EMAIL = "lab@example.org"
OTHER = "khac@example.org"
PASSWORD = "mật khẩu đủ dài"
WRONG = "sai mật khẩu rồi"
DEVICE = "vs_device"
BROWSER = {"X-Requested-With": "vstrain"}
T0 = dt.datetime(2026, 11, 5, 9, 0, tzinfo=dt.UTC)
MINUTE = dt.timedelta(minutes=1)


@pytest.fixture(autouse=True)
def cheap_hashing(monkeypatch):
    monkeypatch.setattr(passwords, "N", 2**10)
    service.unknown_email_hash.cache_clear()
    yield
    service.unknown_email_hash.cache_clear()


@pytest.fixture
def user(session) -> AppUser:
    return service.create_user(session, email=EMAIL, display_name="Phòng xét nghiệm A", password=PASSWORD)


@pytest.fixture
def admin(session) -> AppUser:
    return service.create_user(
        session, email="admin@example.org", display_name="Quản trị", password=PASSWORD, role="admin"
    )


@contextlib.contextmanager
def browser():
    """Một trình duyệt khác, chưa có cookie nào; dùng chung session của test qua `dependency_overrides` của `client`."""
    from app.main import app

    with TestClient(app) as other:
        yield other


def log_in(client, email: str = EMAIL, password: str = PASSWORD):
    return client.post("/api/auth/login", json={"email": email, "password": password}, headers=BROWSER)


def attempt(session, password: str, now: dt.datetime, device: str | None = None, email: str = EMAIL):
    return service.log_in(session, email, password, now=now, device_token=device)


def reloaded(session, user: AppUser) -> AppUser:
    session.expire_all()
    return session.get(AppUser, user.id)


# --- K1: lịch chờ ---


def test_the_wait_after_each_wrong_password_grows_from_the_fifth_and_stops_at_fifteen_minutes():
    waits = [service.wait_after(failures) for failures in range(1, 11)]

    assert waits == [dt.timedelta(minutes=m) for m in (0, 0, 0, 0, 1, 2, 4, 8, 15, 15)]
    assert service.wait_after(10_000) == dt.timedelta(minutes=15)


def test_each_wrong_password_after_a_wait_waits_twice_as_long(session, user):
    for _ in range(5):
        assert attempt(session, WRONG, T0) is None
    assert reloaded(session, user).locked_until == T0 + MINUTE

    later = T0 + MINUTE + dt.timedelta(seconds=1)
    assert attempt(session, WRONG, later) is None
    stored = reloaded(session, user)
    assert (stored.failed_logins, stored.locked_until) == (6, later + 2 * MINUTE)

    # Hết thời gian chờ: mật khẩu đúng vào được, và chuỗi về 0.
    assert attempt(session, PASSWORD, later + 2 * MINUTE) is not None
    stored = reloaded(session, user)
    assert (stored.failed_logins, stored.last_failed_at, stored.locked_until) == (0, None, None)


# --- K2: trong lúc chờ ---


def test_while_waiting_even_the_right_password_is_refused_and_nothing_moves(session, user):
    for _ in range(5):
        attempt(session, WRONG, T0)
    before = reloaded(session, user)
    snapshot = (before.failed_logins, before.last_failed_at, before.locked_until)

    for password in (WRONG, PASSWORD, WRONG):
        assert attempt(session, password, T0 + dt.timedelta(seconds=30)) is None

    after = reloaded(session, user)
    assert (after.failed_logins, after.last_failed_at, after.locked_until) == snapshot
    assert session.scalar(select(func.count()).select_from(UserSession)) == 0
    assert session.scalar(select(func.count()).select_from(TrustedDevice)) == 0


def test_every_kind_of_failure_answers_the_same_and_checks_one_password(client, session, user, admin, monkeypatch):
    checked = []
    real = service.verify_password

    def counting(password, stored):
        checked.append(1)
        return real(password, stored)

    monkeypatch.setattr(service, "verify_password", counting)
    answers = {}

    def failure(name, response):
        answers[name] = (response.status_code, response.json(), sorted(response.headers.keys()), len(checked))
        checked.clear()

    with browser() as known, browser() as stranger:
        # Trình duyệt quen đăng nhập đúng trước khi kẻ lạ thử sai.
        assert log_in(known).status_code == 200
        checked.clear()
        failure("unknown email", log_in(stranger, email="khong-ai@example.org"))
        failure("wrong password", log_in(stranger, password=WRONG))
        for _ in range(4):
            log_in(stranger, password=WRONG)
        checked.clear()
        failure("waiting, right password", log_in(stranger))
        failure("waiting, wrong password", log_in(stranger, password=WRONG))
        stranger.cookies.set(DEVICE, "cookie-bia-dat", path="/api/auth")
        failure("made-up device cookie", log_in(stranger))
        failure("known browser, wrong password", log_in(known, password=WRONG))
        for _ in range(4):
            log_in(known, password=WRONG)
        checked.clear()
        failure("known browser waiting, right password", log_in(known))
    admin_locked = service.create_user(session, email=OTHER, display_name="Bị khoá", password=PASSWORD)
    admin_locked.is_locked = True
    session.flush()
    with browser() as other:
        failure("locked by an admin", log_in(other, email=OTHER))

    first = next(iter(answers.values()))
    assert first[0] == 401 and first[3] == 1
    assert {name: answer for name, answer in answers.items() if answer != first} == {}
    assert all("set-cookie" not in answer[2] for answer in answers.values())


def test_wrong_passwords_sent_at_the_same_moment_are_all_counted_and_stop_at_the_wait(engine):
    from app.main import app

    sessions = sessionmaker(bind=engine, expire_on_commit=False)
    with sessions.begin() as setup:
        service.create_user(setup, email=EMAIL, display_name="Phòng xét nghiệm A", password=PASSWORD)
    start = threading.Barrier(7)
    answers = []

    def one() -> None:
        with TestClient(app) as stranger:
            start.wait()
            answers.append(log_in(stranger, password=WRONG).status_code)

    try:
        threads = [threading.Thread(target=one) for _ in range(7)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        with sessions() as check:
            stored = check.scalar(select(AppUser).where(AppUser.email == EMAIL))
            assert answers == [401] * 7
            # Năm lần đầu được đếm; hai lần sau tới trong lúc chờ nên không đếm.
            assert stored.failed_logins == 5
            assert stored.locked_until is not None
    finally:
        with engine.begin() as connection:
            connection.execute(text("TRUNCATE app_user, audit_log, lab CASCADE"))


# --- K3: chuỗi về 0 ---


@pytest.mark.parametrize(("quiet", "counted"), [(dt.timedelta(hours=24), 5), (dt.timedelta(hours=24, seconds=1), 1)])
def test_a_day_without_a_wrong_password_starts_the_count_again(session, user, quiet, counted):
    for _ in range(4):
        attempt(session, WRONG, T0)

    attempt(session, WRONG, T0 + quiet)

    assert reloaded(session, user).failed_logins == counted


def test_a_good_login_clears_the_count_of_the_account(session, user):
    for _ in range(4):
        attempt(session, WRONG, T0)

    assert attempt(session, PASSWORD, T0) is not None

    stored = reloaded(session, user)
    assert (stored.failed_logins, stored.last_failed_at, stored.locked_until) == (0, None, None)


# --- K4: cookie của trình duyệt quen ---


def test_a_good_login_gives_the_browser_a_device_cookie_kept_only_as_a_hash(client, session, user):
    response = log_in(client)

    cookies = [header for name, header in response.headers.multi_items() if name == "set-cookie"]
    device = next(header for header in cookies if header.startswith(f"{DEVICE}="))
    token = device.split(";")[0].split("=", 1)[1]
    attributes = {part.strip().lower() for part in device.split(";")[1:]}
    assert {"httponly", "samesite=strict", "path=/api/auth", "max-age=15552000"} <= attributes
    assert len(token) >= 43
    stored = session.scalars(select(TrustedDevice)).all()
    assert [(row.user_id, row.token_hash) for row in stored] == [(user.id, hashlib.sha256(token.encode()).hexdigest())]
    assert token not in repr(session.execute(select(AuditLog.detail)).all())


def test_a_known_browser_keeps_its_row_and_its_token(client, session, user):
    first = log_in(client).cookies[DEVICE]
    second = log_in(client).cookies[DEVICE]

    assert first == second
    assert session.scalar(select(func.count()).select_from(TrustedDevice)) == 1


def test_an_account_keeps_at_most_ten_browsers_the_most_recently_used(session, user):
    tokens = []
    for minute in range(10):
        _, _, token = attempt(session, PASSWORD, T0 + minute * MINUTE)
        tokens.append(token)
    # Trình duyệt đầu tiên được dùng lại: nó thành trình duyệt mới dùng nhất, và dùng lại thì không thêm dòng.
    assert attempt(session, PASSWORD, T0 + 15 * MINUTE, device=tokens[0])[2] == tokens[0]
    attempt(session, PASSWORD, T0 + 16 * MINUTE)
    attempt(session, PASSWORD, T0 + 17 * MINUTE)

    kept = set(session.scalars(select(TrustedDevice.token_hash)))
    assert len(kept) == 10

    def digest(token: str) -> str:
        return hashlib.sha256(token.encode()).hexdigest()

    assert digest(tokens[0]) in kept
    assert {digest(token) for token in tokens[1:3]}.isdisjoint(kept)
    assert {digest(token) for token in tokens[3:]} <= kept


def test_logins_at_the_same_moment_still_leave_ten_browsers(engine):
    from app.main import app

    sessions = sessionmaker(bind=engine, expire_on_commit=False)
    with sessions.begin() as setup:
        service.create_user(setup, email=EMAIL, display_name="Phòng xét nghiệm A", password=PASSWORD)
    start = threading.Barrier(12)
    answers = []

    def one() -> None:
        with TestClient(app) as fresh:
            start.wait()
            answers.append(log_in(fresh).status_code)

    try:
        threads = [threading.Thread(target=one) for _ in range(12)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        with sessions() as check:
            assert sorted(answers) == [200] * 12
            assert check.scalar(select(func.count()).select_from(TrustedDevice)) == 10
    finally:
        with engine.begin() as connection:
            connection.execute(text("TRUNCATE app_user, audit_log, lab CASCADE"))


def test_a_browser_unused_for_180_days_is_a_stranger_and_is_swept_away(session, user):
    _, _, token = attempt(session, PASSWORD, T0)
    for _ in range(5):
        attempt(session, WRONG, T0 + MINUTE)  # tài khoản đang chờ

    late = T0 + dt.timedelta(days=180, minutes=2)
    assert attempt(session, PASSWORD, late - dt.timedelta(days=1), device=token) is not None
    session.execute(text("UPDATE trusted_device SET last_used_at = :at"), {"at": T0})
    for _ in range(5):
        attempt(session, WRONG, late)  # tài khoản lại đang chờ
    # Cookie quá hạn thì như không có: lần thử dùng bộ đếm của tài khoản, đang chờ.
    assert attempt(session, PASSWORD, late, device=token) is None

    removed = service.purge_stale(session, now=late, audit_retention=dt.timedelta(days=365))
    assert removed["devices"] == 1
    assert session.scalar(select(func.count()).select_from(TrustedDevice)) == 0


# --- K5: trình duyệt quen khi tài khoản đang bị dò ---


def test_the_owner_on_a_known_browser_gets_in_while_strangers_make_the_account_wait(client, session, user):
    assert log_in(client).status_code == 200
    with browser() as stranger:
        for _ in range(5):
            log_in(stranger, password=WRONG)
        assert log_in(stranger).status_code == 401
    waiting = reloaded(session, user)
    snapshot = (waiting.failed_logins, waiting.last_failed_at, waiting.locked_until)

    assert log_in(client).status_code == 200

    # Bộ đếm của tài khoản còn nguyên: kẻ dò không được bắt đầu lại từ 0 nhờ lần đăng nhập của chủ.
    after = reloaded(session, user)
    assert (after.failed_logins, after.last_failed_at, after.locked_until) == snapshot


def test_wrong_passwords_on_a_known_browser_make_only_that_browser_wait(client, session, user):
    assert log_in(client).status_code == 200
    for _ in range(5):
        assert log_in(client, password=WRONG).status_code == 401

    assert log_in(client).status_code == 401
    stored = reloaded(session, user)
    assert (stored.failed_logins, stored.locked_until) == (0, None)
    (device,) = session.scalars(select(TrustedDevice)).all()
    assert device.failed_logins == 5 and device.locked_until is not None
    with browser() as elsewhere:
        assert log_in(elsewhere).status_code == 200


def test_the_cookie_of_another_account_counts_for_the_account_tried(session, user):
    service.create_user(session, email=OTHER, display_name="Khác", password=PASSWORD)
    _, _, others = attempt(session, PASSWORD, T0, email=OTHER)

    for _ in range(5):
        attempt(session, WRONG, T0, device=others)

    assert reloaded(session, user).failed_logins == 5
    assert attempt(session, PASSWORD, T0 + dt.timedelta(seconds=10), device=others) is None
    # Đúng mật khẩu sau khi hết chờ: tài khoản nhận một trình duyệt quen mới, không dùng lại cookie của người kia.
    _, _, fresh = attempt(session, PASSWORD, T0 + 2 * MINUTE, device=others)
    assert fresh != others


def test_a_failed_login_never_makes_a_browser_known(session, user):
    attempt(session, WRONG, T0, device="cookie-bia-dat")
    attempt(session, WRONG, T0)

    assert session.scalar(select(func.count()).select_from(TrustedDevice)) == 0


# --- K6: đổi mật khẩu ---


def change(client, current: str, new: str = "một mật khẩu mới khá dài"):
    body = {"currentPassword": current, "newPassword": new}
    return client.post("/api/auth/password", json=body, headers=BROWSER)


def test_wrong_passwords_at_the_change_form_of_a_known_browser_count_for_that_browser(client, session, user):
    # Review pha 2, phát hiện 2: như đăng nhập, form đổi mật khẩu của trình duyệt quen dùng bộ đếm của trình duyệt ấy.
    assert log_in(client).status_code == 200
    for _ in range(5):
        assert change(client, WRONG).status_code == 403

    assert change(client, PASSWORD).status_code == 429
    assert log_in(client).status_code == 401
    assert reloaded(session, user).failed_logins == 0
    with browser() as elsewhere:
        assert log_in(elsewhere).status_code == 200


def test_strangers_making_the_account_wait_do_not_stop_the_owner_changing_the_password(client, session, user):
    assert log_in(client).status_code == 200
    with browser() as stranger:
        for _ in range(5):
            log_in(stranger, password=WRONG)

    assert change(client, PASSWORD).status_code == 204


def test_without_a_known_browser_the_change_form_counts_for_the_account(client, session, user):
    assert log_in(client).status_code == 200
    client.cookies.delete(DEVICE)
    for _ in range(5):
        assert change(client, WRONG).status_code == 403

    assert change(client, PASSWORD).status_code == 429
    assert reloaded(session, user).failed_logins == 5
    with browser() as stranger:
        assert log_in(stranger).status_code == 401


def test_changing_the_password_forgets_every_other_known_browser(client, session, user):
    with browser() as old:
        assert log_in(old).status_code == 200
    assert log_in(client).status_code == 200
    mine = client.cookies[DEVICE]

    assert change(client, PASSWORD).status_code == 204

    kept = session.scalars(select(TrustedDevice.token_hash)).all()
    assert kept == [hashlib.sha256(mine.encode()).hexdigest()]


def test_a_password_set_by_an_administrator_forgets_every_known_browser(session, user, admin):
    attempt(session, PASSWORD, T0)
    attempt(session, PASSWORD, T0)

    service.reset_password(session, admin, user.id, "một mật khẩu mới khá dài")

    assert session.scalar(select(func.count()).select_from(TrustedDevice)) == 0


# --- K7: mở khoá ---


def waiting_everywhere(session, user) -> str:
    _, _, token = attempt(session, PASSWORD, T0)
    for _ in range(5):
        attempt(session, WRONG, T0)
        attempt(session, WRONG, T0, device=token)
    stored = reloaded(session, user)
    assert stored.locked_until is not None
    assert session.scalar(select(TrustedDevice.locked_until)) is not None
    return token


def cleared(session, user) -> bool:
    stored = reloaded(session, user)
    devices = session.scalars(select(TrustedDevice)).all()
    return (
        not stored.is_locked
        and (stored.failed_logins, stored.last_failed_at, stored.locked_until) == (0, None, None)
        and all((d.failed_logins, d.last_failed_at, d.locked_until) == (0, None, None) for d in devices)
    )


def test_an_administrator_unlocking_clears_every_wait_of_the_account(client, session, user, admin):
    waiting_everywhere(session, user)
    user.is_locked = True
    session.flush()
    with browser() as boss:
        assert log_in(boss, email="admin@example.org").status_code == 200
        assert boss.post(f"/api/admin/users/{user.id}/unlock", headers=BROWSER).status_code == 204

    assert cleared(session, user)
    assert session.execute(select(AuditLog.actor_id, AuditLog.action)).all()[-1] == (admin.id, "user_unlocked")


def test_the_unlock_command_clears_every_wait_and_says_it_did(session, user, monkeypatch, capsys):
    waiting_everywhere(session, user)
    monkeypatch.setattr(cli, "SessionLocal", SimpleNamespace(begin=lambda: contextlib.nullcontext(session)))

    cli.run_unlock_user(argparse.Namespace(email="  LAB@example.org "))

    assert cleared(session, user)
    assert session.execute(select(AuditLog.actor_id, AuditLog.action, AuditLog.subject)).all()[-1] == (
        None,
        "user_unlocked",
        f"user:{user.id}",
    )
    assert EMAIL in capsys.readouterr().out


def test_the_unlock_command_refuses_an_email_without_an_account(session, monkeypatch):
    monkeypatch.setattr(cli, "SessionLocal", SimpleNamespace(begin=lambda: contextlib.nullcontext(session)))
    before = session.scalar(select(func.count()).select_from(AuditLog))

    with pytest.raises(SystemExit) as stopped:
        cli.run_unlock_user(argparse.Namespace(email="khong-ai@example.org"))

    assert stopped.value.code not in (0, None)
    assert session.scalar(select(func.count()).select_from(AuditLog)) == before


# --- K8: danh sách tài khoản ---


def test_the_list_of_accounts_says_until_when_an_account_waits(client, session, user, admin):
    with browser() as stranger:
        for _ in range(5):
            log_in(stranger, password=WRONG)
    with browser() as boss:
        log_in(boss, email="admin@example.org")
        items = {item["email"]: item for item in boss.get("/api/admin/users").json()["items"]}

    waiting = items[EMAIL]["waitUntil"]
    assert waiting is not None and dt.datetime.fromisoformat(waiting) > dt.datetime.now(dt.UTC)
    assert items["admin@example.org"]["waitUntil"] is None
    assert "tokenHash" not in repr(items) and "passwordHash" not in repr(items)


def test_a_wait_that_has_passed_is_not_shown(client, session, user, admin):
    user.locked_until = dt.datetime.now(dt.UTC) - dt.timedelta(seconds=1)
    session.flush()
    with browser() as boss:
        log_in(boss, email="admin@example.org")
        items = {item["email"]: item for item in boss.get("/api/admin/users").json()["items"]}

    assert items[EMAIL]["waitUntil"] is None


# --- K9: admin cuối cùng ---


def test_the_last_administrator_still_able_to_log_in_cannot_be_locked(session, admin):
    second = service.create_user(
        session, email="admin2@example.org", display_name="Hai", password=PASSWORD, role="admin"
    )
    stale_view_of_second = session.get(AppUser, second.id)

    service.set_locked(session, admin, second.id, locked=True)
    # Admin thứ hai, với cái nhìn cũ về chính mình (request của nó đã bắt đầu trước), khoá admin thứ nhất.
    with pytest.raises(service.LastAdmin):
        service.set_locked(session, stale_view_of_second, admin.id, locked=True)

    assert reloaded(session, admin).is_locked is False


def test_locking_an_account_that_is_not_an_administrator_is_never_refused_as_the_last_one(session, user, admin):
    service.set_locked(session, admin, user.id, locked=True)

    assert reloaded(session, user).is_locked is True


def test_the_api_answers_409_for_the_last_administrator(client, session, admin, monkeypatch):
    second = service.create_user(
        session, email="admin2@example.org", display_name="Hai", password=PASSWORD, role="admin"
    )
    second.is_locked = True
    session.flush()

    def refuse(*_args, **_kwargs):
        raise service.LastAdmin("The last administrator cannot be locked")

    monkeypatch.setattr(service, "set_locked", refuse)
    with browser() as boss:
        log_in(boss, email="admin@example.org")
        response = boss.post(f"/api/admin/users/{second.id}/lock", headers=BROWSER)

    assert (response.status_code, response.json()["error"]["code"]) == (409, "LAST_ADMIN")


def test_two_administrators_locking_each_other_at_the_same_moment_leave_one_of_them(engine, monkeypatch):
    sessions = sessionmaker(bind=engine, expire_on_commit=False)
    with sessions.begin() as setup:
        first = service.create_user(setup, email="a1@example.org", display_name="A1", password=PASSWORD, role="admin")
        second = service.create_user(setup, email="a2@example.org", display_name="A2", password=PASSWORD, role="admin")
    # Cả hai bên cùng đi tới lúc ghi nhật ký rồi mới commit, nếu không có gì bắt bên sau chờ bên trước.
    meet = threading.Barrier(2)
    real_record = service.record

    def record(session, actor_id, action, *args, **kwargs):
        if action == "user_locked":
            with contextlib.suppress(threading.BrokenBarrierError):
                meet.wait(timeout=1)
        return real_record(session, actor_id, action, *args, **kwargs)

    monkeypatch.setattr(service, "record", record)
    outcomes = {}

    def lock(actor_id: int, target_id: int) -> None:
        with sessions() as own:
            actor = own.get(AppUser, actor_id)
            try:
                service.set_locked(own, actor, target_id, locked=True)
                own.commit()
                outcomes[actor_id] = "locked"
            except service.LastAdmin:
                own.rollback()
                outcomes[actor_id] = "refused"

    try:
        threads = [
            threading.Thread(target=lock, args=(first.id, second.id)),
            threading.Thread(target=lock, args=(second.id, first.id)),
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=30)
        assert sorted(outcomes.values()) == ["locked", "refused"]
        with sessions() as check:
            usable = check.scalar(
                select(func.count()).select_from(AppUser).where(AppUser.role == "admin", ~AppUser.is_locked)
            )
            assert usable == 1
    finally:
        with engine.begin() as connection:
            connection.execute(text("TRUNCATE app_user, audit_log, lab CASCADE"))


def test_the_device_cookie_is_secure_when_the_site_is_served_over_https(client, user, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "cookie_secure", True)
    response = log_in(client)

    device = next(
        h for name, h in response.headers.multi_items() if name == "set-cookie" and h.startswith(f"{DEVICE}=")
    )
    assert "secure" in {part.strip().lower() for part in device.split(";")[1:]}


def test_locking_an_account_while_another_administrator_resets_its_password_does_not_deadlock(engine, monkeypatch):
    # Review pha 2, phát hiện 1: X giữ dòng của U (đặt lại mật khẩu, đang băm); Y khoá mọi dòng admin rồi chờ dòng
    # của U;
    # X ghi nhật ký với `actor_id = X`, và khoá ngoại cần khoá chia sẻ trên dòng của X mà Y đang giữ.
    sessions = sessionmaker(bind=engine, expire_on_commit=False)
    with sessions.begin() as setup:
        x = service.create_user(setup, email="x@example.org", display_name="X", password=PASSWORD, role="admin")
        y = service.create_user(setup, email="y@example.org", display_name="Y", password=PASSWORD, role="admin")
        u = service.create_user(setup, email=EMAIL, display_name="U", password=PASSWORD)
    x_holds_u = threading.Event()
    real_hash = service.hash_password

    def slow_hash(password):
        x_holds_u.set()
        hashed = real_hash(password)
        threading.Event().wait(1.5)  # Y kịp khoá các dòng admin và chờ dòng của U
        return hashed

    monkeypatch.setattr(service, "hash_password", slow_hash)
    outcomes = {}

    def reset() -> None:
        with sessions() as own:
            try:
                service.reset_password(own, own.get(AppUser, x.id), u.id, "một mật khẩu mới khá dài")
                own.commit()
                outcomes["reset"] = "done"
            except Exception as error:  # noqa: BLE001
                outcomes["reset"] = type(error).__name__

    def lock() -> None:
        x_holds_u.wait(10)
        with sessions() as own:
            try:
                service.set_locked(own, own.get(AppUser, y.id), u.id, locked=True)
                own.commit()
                outcomes["lock"] = "done"
            except Exception as error:  # noqa: BLE001
                outcomes["lock"] = type(error).__name__

    try:
        threads = [threading.Thread(target=reset), threading.Thread(target=lock)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=30)
        assert outcomes == {"reset": "done", "lock": "done"}
    finally:
        with engine.begin() as connection:
            connection.execute(text("TRUNCATE app_user, audit_log, lab CASCADE"))


def test_the_password_is_hashed_before_waiting_for_the_lock_of_the_account(engine, monkeypatch):
    # Phase 66 (A4): khoá dòng rồi mới băm thì các lần thử song song vào một email có thật xếp hàng, vào email lạ thì
    # không: thời gian trả lời cho biết email nào có tài khoản.
    sessions = sessionmaker(bind=engine, expire_on_commit=False)
    with sessions.begin() as setup:
        service.create_user(setup, email=EMAIL, display_name="Quản trị", password=PASSWORD, role="admin")
    calls: list[str] = []
    real_verify = service.verify_password
    monkeypatch.setattr(service, "verify_password", lambda *a: (calls.append("verify"), real_verify(*a))[1])
    try:
        with sessions() as holder, sessions() as trying:
            holder.execute(text("SELECT id FROM app_user WHERE email = :e FOR UPDATE"), {"e": EMAIL})
            trying.execute(text("SET LOCAL lock_timeout = 300"))
            with pytest.raises(OperationalError, match="lock timeout"):
                service.log_in(trying, EMAIL, PASSWORD, now=T0)
            assert calls == ["verify"]
            trying.rollback()
            holder.rollback()
    finally:
        with engine.begin() as connection:
            connection.execute(text("TRUNCATE app_user, audit_log, lab CASCADE"))


def test_a_password_changed_between_the_two_reads_is_checked_against_the_new_one(session, monkeypatch):
    # Phase 66 (A4): băm trước khi khoá nghĩa là đọc mật khẩu hai lần; đổi xen giữa thì phải băm lại bản dưới khoá.
    user = service.create_user(session, email=EMAIL, display_name="Quản trị", password=PASSWORD, role="admin")
    session.flush()
    new_hash = passwords.hash_password("mật khẩu mới đủ dài")
    real_verify = service.verify_password
    calls: list[str] = []

    def verify(password, stored):
        if not calls:
            session.execute(
                text("UPDATE app_user SET password_hash = :h WHERE id = :id"), {"h": new_hash, "id": user.id}
            )
        calls.append(stored)
        return real_verify(password, stored)

    monkeypatch.setattr(service, "verify_password", verify)

    assert service.log_in(session, EMAIL, PASSWORD, now=T0) is None
    assert calls[-1] == new_hash
