# ADR-011: Phần tính toán khoa học chạy bằng workflow `nextstrain/dengue` ghim theo commit

## Status
Accepted

## Date
2026-10-23

## Context
Tới commit `518851a`, build tự gọi sáu lệnh augur và IQ-TREE (`build/pipeline.py`) với tham số riêng. So với workflow `nextstrain/dengue` (`phylogenetic/`), phần này lệch ở những chỗ đổi kết quả khoa học:

- `refine` dùng `--coalescent opt` và tự ước lượng tốc độ đồng hồ; upstream dùng `const` và tốc độ cố định theo serotype × gen (DENV1 genome 0,00061);
- không có `augur traits` (nước, vùng của tổ tiên), không có `augur frequencies`, không có cây gen E và cây `all`;
- không áp `exclude.txt` của upstream, không lọc `is_lab_host`.

Chép từng tham số sang `pipeline.py` sửa được hôm nay, nhưng mỗi lần upstream đổi (tốc độ đồng hồ, danh sách loại trừ, định nghĩa clade) lại phải chép lại bằng tay, và không có cách nào biết hai bên còn khớp nhau. Câu "giữ nguyên phần tính toán khoa học của Nextstrain" chỉ đúng nếu chính mã của Nextstrain chạy.

Phép thử P20 (`do-dac/results/P20-thu-workflow/`, ngoài repo) chạy workflow ở commit `f6bb8a3`, nguyên vẹn, trong image worker, từ một bản chép trong thư mục job, với một config overlay và tên mẫu là mã nội bộ:

| Cỡ (DENV1, 75% Việt Nam) | Kết quả | Thời gian (cây genome + cây E) | `refine` genome |
|---|---|---:|---:|
| 200 | 26/26 rule qua; 188 tip | 118 s | 42 s |
| 2.000 | 26/26 rule qua; 1.844 tip (genome), 1.838 (E) | 930 s | 472 s |

Đường build cũ ở 2.000 mẫu, chỉ cây genome: 755–770 s, `refine` 649–660 s (`docs/KET-QUA.md`). Đầu ra của workflow có trait kèm độ tin cậy ở mọi nút trong, genotype, đột biến nt/aa, khoảng tin cậy của ngày, `root_sequence`, tần suất tip, và qua `augur validate export-v2`.

## Decision
1. **Workflow được chép vào repo** ở `vendor/nextstrain-dengue/` (`phylogenetic/`, `shared/`, `nextstrain-pathogen.yaml`), ghim commit `f6bb8a3`, không sửa dòng nào. `VENDORED.md` ghi nguồn, commit, ngày và cách nâng cấp; một danh sách hash của từng tệp được kiểm bằng test. Nâng commit là một việc riêng, có chạy lại bộ đối chứng (`specs/SPEC-parity.md`, K9).
2. **Ứng dụng chỉ quyết đầu vào.** Một build: chọn mẫu từ database → ghi `metadata_<serotype>.tsv` (schema ingest của Nextstrain, `vs_id` = `internal_id`) và `sequences_<serotype>.fasta` (header là `internal_id`) → chép workflow vào thư mục job → ghi `overlay.yaml` → chạy **một** lệnh `snakemake` → lưu `auspice/*.json`. Overlay chỉ chứa các khoá: `serotypes`, `genes`, `inputs`, `strain_id_field`, `display_strain_field`, `filter.exclude`, `filter.subsample_max_sequences`. Mọi tham số khoa học còn lại là của upstream.
3. **`snakemake` được thêm vào danh sách công cụ của `run_tool`** (ADR-003).
4. **Ranh giới tin cậy:**
   - chỉ chạy mã workflow ở commit đã vendor; tệp nào trong `vendor/` không khớp hash thì build không chạy;
   - giá trị metadata chỉ đi vào tệp, không bao giờ vào lệnh. Lệnh shell của các rule chỉ chứa đường dẫn trong thư mục job, wildcard, và giá trị config do ứng dụng ghi từ cấu hình mầm bệnh trong repo, không từ request;
   - tên mẫu trong mọi tệp đưa cho công cụ là mã nội bộ (ADR-003, quyết định 1).
5. **Môi trường của snakemake** là môi trường tối thiểu của `run_tool`, với `PATH` không có venv của ứng dụng: các script Python của upstream cần Python của image (có Biopython).
6. **Seed không cố định**, như Nextstrain: workflow không có chỗ truyền seed cho IQ-TREE. Phần lệch giữa hai lần dựng được đo trong bộ đối chứng.

