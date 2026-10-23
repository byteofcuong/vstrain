# Workflow `nextstrain/dengue` chép vào repo

- Nguồn: https://github.com/nextstrain/dengue
- Commit: `f6bb8a3a854a61eab6a42b0c53bf4f93b9aa1e55` (2026-09-21)
- Ngày chép: 2026-10-23
- Chép những gì: `phylogenetic/`, `shared/`, `nextstrain-pathogen.yaml`, đúng như trong commit (lấy bằng `git archive`, không lấy file lạ trong thư mục làm việc). Không chép `ingest/` (dữ liệu GenBank đã qua ingest được tải thẳng từ `data.nextstrain.org`) và `nextclade/` (annotation cho mẫu nộp nằm ở `backend/app/pathogens/dengue/`).
- `SHA256SUMS`: SHA-256 của từng file đã chép. Test `backend/tests/test_vendor.py` so thư mục này với danh sách đó: file bị sửa, thêm hay thiếu đều làm test hỏng. Muốn đổi cách chạy workflow thì dùng file overlay của webapp (`--configfile`), không sửa file ở đây.

## Vì sao chép vào repo

Khoa học do workflow của Nextstrain chạy, nguyên vẹn (ADR-011). Chép vào repo ở một commit đã ghim thì mã được chạy là mã đã qua review, không tải gì lúc chạy, và hai máy chạy cùng một bản.

## Nâng cấp

1. Cập nhật bản clone của `nextstrain/dengue` và đọc thay đổi giữa hai commit (`git log`, `git diff <cũ> <mới> -- phylogenetic shared`).
2. `sh do-dac/scripts/vendor/vendor_dengue.sh <thư mục clone> <commit mới>` (script nằm ngoài repo này; nó xoá nội dung cũ trừ file này, giải nén commit mới, sinh lại `SHA256SUMS` và in danh sách file cần bit thực thi).
3. Sửa commit và ngày ở đầu file này, và `workflow.commit` trong `backend/app/pathogens/dengue/pathogen.toml`.
4. Sau `git add`, đặt bit thực thi cho các file script đã in (`git update-index --chmod=+x <file>`).
5. Chạy đủ bộ test, dựng lại một cây và so với cây cũ trước khi gộp.
