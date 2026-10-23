# Spec: hợp đồng dữ liệu viewer v2 (publish định dạng 2)

Trạng thái: **xong** (Phase 27, 2026-10-24). Thuộc nhóm "Viewer theo việc" của `specs/SPEC-parity.md`; phần trước: `specs/SPEC-build-workflow.md` (Phase 24) và `specs/SPEC-ingest-genbank.md` (Phase 25).

## Objective

Từ Phase 24, cây do workflow `nextstrain/dengue` dựng (`auspice.json`) có đủ thứ Auspice hiển thị: 11 cách tô màu kèm thang màu, trait suy luận ở node trong kèm độ tin cậy, đột biến nt/aa trên 3.550 nhánh, nhãn nhánh (clade, aa), chú thích gen, chuỗi gốc, tần suất tip. Publish định dạng 1 chỉ lấy cấu trúc cây, ngày, genotype và năm cột từ database, nên viewer không thể có các chức năng đó (P28, P29).

Phase này đổi định dạng publish sang **2**, mang mọi thứ trên sang dạng cột mà viewer đọc được bằng vòng lặp, giữ nguyên hai tính chất của định dạng 1: thuộc tính tip của webapp trộn từ database lúc publish (sửa địa danh rồi publish lại không phải dựng lại cây), và mỗi bản publish là một thư mục bất biến đặt tên theo hash nội dung. Viewer bỏ đọc định dạng 1: mọi dataset đã được dựng lại bằng workflow sau Phase 24, và job `publish_build` publish lại được mọi build cũ.

## Thiết kế

### Các file của một bản publish

| File | Nội dung | Tải |
|---|---|---|
| `manifest.json` | `format: 2`, dataset, build, số node và tip, danh sách file (đường dẫn, kích thước, SHA-256), danh sách cột, `contentHash` | đầu tiên |
| `tree.json` | các mảng của định dạng 1 (`name`, `parent`, `div`, `numDate`, `numDateLower`, `numDateUpper`, `tipNode`) cộng `descendants` (số tip dưới mỗi node) và `branchLabels` (`clade`, `aa`: danh sách cặp `[node, nhãn]`); `clade` không còn nằm ở đây mà là một cột | ngay |
| `tips.json` | `displayName`, `accession`, `collectionDate` (như định dạng 1) cộng `authors`, `institution`, `url` (bản ghi GenBank; mẫu nộp để trống) | ngay |
| `meta.json` | `title`, `updated`, `maintainers`, `dataProvenance`, `description` (Markdown), `warning`, `workflow` (repo và commit), `toolVersions`, `inferredAt` (lúc cây dựng xong), `genomeAnnotations`, `displayDefaults`, `filters` | ngay |
| `col.<key>.json` | một cột (xem dưới) | khi cần |
| `mutations.json` | `genes`, đột biến theo node (`[[node, {gen: ["A123G", …]}], …]`, chỉ node có đột biến), `rootSequence` theo gen | lười (khi rê chuột hay bấm nhánh) |
| `frequencies.json` | `pivots` và tần suất từng tip (theo thứ tự tip), từ `tip-frequencies.json` của workflow; làm tròn 4 chữ số | lười |
| `entropy.json` | theo gen: `[vị trí, entropy, số sự kiện]` cho mọi vị trí có đột biến trên cây | lười |
| `auspice.json` | cây gốc do workflow xuất, nguyên byte (để tải về); viewer không đọc | không |

### Cột

