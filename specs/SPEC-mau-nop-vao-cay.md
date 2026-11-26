# Mẫu nộp vào cây chính thức (Phase 52)

## Objective

Giao diện hứa với phòng xét nghiệm rằng mẫu đã công bố "vào lần dựng cây kế tiếp". Lần review 2026-11-17 cho thấy
lời hứa đó không được giữ:

| Mã | Vấn đề |
|---|---|
| I1, G1 | Mẫu nộp đi chung vòng xoay theo (tỉnh, năm) với mẫu GenBank trong nước: nhóm đông thì mẫu nộp có thể không được chọn, lặng lẽ |
| N3, G3 | Workflow được ghi `include.txt` rỗng: mẫu nộp đã được chọn vẫn có thể bị `augur filter` loại |
| G7, G8 | Khi mẫu không vào cây, "Mẫu của tôi" chỉ có một câu chung ("thường ở bước lọc theo đồng hồ"), không nói bước nào, không nói lần dựng nào; mẫu không được chọn thì không được báo gì |
| S6 | Docstring của `inputs_hash` nói sai về địa danh |
| S9 | Vùng của mẫu nộp viết cứng `"Asia"` |
| B11 | File metadata có cột workflow không đọc; hash cấu hình băm cả file `pathogen.toml`, nên sửa một tiêu đề cũng dựng lại mọi cây |

Sau phase này: một mẫu nộp đã công bố và đủ điều kiện của một cây **luôn** được chọn vào cây đó (trong phần dành cho
mẫu trong nước), được đưa vào workflow qua `include.txt`, và nếu vẫn không thành tip thì người nộp được biết lý do
cụ thể của lần dựng đó. Khoa học không đổi: không sửa `vendor/`, không đổi ngưỡng hay cách lọc của workflow.

## Thiết kế

### Chọn mẫu (`app/build/selection.py`)

- Truy vấn ứng viên lấy thêm `Sample.source` và `Sample.published_at`.
- Mẫu nộp đủ điều kiện (`_eligible`, như cũ) được chọn **trước** vòng xoay, nhiều nhất `home_budget` mẫu
  (`max_samples × (1 − min_context_share)`). Mẫu nộp nào vượt phần đó là `overflow`. Từ Phase 68 (G12) mẫu công bố
  **mới nhất** được ưu tiên (`published_at` giảm dần, rồi `id` giảm dần): giám sát cần mẫu mới, nên khi phần đầy thì
  mẫu công bố sớm nhất nhường chỗ và báo `no_room`. Trước P68 thứ tự là ngược lại.
- Phần còn lại của `home_budget` chia vòng xoay theo (tỉnh, năm) cho mẫu GenBank trong nước, như cũ. Mẫu bối cảnh
  như cũ.
- Hàm mới `choose(session, dataset) -> Selection(choices, overflow)`; `select_samples` giữ nguyên chữ ký (trả
  `choices`) cho lịch build và các bên gọi khác. Plan ghi đổi kiểu trả về của `select_samples`; giữ chữ ký cũ để
  không phải sửa mười chỗ gọi chỉ đọc danh sách.
- Hệ quả cho hash: dataset không có mẫu nộp nào đủ điều kiện thì tập chọn không đổi (M5).

### `include.txt` (`app/build/inputs.py`)

- `write_inputs` ghi `include.txt` = mã nội bộ của mẫu nộp được chọn, cộng mẫu của build có trong danh sách include
  của upstream (đổi sang mã nội bộ: dengue khoá theo accession, ncov theo tên mẫu). Danh sách upstream đọc từ bản chép
  workflow của job; adapter khai đường dẫn (`WorkflowAdapter.upstream_include`).
- Dengue đọc file qua `filter.include`, ncov qua `files.include` (đã trỏ sẵn trong overlay). `augur filter --include`
  giữ mẫu bất kể các bộ lọc khác. Sởi: không ghi gì thêm (sởi không nhận mẫu nộp, overlay không trỏ tới file này).
- `exclude.txt` vẫn rỗng: mẫu bị loại đã bị loại lúc chọn.

### Lý do mẫu nộp không vào cây

