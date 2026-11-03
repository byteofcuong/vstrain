# Spec: cấu hình mầm bệnh và workflow Nextstrain đã chép vào repo

Trạng thái: **đã triển khai** (Phase 23, 2026-10-23). Thuộc dòng K1, K10 của `specs/SPEC-parity.md`; quyết định ở ADR-011.

## Objective

Tới commit `bb93270`, hiểu biết về dengue nằm rải trong mã: dict `DENGUE` trong `app/pathogens/__init__.py`, bốn dataset sinh ra từ dict đó, và mỗi dataset gắn với đúng một reference (`lineage`). Khung đó không biểu diễn được cây gen E, cây gộp bốn serotype, hay một mầm bệnh thứ hai.

Phase này chuẩn bị cho đường dựng cây bằng workflow upstream (Phase 24), chưa đổi cách dựng cây:
- chép workflow `nextstrain/dengue` vào repo, ghim commit, có kiểm tính nguyên vẹn;
- đưa cấu hình mầm bệnh ra một file TOML, đọc và kiểm khi khởi động;
- dataset trỏ thẳng tới một đích của workflow (`serotype` × `gene`), đủ 10 dataset như Nextstrain.

## Thiết kế

### Workflow chép vào repo

- `vendor/nextstrain-dengue/`: `phylogenetic/`, `shared/`, `nextstrain-pathogen.yaml` của `nextstrain/dengue` ở commit `f6bb8a3a854a61eab6a42b0c53bf4f93b9aa1e55`, lấy bằng `git archive` từ bản clone trên máy (chỉ file có trong commit, không lấy file lạ trong thư mục làm việc).
- `VENDORED.md`: nguồn, commit, ngày, cách nâng cấp, những gì không chép (`ingest/`, `nextclade/`).
- `SHA256SUMS`: SHA-256 của từng file đã chép, theo định dạng của `sha256sum`. Test so cây thư mục với danh sách này: file bị sửa, thêm hay thiếu đều làm test hỏng. Đây là ranh giới tin cậy của ADR-011: chỉ chạy mã đúng như ở commit đã ghim.
- Xuống dòng LF (`.gitattributes` có sẵn `* text=auto eol=lf`; repo đặt `core.autocrlf=false`). Hash tính trên byte đã commit, nên một bản checkout đổi xuống dòng cũng bị test bắt.
- Script chép lại nằm ngoài repo: `do-dac/scripts/vendor/vendor_dengue.sh <thư mục clone> <commit>`. Nó xoá thư mục vendor cũ (trừ `VENDORED.md`), giải nén `git archive`, rồi sinh lại `SHA256SUMS`.
- Container `init`, `api`, `worker`, `ingest` thấy thư mục này ở `/srv/vendor` (gắn chỉ đọc). Đường dẫn trong cấu hình tính từ gốc repo, nên cùng một giá trị đúng cả trên máy lẫn trong container (`/srv/backend` ↔ `backend/`, `/srv/vendor` ↔ `vendor/`).

### File cấu hình mầm bệnh

`app/pathogens/<id>/pathogen.toml`, đọc bằng `tomllib` (thư viện chuẩn), kiểm bằng pydantic (đã có qua FastAPI). Không thêm dependency.

