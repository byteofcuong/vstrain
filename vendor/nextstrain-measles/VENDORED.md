# Workflow `nextstrain/measles` chép vào repo

- Nguồn: https://github.com/nextstrain/measles
- Commit: `309d337318f431cf0fef589b8699228ac9c82198` (2026-09-21)
- Ngày chép: 2026-10-26
- Chép những gì: `phylogenetic/`, `shared/`, `nextstrain-pathogen.yaml`, đúng như trong commit (lấy bằng `git archive`). Không chép `ingest/` (dữ liệu đã qua ingest được tải thẳng từ `data.nextstrain.org`), `nextclade/`, `nextclade_genome/`.
- `SHA256SUMS`: SHA-256 của từng file đã chép; `backend/tests/test_vendor.py` so thư mục này với danh sách đó. Muốn đổi cách chạy thì dùng overlay của webapp (`--configfile`), không sửa file ở đây.
- Webapp chỉ dựng đích `N450/global` (Phase 29, `specs/SPEC-nhieu-mam-benh.md`).

## Nâng cấp

1. Cập nhật bản clone của `nextstrain/measles`, đọc thay đổi giữa hai commit (`git diff <cũ> <mới> -- phylogenetic shared`).
2. `sh do-dac/scripts/vendor/vendor_workflow.sh <thư mục clone> <commit mới> webapp/vendor/nextstrain-measles phylogenetic shared nextstrain-pathogen.yaml` (script nằm ngoài repo này).
3. Sửa commit và ngày ở đầu file này, và `workflow.commit` trong `backend/app/pathogens/measles/pathogen.toml`.
4. Sau `git add`, đặt bit thực thi cho các file script đã in (`git update-index --chmod=+x <file>`).
5. Chạy đủ bộ test, dựng lại cây và so với cây cũ trước khi gộp.
