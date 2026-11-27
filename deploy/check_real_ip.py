"""Kiểm cấu hình địa chỉ thật của người dùng sau reverse proxy (Phase 69, #11, V2; specs/SPEC-trien-khai.md).

Chạy `deploy/nginx/real-ip.sh` trong image nginx của bản prod (đúng digest đã ghim), rồi `nginx -T` để nginx đọc và in
cấu hình đầy đủ. Từ thư mục gốc của repo:

    python deploy/check_real_ip.py

Thoát mã 0 khi: mặc định không tin proxy nào; proxy khai đúng thì mỗi địa chỉ một dòng `set_real_ip_from`, có
`real_ip_header` và `real_ip_recursive on`, và nginx nhận cấu hình; giá trị sai thì container không khởi động.
"""

import re
import subprocess
import sys
from pathlib import Path

DEPLOY = Path(__file__).resolve().parent
PROD = DEPLOY / "docker-compose.prod.yml"


def nginx_image() -> str:
    match = re.search(r"^  web:\n    image: (\S+)$", PROD.read_text(encoding="utf-8"), re.MULTILINE)
    if not match:
        raise SystemExit("HỎNG: không tìm thấy image của web trong docker-compose.prod.yml")
    return match.group(1)


def run_nginx(image: str, environment: dict[str, str]) -> subprocess.CompletedProcess:
    arguments = ["docker", "run", "--rm", "--entrypoint", "sh"]
    for key, value in environment.items():
        arguments += ["-e", f"{key}={value}"]
    arguments += [
        "-v", f"{DEPLOY / 'nginx'}:/etc/nginx/vstrain:ro",
        "-v", f"{DEPLOY / 'nginx.conf'}:/etc/nginx/conf.d/default.conf:ro",
        image, "/etc/nginx/vstrain/real-ip.sh", "nginx", "-T",
    ]  # fmt: skip
    return subprocess.run(arguments, capture_output=True, text=True, check=False)  # noqa: S603 - lệnh cố định


def directives(output: str, name: str) -> list[str]:
    return re.findall(rf"^\s*{name}\s+([^;]+);", output, re.MULTILINE)


def problems() -> list[str]:
    image = nginx_image()
    found = []

    default = run_nginx(image, {})
    if default.returncode != 0:
        found.append(f"mặc định: nginx không nhận cấu hình: {default.stderr.strip()[-500:]}")
    elif directives(default.stdout, "set_real_ip_from") or directives(default.stdout, "real_ip_header"):
        found.append("mặc định: nginx đã tin một proxy")

    trusted = run_nginx(image, {"VS_TRUSTED_PROXIES": "10.0.0.0/8, 192.168.1.5 2001:db8::/32"})
    if trusted.returncode != 0:
        found.append(f"có proxy: nginx không nhận cấu hình: {trusted.stderr.strip()[-500:]}")
    else:
        if directives(trusted.stdout, "set_real_ip_from") != ["10.0.0.0/8", "192.168.1.5", "2001:db8::/32"]:
            found.append(f"có proxy: set_real_ip_from là {directives(trusted.stdout, 'set_real_ip_from')}")
        if directives(trusted.stdout, "real_ip_header") != ["X-Forwarded-For"]:
            found.append("có proxy: real_ip_header mặc định không phải X-Forwarded-For")
        if directives(trusted.stdout, "real_ip_recursive") != ["on"]:
            found.append("có proxy: thiếu real_ip_recursive on")

    header = run_nginx(image, {"VS_TRUSTED_PROXIES": "172.16.0.0/12", "VS_REAL_IP_HEADER": "X-Real-IP"})
    if header.returncode != 0 or directives(header.stdout, "real_ip_header") != ["X-Real-IP"]:
        found.append("VS_REAL_IP_HEADER=X-Real-IP không thành real_ip_header X-Real-IP")

    wrong = [
        {"VS_TRUSTED_PROXIES": "10.0.0.0/8;evil"},
        {"VS_TRUSTED_PROXIES": "300.1.1.1"},
        {"VS_TRUSTED_PROXIES": "10.0.0.0/33"},
        {"VS_TRUSTED_PROXIES": "10.0.0"},
        {"VS_TRUSTED_PROXIES": "proxy.example"},
        {"VS_TRUSTED_PROXIES": "*"},
        {"VS_TRUSTED_PROXIES": "2001:db8::/129"},
        {"VS_TRUSTED_PROXIES": "10.0.0.1", "VS_REAL_IP_HEADER": "X Forwarded"},
        {"VS_TRUSTED_PROXIES": "10.0.0.1", "VS_REAL_IP_HEADER": "X-Real-IP;"},
        {"VS_TRUSTED_PROXIES": "10.0.0.1", "VS_REAL_IP_HEADER": ""},
    ]
    for environment in wrong:
        result = run_nginx(image, environment)
        if result.returncode == 0:
            found.append(f"giá trị sai mà nginx vẫn chạy: {environment}")
        # Câu chặn của chính script, không phải nginx từ chối sau đó (script in "real-ip: tin proxy …" trước khi chuyển).
        elif not re.search(r"real-ip: VS_(TRUSTED_PROXIES|REAL_IP_HEADER)", result.stderr):
            found.append(f"giá trị sai không bị real-ip.sh chặn (tới nginx): {environment}")
    return found


if __name__ == "__main__":
    failures = problems()
    for failure in failures:
        print(f"HỎNG: {failure}")
    print("real IP: đạt" if not failures else f"real IP: {len(failures)} chỗ hỏng")
    sys.exit(1 if failures else 0)
