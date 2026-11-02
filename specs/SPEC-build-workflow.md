# Spec: dựng cây bằng workflow của Nextstrain (`build_dataset` v2)

Trạng thái: **xong** (Phase 24, 2026-10-23). Thuộc dòng K1–K8 của `specs/SPEC-parity.md`; quyết định ở ADR-011. Phần trước: `specs/SPEC-pathogens.md` (Phase 23).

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

**Hash đầu vào** (`inputs_hash`) tính trên: mẫu được chọn, vai trò, **dòng metadata sẽ ghi cho mẫu** (cùng hàm với file đầu vào, `app/build/metadata.py`: ngày, nước, vùng, vật chủ, serotype và các cột khác), SHA-256 của chuỗi gốc, commit của workflow, SHA-256 của `pathogen.toml` và nội dung overlay. Đổi một trong số đó thì lịch dựng lại; tên hiển thị và địa danh gốc không vào file nên không vào hash. Phiên bản công cụ không nằm trong hash: chúng gắn với image, và đổi image là việc làm tay, kèm dựng lại bằng tay.

### Đầu vào cho workflow (`app/build/inputs.py`, dòng metadata ở `app/build/metadata.py`)

Trong `phylogenetic/data/` của bản chép:
- `metadata_<serotype>.tsv`, cột theo schema ingest Nextstrain: `vs_id` (= mã nội bộ, `strain_id_field`), `strain` (= mã nội bộ), `accession`, `date`, `region`, `country`, `host`, `is_lab_host`, `serotype_genbank`, `genotype_nextclade`, `major_lineage`, `minor_lineage`, `authors`, `institution`, `url`, `host_type`, `host_genus`.
  - **Tên hiển thị, địa danh gốc và ngày nguyên văn không bao giờ vào file** (giữ ADR-003; plan đề xuất `strain` = tên hiển thị, không theo vì workflow không cần, và bản publish lấy chúng từ database). Cột nào không có giá trị thì để trống.
  - `date` viết từ `date_min`/`date_max`: một ngày; `YYYY-MM-XX` khi đúng trọn một tháng; `YYYY-XX-XX` khi đúng trọn một năm; khoảng khác viết `YYYY-MM-DD/YYYY-MM-DD` (Augur 34 hiểu dạng này). Bản cũ viết khoảng vắt hai năm thành `XXXX-XX-XX`, tức "không biết ngày".
  - Mẫu nộp: `region = Asia`, `serotype_genbank` = lineage đã xác định lúc nộp, `is_lab_host` trống.
- `sequences_<serotype>.fasta`: chuỗi gốc, header là mã nội bộ.
- `exclude.txt`, `include.txt`: rỗng (mẫu đã được loại lúc chọn; danh sách của workflow khoá theo accession nên không khớp tên mẫu).

### Chạy (`app/build/workflow.py`)

1. Chép cả thư mục vendor (mọi file có trong `SHA256SUMS`, kể cả `example_data/`, khoảng 2 MB) vào thư mục làm việc của job.
2. Kiểm **bản chép** bằng `verify_vendored`: lệch thì job hỏng trước khi chạy gì. Kiểm bản sẽ chạy, không kiểm bản gốc, nên không có khe giữa lúc kiểm và lúc chạy.
3. Ghi `overlay.yaml` với nội dung JSON (cú pháp flow của YAML: không cần thư viện YAML; đuôi `.json` thì Snakemake đọc thành `OrderedDict` và workflow hỏng ở `yaml.dump`): `serotypes`, `genes` chỉ còn đích của dataset; `inputs` trỏ vào `data/`; `strain_id_field: vs_id`; `filter.exclude`, `filter.include` trỏ vào file rỗng; `filter.subsample_max_sequences` = 100000 (webapp đã chọn mẫu). Các khoá khác của config upstream giữ nguyên (Snakemake gộp sâu).
4. `snakemake <đích JSON> <đích tip-frequencies> --cores <tool_threads> --configfile overlay.yaml` qua `run_tool` (đích đứng **trước** `--configfile`), `cwd` là bản chép, timeout 8 giờ, tên bước `workflow`. `snakemake` được thêm vào danh sách công cụ được phép. `PATH` của công cụ không có venv của webapp, nên `python3` trong các rule là Python của image (có Biopython).
5. Đọc `benchmarks/**/*.txt`: mỗi file thành một bước con đã xong (tên là đường dẫn tương đối, ví dụ `denv1/genome/refine`; số đo `s`, `max_rss`). Làm cả khi workflow hỏng: Snakemake chỉ ghi benchmark của rule đã xong, nên các bước con cho biết nó hỏng sau rule nào.

