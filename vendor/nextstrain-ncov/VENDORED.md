# Workflow `nextstrain/ncov` chép vào repo

- Nguồn: https://github.com/nextstrain/ncov
- Commit: `c8c811ba32ef66955f825d4310290afa862db511` (tag `v18`, 2026-07-06)
- Ngày chép: 2026-10-26
- Chép những gì: `Snakefile`, `workflow/`, `scripts/`, `defaults/`, đúng như trong commit (lấy bằng `git archive`). Không chép `nextstrain_profiles/`, `my_profiles/`, `narratives/`, `docs/`, `tests/`, dữ liệu mẫu.
- `SHA256SUMS`: SHA-256 của từng file đã chép; `backend/tests/test_vendor.py` so thư mục này với danh sách đó. Muốn đổi cách chạy thì dùng overlay của webapp (`--configfile`), không sửa file ở đây.
- Webapp dựng một đích `vietnam` (Phase 29, `specs/SPEC-nhieu-mam-benh.md`). Lúc dựng, workflow tự tải bộ dữ liệu Nextclade `sars-cov-2` (`nextclade dataset get`, đã được duyệt), nên job cần mạng.

## Nâng cấp

1. Cập nhật bản clone của `nextstrain/ncov`, đọc thay đổi giữa hai commit (`git diff <cũ> <mới> -- Snakefile workflow scripts defaults`).
2. `sh do-dac/scripts/vendor/vendor_workflow.sh <thư mục clone> <commit mới> webapp/vendor/nextstrain-ncov Snakefile workflow scripts defaults`.
3. Sửa commit và ngày ở đầu file này, và `workflow.commit` trong `backend/app/pathogens/sars-cov-2/pathogen.toml`.
4. Sau `git add`, đặt bit thực thi cho các file script đã in (`git update-index --chmod=+x <file>`).
5. Chạy đủ bộ test, dựng lại cây và so với cây cũ trước khi gộp.