Quan hệ với các ADR trước:
- **ADR-005** bị thay thế cho đường build (MAFFT trong workflow gióng lại mỗi lần). Gióng một lần bằng Nextclade vẫn dùng cho mẫu nộp: đoán serotype, kiểm chất lượng, tip tạm (ADR-009).
- **ADR-003:** danh sách công cụ thêm `snakemake`. Quyết định 4 của ADR-003 ("build không dùng lệnh nào của Augur có đi qua shell") không còn đúng; thay bằng ranh giới tin cậy ở trên.
- **ADR-004:** build còn một bước lớn. Thời gian và bộ nhớ của từng rule đọc từ `benchmarks/` của workflow sau khi chạy, ghi thành các dòng `job_step`.

## Alternatives Considered

### Giữ `pipeline.py`, chép tham số của upstream (phương án b)
- Ưu: không thêm công cụ; giữ từng bước là một `job_step` thật; giữ gióng một lần.
- Nhược: mỗi thay đổi của upstream phải chép tay; cây E, cây `all`, traits, frequencies, màu, cấu hình Auspice đều phải viết lại; không chứng minh được là "cùng mã".
- Loại: P20 cho thấy workflow chạy được nguyên vẹn, nên lý do chọn (b) — workflow không chạy nổi — không xảy ra.

### Tải workflow từ GitHub khi build image
- Ưu: repo ứng dụng nhẹ hơn.
- Nhược: build image cần mạng và phụ thuộc GitHub; người đọc mã không thấy workflow nằm đâu.
- Loại: chép vào repo thì clone là đủ, và review thấy được từng thay đổi khi nâng commit.

### Mount bản có sẵn trên máy (`repos/pathogens/dengue`) chỉ đọc
- Ưu: không tải, không chép.
- Nhược: người clone repo ứng dụng phải tự có đúng commit đó ở đúng chỗ.
- Loại: không tự chứa.

### Chạy bằng `nextstrain build`
- Ưu: cách Nextstrain khuyên dùng.
- Nhược: Nextstrain CLI điều khiển runtime (Docker, conda, AWS Batch); worker đã ở trong image `nextstrain/base`, chạy thêm một lớp nữa là không cần.
- Loại: gọi thẳng `snakemake` trong image cho cùng kết quả.

## Consequences
- Build chậm hơn đường cũ ở cùng số mẫu (930 s cho hai cây so với khoảng 760 s cho một cây ở 2.000 mẫu), vì MAFFT gióng lại mỗi lần và có thêm cây E. `refine`, bước đắt nhất, lại nhanh hơn (472 s so với khoảng 650 s) nhờ tốc độ đồng hồ cố định. Tiêu chí 2 của `docs/KET-QUA.md` ("build không gióng lại") bị thay thế bởi ADR này.
- Số build tăng từ 4 lên 10 (`all`, `denv1`–`denv4` × `genome`, `E`), xếp hàng trên một worker. Lịch chỉ dựng khi đầu vào đổi (ADR-010) vẫn giữ chi phí trong tầm.
- `exclude.txt` và `include.txt` của upstream khoá theo accession. Ứng dụng bỏ mẫu trong `exclude.txt` ngay lúc chọn mẫu (ở P20, 145/2.000 mẫu được chọn nằm trong danh sách, phần lớn là bản trùng), và ghi một `exclude.txt` theo mã nội bộ cho workflow.
- Lệnh `snakemake` phải đặt đích **trước** `--configfile`, vì tuỳ chọn này nhận nhiều giá trị. Snakemake gộp sâu overlay vào config của upstream; list bị thay cả.
- Mã ứng dụng bỏ được `run_tree_steps`, `tree_command`, `refine_args`, `tree_seed`, `clade_prefix` và phần ghi FASTA đã gióng.
- Cây genome và cây E của cùng một serotype có thể có tập tip khác nhau (lọc theo độ dài và clock filter riêng).
- Một rule hỏng làm hỏng cả build; Snakemake không được dùng lại kết quả của lần trước (mỗi job một thư mục mới), như ADR-004.
- Nhập nhầm một tệp ngoài commit đã ghim vào `vendor/` bị test hash bắt; còn một commit upstream độc hại thì không — nâng commit phải được đọc như đọc mã của chính ứng dụng.