- **Cột của workflow:** mọi mục trong `meta.colorings` của `auspice.json`, trừ `num_date` (đã là mảng của cây) và `gt` (kiểu gen theo vị trí, viewer tự tính từ đột biến ở P29). `clade_membership` giữ khoá `clade` như định dạng 1.
  - **Phạm vi:** `node` nếu node trong có giá trị (trait suy luận, clade), ngược lại `tip`.
  - **Kiểu:** `categorical`, `ordinal`, `boolean` mã hoá từ điển như định dạng 1 (`values`, `codes`); `continuous`, `temporal` là mảng số (`numbers`).
  - **Độ tin cậy:** trait có `confidence` (từ điển xác suất của `augur traits`) có thêm `confidence` (xác suất của giá trị được gán, theo node, 3 chữ số) và `entropy` (theo node).
  - **Màu:** `scale` của coloring (từ `colors.tsv` và `color_schemes` của upstream) thành `colors`: `{giá trị: "#rrggbb"}`.
  - Tiêu đề lấy từ `title` của coloring (`title.vi` = `title.en`, chưa dịch).
- **Cột của webapp** (tip, từ database lúc publish): `unit` (tỉnh, thành), `vn_region` (vùng Việt Nam; định dạng 1 gọi là `region`, nay nhường khoá đó cho vùng của workflow), `role` (nhóm mẫu). `unit`, `vn_region` có `labels` (tên).
- Thứ tự cột trong manifest: `clade` trước, rồi các coloring theo thứ tự của workflow, rồi các cột của webapp.

### Entropy

Như Auspice (`calcEntropy`, `calcMutationCounts` trong `auspice/src/util/entropy.js`, đã đọc ở `repos/core/auspice`): bỏ đột biến có `N` hay `-` (nt) hoặc `X` (aa) ở một trong hai đầu; trạng thái của mỗi tip ở một vị trí là trạng thái sau đột biến hợp lệ gần nhất trên đường từ gốc, hoặc trạng thái tổ tiên (trạng thái "trước" của đột biến hợp lệ đầu tiên theo thứ tự duyệt trước) nếu không có. Entropy Shannon (log tự nhiên) của phân bố trạng thái trên mọi tip, làm tròn 4 chữ số, và số sự kiện (số đột biến hợp lệ ở vị trí đó trên cây). Vị trí tính theo hệ toạ độ của từng gen, như trong chuỗi đột biến. Tính bằng thứ tự duyệt trước và số tip dưới mỗi node: số tip mang trạng thái của một đột biến = số tip dưới node đó trừ số tip dưới các node con cháu gần nhất cũng đột biến ở vị trí đó. Không đệ quy.

### Phiên bản công cụ và commit workflow

`build_dataset` ghi cạnh `auspice.json` trong thư mục build:

- `versions.json`: `augur`, `nextclade`, `iqtree`, `snakemake`, đọc bằng `--version` qua `run_tool`;
- `workflow.json`: `{"commit": …}`, commit của workflow trong registry **lúc dựng**. Bản publish đọc commit từ file này, không từ registry lúc publish: publish lại một build cũ sau khi cập nhật workflow vẫn ghi đúng commit đã dựng ra cây.

Build cũ không có các file này thì `toolVersions` rỗng và `workflow.commit` là `null` (không đoán).

### Giữ nguyên

- Thuộc tính tip của webapp và tên hiển thị, accession, ngày nguyên văn trộn từ database lúc publish; `publish_build` (job `publish_build`) chạy lại được mà không dựng cây.
- `auspice.json` trong bản publish là đúng byte của file workflow xuất (hash trong manifest bằng hash của file gốc).
- Thư mục bất biến, ghi qua thư mục tạm rồi đổi tên.

### Quyết định cho các chỗ còn mơ hồ (sau pha 1 của review)

