"""Bản triển khai (Phase 64, `specs/SPEC-trien-khai.md`): tài liệu API tắt được (A8), và worker không cho tiến trình
cùng UID đọc môi trường hay bộ nhớ của nó, nơi có URL và mật khẩu database (Đ4)."""

import os
import subprocess
import sys
from pathlib import Path

import pytest

from app.scheduling import worker as worker_module

DOCS = ("/api/docs", "/api/openapi.json", "/api/redoc")
STATUSES = (
    "from fastapi.testclient import TestClient\n"
    "from app.main import app\n"
    "client = TestClient(app)\n"
    f"print(' '.join(str(client.get(path).status_code) for path in {DOCS!r}))\n"
)


def _statuses(**env: str) -> list[int]:
    """Mã trả lời của ba đường dẫn tài liệu, ở một tiến trình mới (cấu hình đọc lúc import `app.main`)."""
    environment = {key: value for key, value in os.environ.items() if key != "VS_API_DOCS"} | env
    result = subprocess.run(  # noqa: S603 - chỉ trong test
        [sys.executable, "-c", STATUSES], capture_output=True, text=True, env=environment, check=True, timeout=120
    )
    return [int(code) for code in result.stdout.split()]


def test_the_api_documentation_is_served_on_a_development_machine():
    assert _statuses() == [200, 200, 200]


def test_a_deployment_can_turn_the_api_documentation_off():
    assert _statuses(VS_API_DOCS="false") == [404, 404, 404]


CHILD = (
    "import time\n"
    "from app.jobs.hardening import forbid_inspection\n"
    "{call}\n"
    "print('ready', flush=True)\n"
    "time.sleep(60)\n"
)


def _child(call: str) -> subprocess.Popen:
    process = subprocess.Popen(  # noqa: S603 - chỉ trong test
        [sys.executable, "-c", CHILD.format(call=call)],
        stdout=subprocess.PIPE,
        text=True,
        env={**os.environ, "VS_SECRET_FOR_TEST": "hunter2"},
    )
    assert process.stdout is not None
    assert process.stdout.readline().strip() == "ready"
    return process


@pytest.mark.skipif(not sys.platform.startswith("linux"), reason="/proc chỉ có trên Linux")
def test_a_process_of_the_same_user_cannot_read_the_environment_of_the_worker():
    hidden = _child("forbid_inspection()")
    shown = _child("pass")
    try:
        # Đối chứng: tiến trình thường thì đọc được, kể cả biến chứa mật khẩu.
        assert b"VS_SECRET_FOR_TEST=hunter2" in Path(f"/proc/{shown.pid}/environ").read_bytes()
        with pytest.raises(PermissionError):
            Path(f"/proc/{hidden.pid}/environ").read_bytes()
        with pytest.raises(PermissionError):
            Path(f"/proc/{hidden.pid}/mem").open("rb").close()
    finally:
        for process in (hidden, shown):
            process.kill()
            process.wait()


def test_the_worker_hides_itself_before_it_takes_any_job(monkeypatch):
    calls: list[str] = []

    class FakeWorker:
        def __init__(self, *args, **kwargs) -> None:
            self.name = "fake"
            calls.append("worker")

        def run_forever(self, stop) -> None:
            calls.append("run")

    monkeypatch.setattr(worker_module, "forbid_inspection", lambda: calls.append("hide"))
    monkeypatch.setattr(worker_module, "Worker", FakeWorker)

    worker_module.main(["--lane", "fast"])

    assert calls == ["hide", "worker", "run"]