### Sau khi chạy

- Tip của cây là mẫu thật sự vào cây. Mẫu được chọn mà không thành tip (workflow lọc, hay không cắt được gen E) bị bỏ khỏi `build_sample`, như trước.
- Với **mẫu nộp** bị bỏ: kết quả job liệt kê mã của chúng; `sample.meta.dropped_from` ghi slug dataset. Ghi chú chỉ nói về lần dựng gần nhất: một build sau mà mẫu vào cây, hoặc không còn được chọn (bị ẩn, hết chỗ), thì xoá slug. API trả `droppedFrom` là danh sách `{dataset, title}` (dataset đã bị xoá thì bỏ qua); trang "Mẫu của tôi" hiện "Không vào cây <tiêu đề> ở lần dựng gần nhất". **Từ Phase 52** ghi chú này nằm ở bảng `submission_outcome`, kèm bước đã bỏ mẫu và lần dựng (`specs/SPEC-mau-nop-vao-cay.md`); khoá `dropped_from` không còn.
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
| B3 | Hash đổi khi đổi commit workflow, `pathogen.toml`, overlay, chuỗi, ngày, vai trò, metadata mà workflow đọc (vật chủ, vùng, genotype, serotype của mẫu nộp…); không đổi khi đổi tên hiển thị, địa danh | Có test |
| B4 | File đầu vào: đúng cột, đúng thứ tự, header FASTA là mã nội bộ; không có tên hiển thị, địa danh gốc, ngày nguyên văn (kể cả khi chúng chứa ký tự shell); ngày đúng bốn dạng | Có test |
| B5 | Overlay đúng nội dung; lệnh đặt đích trước `--configfile`; `snakemake` được phép, tên khác vẫn bị từ chối | Có test |
| B6 | Vendor bị sửa thì job hỏng trước khi chạy công cụ | Có test |
| B7 | Benchmark thành bước con, kể cả khi workflow hỏng; mẫu bị workflow loại bị bỏ khỏi build; mẫu nộp bị loại có ghi chú, lần sau vào cây hay không còn được chọn thì ghi chú mất; trang "Mẫu của tôi" hiện ghi chú | Có test, e2e |
| B8 | Dựng thật trong image worker, trên bộ mẫu nhỏ có sẵn trong repo: cây genome DENV1 và cây gen E DENV1 (kèm một mẫu nộp ghi ngày dạng khoảng): qua, tip là mã nội bộ, có `tip-frequencies.json`, publish được | Test `tools` |
| B9 | Dựng thật đủ 10 dataset trên máy phát triển; ghi thời gian | `do-dac/results/P24-build-workflow/` |
| B10 | Gắn tạm mẫu nộp vẫn chạy trên cây genome dựng bằng workflow | e2e nộp mẫu trên stack thật |
| B11 | Mutation check | `mutants_p24.py` |
| B12 | Reviewer độc lập hai pha | mục review |

## Kết quả (2026-10-23)