- **Bằng nhau ở V1:** chuỗi, tên, cấu trúc, đột biến, nhãn, giá trị trait phải bằng tuyệt đối; số chênh không quá nửa đơn vị làm tròn (`div` 1e-7, ngày 1e-4, độ tin cậy và entropy 1e-3, tần suất 1e-4). Bộ dựng lại trong test đọc file v2 bằng mã riêng, không gọi hàm của publish.
- **Thiếu thứ gì thì sao:** không có `tip-frequencies.json` thì không có `frequencies.json` (manifest không liệt kê); không có `root_sequence` thì `rootSequence` rỗng; coloring không có `scale` thì cột không có `colors`; màu không đúng dạng `#rrggbb` bị bỏ (viết thường khi giữ); coloring có kiểu lạ bị bỏ và ghi tên vào `skippedColorings` của manifest; tip không có trong `tip-frequencies.json`, hay có số giá trị khác số `pivots`, là lỗi (workflow tính tần suất cho mọi tip, mỗi pivot một giá trị).
- **Phạm vi cột:** `node` khi có ít nhất một node trong mang giá trị. Node thiếu giá trị có mã -1. `confidence` của node là xác suất của chính giá trị được gán (0 nếu từ điển không có nó).
- **Mẫu nộp:** `authors`, `institution`, `url` là `null`, lấy từ `meta` chỉ khi `source = 'genbank'`. `collectionDate` nguyên văn vẫn được publish như định dạng 1 (ngày lấy mẫu, không phải thông tin người nộp).
- **Tính xác định:** `inferredAt` là `build.finished_at`, `updated` lấy từ `meta.updated` của `auspice.json`; không trường nào lấy giờ lúc publish. Manifest liệt kê mọi file, nên hash nội dung đại diện cho tất cả.
- **Bản publish định dạng 1 còn lại:** viewer báo lỗi định dạng như với mọi file lạ. Lệnh `python -m app.cli republish` xếp job `publish_build` cho build hiện hành của mọi dataset; chạy một lần sau khi lên bản này.
- **Độ sâu:** mọi hàm chuyển đổi chạy bằng vòng lặp (thử trên cây 50.000 tầng trong bộ nhớ). Đọc `auspice.json` bằng `app/build/deep_json.load_json`: `json.loads` khi được, bộ đọc vòng lặp khi nó gặp `RecursionError` (Python 3.11 của image worker hỏng ở cây khoảng 500 tầng; cây thật sâu nhất hiện là 90 tầng, `dengue-denv2-e`).
- **Kích thước:** không đặt ngưỡng; ghi số đo từng file của bản publish thật vào `do-dac/results/P27-publish-v2/`.

### Viewer (tối thiểu, để chạy được với định dạng 2)

`SUPPORTED_FORMAT = 2`; kiểu `Manifest` mới; `DatasetView` đọc vùng Việt Nam từ `vn_region`; parse cột bỏ qua trường chưa dùng. Chức năng mới (nhãn nhánh, đột biến, tần suất, entropy, tô theo mọi cột) là việc của Phase 28 và 29.

## Tiêu chí nghiệm thu

| # | Tiêu chí | Ngưỡng |
|---|---|---|
| V1 | Round-trip: từ các file v2 dựng lại được, cho **100% node**, tên, cha, ngày và CI, đột biến mọi gen, nhãn nhánh, giá trị và độ tin cậy của mọi trait, tần suất của mọi tip, so với `auspice.json` và `tip-frequencies.json` | test trên cây dựng thật trong image worker (`tools`); script trên build thật DENV1 2.000 mẫu (`do-dac/results/P27-publish-v2/`) |
| V2 | Entropy và số sự kiện khớp phép tính trực tiếp (đi từng tip từ gốc) trên cây nhỏ và trên build thật | test; script |
| V3 | Không đệ quy: cây giả 50.000 tầng đọc và publish được | test |
| V4 | Publish lại giữ hash của `auspice.json`; sửa địa danh rồi publish lại thì chỉ cột `unit`, `vn_region` đổi | test |
| V5 | Kiểu cột: categorical có màu từ `scale`; trait có `confidence`, `entropy`; cột tip không có giá trị node | test |
| V6 | `tips.json` có tác giả, cơ sở, URL của bản ghi GenBank; mẫu nộp để trống | test |
| V7 | `meta.json`: commit workflow lúc dựng, phiên bản công cụ, `inferredAt`, chú thích gen, mô tả | test |
| V8 | Viewer đọc định dạng 2, từ chối định dạng 1; mọi e2e hiện có qua trên dữ liệu dựng lại | `npm test`, `npm run e2e:web` |
| V9 | Mutation check | `mutants_p27.py` |
| V10 | Reviewer độc lập hai pha (đổi định dạng publish) | mục review |