| Mục | Trường | Kiểm |
|---|---|---|
| gốc | `id`, `name_vi`, `name_en` | `id` trùng tên thư mục, dạng `^[a-z][a-z0-9-]*$` |
| `[source]` | `metadata_url`, `sequences_url`, `required_columns` | URL `https://`; danh sách cột không rỗng, không trùng. Dùng ở Phase 25 (nạp GenBank hằng ngày) |
| `[workflow]` | `path`, `commit`, `output_pattern`, `lineage_column`, `serotypes`, `genes` | `path` nằm trong `vendor/` và có `Snakefile`; `commit` 40 ký tự hex, trùng commit trong `VENDORED.md`; `output_pattern` chỉ dùng `{serotype}` và `{gene}`, cả hai đều có |
| `[alignment]` | `nextclade_args` | Tham số gióng Nextclade cho **mẫu nộp**, chung cho mọi lineage |
| `[[lineages]]` | `key`, `title`, `reference_fasta`, `reference_genbank`, `annotation`, `max_divergence` | `key` thuộc `workflow.serotypes`, không trùng; file tồn tại và nằm trong thư mục của mầm bệnh; 0 < `max_divergence` < 1. Từ Phase 54 không còn `min_valid_nt`, và mỗi gen khác genome của workflow có reference ở `<key>/<gen>/` cùng `[alignment.genes.<gen>]` (`specs/SPEC-gen-e.md`) |
| `[[datasets]]` | `slug`, `title_vi`, `title_en`, `serotype`, `gene`, `min_length`, `max_samples`, `min_context_share`, `interval_hours` | `slug` khớp ràng buộc của bảng (`^[a-z0-9][a-z0-9-]*$`, ≤ 60 ký tự), không trùng; `serotype` thuộc `workflow.serotypes`; `gene` thuộc `workflow.genes`; cặp (`serotype`, `gene`) không trùng; `min_length`, `max_samples` > 0; 0 ≤ `min_context_share` < 1; `interval_hours` trong 1–8760 hoặc bỏ trống (không có lịch) |

- Trường lạ hay thiếu trường đều là lỗi (`extra="forbid"`): gõ sai tên trường không bị bỏ qua lặng lẽ.
- Lỗi được ném ra là `PathogenConfigError`, có đường dẫn file và tên trường. Registry đọc mọi file lúc import, nên một file hỏng làm `init`, `api` và `worker` dừng ngay khi khởi động, với lỗi đó trong log.
- Lineage là thứ **mẫu nộp** được gióng vào (reference, annotation, ngưỡng). Dataset là thứ **cây** được dựng ra; dataset `all` không có lineage.
- `app/pathogens/__init__.py` chỉ còn `Lineage`, `get_lineage`, `get_pathogen`; dict `DENGUE` bị bỏ. Tham số chỉ đường dựng cây cũ dùng (`refine_args`, `tree_seed`, `clade_prefix`, `clades`) giữ trong mã tới Phase 24, không đưa vào TOML.

### Dataset

- Migration `0014`:
  - `dataset_def` thêm `serotype`, `gene`, `min_length` (NOT NULL). Dòng có sẵn được điền `serotype = lineage`, `gene = 'genome'`, `min_length = 5000`.
  - `lineage` thành nullable, kèm ràng buộc `lineage IS NULL OR (lineage = serotype AND gene = 'genome')`. `lineage` chỉ còn để tương thích: là serotype của dataset genome một serotype, `NULL` với dataset khác.
  - Đi xuống: **từ chối** (lỗi rõ ràng) khi có dataset `lineage IS NULL`. Không tự xoá, vì xoá dataset là xoá theo mọi build của nó. Muốn đi xuống thì xoá các dataset đó bằng tay trước.
- `seed_datasets` tạo đủ 10 dataset theo TOML, `ON CONFLICT DO NOTHING` theo slug: dataset đã có (kể cả đã bị admin chỉnh lịch, trần mẫu) giữ nguyên.
- Slug: giữ `dengue-denv1` … `dengue-denv4` cho genome (link và test cũ không gãy); mới là `dengue-denv1-e` … `dengue-denv4-e`, `dengue-all`, `dengue-all-e`.
- API `/api/datasets` thêm `serotype`, `gene`; `lineage` có thể là `null`.

### Đường dựng cây cũ trong lúc chờ Phase 24

