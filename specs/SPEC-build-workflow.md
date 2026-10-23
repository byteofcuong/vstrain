# Spec: dựng cây bằng workflow của Nextstrain (`build_dataset` v2)

Trạng thái: **đang triển khai** (Phase 24). Thuộc dòng K1–K8 của `specs/SPEC-parity.md`; quyết định ở ADR-011. Phần trước: `specs/SPEC-pathogens.md` (Phase 23).

## Objective

Tới Phase 23, cây được dựng bằng đường riêng của webapp: gióng từng mẫu một lần, rồi chạy `augur tree`, `refine`, `ancestral`, `translate`, `clades`, `export` với tham số tự chọn. Đường đó chỉ dựng được cây genome của một serotype, không có `traits` (nước suy luận), `tip_frequencies`, cây gen E, và tham số `refine` khác Nextstrain.

Phase này thay nó bằng workflow `nextstrain/dengue` đã chép vào repo, chạy nguyên vẹn. Webapp chỉ quyết **mẫu nào vào cây** và **tên mẫu** (mã nội bộ). Mọi bước khoa học do workflow chạy, với tham số của nó.

## Thiết kế

### Chọn mẫu (`app/build/selection.py`)

Giữ thuật toán xoay vòng hiện có: mẫu trong nước trước (theo đơn vị × năm), rồi bối cảnh thế giới chia đều theo (nước, năm), thứ tự cố định theo hàm băm. Điều kiện để một mẫu được chọn không còn dựa vào kết quả gióng sẵn:

| Điều kiện | Mẫu GenBank | Mẫu nộp |
|---|---|---|
| mầm bệnh, `status = 'accepted'`, có ngày | như nhau | như nhau |
| serotype (bỏ qua khi dataset là `all`) | `meta.serotype_genbank` | lineage của kết quả gióng lúc nộp (`sample_alignment.lineage`, `status = 'aligned'`) |
| số A, C, G, T của cả chuỗi ≥ `min_length` | cột mới `sample_sequence.acgt_count` | như nhau |
| độ phủ gen ≥ 0,9 (chỉ dataset không phải genome, ví dụ gen E) | `meta.<gen>_coverage` (cột của ingest Nextstrain) khi có | không có cột này: chỉ xét A/C/G/T; workflow tự loại nếu không cắt được gen |
| có nước và vùng (workflow loại `country=?`, `region=?`) | `country`, `meta.region` | `country`; vùng được điền "Asia" |
| không phải mẫu nuôi cấy phòng thí nghiệm | `meta.is_lab_host` khác `'true'` | như nhau |
| không nằm trong danh sách loại | accession không có trong `exclude.txt` của workflow (đường dẫn trong `pathogen.toml`) và `app/pathogens/<id>/exclude_vn.txt` | như nhau (mẫu nộp không có accession) |

Loại trước khi chọn là để không phí ngân sách: ở Phase 20, 145/2.000 mẫu được chọn nằm trong `exclude.txt`.

`acgt_count` được tính lúc nạp (GenBank) và lúc nộp; migration `0015` thêm cột và điền cho mọi chuỗi có sẵn.

**Hash đầu vào** (`inputs_hash`) tính trên: mẫu được chọn, vai trò, khoảng ngày, SHA-256 của chuỗi gốc, commit của workflow, SHA-256 của `pathogen.toml` và nội dung overlay. Đổi một trong số đó thì lịch dựng lại. Phiên bản công cụ không nằm trong hash: chúng gắn với image, và đổi image là việc làm tay, kèm dựng lại bằng tay.

### Đầu vào cho workflow (`app/build/inputs.py`)

Trong `phylogenetic/data/` của bản chép:
- `metadata_<serotype>.tsv`, cột theo schema ingest Nextstrain: `vs_id` (= mã nội bộ, `strain_id_field`), `strain` (= mã nội bộ), `accession`, `date`, `region`, `country`, `host`, `is_lab_host`, `serotype_genbank`, `genotype_nextclade`, `major_lineage`, `minor_lineage`, `authors`, `institution`, `url`, `host_type`, `host_genus`.
  - **Tên hiển thị, địa danh gốc và ngày nguyên văn không bao giờ vào file** (giữ ADR-003; plan đề xuất `strain` = tên hiển thị, không theo vì workflow không cần, và bản publish lấy chúng từ database). Cột nào không có giá trị thì để trống.
  - `date` viết từ `date_min`/`date_max`: một ngày; `YYYY-MM-XX` khi đúng trọn một tháng; `YYYY-XX-XX` khi đúng trọn một năm; khoảng khác viết `YYYY-MM-DD/YYYY-MM-DD` (Augur 34 hiểu dạng này). Bản cũ viết khoảng vắt hai năm thành `XXXX-XX-XX`, tức "không biết ngày".
  - Mẫu nộp: `region = Asia`, `serotype_genbank` = lineage đã xác định lúc nộp, `is_lab_host` trống.
- `sequences_<serotype>.fasta`: chuỗi gốc, header là mã nội bộ.
- `exclude.txt`, `include.txt`: rỗng (mẫu đã được loại lúc chọn; danh sách của workflow khoá theo accession nên không khớp tên mẫu).

### Chạy (`app/build/workflow.py`)

