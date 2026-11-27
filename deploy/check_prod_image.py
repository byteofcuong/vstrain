"""Kiểm hai image `prod` (Phase 64 D2, Phase 69 V1 và V9, specs/SPEC-trien-khai.md).

Từ thư mục gốc của repo:

    python deploy/check_prod_image.py                       # cả hai image
    python deploy/check_prod_image.py --skip-worker-build   # CI: image worker nặng vài GB, chỉ kiểm tĩnh

Kiểm tĩnh, không cần build: mọi image nền trong `FROM` của hai Dockerfile ghim `@sha256:`; module trong `CMD` có trong
`backend/`. Rồi build đích `prod` và xem bên trong: module của `CMD` nạp được; không thư viện test, không test, không
fixture của test đầu-cuối, không cache, không tệp bí mật lạc vào `backend/`; API chạy bằng user 999, worker không chạy
bằng root. Thoát mã 0 khi mọi điều kiện đúng.
"""

import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BACKEND = ROOT / "backend"
# Tên image, Dockerfile, UID bắt buộc (None: chỉ cần khác root).
IMAGES = {
    "api": ("vstrain-api:check", ROOT / "deploy" / "api.Dockerfile", 999),
    "worker": ("vstrain-worker:check", ROOT / "deploy" / "worker.Dockerfile", None),
}
INSIDE = """
import importlib.util, os, pathlib, sys
code = pathlib.Path("/srv/backend")
found = [name for name in ("tests", "e2e", ".pytest_cache", ".ruff_cache") if (code / name).exists()]
found += [str(path) for path in code.rglob("*") if path.name == ".env" or path.suffix == ".dump"]
found += [f"module {name}" for name in ("pytest", "ruff") if importlib.util.find_spec(name)]
uid, wanted, command = os.getuid(), sys.argv[1], sys.argv[2]
if (wanted and uid != int(wanted)) or uid == 0:
    found.append(f"uid {uid}")
if not (code / "app" / "main.py").is_file():
    found.append("thiếu app/main.py")
if command and importlib.util.find_spec(command) is None:
    found.append(f"CMD trỏ tới module không có: {command}")
print("\\n".join(found))
"""


def stages_and_bases(dockerfile: str) -> list[str]:
    """Image nền của mọi `FROM` không phải là một stage đã khai trước đó trong cùng file."""
    stages: set[str] = set()
    bases = []
    for match in re.finditer(r"^FROM\s+(\S+)(?:\s+AS\s+(\S+))?", dockerfile, re.MULTILINE | re.IGNORECASE):
        image, stage = match.group(1), match.group(2)
        if image not in stages:
            bases.append(image)
        if stage:
            stages.add(stage)
    return bases


def command_module(command: list[str] | None) -> str | None:
    """Module của `CMD ["python", "-m", <module>, ...]`; None với dạng khác."""
    if command and len(command) >= 3 and command[0].startswith("python") and command[1] == "-m":
        return command[2]
    return None


def static_problems(name: str, dockerfile: Path) -> list[str]:
    text = dockerfile.read_text(encoding="utf-8")
    found = [
        f"{name}: image nền {base} không ghim @sha256:" for base in stages_and_bases(text) if "@sha256:" not in base
    ]
    for line in re.findall(r"^CMD\s+(.+)$", text, re.MULTILINE):
        module = command_module(json.loads(line))
        if module is None:
            continue
        path = BACKEND / Path(*module.split("."))
        if not (path.with_suffix(".py").is_file() or (path / "__main__.py").is_file()):
            found.append(f"{name}: CMD trỏ tới module không có trong backend/: {module}")
    return found


def run(arguments: list[str]) -> subprocess.CompletedProcess:
    return subprocess.run(arguments, capture_output=True, text=True, check=False)  # noqa: S603 - lệnh cố định


def image_problems(name: str) -> list[str]:
    tag, dockerfile, uid = IMAGES[name]
    build = run(["docker", "build", "--target", "prod", "-t", tag, "-f", str(dockerfile), str(BACKEND)])
    if build.returncode != 0:
        return [f"{name}: build image prod hỏng: {build.stderr.strip()[-2000:]}"]
    config = run(["docker", "image", "inspect", "--format", "{{json .Config.Cmd}}", tag])
    module = command_module(json.loads(config.stdout or "null")) or ""
    inside = run(["docker", "run", "--rm", "--entrypoint", "python", tag, "-c", INSIDE, str(uid or ""), module])
    problems = [f"{name}: image prod có {line}" for line in inside.stdout.splitlines() if line.strip()]
    if inside.returncode != 0:
        problems.append(f"{name}: không chạy được python trong image: {inside.stderr.strip()}")
    return problems


def main(argv: list[str]) -> int:
    names = ["api"] if "--skip-worker-build" in argv else ["api", "worker"]
    problems = [problem for name, (_, dockerfile, _) in IMAGES.items() for problem in static_problems(name, dockerfile)]
    for name in names:
        problems += image_problems(name)
    for problem in problems:
        print(f"HỎNG: {problem}")
    checked = " và ".join(names)
    print(f"image prod ({checked}): đạt" if not problems else f"image prod: {len(problems)} chỗ hỏng")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