- Bảng mới `submission_outcome(sample_id, dataset_id, build_id, reason, recorded_at)`, khoá chính
  `(sample_id, dataset_id)`; `sample_id`, `dataset_id` xoá theo (cascade); `build_id` cho phép rỗng, build bị xoá
  thì rỗng (`SET NULL`). Mỗi dòng nói về lần dựng **gần nhất** của dataset.
- `reason ∈ no_room | gene_cut | filtered | clock_filter | unknown` (CHECK):

  | Lý do | Khi nào |
  |---|---|
  | `no_room` | Đủ điều kiện nhưng vượt phần của mẫu trong nước (`overflow`) |
  | `gene_cut` | Cây một gen: không có trong file chuỗi đã cắt theo gen (`results/{s}/E/sequences.fasta`) |
  | `filtered` | Không có trong `results/{s}/{g}/filtered.fasta` |
  | `clock_filter` | Có trong `aligned.fasta` nhưng không có trong cây: `refine --clock-filter-iqd` loại |
  | `unknown` | File trung gian không có, hay bị loại ở bước khác |

- Ghi ở bước `publish` của job dựng cây (`app/build/pipeline.py`, thay `_note_submitted`): xoá mọi dòng của dataset
  rồi ghi lại cho mẫu nộp được chọn mà không thành tip và mẫu nộp `overflow`. Bước dò đọc tên trong các file FASTA
  trung gian của thư mục job theo thứ tự adapter khai (`WorkflowAdapter.drop_stages`); adapter không khai thì
  `unknown`.
- Migration `0019`: tạo bảng; mỗi slug trong `sample.meta.dropped_from` (dataset còn tồn tại) thành một dòng
  `unknown` gắn với build hiện hành của dataset, rồi bỏ khoá đó khỏi `meta`. Downgrade dựng lại `meta.dropped_from`
  từ bảng rồi xoá bảng.

### API và giao diện

- `GET /api/submissions` và `/api/submissions/{id}`: mỗi mục `droppedFrom` có thêm `reason` và `buildId`.
- `i18n.ts`: một câu cho mỗi lý do (`clock_filter` gợi ý kiểm lại ngày lấy mẫu; `no_room` nói cây đầy và mẫu công
  bố trước được ưu tiên). Sửa các câu hứa "lần dựng kế tiếp": `submitIntro`, `publishConfirm`, `provisionalNote`,
  `placedNote`, `stage_placement_failed`, `correctedNotice`, `provisionalFiltered`. Vitest chặn hai cụm "lần dựng
  kế tiếp", "lần dựng cây kế tiếp" và "next build", "next tree build" trong mọi chuỗi. (Plan nhắc "câu của stage
  `full`": không có câu nào như vậy trong giao diện; `full` chỉ là trường kết quả của job.)

### Phần còn lại (commit B)

- **B11:** bỏ `institution` và `genotype_nextclade` khỏi `METADATA_COLUMNS`: không file nào của workflow dengue
  đã vendor đọc chúng (workflow tự gán genotype bằng `clades_genotypes.tsv`). Plan chỉ ghi `institution`; kiểm lại
  thì `genotype_nextclade` cũng vậy. Giữ `authors`, `url` (Auspice dùng cho bộ lọc `author` và `metadata_columns`).
  Test: mỗi cột (trừ `vs_id`, tên cột ID mà overlay đặt) xuất hiện ở ít nhất một file của workflow.
- **Hash cấu hình:** `config_sha256` là hash của cấu hình đã parse (JSON có sắp khoá), bỏ các trường chỉ để hiển
  thị hay chỉ dùng cho mẫu nộp: `name_vi`, `name_en`, `datasets[].title_vi`, `datasets[].title_en`,
  `lineages[].title`, `lineages[].min_valid_nt`, `lineages[].max_divergence`, `alignment` (tham số Nextclade của
  mẫu nộp). Chú thích, khoảng trắng và thứ tự khoá của file TOML cũng không còn đổi hash.
- **S6:** sửa docstring của `inputs_hash`. **S9:** `settings.home_region` (`VS_HOME_REGION`, mặc định `Asia`).

## Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| M1 | Mẫu nộp đủ điều kiện luôn được chọn, kể cả khi nhóm (tỉnh, năm) của nó đông hơn phần của mẫu trong nước | `test_build_selection.py` |
| M2 | Vượt phần thì mẫu công bố sớm nhất là `overflow`: mẫu mới nhất được chọn trước, theo `published_at` rồi `id`, giảm dần (Phase 68, G12) | `test_build_selection.py` |
| M3 | `include.txt` có đúng mã nội bộ của mẫu nộp được chọn, cộng mẫu trong danh sách include của upstream | `test_build_inputs.py` |
| M4 | Mỗi lý do được ghi đúng; mẫu vào cây hay không còn đủ điều kiện thì mất dòng của dataset đó; dòng của dataset khác giữ nguyên | `test_build_pipeline.py` |
| M5 | Hash của dataset không có mẫu nộp không đổi sau commit A | `hash_dau_vao.py` |
| M6 | Migration lên và xuống giữ đủ ghi chú cũ | `test_migrations.py` |
| M7 | API trả `reason`, `buildId`; "Mẫu của tôi" hiện câu theo lý do | `test_submissions_api.py`, vitest |
| M8 | Không chuỗi giao diện nào còn hứa "lần dựng kế tiếp" | vitest |
| M9 | Mỗi cột metadata được workflow đọc | `test_build_inputs.py` (bộ worker) |
| M10 | Sửa trường bị loại trừ thì hash cấu hình không đổi; sửa `[selection]`, `[workflow]` hay `max_samples` thì đổi | `test_pathogen_registry.py` |
| M11 | e2e: mẫu nộp có ngày sai cố ý, dựng cây thật trên fixture, "Mẫu của tôi" nói lý do lọc theo đồng hồ | `npm run e2e` |
| M12 | Sau commit B: liệt kê mọi hash đổi kèm lý do | `hash_dau_vao.py` |

## Kết quả (2026-11-19)

| # | Kết quả |
|---|---|
| M1, M2 | Đạt. Hai mươi bản ghi GenBank cùng nhóm (tỉnh, năm), phần trong nước hai chỗ: mẫu nộp vẫn được chọn. Vượt phần thì mẫu công bố sau là `overflow` |
| M3 | Đạt. `include.txt` có mẫu nộp được chọn và mẫu của build có trong danh sách upstream (theo accession); mục upstream không có trong build bị bỏ |
| M4 | Đạt. Năm lý do, mỗi lý do một test; dòng của dataset khác giữ nguyên; mẫu vào cây hay bị ẩn thì mất dòng |
| M5 | Đạt. `hash_dau_vao.py` trước và sau commit A: 12 hash y hệt |
| M6 | Đạt. Upgrade chuyển ghi chú cũ thành dòng `unknown` gắn build hiện hành, bỏ slug của dataset đã xoá, giữ khoá khác của `meta`; downgrade dựng lại danh sách |
| M7 | Đạt. API trả `reason`, `buildId`; dataset bị xoá thì dòng đi theo |
| M8 | Đạt. Vitest quét mọi chuỗi của hai ngôn ngữ |
| M9 | Đạt. Bỏ `institution`, `genotype_nextclade`; mọi cột còn lại có trong workflow đã vendor |
| M10 | Đạt. Mười cách sửa không đổi hash (tên, tiêu đề, ngưỡng và tham số của mẫu nộp, chú thích, khoảng trắng); năm cách sửa đổi hash |
| M11 | Đạt. Genome thật nộp với ngày 1950, công bố, dựng cây thật trên fixture (1,9 phút): `augur filter` giữ mẫu, `augur refine` bỏ nó, "Mẫu của tôi" nói lý do lọc theo đồng hồ và nhắc kiểm lại ngày |
| M12 | Sau commit B cả 12 hash đổi: công thức hash cấu hình đổi với cả ba mầm bệnh, và file metadata dengue bớt hai cột. Overlay không đổi. Lịch dựng cây của stack chính đang tắt (`VS_BUILD_SCHEDULE=off`, plan P51–P65), nên chưa cây nào dựng lại; 12 cây dựng lại một lần ở R1 |

