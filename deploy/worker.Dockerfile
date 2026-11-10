# Worker chạy trong image của Nextstrain để dùng đúng phiên bản công cụ đã đo:
# Augur 34.1.4, Nextclade 3.24.0, IQ-TREE 3.0.1, TreeTime 0.12.1.
#
# Hai đích (Phase 64, specs/SPEC-trien-khai.md): `prod` chỉ có thư viện chạy; `dev` thêm thư viện test và là đích cuối,
# nên `docker compose build` không ghi target thì ra đích này.
FROM nextstrain/base:build-20260930T105229Z AS base

# Thư viện của backend nằm trong một venv riêng, để không đụng tới các gói Python mà Augur phụ thuộc.
RUN python3 -m venv /opt/vstrain
# File khoá có hash của mọi gói, kể cả gói phụ thuộc (Phase 65).
COPY requirements.lock /tmp/
RUN /opt/vstrain/bin/pip install --no-cache-dir --require-hashes -r /tmp/requirements.lock

# Thư mục làm việc của job thuộc về user thường; volume gắn vào đây thừa hưởng quyền này.
RUN mkdir -p /work && chown nextstrain:nextstrain /work

WORKDIR /srv/backend
COPY . .
ENV PATH=/opt/vstrain/bin:$PATH PYTHONPATH=/srv/backend PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1

# Bỏ entrypoint của Nextstrain (nó dành cho lệnh `nextstrain build`) và không chạy bằng root.
USER nextstrain
ENTRYPOINT []
CMD ["python", "-m", "app.jobs.worker"]

FROM base AS prod

FROM base AS dev
USER root
COPY requirements-dev.lock /tmp/
RUN /opt/vstrain/bin/pip install --no-cache-dir --require-hashes -r /tmp/requirements-dev.lock
USER nextstrain
