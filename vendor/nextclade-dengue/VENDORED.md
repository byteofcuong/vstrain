# Dataset genotype Nextclade của dengue chép vào repo

- Nguồn: dataset `community/v-gen-lab/dengue/denv1`, `denv2`, `denv3`, `denv4` trên máy chủ dataset của Nextclade (mã ở https://github.com/V-GEN-Lab/dengue-virus-datasets). Đây là dataset mà ingest của `nextstrain/dengue` dùng để gán `genotype_nextclade`, `major_lineage`, `minor_lineage` cho bản ghi GenBank (`ingest/rules/nextclade.smk`, rule `get_nextclade_dataset`).
- Tag: `2026-10-06--17-37-18Z` (cả bốn dataset), tải bằng `nextclade dataset get --name community/v-gen-lab/dengue/<serotype> --tag 2026-10-06--17-37-18Z --output-dir <thư mục>` (Nextclade 3.24.0).
- Ngày chép: 2026-12-01.
- Chép những gì: cả thư mục của từng dataset, đúng như Nextclade tải về.
- `SHA256SUMS`: SHA-256 của từng file. Job kiểm thư mục này với danh sách đó trước mỗi lần chạy Nextclade (`app/submissions/genotype.py`), và test `backend/tests/test_vendor.py` cũng kiểm.

## Vì sao không dùng `nextclade/datasets/` của repo `nextstrain/dengue`

Thư mục đó là bản cũ của dataset, với tên clade kiểu `DENV1/I`. Ingest của Nextstrain tải dataset cộng đồng ở trên, với tên kiểu `1I_K.1`. Chạy thử trên 400 bản ghi GenBank của Việt Nam (100 mỗi serotype): bản cũ khớp 0/400 với `genotype_nextclade` của ingest, bản chép ở đây khớp 400/400.

## Vì sao chép vào repo

Mẫu nộp phải mang genotype theo đúng cách gán của bản ghi GenBank cùng cây, và lần gán phải lặp lại được: không tải gì lúc chạy, hai máy dùng cùng một bản.

## Nâng cấp

1. Xem tag mới: `nextclade dataset list --name community/v-gen-lab/dengue/denv1 --json`.
2. Tải bốn dataset theo tag mới vào một thư mục tạm, rồi `sh do-dac/scripts/vendor/vendor_nextclade_dengue.sh <thư mục tạm>` (script nằm ngoài repo; nó giữ file này và sinh lại `SHA256SUMS`).
3. Sửa tag và ngày ở đầu file này. Chạy lại phép so với `genotype_nextclade` của bản ghi GenBank mới nhất trước khi gộp: ingest có thể đã đổi tag trước.