| # | Kết quả | Kiểm bằng |
|---|---|---|
| B1 | Đạt | `tests/test_build_selection.py`: mỗi dòng của bảng điều kiện một test, kể cả `all`, gen E (độ phủ rỗng, `NA`, thiếu cột), mẫu nộp, danh sách loại, `is_lab_host`, thiếu vùng. Database phát triển: số mẫu Việt Nam đủ điều kiện theo luật mới ≥ luật cũ ở cả bốn serotype (1583/1578, 565/532, 78/63, 169/129; `evidence-p24-stack-that.txt`) |
| B2 | Đạt | `tests/test_migrations.py`; database phát triển lên 0015 trên 59.551 chuỗi, 23.457 chuỗi có ít nhất 5.000 A/C/G/T |
| B3 | Đạt | `tests/test_schedule.py`: commit, cấu hình, overlay, chuỗi, ngày, vai trò, vật chủ, vùng, genotype, tác giả, serotype của mẫu nộp đều đổi hash; tên hiển thị và địa danh thì không |
| B4 | Đạt | `tests/test_build_inputs.py`: cột và thứ tự, header là mã nội bộ, tab và xuống dòng trong ô, tên có ký tự shell không vào file nào, ngày đúng bốn dạng |
| B5 | Đạt | `tests/test_build_workflow.py`, `tests/test_build_pipeline.py` (argv thật, `cwd`, timeout, môi trường chỉ có `AUGUR_RECURSION_LIMIT` và `MAFFT_BINARIES`) |
| B6 | Đạt | Sửa, thêm, xoá một file của bản gốc, hay đổi bản chép ngay sau khi chép: job hỏng trước khi công cụ nào chạy |
| B7 | Đạt | `tests/test_build_pipeline.py` (bước con kể cả khi workflow hỏng; ghi chú mất khi mẫu vào cây hay không còn được chọn), `tests/test_submissions_api.py` (`droppedFrom` kèm tiêu đề, bỏ dataset đã xoá), e2e `submission.spec.ts` (trang "Mẫu của tôi" hiện ghi chú). Từ Phase 52: bảng `submission_outcome` thay khoá `dropped_from` |
| B8 | Đạt | Test `tools` trong image worker trên bộ mẫu nhỏ của repo (34 bản ghi): cây genome DENV1 (tip là mã nội bộ, `country` suy luận, `clade_membership`, tần suất, đặt thử một mẫu ngoài cây bằng Nextclade) và cây gen E DENV1 kèm một mẫu nộp ghi ngày `2019-03-15/2019-04-20` (tip của nó nằm trong khoảng đó). Quy mô 2.000 mẫu do B9 kiểm |
| B9 | Đạt | Mười dataset dựng thật trên máy phát triển, khoảng 90 phút tổng; genome 12–13 phút, gen E 6–7 phút (`do-dac/results/P24-build-workflow/README.md`) |
| B10 | Đạt | `npm run e2e:web`: mẫu nộp thành tip tạm trên cây `dengue-denv1` do workflow dựng trong 30 giây; placement dùng `root_sequence` của cây làm reference |
| B11 | Đạt | 56 mutant, 56 bị bắt (`evidence-p24-mutation-cuoi-{1,2,3}.txt`). Lượt đầu (47 mutant) một mutant không áp dụng được vì `ruff format` đổi cách ngắt dòng; chạy lại sau khi lấy chuỗi tìm từ mã đã format |
| B12 | Đạt | Mục review dưới đây |

Chạy đủ (Git Bash, 2026-10-23, sau khi sửa theo review): `pytest` trong image api → 921 passed, 13 skipped; trong image worker → 934 passed; `ruff` sạch. Frontend: `npm test` → 298 passed; `typecheck`, `lint` sạch; `npm run e2e:web` → 63 passed. Ảnh ở 1280 px và 390 px: `do-dac/results/P24-build-workflow/anh/` (không tràn ngang, không lỗi trên trang).

Ba lỗi chỉ lộ ra khi chạy workflow thật trên stack, mỗi lỗi có test hỏng trước khi sửa:
- Overlay đuôi `.json`: Snakemake đọc thành `OrderedDict`, workflow hỏng ở `yaml.dump` khi ghi lại config. Sửa: `overlay.yaml` mở đầu bằng một dòng chú thích.
- `run_tool` chỉ chuyển một danh sách biến môi trường cố định, thiếu `MAFFT_BINARIES` của image: MAFFT báo `v0.000 != v7.475`. Sửa: danh sách biến của image được chuyển (`_IMAGE_ENV`); test khẳng định biến của worker như URL database không đi theo.
- Gắn tạm bằng Nextclade hỏng ("mutation origin state inconsistent") vì workflow suy ra gốc cây, khác reference của lineage. Sửa: lấy `root_sequence` của chính cây làm `--input-ref`.

## Review độc lập (2026-10-23)

Reviewer hai pha (pha 1 chỉ nhận yêu cầu, viết 40 điều cần kiểm; pha 2 nhận patch và bằng chứng). Không có phát hiện mức cao. Mỗi phát hiện được kiểm lại trong mã:

