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
| ~~độ phủ gen ≥ 0,9 (chỉ dataset không phải genome)~~ bỏ ở Phase 70: cây gen E nhận như upstream | | |
| có nước và vùng (workflow loại `country=?`, `region=?`) | `country`, `meta.region` | `country`; vùng được điền "Asia" |
| không phải mẫu nuôi cấy phòng thí nghiệm | `meta.is_lab_host` khác `'true'` | như nhau |
| không nằm trong danh sách loại | accession không có trong `exclude.txt` của workflow (đường dẫn trong `pathogen.toml`) và `app/pathogens/<id>/exclude_vn.txt` | như nhau (mẫu nộp không có accession) |

Loại trước khi chọn là để không phí ngân sách: ở Phase 20, 145/2.000 mẫu được chọn nằm trong `exclude.txt`.

`acgt_count` được tính lúc nạp (GenBank) và lúc nộp; migration `0015` thêm cột và điền cho mọi chuỗi có sẵn.

**Hash đầu vào** (`inputs_hash`) tính trên: mẫu được chọn, vai trò, **dòng metadata sẽ ghi cho mẫu** (cùng hàm với file đầu vào, `app/build/metadata.py`: ngày, nước, vùng, vật chủ, serotype và các cột khác), SHA-256 của chuỗi gốc, commit của workflow, SHA-256 của `pathogen.toml` và nội dung overlay. Đổi một trong số đó thì lịch dựng lại; tên hiển thị và địa danh gốc không vào file nên không vào hash. Phiên bản công cụ không nằm trong hash: chúng gắn với image, và đổi image là việc làm tay, kèm dựng lại bằng tay.

### Đầu vào cho workflow (`app/build/inputs.py`, dòng metadata ở `app/build/metadata.py`)

Trong `phylogenetic/data/` của bản chép:
- `metadata_<serotype>.tsv`, cột theo schema ingest Nextstrain, đúng `METADATA_COLUMNS` của `app/build/metadata.py`: `vs_id` (= mã nội bộ, `strain_id_field`), `strain` (= mã nội bộ), `accession`, `date`, `region`, `country`, `host`, `is_lab_host`, `serotype_genbank`, `major_lineage`, `minor_lineage`, `authors`, `url`, `host_type`, `host_genus`. (Bản trước của đoạn này còn ghi `genotype_nextclade` và `institution`, hai cột đã bỏ ở Phase 52 vì workflow không đọc; review lần ba, A10.)
  - **Tên hiển thị, địa danh gốc và ngày nguyên văn không bao giờ vào file** (giữ ADR-003; plan đề xuất `strain` = tên hiển thị, không theo vì workflow không cần, và bản publish lấy chúng từ database). Cột nào không có giá trị thì để trống.
  - `date` viết từ `date_min`/`date_max`: một ngày; `YYYY-MM-XX` khi đúng trọn một tháng; `YYYY-XX-XX` khi đúng trọn một năm; khoảng khác viết `YYYY-MM-DD/YYYY-MM-DD` (Augur 34 hiểu dạng này). Bản cũ viết khoảng vắt hai năm thành `XXXX-XX-XX`, tức "không biết ngày".
  - Mẫu nộp: `region = Asia`, `serotype_genbank` = lineage đã xác định lúc nộp, `is_lab_host` trống; `major_lineage`, `minor_lineage` là genotype mà hệ thống gán bằng Nextclade lúc nhận mẫu (Phase 72, `SPEC-gen-e.md`), trống khi chưa gán.
- `sequences_<serotype>.fasta`: chuỗi gốc, header là mã nội bộ.
- `exclude.txt`, `include.txt`: rỗng (mẫu đã được loại lúc chọn; danh sách của workflow khoá theo accession nên không khớp tên mẫu).

### Chạy (`app/build/workflow.py`)