## Kết quả (2026-10-23)

| # | Kết quả | Kiểm bằng |
|---|---|---|
| V1 | Đạt | Test `tools` trong image worker: cây dựng thật bằng workflow, `check_publication` (bộ dựng lại độc lập trong `tests/publish_check.py`) khớp mọi node. Mười build thật trên máy phát triển: 100% node khớp ở mọi trường, 2.878–3.684 node, tới 84.953 đột biến và 372.000 giá trị tần suất mỗi bản (`do-dac/results/P27-publish-v2/README.md`) |
| V2 | Đạt | Entropy trên cây tính tay (N, -, X, hồi biến, đột biến lồng cùng vị trí) và trên mười build thật, so với phép đi từng tip từ gốc |
| V3 | Đạt | Hàm chuyển đổi trên cây 50.000 tầng trong bộ nhớ; `load_json` đọc cây 500, 2.000, 50.000 tầng; publish một `auspice.json` 600 tầng (1.201 node) trong image worker |
| V4 | Đạt | Publish lại cho cùng thư mục và cùng byte; publish lại ngay sau `build_dataset` cho cùng thư mục và cùng `meta.json`; sửa địa danh thì chỉ `col.unit.json`, `col.vn_region.json` (và manifest) đổi; `auspice.json` cùng SHA-256 với file của workflow |
| V5 | Đạt | Màu từ `scale` (giữ thứ tự của scale, bỏ màu sai dạng), độ tin cậy của giá trị được gán, entropy theo node, cột chỉ có ở tip không có giá trị node, kiểu lạ vào `skippedColorings` |
| V6 | Đạt | Ghi công có ở bản ghi GenBank, `null` ở mẫu nộp kể cả khi `meta` có dữ liệu. Quét bản publish thật: không tip nào ngoài build hay chưa duyệt, không đường dẫn máy (`kiem_rieng_tu.py`) |
| V7 | Đạt | Commit workflow đọc từ `workflow.json` ghi lúc dựng (commit giả khác registry trong test); build cũ: `null`, `toolVersions` rỗng; công cụ không trả lời phiên bản: `null` |
| V8 | đạt | `npm test` 299 passed; e2e map, viewer chạy trên bản publish định dạng 2 dựng lại từ build thật |
| V9 | Đạt: 42 mutant, 42 bị bắt trên mã cuối (`evidence-p27-mutation-cuoi-{1,2}.txt`); lượt trước review 31/31 | `do-dac/scripts/mutation/mutants_p27.py` |
| V10 | Đạt | Mục review dưới đây |

Chạy đủ (Git Bash, 2026-10-23, mã cuối): `pytest` trong image api → 1.092 passed, 14 skipped; trong image worker → 1.106 passed; `ruff` sạch. Frontend: `npm test` → 299 passed; `typecheck`, `lint` sạch. Chạy lại ngày 2026-10-24 trên mã cuối: `npm run e2e` → 56 passed; `npm run build && npm run e2e:web` → 63 passed. Bộ nhớ đỉnh khi publish bản lớn nhất (`dengue-denv2`, 6,6 MB) trong image worker: 152 MB. Ảnh 1280 px và 390 px: `do-dac/results/P27-publish-v2/anh/`.

## Review độc lập (2026-10-23)

Reviewer hai pha: pha 1 chỉ nhận đặc tả, viết 40 điều cần kiểm và các chỗ mơ hồ (chốt vào mục "Quyết định cho các chỗ còn mơ hồ" trước khi viết mã); pha 2 nhận patch và bằng chứng: 28 đạt, 3 không đạt, 9 chưa có bằng chứng, không có lỗi chặn. Mỗi phát hiện được kiểm lại trong mã:

| # | Mức | Phát hiện | Xử lý |
|---|---|---|---|
| F1 | vừa | Commit workflow trong `meta.json` lấy từ registry lúc publish: publish lại một build cũ sau khi cập nhật workflow sẽ khai commit mới | Đúng (test hỏng trước, `evidence-p27-review2-do-truoc.txt`). `build_dataset` ghi `workflow.json` lúc dựng; `_meta` đọc từ đó, build cũ thì `null` |
| F2 | vừa (nghi vấn) | `json.loads` có giới hạn độ sâu; V3 chỉ thử hàm chuyển đổi trong bộ nhớ | Đúng, và nặng hơn reviewer đoán: Python 3.11 của image worker hỏng ở cây 500 tầng (test hỏng trước, `evidence-p27-review-do-truoc.txt`). Thêm `app/build/deep_json.load_json` (bộ đọc vòng lặp khi `json.loads` gặp `RecursionError`), dùng ở publish và pipeline; test 500/2.000/50.000 tầng, đối chiếu với `json.loads` trên 50 tài liệu ngẫu nhiên và các chuỗi lỗi |
| F3 | thấp | Không có test nối `build_dataset` với publish lại | Thêm test: publish lại ngay sau khi dựng cho cùng thư mục và cùng `meta.json`. Test qua ngay (không có lỗi; nay có canh) |
| F4 | thấp | Tiêu đề cột của workflow chưa dịch (`Country`) | Ghi vào "Điều cần biết"; dịch ở P28 |
| F5 | thấp (nghi vấn) | `values` xếp theo chữ cái nên thứ tự của workflow (ordinal, chú giải) mất | Đúng một phần: thứ tự của scale còn ở thứ tự khoá của `colors`. Thêm assert thứ tự và mutant R11; viewer (P28) dựng chú giải theo `colors` |
| F6 | thấp (nghi vấn) | `frequency_table` không kiểm số giá trị của từng tip bằng số `pivots` | Đúng (test hỏng trước). Lệch là lỗi, nêu tên tip |

Các mục "chưa có bằng chứng" của pha 2: quét riêng tư trên bản publish thật (mục 13, 14) và bộ nhớ khi publish (mục 22) bằng `do-dac/scripts/p27-publish-v2/kiem_rieng_tu.py`; mutant bổ sung cho tần suất theo tip, làm tròn entropy, `enqueue_republish` (lọc `is_current`), `tool_versions` (R01–R11); đủ các bộ test ở mục Kết quả. Bản ghi: `do-dac/results/bang-chung/review-p27-pha1.txt`, `review-p27-pha2.txt`.

## Điều cần biết

- Tiêu đề cột của workflow là tiếng Anh (`Country`, `Major lineage (Nextclade)`), `title.vi` = `title.en`; giao diện tiếng Việt hiện nguyên như vậy tới P28.
- `values` của cột từ điển xếp theo chữ cái; thứ tự của workflow (chú giải, cột `ordinal`) là thứ tự khoá của `colors`. Viewer phải đọc thứ tự từ `colors`, không từ `values`.
- `region` nay là vùng (châu lục) của workflow; vùng Việt Nam là `vn_region`. Mã nào còn đọc `region` với nghĩa cũ sẽ không lỗi mà ra sai dữ liệu.
- Build dựng trước P27 không có `versions.json` và `workflow.json`: bản publish của chúng có `toolVersions: {}` và `workflow.commit: null`. Không điền bù (phiên bản công cụ lúc đó chỉ đoán được); lần dựng lại theo lịch ghi đủ.
- Đọc `auspice.json` hay JSON cây nào khác thì dùng `load_json`, không `json.loads`: Python 3.11 của image worker hỏng ở cây khoảng 500 tầng.
- Test `tools` (Snakemake thật trong image worker) có thể hỏng chập chờn với "clock skew" (mtime của file mới hơn giờ hệ thống trong máy ảo Docker); chạy lại là qua. Bộ chạy đối chứng P26 tự chạy lại trong trường hợp này.
- Sau khi lên bản này, chạy `python -m app.cli republish` một lần (trong `api` hay `worker`): viewer không còn đọc định dạng 1.