| # | Mức | Phát hiện | Xử lý |
|---|---|---|---|
| F1 | vừa | B8 dựng 34 mẫu chứ không 200; cây gen E và ngày dạng khoảng chưa chạy qua công cụ thật | Đúng. Thêm test `tools` cho cây gen E kèm mẫu nộp ghi ngày dạng khoảng; B8 ghi lại quy mô thật, quy mô 2.000 do B9 kiểm |
| F2 | vừa-thấp | Ghi chú trên trang "Mẫu của tôi" không có test; hiện slug thay vì tên; không có CSS | Đúng. API trả `{dataset, title}`, trang hiện tiêu đề, màu cảnh báo; thêm bước e2e |
| F3 | thấp | Bằng chứng hỏng trước dừng ở lỗi import | Nhận. Mutation 56/56 bù; các test thêm sau review có bằng chứng hỏng riêng (`evidence-p24-review-do-truoc-*.txt`) |
| F4 | thấp | Ghi chú `dropped_from` cũ khi mẫu không còn được chọn; dataset đã xoá vẫn được nêu | Đúng (test hỏng trước). Lần dựng xoá ghi chú của mẫu không còn trong build; API bỏ dataset không còn. `GET /api/samples/{id}` vẫn trả cả `meta`, gồm slug này: không phải dữ liệu riêng tư, giữ nguyên |
| F5 | thấp | Hash không gồm metadata mà workflow đọc (nước, vùng, serotype…): sửa metadata thì cây không được dựng lại | Đúng (5 test hỏng trước). Dòng metadata tách ra `app/build/metadata.py`, dùng chung cho file đầu vào và hash |
| F6 | thấp | Workflow hỏng thì mất bước con của các rule đã xong | Đúng (test hỏng trước). Đọc benchmark trong `finally` |
| F7 | thấp | Chép cả vendor (kể cả `example_data/`) vào mỗi job | Nhận, không sửa: khoảng 2 MB, `verify_vendored` cần đủ mọi file trong `SHA256SUMS`. Spec ghi lại đúng cách làm |
| F8 | thấp | `clades_genotypes.tsv` của đường cũ không còn ai dùng | Đúng. Xoá; sửa `NGUON.md` |
| F9 | thấp | Thiếu mutant cho vai trò trong hash, kiểm bản gốc thay bản chép, `cwd` | Thêm H05, H06, W08 (kèm test bản chép bị đổi sau khi chép), P09–P12, A02, A03 |
| F10 | thấp (nghi vấn) | Accession có hậu tố phiên bản không khớp danh sách loại | Không xảy ra: 0/59.551 accession trong database có dấu chấm; các dòng có dấu chấm trong `exclude.txt` đều là chú thích |

Bản ghi: `do-dac/results/bang-chung/review-p24-pha1.txt`, `review-p24-pha2.txt`.

## Điều cần biết

- **Cây `all/E` mất khoảng 14% mẫu** (288/2.000, không mẫu DENV4 nào) ở rule `align_and_extract_E` của workflow: gen E của mọi serotype được cắt bằng Nextclade theo reference DENV4, chuỗi xa quá thì không seed được. Hành vi của upstream, không sửa (ADR-011); Phase 26 so với cây của Nextstrain.
- Các cây khác mất 0,4–1,8% mẫu ở `refine --clock-filter-iqd 4`. Mẫu GenBank bị loại thì cây ít tip hơn trần; mẫu nộp bị loại thì người nộp thấy ghi chú.
- Hash đổi theo metadata: một lần nạp lại GenBank sửa vùng hay serotype của mẫu đã chọn sẽ làm lịch dựng lại cây đó (một lần mỗi chu kỳ 24 giờ).
- Lên mã P24 làm hash của mọi dataset đổi, nên lịch dựng lại cả mười cây (khoảng 90 phút). Máy khởi động lại giữa lúc dựng thì job đó hỏng ("Worker stopped reporting"), không publish gì; chạy lại bằng tay hoặc chờ chu kỳ sau.
- Test e2e huỷ dựng cây giờ chờ bước `workflow`; sau khi huỷ, các rule đã xong vẫn hiện thành bước con.