Mục này viết cho workflow dengue, cái đầu tiên. Mỗi kiểu workflow có một **adapter** trong `ADAPTERS` của
`app/build/workflow.py` quyết định overlay và đích của `snakemake`: `_Dengue`, `_Measles`, `_Ncov` (Phase 29, Phase 63),
`_Rsv` (Phase 78, sửa ở R4). `ADAPTERS` là danh sách kiểu duy nhất kể từ Phase 78 — không còn `Literal` ba giá trị trong
registry — và `check_workflows()` chạy lúc khởi động của **cả** API lẫn worker, nên một mầm bệnh khai kiểu lạ làm tiến
trình không lên. Từng adapter được đặc tả ở `SPEC-nhieu-mam-benh.md`; hai bước dưới đây (chép vendor, kiểm checksum) và
cách đọc benchmark thì chung cho mọi kiểu.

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

## Phase 70: chọn mẫu theo quyết định khoa học (2026-11-28)

Sửa các phát hiện khoa học của review lần hai (`#6`, `#15`, `#16`, E8, F5–F7), theo lựa chọn của người dùng: sởi ép
các chủng mà upstream luôn giữ; cây gen E bỏ ngưỡng độ phủ 0,9 khi chọn mẫu (cửa nộp giữ 0,9); kho bối cảnh
SARS-CoV-2 25.000. Sau khi gộp, R3 dựng lại cả 12 cây.

### Thiết kế