Đường cũ (gióng từng mẫu theo reference genome, `augur` từng bước) chỉ dựng được cây **genome của một serotype**. Sáu dataset mới chưa dựng được cho tới khi có đường workflow.
Một điều kiện dùng chung, `tree_lineage(dataset)` (`app/build/selection.py`): lineage có khoá bằng `serotype` khi `gene = 'genome'`, `None` với mọi dataset khác. Sau góp ý pha 1 của reviewer, điều kiện được kiểm tường minh ở từng cửa, không dựa vào việc "không có mẫu để chọn":
- **Lịch** bỏ qua dataset có `tree_lineage` là `None` và vẫn xét các dataset khác.
- **Xếp job bằng tay** (`request_build`: nút "Dựng ngay", "Chạy lại" một job dựng cây hỏng, lệnh `app.cli enqueue`) ném `NotBuildable`; API trả 409 `DATASET_NOT_BUILDABLE`, không xếp job, không ghi nhật ký `build_requested`.
- **Job `build_dataset`** đã lỡ nằm trong hàng đợi hỏng ngay với `NotBuildable`, **trước khi tạo dòng build hay bước nào**.
- **`select_samples`** cũng ném `NotBuildable` (không trả rỗng): một chỗ gọi quên kiểm thì hỏng to, không lặng lẽ.
- Chọn mẫu và dựng cây đọc lineage qua `serotype` của dataset (không qua cột `lineage`). `min_length` chưa dùng ở đường cũ (đường cũ vẫn lọc theo `min_valid_nt` = 10.000 A/C/G/T đã gióng); Phase 24 dùng nó.

### Gắn tạm mẫu nộp

Chỉ vào build hiện hành của dataset **genome cùng serotype** với mẫu (`serotype` = lineage của mẫu, `gene = 'genome'`). Build gen E hay `all` không bao giờ được chọn: mẫu được gióng theo reference genome, nên toạ độ không khớp với cây gen E. Job `place_pending` của dataset gen E hay `all` kết thúc ngay, không gắn gì (dùng cùng `tree_lineage`; test đã bắt bản đầu hỏng `KeyError: 'all'` ở đây).

## Tiêu chí nghiệm thu

| # | Tiêu chí | Ngưỡng |
|---|---|---|
| P1 | Thư mục vendor khớp đúng `SHA256SUMS` (không file sửa, thừa, thiếu); commit trong `VENDORED.md` = `workflow.commit` = commit đã ghim; `Snakefile` có đích khớp `output_pattern` | Có test |
| P2 | `reference.gb` của webapp trùng byte với `vendor/.../defaults/denvN/reference.gb`; `reference.fasta` trùng chuỗi với `reference.gb` | Có test |
| P3 | TOML hợp lệ đọc ra 4 lineage, 10 dataset đúng giá trị | Có test |
| P4 | Mỗi lỗi ở bảng "Kiểm" ra `PathogenConfigError` nêu file và trường; TOML sai cú pháp cũng vậy | Có test, mỗi luật một ca |
| P5 | Migration 0014: điền dòng cũ; `lineage` nullable; ràng buộc chặn `lineage` lệch `serotype` hay gen khác genome; lên, xuống, lên lại; đi xuống từ chối khi có dataset không lineage | Có test |
| P6 | `seed_datasets` tạo đủ 10 dataset với giá trị của TOML, `lineage` đúng; chạy lại không tạo thêm; dataset đã chỉnh giữ nguyên | Có test |
| P7 | Dataset gen E và `all`: lịch bỏ qua mà vẫn xét dataset khác; xếp tay ("Dựng ngay", "Chạy lại", `app.cli enqueue`) bị từ chối, API trả 409 `DATASET_NOT_BUILDABLE`; job đã nằm trong hàng đợi hỏng trước khi tạo dòng build hay bước; `select_samples` ném lỗi | Có test; e2e cho nút "Dựng ngay" |
| P8 | Gắn tạm chỉ vào build genome cùng serotype, kể cả khi dataset gen E cùng serotype có build hiện hành | Có test |
| P9 | Không còn `DENGUE` trong `app/`; `api`, `worker` khởi động với thư mục vendor gắn vào | grep; stack thật |
| P10 | Mutation check | `do-dac/scripts/mutation/mutants_p23.py` |
| P11 | Reviewer độc lập hai pha (migration) | mục review |

