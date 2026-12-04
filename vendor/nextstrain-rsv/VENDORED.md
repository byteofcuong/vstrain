# Workflow `nextstrain/rsv` chép vào repo

- Nguồn: https://github.com/nextstrain/rsv
- Commit: `7d91d8fd0ff98d3a33ad8191a8ad712d05904e58` (2026-10-15)
- Ngày chép: 2026-12-04
- Chép những gì: `Snakefile`, `config/`, `config.schema.yaml`, `nextstrain-pathogen.yaml`, `scripts/`, `shared/`,
  `workflow/`, `nextclade/config/pathogen.json`, đúng như trong commit (lấy bằng `git archive`). Không chép
  `ingest/` (dữ liệu đã qua ingest được tải thẳng từ `data.nextstrain.org`), `dms-data/` và `example_data/` (chỉ
  cho build `F-antibody-escape` và cho lần chạy thử của upstream), phần còn lại của `nextclade/` (chỉ
  `config/pathogen.json` được rule `rename_and_ready_for_nextclade` đọc), `profiles/`, `CHANGELOG.md`, `README.md`.
- Snakefile nằm ở gốc bản chép, nên `workflow.path` và `workflow.root` của `pathogen.toml` đều là thư mục này (như
  `nextstrain-ncov`).
- `SHA256SUMS`: SHA-256 của từng file đã chép; `backend/tests/test_vendor.py` so thư mục này với danh sách đó. Muốn
  đổi cách chạy thì dùng overlay của webapp (`--configfile`), không sửa file ở đây.
- Webapp chỉ dựng đích `a/G/all-time` (RSV-A, đoạn gen G, không giới hạn thời gian; Phase 78,
  `specs/SPEC-nhieu-mam-benh.md`). Build `genome` không dùng được cho Việt Nam: chỉ 50 trên 337 bản ghi Việt Nam có
  `genome_coverage` > 0,3 (`do-dac/results/P78-rsv/cong-rsv.md`).
- Lúc dựng, rule `get_nextclade_dataset` gọi `nextclade3 dataset get -n nextstrain/rsv/a/EPI_ISL_412866`, nên job
  dựng cây RSV cần mạng (như ncov).

## Nâng cấp

1. Cập nhật bản clone của `nextstrain/rsv`, đọc thay đổi giữa hai commit
   (`git diff <cũ> <mới> -- Snakefile config config.schema.yaml nextstrain-pathogen.yaml scripts shared workflow nextclade/config/pathogen.json`).
2. `sh do-dac/scripts/vendor/vendor_workflow.sh <thư mục clone> <commit mới> webapp/vendor/nextstrain-rsv Snakefile config config.schema.yaml nextstrain-pathogen.yaml scripts shared workflow nextclade/config/pathogen.json`
   (script nằm ngoài repo này).
3. Sửa commit và ngày ở đầu file này, và `workflow.commit` trong `backend/app/pathogens/rsv/pathogen.toml`.
4. Sau `git add`, đặt bit thực thi cho các file script đã in (`git update-index --chmod=+x <file>`).
5. Chạy đủ bộ test, dựng lại cây và so với cây cũ trước khi gộp.