- **Sởi (#6).** `[workflow] include` của `pathogen.toml` trỏ tới danh sách luôn giữ của upstream
  (`defaults/include_strains_N450.txt`, khoá theo mã Pathoplexus). Registry đọc nó thành `Pathogen.included_accessions`.
  Bước chọn mẫu thêm mọi mẫu có accession trong danh sách, ngoài trần, như `augur subsample --include` giữ chúng bất kể
  bộ lọc: chỉ cần đúng mầm bệnh, đã công bố, có chuỗi, không nằm trong danh sách loại. Không xét nước, vùng hay độ
  dài (27/34 chủng không có nước), nhưng phải có ngày: file đầu vào và cây theo thời gian cần nó (cả 34 chủng đều
  có). Vai trò `home` khi nước là nước nhà, còn lại `context`. Adapter sởi trả danh sách đó
  làm `upstream_include`, nên `include.txt` có mã nội bộ của các chủng này, và overlay thêm
  `custom_subsample.<đích>.samples.all.include = data/include.txt`. Khác upstream: không chia `early`/`late` và không
  lọc `min_date: 1950` (webapp đã chọn mẫu; chưa có mẫu sởi nào trước 1950 trong database).
- **Gen E (#15).** Bỏ điều kiện `<gen>_coverage >= min_gene_coverage` ở bước chọn mẫu: cây gen E nhận như upstream,
  workflow tự loại chuỗi không cắt được gen (`align_and_extract_E`, `--min-length 1000`). `min_gene_coverage` chỉ còn là
  ngưỡng của cửa nộp (`kinds.py`, quyết định riêng của VStrain), nên vào `_TREE_IRRELEVANT`.
- **SARS-CoV-2 (#16).** `context_pool` và `context_candidates` lên 25.000 (P62a đã đo proximity với kho 25.000: qua).
- **E8.** Lần nạp gửi `If-None-Match`/`If-Modified-Since` lấy từ `SOURCE.json` của lần nạp **thành công** gần nhất có
  cùng cấu hình nguồn (`config`, hash của `[source]`). Cả hai file trả 304 thì job dừng sớm với `unchanged: true`, không
  tạo thư mục ngày, không nạp. Một file đổi thì tải lại cả hai. Lần nạp xong ghi `imported_at` vào `SOURCE.json`; lần tải
  mà nạp hỏng không bao giờ làm mốc. Đổi cấu hình nguồn (ví dụ `context_pool`) thì tải lại không điều kiện.
- **F5.** Docstring của `inputs_hash` không hứa "cùng hash thì ra cùng cây": workflow có bước ngẫu nhiên, hash chỉ
  quyết định có dựng lại hay không.
- **F7.** Chỉ báo tin cậy của tip tạm (`confidence.py`) đổi độ phân kỳ ra số thay thế bằng cách nhân với độ dài
  reference: đúng khi `div` tính theo từng vị trí. Adapter khai `divergence_per_site` (dengue, sởi: có; ncov:
  `divergence_unit: mutations`, không). `submission_pathogen()` từ chối mầm bệnh nhận mẫu nộp mà cây có `div` tuyệt đối.

### Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| S1 | Đủ 34 chủng của `include_strains_N450.txt` trong danh sách chọn và trong `include.txt` của cây sởi, cả khi phần trong nước và bối cảnh đã đầy trần, cả chủng không có nước hay vùng; chủng bị loại, chưa công bố hay không có chuỗi thì không | pytest `test_build_selection.py`, `test_build_inputs.py`, `test_pathogen_registry.py`; R3 đếm trong cây |
| S2 | Overlay sởi có `include: data/include.txt` ở `custom_subsample` | pytest `test_build_workflow.py` |
| S3 | Cây gen E chọn cả bản ghi có độ phủ dưới 0,9; cửa nộp vẫn đòi 0,9; đổi `min_gene_coverage` không đổi hash cây | pytest `test_build_selection.py`, `test_sequence_kinds.py`, `test_pathogen_registry.py` |
| S4 | `context_pool` = `context_candidates` = 25.000 | pytest `test_pathogen_registry.py` |
| S5 | Nạp gửi request có điều kiện; hai file 304 thì không nạp, không tạo thư mục; một file đổi thì nạp đủ; mốc chỉ từ lần nạp thành công cùng cấu hình | pytest `test_genbank_source.py` |
| S6 | Mầm bệnh nhận mẫu nộp phải có cây `div` theo vị trí; cờ của adapter khớp cấu hình vendor | pytest `test_submission*.py`, `test_build_workflow.py` |
| S7 | Hash đầu vào: cả 12 cây đổi (dengue vì S3, sởi vì S1, SARS-CoV-2 vì S4 và cấu hình) | `hash_dau_vao.py` trước và sau |
| S8 | R3: 12 job dựng cây thành công; đo 1b gen E, số mẫu E thêm, 34 chủng trong cây sởi, trung vị đột biến tới bối cảnh SARS-CoV-2 | `do-dac/results/R3-dung-lai/` |

### Kết quả (mã, 2026-11-28)

- S1, S2: sởi với dữ liệu phát triển chọn 2.028 mẫu, đủ 34/34 chủng (27 chủng không có nước, vai trò `context`); 28
  mẫu nằm ngoài trần 2.000.
- S3: đo trên dữ liệu phát triển trước khi sửa, cả năm cây gen E đều chạm trần 2.000; bỏ ngưỡng thì đổi chỗ trong
  cây: `dengue-all-e` 137 mẫu (32 có độ phủ dưới 0,5), DENV1 65, DENV2 108, DENV3 124, DENV4 106.
- S5: thêm hai ca sau lượt mutation đầu (C04, C08 sống): chỉ file sau đổi thì file đầu tải lại trọn; file đầu đã đổi
  thì file sau hỏi không điều kiện.
- S7: cả 12 hash đổi (`hash_dau_vao.py` trên cùng dữ liệu, trước và sau mã).
- pytest api 1.811 test, không hỏng; worker 1.811 passed; `ruff` sạch; vitest 857; `npm run e2e` 165/1, `npm run e2e:web` 174/1.
- Mutation 24/24 (`mutants_p70.py`): 22/24 ở lượt đầu, C04 và C08 bị bắt sau khi thêm test.
- Không reviewer (không đụng quyền, xoá dữ liệu hay migration).
- S8 ghi ở mục R3 dưới đây, sau khi dựng lại.

### Điều cần biết

- Chủng ép vào cây phải có ngày (`date_min`): không có thì `augur_date` của file đầu vào hỏng.
- Danh sách luôn giữ khoá theo accession của Pathoplexus; đổi nguồn sởi thì kiểm lại `included_accessions` khớp
  accession trong database.
- `include.txt` được `augur subsample` tìm theo thư mục config rồi thư mục chạy, nên overlay ghi đường dẫn tương đối
  `data/include.txt`.
- Lần nạp đầu sau khi đổi `[source]` (R3: kho 25.000) tải lại không điều kiện; từ lần sau, nguồn chưa đổi thì job chỉ
  có bước `download` và kết quả `unchanged: true`.

## R3: dựng lại 12 cây sau Phase 70 (2026-11-29)

R3 dựng lại cả 12 cây bằng mã P70 trên dữ liệu phát triển (một lần nạp SARS-CoV-2 với kho 25.000 trước), rồi đo S8.
Khi đo 1b gen E, phát hiện tip tạm không gắn được lên cây có chuỗi gốc chứa dấu `-`; sửa trong R3.

### Sửa: chuỗi gốc có khoảng trống

`augur ancestral` suy ra gốc cây từ alignment, nên gốc có thể có `-` ở vị trí mà phần lớn chuỗi bên dưới thiếu. Từ
P24, gắn tạm đưa chính chuỗi gốc cho Nextclade làm `--input-ref`. Nextclade bỏ mọi dấu `-` khi đọc reference:

- cây gen E (1.485 nt) còn 1.483 nt, annotation `1..1485` vượt biên, Nextclade sập (`range end index 1485 out of range`);
- cây genome không sập, nhưng đột biến trên nhánh `-594A` không khớp base của reference đã bị dồn toạ độ, Nextclade
  dừng với "origin state of the mutation is inconsistent".

Cây hiện hành lúc phát hiện: root có `-` ở `dengue-denv2` (21 vị trí), `dengue-denv4` (20), `dengue-all` (1),
`dengue-denv4-e` (2); root DENV2/DENV4 có `-` từ build đầu tiên (2026-10-23). Database phát triển không có tip tạm nào nên
chưa có job gắn nào hỏng vì nó, nhưng mọi mẫu nộp DENV2, DENV4 (genome) và DENV4 gen E sẽ hỏng.

Sửa (`placement.py`): khi gốc có `-`, gắn tạm đưa Nextclade một bản sao cây ở thư mục làm việc của lần gắn:

- chuỗi gốc thay mỗi `-` bằng base của reference của gen ở cùng vị trí (gốc đã gióng theo reference nên cùng toạ độ),
  và `--input-ref` là chuỗi đó;
- trên mỗi đường từ gốc xuống, đột biến nuc đầu tiên tại một vị trí như vậy (`-594A`) được viết lại từ base mới
  (`T594A`), hay bỏ nếu đích bằng base mới; đột biến sau đó giữ nguyên;
- bỏ đột biến amino acid và chuỗi gốc amino acid: codon có `-` ở gốc được dịch thành `X`, Nextclade dịch reference ra
  amino acid thật và từ chối `X36K`. Gắn tạm chỉ dùng đột biến nuc (chỗ gắn, đột biến riêng, clade, QC).

Gốc không có `-` thì giữ đúng như trước (cây gốc, chuỗi gốc nguyên văn). Bản publish không đổi.

### Tiêu chí nghiệm thu (sửa)

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| G1 | Gốc có `-`: `--input-ref` cùng độ dài với gốc, `-` thay bằng base của reference | pytest `test_placement_read.py` |
| G2 | Đột biến nuc đầu tiên tại vị trí `-` trên mỗi đường được viết lại hay bỏ; đột biến về sau, đột biến ở vị trí khác giữ nguyên; không còn đột biến amino acid | pytest `test_placement_read.py` |
| G3 | Gốc không có `-`: cây đưa cho Nextclade là cây của build, không ghi file cây | pytest `test_placement_read.py` |
| G4 | Nextclade gắn được mẫu lên cây có gốc chứa `-` (gen E và genome) | pytest `-m tools` |
| G5 | Cây hiện hành DENV2, DENV4, DENV4-E: mẫu vốn là tip gắn lại được, ít đột biến riêng | `do-dac/scripts/r3-dung-lai/thu_viet_lai_cay.py` |

### Kết quả (2026-11-29)

Dữ liệu phát triển; số liệu và script ở `do-dac/results/R3-dung-lai/`, `do-dac/scripts/r3-dung-lai/`.

- **Nạp.** Job `ingest_genbank` SARS-CoV-2 (kho 25.000): 14.016 mẫu mới, 13.506 cập nhật; database có 29.158 mẫu
  SARS-CoV-2 (Việt Nam 3.304; trước 15.097).
- **Dựng lại.** 12 job dựng cây đều thành công, tổng 106,5 phút; publish và gắn lại đều thành công.

| Cây | Tip trước | Tip sau |
|---|---|---|
| `dengue-all` | 2.000 | 2.000 |
| `dengue-all-e` | 1.684 | 1.637 |
| `dengue-denv1` / `-e` | 1.733 / 1.992 | 1.703 / 1.976 |
| `dengue-denv2` / `-e` | 1.961 / 1.983 | 1.959 / 1.971 |
| `dengue-denv3` / `-e` | 1.981 / 1.981 | 1.980 / 1.933 |
| `dengue-denv4` / `-e` | 1.615 / 1.991 | 1.618 / 1.954 |
| `measles-n450` | 1.817 | 1.845 |
| `sars-cov-2-vietnam` | 2.958 | 2.804 |

- **S1 (sởi).** 34/34 chủng của `include_strains_N450.txt` là tip của cây mới (cây trước: 6/34).
- **S3 (gen E).** Tip có độ phủ E dưới 0,9 trong cây mới: `dengue-all-e` 68, DENV1 55, DENV2 86, DENV3 72, DENV4 60
  (cây trước: 0). Tổng tip cây gen E giảm nhẹ: workflow (`align_and_extract_E`, lọc đồng hồ) loại nhiều hơn trong số
  mẫu mới được chọn.
- **S4 (SARS-CoV-2).** Trung vị số đột biến từ tip bối cảnh tới tip Việt Nam gần nhất vẫn 7 (p25 4, p75 10, p90 13).
  Phần bối cảnh 723 → 569 tip, 88 → 65 nước: `augur subsample` của scheme proximity trả 589 trên trần 750 (23.403 ứng
  viên bị loại theo tiêu chí của nó), 35 mẫu bị QC loại sau khi gộp.
- **1b gen E (DENV1, 20 mẫu giữ lại, seed 1).** Lần chạy đầu sập ở bước gắn tạm: cây thiếu 20 mẫu có gốc chứa `-` (mục
  sửa ở trên). Sau khi sửa: gắn được 20/20, 0,57 s/mẫu (trung vị); trùng láng giềng với cây đầy đủ 18/20 (Việt Nam
  15/15, bối cảnh 3/5); trần (cây đầy đủ dựng lần hai) cũng 18/20 với chỗ gắn, cây đầy đủ hai lần trùng nhau 20/20. R1:
  20/20. Hai mẫu lệch là mẫu bối cảnh có độ phủ E 1,0 (Thái Lan chỉ có gen E, Philippines); workflow loại 42/1.956 mẫu
  của cây thiếu (R1: 2/1.967). Chưa tìm hiểu vì sao hai mẫu đó lệch.
- **Sửa gốc có `-`.** G1–G3: `test_placement_read.py` (5 test mới). G4: hai test `-m tools` hỏng trước khi sửa (gen E:
  `range end index 1485 out of range`; genome: `G2039A ... origin state ... inconsistent`), qua sau khi sửa, với cùng
  chỗ gắn và cùng số đột biến riêng như trên cây không có `-`. G5: trên cây hiện hành, Nextclade nguyên văn hỏng ở
  DENV2, DENV4, DENV4-E; với cây viết lại, mẫu vốn là tip gắn lại với 0–2 đột biến riêng (một mẫu DENV4 12), cây không có
  `-` (DENV1-E) cho kết quả y hệt.
- pytest api 1.792 passed / 24 skipped, worker 1.816 passed; `ruff` sạch. Mutation 11/11 (`mutants_r3.py`). Không đổi
  giao diện, không e2e. Không reviewer (không đụng quyền, xoá dữ liệu hay migration).

### Điều cần biết (R3)

- Gốc cây do `augur ancestral` suy ra có thể có `-`; cây genome DENV2, DENV4 có từ build đầu tiên. Mọi chỗ đưa chuỗi gốc
  cho Nextclade phải qua `tree_reference` và `nextclade_tree`.
- Database phát triển không có tip tạm nào, nên lỗi này chưa từng làm job gắn hỏng; e2e chỉ nộp mẫu DENV1 (gốc không có
  `-`).
- Script đo 1b của R1 import `app.build.align`, đã dời sang `app.submissions.align` ở P65: bản cho R3 là
  `do-dac/scripts/r3-dung-lai/do_gan_tam_r3.py`.
- Cây gen E có thể ít tip hơn trước dù chọn thêm mẫu: workflow loại mẫu độ phủ thấp ở bước cắt gen.

## Phase 79: ghim bộ dữ liệu Nextclade mà workflow tự tải (review lần ba, #24)

**Vấn đề.** Hai workflow chép trong `vendor/` tự tải một bộ dữ liệu Nextclade **mỗi lần dựng cây**, không ghim phiên
bản:

| Workflow | Rule | Lệnh | File ra (trong thư mục workflow) |
|---|---|---|---|
| `nextstrain-ncov` | `prepare_nextclade` (`workflow/snakemake_rules/main_workflow.smk`) | `nextclade dataset get --name sars-cov-2` | `data/sars-cov-2-nextclade-defaults.zip` |
| `nextstrain-rsv` | `get_nextclade_dataset` (`workflow/snakemake_rules/core.smk`) | `nextclade3 dataset get -n nextstrain/rsv/a/EPI_ISL_412866` | `results/nextclade_rsv-a.zip` |

Bộ dữ liệu đó quyết định cách gióng, cách gán clade và ngưỡng QC, nên **hai lần dựng cùng một tập mẫu ở hai ngày
khác nhau có thể cho hai cây khác nhau mà `inputs_hash` không hề đổi** — đúng điều một đồ án không được để xảy ra ở
phần khoa học.

**Cách sửa, không đụng `vendor/`.** `nextclade dataset get` có `--tag` (`repos/core/nextclade/docs/user/nextclade-cli/
reference.md`). Bước `prepare` của job dựng cây tải sẵn bộ dữ liệu **bản ghim** vào đúng đường dẫn mà rule của
workflow khai là `output`. Snakemake thấy file output đã có và rule không có input nào thì không chạy rule đó nữa,
nên workflow dùng đúng bản đã ghim mà không phải sửa một dòng nào của vendor.

```toml
[workflow]
kind = "ncov"
# Bộ dữ liệu Nextclade mà rule của workflow tự tải; webapp tải trước bản ghim vào đúng `output` của rule đó.
nextclade = [
  { name = "sars-cov-2", tag = "2026-10-28--15-04-26Z", output = "data/sars-cov-2-nextclade-defaults.zip" },
]
```

- `output` phải là đường dẫn tương đối, nằm trong thư mục workflow (`_inside`, như mọi đường dẫn khác của cấu hình).
- Trường **không** nằm trong `_TREE_IRRELEVANT`: đổi tag là đổi đầu vào khoa học, nên `config_sha256` đổi và cây
  được dựng lại. Đó là toàn bộ cơ chế của K1 — không cần băm riêng file zip, và lượt xét lịch không phải tải gì.
- Mầm bệnh không khai `nextclade` thì bước `prepare` không làm gì thêm (dengue, sởi).

**Nâng tag.** Sửa `tag` trong `pathogen.toml`, chạy `nextclade dataset list --name <tên>` để lấy danh sách bản có
thật, rồi để lịch dựng lại cây (hash đã đổi). Không nâng tag kèm một thay đổi khác trong cùng commit: hash đổi vì
hai lý do thì không đọc được kết quả.

### Tiêu chí nghiệm thu

| # | Tiêu chí | Cách kiểm |
|---|---|---|
| K1 | Hai lần dựng cây ncov liền nhau với cùng mẫu cho cùng `inputs_hash`; đổi tag ghim thì hash đổi | test hash trên cấu hình thật và trên bản sửa tag |
| K1b | Bước `prepare` tải đúng `--name` và `--tag` đã khai, vào đúng đường dẫn của rule; mầm bệnh không khai thì không gọi gì | test với `run_tool` giả |
| K1c | Snakemake **không** chạy lại rule tải khi file đã có sẵn | chạy thật workflow RSV với zip đặt sẵn, đọc log của Snakemake |
| K4 | `output` ngoài thư mục workflow, tag sai dạng, hay thiếu `name` bị từ chối lúc nạp cấu hình | test registry |

### Kết quả (2026-12-05)

| # | Kết quả |
|---|---|
| K1 | Đạt. Tag nằm trong `config_sha256`: đổi tag của một mầm bệnh thì hash cây của nó đổi, chỉ đổi khoảng trắng của file TOML thì không (`test_changing_a_pinned_nextclade_tag_rebuilds_the_trees_that_read_it`). Mầm bệnh chưa khai `nextclade` giữ nguyên hash: khoá rỗng bị bỏ khỏi hash (`_IRRELEVANT_WHEN_EMPTY`), nên 10 cây dengue và cây sởi y hệt |
| K1b | Đạt. Bước `prepare` gọi `nextclade dataset get --name=<tên> --tag=<tag> --output-zip=<thư mục chạy>/<output>`; dengue và sởi không gọi gì (`test_a_build_fetches_the_pinned_nextclade_dataset_its_workflow_would_download`, và lượt dengue chỉ thấy đúng một lời gọi `snakemake`) |
| K1c | Đạt, chạy thật trong container `worker`: dry-run của Snakemake cho đúng target đó in `Nothing to be done (all requested files are present and up to date)` khi file zip đã có, và xếp job `get_nextclade_dataset` / `prepare_nextclade` khi chưa có. Số liệu `do-dac/results/P79-ghim-nextclade/ket-qua.md`, mục 1 |
| K4 | Đạt. `tag = "latest"`, `output = "../x.zip"`, thiếu `name`, hay `name` sai dạng đều bị từ chối lúc nạp cấu hình, thông báo nêu đúng tên trường (`test_a_broken_config_is_refused_with_the_file_and_the_field_in_the_message`) |

Hai tag đang ghim (lấy từ `nextclade dataset list` chạy trong image worker, nextclade 3.24.0, ngày 2026-12-05):
`sars-cov-2` → `2026-10-28--15-04-26Z`; `nextstrain/rsv/a/EPI_ISL_412866` → `2026-04-14--11-55-23Z`.

### Điều cần biết

- Bước tải nằm **ngoài** `with context.step("prepare")`: `run_tool` tự mở một bước riêng, và đặt sau khối đó thì build
  không dựng được (không có mẫu, thiếu mẫu gốc) sẽ dừng trước khi tải gì.
- Lần dựng nào cũng chép workflow ra một thư mục mới, nên không có `.snakemake/metadata`; Snakemake in cảnh báo
  "missing provenance/metadata" cho rule đó rồi bỏ qua nó. Cảnh báo này là bình thường, không phải lỗi.
- Rule của RSV gọi `nextclade3`, rule của ncov gọi `nextclade`; webapp tải bằng `nextclade` của image worker, cùng
  một binary.
- Nâng tag thì **không** nâng kèm một thay đổi khác trong cùng commit: hash đổi vì hai lý do thì không đọc được kết
  quả của lần dựng lại.