## Kết quả (2026-10-23)

| # | Kết quả | Kiểm bằng |
|---|---|---|
| P1 | Đạt | `tests/test_vendor.py`: 69 file khớp; sửa một byte, đổi xuống dòng CRLF, thêm file, xoá file, dòng hash trỏ ra ngoài thư mục, dòng trùng, thiếu `SHA256SUMS` đều bị bắt; commit ba nơi trùng nhau; `Snakefile` dựng đúng `output_pattern`, `serotypes`/`genes` trùng `config_dengue.yaml` |
| P2 | Đạt | `tests/test_vendor.py` (4 serotype, so byte), `tests/test_align.py` (FASTA = GenBank) |
| P3 | Đạt | `tests/test_pathogen_registry.py`: giá trị trùng với dict `DENGUE` cũ (ngưỡng, tham số Nextclade, đường dẫn) |
| P4 | Đạt | `tests/test_pathogen_registry.py`: 44 ca hỏng, mỗi ca kiểm lỗi nêu đường dẫn file và tên trường |
| P5 | Đạt | `tests/test_migrations.py`; database phát triển: `docker compose run init` 0013 → 0014, bốn dataset cũ thành genome/5000, giữ lịch và build |
| P6 | Đạt | `tests/test_build_selection.py`; database phát triển: "Đã tạo 6 dataset mặc định", tổng 10 |
| P7 | Đạt | `tests/test_schedule.py`, `tests/test_build_pipeline.py`, `tests/test_operations_api.py`, `tests/test_build_selection.py`; e2e `admin.spec.ts`; stack thật: lịch chạy nhiều chu kỳ không lỗi, không xếp job cho sáu dataset mới |
| P8 | Đạt | `tests/test_submissions_api.py`: dataset genome DENV2, gen E DENV1 và `all` đều có build hiện hành; mẫu DENV1 chỉ được thử và gắn vào `dengue-denv1`; `place_pending` của gen E và `all` kết thúc ngay |
| P9 | Đạt | `grep DENGUE app/` rỗng; stack thật: `api`, `worker`, `ingest` khởi động, `/api/health` `ok`, `verify_vendored` trong container rỗng, ghi vào `/srv/vendor` bị từ chối (`Read-only file system`) |
| P10 | Đạt | 61 mutant, 61 bị bắt (`do-dac/results/bang-chung/evidence-p23-mutation-cuoi.txt`). Lượt đầu một mutant sống sót (điều kiện thừa "workflow không phải chính thư mục `vendor/`"); điều kiện bị bỏ khỏi mã |
| P11 | Đạt | Mục review dưới đây |

Chạy đủ (Git Bash, 2026-10-23, sau khi sửa theo review): `pytest` trong image api → 874 passed, 17 skipped; trong image worker → 891 passed; `ruff` sạch. Frontend: `npm run test` → 298 passed; `typecheck`, `lint` sạch; `npm run e2e:web` → 62 passed. Ảnh ở 1280 px và 390 px: `do-dac/results/P23-cau-hinh-mam-benh/anh/` (không tràn ngang, không lỗi trên trang).

## Review độc lập (2026-10-23)

Reviewer hai pha (pha 1 chỉ nhận yêu cầu, viết 40 điều cần kiểm; pha 2 nhận patch và bằng chứng). Không có phát hiện mức cao hay trung bình. Bốn phát hiện mức thấp, mỗi cái được kiểm lại trong mã:

