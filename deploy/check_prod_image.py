"""Kiểm image `prod` của API (Phase 64, specs/SPEC-trien-khai.md, D2): build đích `prod`, rồi xem bên trong có gì.

Từ thư mục gốc của repo: `python deploy/check_prod_image.py`. Thoát mã 0 khi image chỉ có thứ cần để chạy: không
thư viện test, không test, không fixture của test đầu-cuối, không cache, không tệp bí mật lạc vào `backend/`; chạy
bằng user 999.
"""

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TAG = "vstrain-api:check"
INSIDE = """
import importlib.util, os, pathlib
code = pathlib.Path("/srv/backend")
found = [name for name in ("tests", "e2e", ".pytest_cache", ".ruff_cache") if (code / name).exists()]
found += [str(path) for path in code.rglob("*") if path.name == ".env" or path.suffix == ".dump"]
found += [f"module {name}" for name in ("pytest", "ruff") if importlib.util.find_spec(name)]
if os.getuid() != 999:
    found.append(f"uid {os.getuid()}")
if not (code / "app" / "main.py").is_file():
    found.append("thiếu app/main.py")
print("\\n".join(found))
"""


def main() -> int:
    build = subprocess.run(  # noqa: S603 - lệnh cố định
        ["docker", "build", "--target", "prod", "-t", TAG, "-f", str(ROOT / "deploy" / "api.Dockerfile"),
         str(ROOT / "backend")],
        capture_output=True,
        text=True,
        check=False,
    )  # fmt: skip
    if build.returncode != 0:
        print(f"HỎNG: build image prod: {build.stderr.strip()[-2000:]}")
        return 1
    inside = subprocess.run(  # noqa: S603 - lệnh cố định
        ["docker", "run", "--rm", "--entrypoint", "python", TAG, "-c", INSIDE],
        capture_output=True,
        text=True,
        check=False,
    )
    problems = [line for line in inside.stdout.splitlines() if line.strip()]
    if inside.returncode != 0:
        problems.append(f"không chạy được python trong image: {inside.stderr.strip()}")
    for problem in problems:
        print(f"HỎNG: image prod có {problem}")
    print("image prod: đạt" if not problems else f"image prod: {len(problems)} chỗ hỏng")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
