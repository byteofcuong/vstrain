"""Kiểm cấu hình của bản triển khai (`docker-compose.prod.yml`; specs/SPEC-trien-khai.md, Phase 64 D1, Phase 69 V2,
V6, V9).

Đọc cấu hình đã render bằng `docker compose config` (không chạy container nào). Từ thư mục gốc của repo:

    python deploy/check_prod_compose.py

Thoát mã 0 khi mọi điều kiện đúng; in từng điều kiện hỏng.
"""

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

DEPLOY = Path(__file__).resolve().parent
PROD = DEPLOY / "docker-compose.prod.yml"
HTTPS = DEPLOY / "docker-compose.prod-https.yml"
ONE_SHOT = {"prepare", "init"}
BUILT = {"prepare", "init", "api", "worker", "ingest"}
# Log của mỗi container: tối đa 5 tệp 10 MB (Phase 69, H4).
LOGGING = {"driver": "json-file", "options": {"max-size": "10m", "max-file": "5"}}
# nginx ghi cấu hình real IP trước khi khởi động (Phase 69, #11).
REAL_IP_ENTRYPOINT = ["sh", "/etc/nginx/vstrain/real-ip.sh"]
NGINX_COMMAND = ["nginx", "-g", "daemon off;"]
SAMPLE_ENV = "VS_DB_PASSWORD=abc123\nVS_HOST_DATA=/srv/vstrain/data\nVS_HOST_BACKUPS=/srv/vstrain/backups\n"


def compose(env_text: str, *files: Path) -> subprocess.CompletedProcess:
    with tempfile.TemporaryDirectory() as folder:
        env_file = Path(folder) / ".env"
        env_file.write_text(env_text, encoding="utf-8")
        arguments = [arg for file in files for arg in ("-f", str(file))]
        # Biến của môi trường đang chạy không được che biến của file mẫu.
        clean = {key: value for key, value in os.environ.items() if not key.startswith("VS_")}
        return subprocess.run(  # noqa: S603 - lệnh cố định
            ["docker", "compose", *arguments, "--env-file", str(env_file), "config", "--format", "json"],
            capture_output=True,
            text=True,
            env=clean,
            check=False,
        )


def problems() -> list[str]:
    found: list[str] = []
    missing = compose(SAMPLE_ENV.replace("abc123", ""), PROD)
    if missing.returncode == 0 or "VS_DB_PASSWORD" not in missing.stderr:
        found.append("thiếu VS_DB_PASSWORD mà Compose vẫn nhận cấu hình")
    for name in ("VS_HOST_DATA", "VS_HOST_BACKUPS"):
        without = compose("\n".join(line for line in SAMPLE_ENV.splitlines() if not line.startswith(name)), PROD)
        if without.returncode == 0:
            found.append(f"thiếu {name} mà Compose vẫn nhận cấu hình")

    rendered = compose(SAMPLE_ENV, PROD)
    if rendered.returncode != 0:
        return [*found, f"docker compose config hỏng: {rendered.stderr.strip()}"]
    services = json.loads(rendered.stdout)["services"]
    for name, service in services.items():
        restart = service.get("restart")
        if name in ONE_SHOT:
            if restart not in (None, "no"):
                found.append(f"{name}: chạy một lần mà restart={restart}")
        elif restart != "unless-stopped":
            found.append(f"{name}: restart={restart}, cần unless-stopped")
        for volume in service.get("volumes", []):
            source = str(volume.get("source", ""))
            if source.replace("\\", "/").rstrip("/").endswith("/backend"):
                found.append(f"{name}: mount mã nguồn {source}")
            if source.replace("\\", "/").rstrip("/").endswith("/vendor") and not volume.get("read_only"):
                found.append(f"{name}: vendor không chỉ đọc")
        if name in BUILT and (service.get("build") or {}).get("target") != "prod":
            found.append(f"{name}: không build đích prod")
        if name != "web" and service.get("ports"):
            found.append(f"{name}: mở cổng {service['ports']}")
        if service.get("logging") != LOGGING:
            found.append(f"{name}: log không giới hạn 10m × 5: {service.get('logging')}")
        if name not in BUILT and "@sha256:" not in service.get("image", ""):
            found.append(f"{name}: image {service.get('image')} không ghim @sha256:")
    found += real_ip_problems("HTTP", services["web"])
    trusted = compose(SAMPLE_ENV + "VS_TRUSTED_PROXIES=10.0.0.0/8\nVS_REAL_IP_HEADER=X-Real-IP\n", PROD)
    if trusted.returncode != 0:
        found.append(f"VS_TRUSTED_PROXIES: docker compose config hỏng: {trusted.stderr.strip()}")
    else:
        environment = json.loads(trusted.stdout)["services"]["web"].get("environment", {})
        if environment.get("VS_TRUSTED_PROXIES") != "10.0.0.0/8" or environment.get("VS_REAL_IP_HEADER") != "X-Real-IP":
            found.append("web: VS_TRUSTED_PROXIES, VS_REAL_IP_HEADER của .env không tới nginx")
    for name in ("api", "worker", "ingest", "init"):
        environment = services[name].get("environment", {})
        if environment.get("VS_API_DOCS") != "false":
            found.append(f"{name}: VS_API_DOCS={environment.get('VS_API_DOCS')}")
        if environment.get("VS_COOKIE_SECURE") != "true":
            found.append(f"{name}: VS_COOKIE_SECURE={environment.get('VS_COOKIE_SECURE')}")
        if "abc123@db" not in environment.get("VS_DATABASE_URL", ""):
            found.append(f"{name}: URL database không lấy mật khẩu từ .env")
    if services["db"]["environment"].get("POSTGRES_PASSWORD") != "abc123":
        found.append("db: mật khẩu không lấy từ .env")

    https = compose(SAMPLE_ENV + "VS_CERT_DIR=/srv/vstrain/certs\n", PROD, HTTPS)
    if https.returncode != 0:
        found.append(f"chồng docker-compose.prod-https.yml hỏng: {https.stderr.strip()}")
    else:
        web = json.loads(https.stdout)["services"]["web"]
        if sorted(int(port["target"]) for port in web.get("ports", [])) != [80, 443]:
            found.append("HTTPS: web không nghe cả 80 và 443")
        found += real_ip_problems("HTTPS", web)
    return found


def real_ip_problems(variant: str, web: dict) -> list[str]:
    """nginx chạy qua real-ip.sh; mặc định không tin proxy nào (Phase 69, #11)."""
    found = []
    if web.get("entrypoint") != REAL_IP_ENTRYPOINT or web.get("command") != NGINX_COMMAND:
        found.append(f"{variant}: web không chạy qua real-ip.sh: {web.get('entrypoint')} {web.get('command')}")
    if not any(volume.get("target") == "/etc/nginx/vstrain" for volume in web.get("volumes", [])):
        found.append(f"{variant}: web không mount deploy/nginx")
    environment = web.get("environment", {})
    if environment.get("VS_TRUSTED_PROXIES") != "":
        found.append(f"{variant}: VS_TRUSTED_PROXIES mặc định phải rỗng: {environment.get('VS_TRUSTED_PROXIES')!r}")
    if environment.get("VS_REAL_IP_HEADER") != "X-Forwarded-For":
        found.append(f"{variant}: VS_REAL_IP_HEADER mặc định phải là X-Forwarded-For")
    return found


if __name__ == "__main__":
    failures = problems()
    for failure in failures:
        print(f"HỎNG: {failure}")
    print("cấu hình prod: đạt" if not failures else f"cấu hình prod: {len(failures)} chỗ hỏng")
    sys.exit(1 if failures else 0)