| # | Phát hiện | Xử lý |
|---|---|---|
| F1 | `python -m app.cli enqueue build_dataset` cho cây gen E in traceback (`NotBuildable` không nằm trong các lỗi được bắt), dù không xếp job | Đúng. Test hỏng trước; thêm `NotBuildable` vào các lỗi in thành một dòng lý do |
| F2 | Bảng tiêu chí P7 ghi "`select_samples` rỗng", lệch với thiết kế | Đã sửa trước khi reviewer đọc (patch được tạo trước lúc ghi kết quả) |
| F3 | Một dòng `dataset_def` của mầm bệnh không có `pathogen.toml` làm `tree_lineage` ném `KeyError`, hỏng cả lượt xét lịch | Đúng (`KeyError: 'zika'` trong test mới). `tree_lineage` trả `None`: dataset đó không dựng được, các dataset khác vẫn được xét |
| F4 | Bằng chứng "hỏng trước" dừng ở lỗi import của 5 file test, nên nhiều test mới không có dòng hỏng riêng | Nhận. Mutation (61/61, mỗi mutant chỉ ra test bắt nó) bù phần này |

Bản ghi: `do-dac/results/bang-chung/review-p23-pha1.txt`, `review-p23-pha2.txt`.

## Điều cần biết

- Sáu dataset mới (gen E, `all`) hiện trên trang chủ với "Chưa có bản dựng" cho tới Phase 24. Admin bấm "Dựng ngay" thì nhận thông báo, không có job nào được xếp.
- Thư mục `vendor/` được gắn vào container (`/srv/vendor`), không nằm trong image: image `api`/`worker` build từ `backend/`. Triển khai mà quên gắn thì `init`, `api`, `worker` dừng ngay khi khởi động với lỗi `workflow.path`.
- Mười sáu script của upstream có bit thực thi trong git (`git update-index --chmod=+x`); trên Windows bit này không thấy trong thư mục làm việc.
- Lúc thêm một test mới bằng cách chèn sau một dòng cũ, dòng cuối của test đứng trước bị kéo sang test mới (test mới hỏng vì một câu kiểm không phải của nó). Chèn test mới sau **dòng trống** kết thúc test trước.

## Dọn mã viết cứng (Phase 36b)

Trạng thái: **xong** (2026-10-27). Plan: `do-dac/bao-cao/PLAN-P33-P37-THIET-KE.md`. **Không đổi hành vi:** mọi test hiện có qua nguyên vẹn, và `inputs_hash`, overlay, tên file đầu vào, cột metadata của cả 12 dataset y hệt trước khi sửa.

### Objective

Sau P29, thêm một mầm bệnh thứ tư phải sửa ba hàm ở hai module (`workflow.input_names`, `workflow.overlay`, `metadata.table` đều rẽ nhánh theo `workflow.kind`), và đọc qua các hằng số viết cứng: `PATHOGEN = "dengue"` và `HOME_COUNTRY = "Vietnam"` ở luồng nộp mẫu, `"vietnam"` ở bộ nhập GenBank, `HOME_COUNTRY` ở viewer. Phase này gom chúng về một chỗ mỗi thứ.

### Thiết kế

- **Một adapter cho mỗi workflow** (trong `app/build/workflow.py`, nơi có các hằng của overlay mà test vẫn thay khi chạy; `metadata.table` lấy adapter lúc gọi để hai module không import vòng). Mỗi adapter có ba việc: tên file đầu vào, overlay, cột và hàm viết dòng của file metadata. Có ba adapter: `dengue`, `measles`, `ncov`. `input_names`, `overlay`, `table` giữ nguyên chữ ký và chỉ chuyển việc cho adapter của `workflow.kind`. Kind không có adapter thì báo lỗi rõ ràng, không rơi vào nhánh dengue như trước. Thêm mầm bệnh có workflow mới là thêm một adapter.
- **Mầm bệnh nhận mẫu nộp** là mầm bệnh khai báo `lineages` trong `pathogen.toml`, như registry vốn đã quy định (hiện chỉ dengue). Luồng nộp mẫu hỏi registry, không còn hằng `PATHOGEN`. Registry có không đúng một mầm bệnh như vậy thì báo lỗi lúc dùng. Không sửa `pathogen.toml`: hash của file đó nằm trong `inputs_hash`.
- **Nước nhà:**
  - Phía server có một nguồn là `settings.home_country` (`VS_HOME_COUNTRY`, mặc định "Vietnam"). Nước của mẫu nộp và phép nhận ra mẫu Việt Nam của bộ nhập GenBank đọc từ đó.
  - Viewer đọc `homeCountry` của dataset từ `GET /api/datasets/{slug}` (cột `dataset_def.home_country`, chính cột mà bước chọn mẫu dùng), thay cho hằng `HOME_COUNTRY` ở `map/placement.ts`. Trường thêm vào, không đổi trường nào.

### Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| H1 | `inputs_hash`, overlay, tên file đầu vào, cột metadata của 12 dataset trên database phát triển y hệt trước khi sửa | `do-dac/scripts/p36b-don-ma/hash_dau_vao.py`, diff hai lần chạy |
| H2 | Mỗi kind có đúng một adapter; kind lạ báo lỗi; `input_names`/`overlay`/`table` trả đúng của adapter | pytest |
| H3 | Mẫu nộp mang mầm bệnh của registry và nước của `settings.home_country`; registry không đúng một mầm bệnh nhận mẫu thì lỗi | pytest |
| H4 | API dataset có `homeCountry`; viewer tính mẫu nước nhà theo nó (bản đồ, tần suất, tip tạm) | pytest; vitest; e2e hiện có |
| H5 | Không còn `PATHOGEN = `, `HOME_COUNTRY` trong `app/` và `src/`; mọi bộ test qua; mutation check | grep; `mutants_p36b.py` |

### Kết quả (2026-10-27)

| # | Kết quả |
|---|---|
| H1 | Đạt: hash đầu vào, overlay, tên file, cột metadata của 12 dataset y hệt trước khi sửa (`do-dac/results/bang-chung/evidence-p36b-hash-{truoc,sau}.txt`); không dataset nào phải dựng lại |
| H2 | Đạt: `test_every_pathogen_of_the_registry_has_an_adapter_for_its_workflow`, `test_a_workflow_kind_without_an_adapter_is_refused_instead_of_being_built_as_dengue` (hỏng trước khi sửa: `evidence-p36b-do-truoc.txt`) |
| H3 | Đạt: `test_a_submitted_sample_takes_its_pathogen_from_the_registry_and_its_country_from_the_settings`, `test_submissions_need_exactly_one_pathogen_that_takes_them`, test nước nhà của bộ nhập GenBank |
| H4 | Đạt: `homeCountry` trong `test_datasets_api.py` (dataset gen E của test trả `"Laos"`); vitest, e2e hiện có qua |
| H5 | Đạt: grep không còn `PATHOGEN = ` hay `HOME_COUNTRY` trong `backend/app` và `frontend/src` (chỉ còn mã lỗi `NOT_THIS_PATHOGEN`); mutation 8/8 (`do-dac/scripts/mutation/mutants_p36b.py`) |

Bộ test: pytest api 1.214 passed / 15 skipped, worker 1.229 passed; `ruff` sạch; vitest 570; typecheck, lint sạch; `npm run e2e` 89 passed; `npm run e2e:web` 97 passed (cả hai với `--workers=1`). Không có ảnh (giao diện không đổi) và không mời reviewer (không đổi hành vi).

### Điều cần biết

- `metadata.table` import `adapter_for` lúc gọi, vì `workflow` dùng các hàm viết dòng của `metadata`; đưa import lên đầu file là import vòng.
- `VS_HOME_COUNTRY` chỉ đổi nước của mẫu nộp và phép nhận ra mẫu nước nhà của bộ nhập GenBank. Bước chọn mẫu và viewer đọc `dataset_def.home_country` của từng dataset; đổi biến mà không đổi cột đó thì hai bên lệch nhau.
- Thêm một mầm bệnh nhận mẫu nộp thứ hai (khai `lineages`) làm luồng nộp mẫu báo lỗi cho tới khi form cho chọn mầm bệnh.
