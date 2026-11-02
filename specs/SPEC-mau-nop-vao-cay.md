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
- Mẫu nộp đủ điều kiện (`_eligible`, như cũ) được chọn **trước** vòng xoay, xếp theo `published_at` rồi `id`, nhiều
  nhất `home_budget` mẫu (`max_samples × (1 − min_context_share)`). Mẫu nộp nào vượt phần đó là `overflow`.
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
| M2 | Vượt phần thì mẫu công bố sau là `overflow`, theo `published_at` rồi `id` | `test_build_selection.py` |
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

## Kết quả

Điền sau khi làm.