1. Kiểm thư mục vendor bằng `verify_vendored`: lệch thì job hỏng trước khi chạy gì.
2. Chép `phylogenetic/`, `shared/`, `nextstrain-pathogen.yaml` vào thư mục làm việc của job.
3. Ghi `overlay.yaml` với nội dung JSON (cú pháp flow của YAML: không cần thư viện YAML; đuôi `.json` thì Snakemake đọc thành `OrderedDict` và workflow hỏng ở `yaml.dump`): `serotypes`, `genes` chỉ còn đích của dataset; `inputs` trỏ vào `data/`; `strain_id_field: vs_id`; `filter.exclude`, `filter.include` trỏ vào file rỗng; `filter.subsample_max_sequences` = 100000 (webapp đã chọn mẫu). Các khoá khác của config upstream giữ nguyên (Snakemake gộp sâu).
4. `snakemake <đích JSON> <đích tip-frequencies> --cores <tool_threads> --configfile overlay.yaml` qua `run_tool` (đích đứng **trước** `--configfile`), `cwd` là bản chép, timeout 8 giờ, tên bước `workflow`. `snakemake` được thêm vào danh sách công cụ được phép. `PATH` của công cụ không có venv của webapp, nên `python3` trong các rule là Python của image (có Biopython).
5. Đọc `benchmarks/**/*.txt`: mỗi file thành một bước con đã xong (tên là đường dẫn tương đối, ví dụ `denv1/genome/refine`; số đo `s`, `max_rss`).

### Sau khi chạy

- Tip của cây là mẫu thật sự vào cây. Mẫu được chọn mà không thành tip (workflow lọc, hay không cắt được gen E) bị bỏ khỏi `build_sample`, như trước.
- Với **mẫu nộp** bị bỏ: kết quả job liệt kê mã của chúng; `sample.meta.dropped_from` ghi slug dataset; một build sau có mẫu đó thì xoá slug khỏi danh sách. Trang "Mẫu của tôi" hiện "Không vào cây <dataset> ở lần dựng gần nhất".
- Lưu `auspice.json` và `tip-frequencies.json` vào thư mục build. Publish như cũ (cột clade lấy từ `clade_membership`; cây gen E không có thì để trống).

### Bỏ

- Đường dựng cũ: `run_tree_steps`, `tree_command`, `tree_lineage`/`require_tree_lineage`, ghi FASTA đã gióng, `clade_definitions`; `Lineage.refine_args`, `tree_seed`, `clade_prefix`, `clades`.
- Job `align_pending` (gióng sẵn bản ghi GenBank): không còn ai dùng kết quả. Mẫu nộp vẫn được gióng lúc nộp (`ingest_sample`), để biết serotype và để gắn tạm.
- `NotBuildable` còn lại cho dataset mà workflow không có đích: mầm bệnh không có cấu hình, serotype hay gen không thuộc workflow.

### Không làm ở phase này

- **Build đối chứng** (`reference_build`, dataset `dengue-denv1-ref`, chọn mẫu như Nextstrain): cần file của `data.nextstrain.org` mà Phase 25 mới tải. Dời sang Phase 26 (bộ đối chứng).
- Đọc đột biến, tần suất, trait trong publish: Phase 27.

## Tiêu chí nghiệm thu

| # | Tiêu chí | Ngưỡng |
|---|---|---|
| B1 | Điều kiện chọn mẫu ở bảng trên, mỗi dòng một test (kể cả `all`, gen E, mẫu nộp, danh sách loại, `is_lab_host`, thiếu vùng) | Có test |
| B2 | Migration 0015: `acgt_count` đúng cho chuỗi có chữ thường, N, gạch, ký tự IUPAC; lên, xuống, lên lại; nạp GenBank và nộp mẫu ghi đúng cột | Có test |
| B3 | Hash đổi khi đổi commit workflow, `pathogen.toml`, overlay, chuỗi, ngày, vai trò; không đổi khi đổi tên hiển thị, địa danh | Có test |
| B4 | File đầu vào: đúng cột, đúng thứ tự, header FASTA là mã nội bộ; không có tên hiển thị, địa danh gốc, ngày nguyên văn (kể cả khi chúng chứa ký tự shell); ngày đúng bốn dạng | Có test |
| B5 | Overlay đúng nội dung; lệnh đặt đích trước `--configfile`; `snakemake` được phép, tên khác vẫn bị từ chối | Có test |
| B6 | Vendor bị sửa thì job hỏng trước khi chạy công cụ | Có test |
| B7 | Benchmark thành bước con; mẫu bị workflow loại bị bỏ khỏi build; mẫu nộp bị loại có ghi chú, lần sau vào cây thì ghi chú mất | Có test |
| B8 | Dựng thật DENV1 khoảng 200 mẫu trong image worker: qua, tip là mã nội bộ, có `tip-frequencies.json`, publish được | Test `tools` |
| B9 | Dựng thật đủ 10 dataset trên máy phát triển; ghi thời gian | `do-dac/results/P24-build-workflow/` |
| B10 | Gắn tạm mẫu nộp vẫn chạy trên cây genome dựng bằng workflow | e2e nộp mẫu trên stack thật |
| B11 | Mutation check | `mutants_p24.py` |
| B12 | Reviewer độc lập hai pha | mục review |
