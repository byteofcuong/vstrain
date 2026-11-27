# Image của API (và của `init`). Hai đích (Phase 64, specs/SPEC-trien-khai.md):
#   prod  chỉ thư viện chạy, mã nằm trong image, chạy bằng user thường (UID 999, như user `nextstrain` của worker,
#         để hai bên đọc ghi chung thư mục dữ liệu)
#   dev   thêm thư viện test (pytest, ruff); là đích cuối, nên `docker compose build` không ghi target thì ra đích này
#         (máy phát triển mount mã nguồn đè lên, xem docker-compose.yml)
# Ghim digest của bản đang dùng (Phase 69, H7): build lại sau này ra đúng image nền đã đo. Đổi bản nền thì đổi cả tag
# lẫn digest (`docker image inspect --format '{{json .RepoDigests}}' <image>`).
FROM python:3.12-slim@sha256:5e2bdb1b0d542d5039cffb8181c65930093949194a65c365dfb1b0fe13a4fa5b AS base

WORKDIR /srv/backend
# Cài thư viện trước để tận dụng cache. File khoá có hash của mọi gói, kể cả gói phụ thuộc (Phase 65; sinh lại bằng
# pip-compile, README mục "Cập nhật thư viện").
COPY requirements.lock ./
RUN pip install --no-cache-dir --require-hashes -r requirements.lock
COPY . .
ENV PYTHONPATH=/srv/backend PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1

FROM base AS prod
RUN groupadd --system --gid 999 vstrain && useradd --system --uid 999 --gid 999 --no-create-home vstrain
USER vstrain

FROM base AS dev
COPY requirements-dev.lock ./
RUN pip install --no-cache-dir --require-hashes -r requirements-dev.lock