Kiểm chứng (mã cuối):
- pytest api 1.388 qua / 16 bỏ qua; worker 1.404 qua; `ruff check`, `ruff format --check` sạch.
- vitest 725; typecheck, lint sạch.
- `npm run e2e` 141 qua / 1 bỏ qua (trên mã của commit A; commit B chỉ đổi backend); `npm run build && npm run e2e:web` 150 qua / 1 bỏ qua (mã cuối). Cả hai `--workers=1`.
- Mutation 33/33 (`mutants_p52.py`). Hai mutant lần đầu cho kết quả sai, đã sửa rồi chạy lại: Q10 sai cú pháp (bị bắt giả), Q30 chạy nhầm bộ test (sống sót giả).
- Test mới chạy trên mã cũ đều hỏng: bốn module không nạp được (`choose`, `SubmissionOutcome` chưa có), test migration hỏng, 7 test vitest hỏng; ở commit B, 10 ca hash và test cột hỏng.
- Database phát triển lên `0019` (sao lưu trước: `backups/db/vietstrain-truoc-p52-20261119.dump`); không có ghi chú cũ nào để chuyển.

## Review

Reviewer hai pha. Pha 1 chỉ nhận yêu cầu, viết 25 điều cần kiểm. Pha 2 nhận patch và bằng chứng: chấp nhận, cả 25 điều
đạt, bốn phát hiện mức thấp:

| # | Phát hiện | Xử lý |
|---|---|---|
| 1 | `SPEC-build-workflow.md`, `SPEC-submission.md` và một script chụp ảnh còn nói về `meta.dropped_from` | Sửa |
| 2 | Lý do `filtered` gần như không xảy ra với dengue, vì `--include` giữ mẫu nộp qua bộ lọc | Ghi ở "Điều cần biết" |
| 3 | Mọi cây dựng lại một lần sau commit B | Ghi ở M12; dựng ở R1 (2026-11-19: 12 job thành công, `docs/KET-QUA.md`) |
| 4 | Thiếu `aligned.fasta` thì mọi mẫu thiếu là `unknown` | Đúng đặc tả; ghi ở "Điều cần biết" |

Không phát hiện nào là lỗi của mã, nên không có test mới.

## Điều cần biết

- `augur filter --include` giữ mẫu "bất kể ưu tiên, lấy mẫu con" (`augur filter --help`). Với dengue, mẫu nộp được chọn
  vì vậy gần như không bao giờ có lý do `filtered`. Điều kiện của bộ lọc workflow (độ dài, nước, vùng, ngày,
  `is_lab_host`, danh sách loại) đã có trong `_eligible`, nên mẫu không đạt thì không được chọn từ đầu.
- Mẫu bị cắt khỏi cây ở bước `refine` thì bị bỏ khỏi `build_sample` như mọi mẫu khác, và vẫn là tip tạm trên cây genome
  cùng serotype. Sửa ngày lấy mẫu là đổi đầu vào, nên lần xét lịch sau (trong vòng một ngày) dựng lại cây.
- Phần cho mẫu nộp nằm trong phần của mẫu trong nước: dataset 2.000 mẫu, `min_context_share` 0,25 nhận tới 1.500 mẫu
  nộp. Vượt mức đó thì mẫu công bố sớm nhất báo `no_room` (từ Phase 68; trước đó là mẫu công bố sau) và mẫu GenBank
  trong nước không còn chỗ. Mỗi lần có mẫu mới được công bố khi phần đã đầy, một mẫu cũ ra khỏi cây ở lần dựng sau.
- Bước dò lý do đọc file trung gian mà workflow để lại trong thư mục job. Thiếu file của một bước (workflow hỏng giữa
  chừng, hay đổi tên file ở bản vendor sau) thì các mẫu chưa xếp được lý do là `unknown`. Đổi workflow vendor thì kiểm
  lại `WorkflowAdapter.drop_stages`.
- Hash cấu hình là hash của cấu hình đã parse (`config_hash` ở `app/pathogens/registry.py`). Thêm trường mới vào
  `pathogen.toml` mà cây không đọc thì thêm nó vào `_TREE_IRRELEVANT`, không thì mọi cây dựng lại.
- Lời ghi công trong bản publish vẫn có `institution`: publish đọc nó từ database, không từ file của workflow.
