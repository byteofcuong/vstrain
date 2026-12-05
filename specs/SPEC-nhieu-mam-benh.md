# Spec: thêm mầm bệnh — sởi (N450) và SARS-CoV-2 (Phase 29)

Trạng thái: **xong phần mầm bệnh** (Phase 29, 2026-10-26). Thuộc dòng "Nhiều mầm bệnh" của `specs/SPEC-parity.md`; phần trước: `specs/SPEC-pathogens.md` (P23), `specs/SPEC-build-workflow.md` (P24), `specs/SPEC-ingest-genbank.md` (P25).

## Objective

Webapp giám sát bộ gen mầm bệnh cho Việt Nam, không chỉ dengue. Người dùng chọn (2026-10-26):
- **sởi, chỉ cây N450** là mầm bệnh thứ hai;
- **SARS-CoV-2 là dataset demo**: một cây tập trung Việt Nam, dengue vẫn là mầm bệnh lõi (nộp mẫu, gắn tạm lên cây chỉ cho dengue).

Mỗi mầm bệnh chạy workflow của Nextstrain nguyên vẹn (ADR-011), như dengue: webapp chỉ chọn mẫu và đặt tên mẫu. Dữ liệu chỉ từ nguồn công khai mà Nextstrain đã làm sạch:
- sởi: `data.nextstrain.org/files/workflows/measles/{metadata.tsv,sequences.fasta}.zst` (Pathoplexus, `ppx_open`), mỗi ngày;
- SARS-CoV-2: tập mở đầy đủ `data.nextstrain.org/files/ncov/open/{metadata.tsv,sequences.fasta}.zst` (GenBank), mỗi tuần, lọc khi giải nén; bối cảnh lấy từ tập `ncov/open/asia` mà Nextstrain đã chọn (từ Phase 63: kho ứng viên toàn cầu lấy đều theo nước và tháng, workflow chọn theo proximity; xem `SPEC-covid-proximity.md`). Workflow tự tải bộ dữ liệu Nextclade `sars-cov-2` mỗi lần dựng.

Chạy thử trước (cổng như P20): `do-dac/results/P29-mam-benh/README.md`.

## Thiết kế

### Kiểu workflow

`pathogen.toml` thêm `workflow.kind`. Mỗi kiểu là một adapter nhỏ trong `app/pathogens/` (đầu vào giống nhau, một dataset, một thư mục làm việc):

| | `dengue` | `measles` | `ncov` |
|---|---|---|---|
| Thư mục chạy | `phylogenetic/` | `phylogenetic/` | gốc repo |
| Đích của dataset | `{serotype}` × `{gene}` | `{gene}/{scope}` (ví dụ `N450/global`) | tên đích trong `builds` (ví dụ `vietnam`) |
| File ra | `auspice/dengue_{serotype}_{gene}.json` | `auspice/measles_{gene}_{scope}.json` | `auspice/ncov_{build}.json` |
| Tắt chọn mẫu | `filter.subsample_max_sequences` | `custom_subsample: {đích: {samples: {all: {min_length}}}}` | `subsampling_scheme: all` |
| Khoá mẫu (mã nội bộ) | cột `vs_id` (`strain_id_field`) | cột `strain` (`strain_id_field: strain`) | cột `strain` (ncov đọc `strain`) |
| File đầu vào | `data/metadata_{serotype}.tsv`, `data/sequences_{serotype}.fasta` | `data/metadata.tsv`, `data/sequences.fasta` | như sởi |
| Cột của file metadata | bảng cố định của dengue (`METADATA_COLUMNS`) | mọi cột của nguồn, chuyển nguyên từ `meta` | như sởi |
| Chuỗi gốc | trong cây | trong cây | file riêng `ncov_{build}_root-sequence.json` |
| Cần mạng lúc dựng | không | không | có (Nextclade dataset) |

Cột `serotype`/`gene` của `dataset_def` giữ nguyên, nghĩa theo kiểu: hai phần của đích (dengue: serotype, gen; sởi: phạm vi, gen; ncov: tên đích, `genome`). Không migration.

Trường mới đều có mặc định theo hành vi của dengue, nên `app/pathogens/dengue/pathogen.toml` **không đổi một byte**: hash đầu vào gồm hash của file cấu hình, đổi file là dựng lại cả mười cây (khoảng 90 phút). Test ghim hash của file này. `workflow.repository` (kho GitHub của workflow, cho byline và chú thích ảnh) mặc định là `nextstrain/<kind>`.

ncov đặc biệt ở hai chỗ:
- **Gốc cây** (`refine.root`) là tên mẫu `Wuhan-Hu-1/2019`; tên mẫu là mã nội bộ, nên overlay đặt `refine.root` bằng mã nội bộ của mẫu đó trong build (`root_sample`). Mẫu này nằm trong `defaults/exclude.txt` của ncov dưới accession `MN908947`, nên danh sách loại của ncov (khoá theo tên mẫu, `exclude_names`) chỉ so với tên, không so với accession.
- **Chuỗi gốc** nằm ở file riêng cạnh cây. Pipeline chép nó vào thư mục build (`root-sequence.json`); publish dùng nó cho bảng đột biến và publish nó thành file `root-sequence.json` của bản publish. `auspice.json` tải về vẫn đúng là file của workflow.

### Nguồn và nạp

- `[source.columns]` ánh xạ trường của webapp (`accession`, `strain`, `date`, `country`, `division`, `location`, `host`) sang cột của nguồn, mặc định cùng tên: ncov dùng `genbank_accession` làm accession. Sởi giữ mã Pathoplexus `PP_…` làm accession (cũng là tiêu đề FASTA); mã GenBank nằm ở `INSDC_accession` trong `meta`.
- `[source] sequence_id`: trường mà tiêu đề FASTA mang (`accession`; ncov: `strain`). Nhập và kiểm bản ghi bị rút đều khoá theo nó rồi đổi ra accession.
- `[source.prefilter]` (chỉ ncov): tập mở đầy đủ có hàng triệu bộ gen, nên không giải nén ra đĩa mà lọc thẳng trên file nén bằng `csvtk` và `seqkit` của image (thêm vào `ALLOWED_TOOLS`), mỗi bước một lệnh, không qua shell: giữ mẫu Việt Nam, mẫu của tập bối cảnh `ncov/open/asia` mà Nextstrain đã chọn, và gốc của workflow (Phase 63 thay tập bối cảnh bằng kho ứng viên, `SPEC-covid-proximity.md`). Bản ghi bị rút chỉ xét trong mẫu Việt Nam (bối cảnh đổi theo tập bối cảnh mỗi lần). Nạp xong thì xoá hai file nguồn nặng hàng GB, chỉ giữ `SOURCE.json` (kích thước, SHA-256) và tập bối cảnh.
- `[source] interval_days` (dengue 1, sởi 1, ncov 7) và `max_download_mb` (mặc định 1024; ncov 4096). Hai file tải về (ba, khi có tập bối cảnh) phải khác tên.

### Chọn mẫu

Như dengue (trong nước trước, bối cảnh xoay vòng theo nước và năm). Điều kiện riêng nằm trong `pathogen.toml`: lọc theo lineage (dengue), độ phủ gen (dengue), ngày phải đủ (ncov), mẫu bắt buộc (gốc `Wuhan-Hu-1/2019` của ncov).

### Giao diện

- `GET /api/datasets` trả thêm `pathogenName` (`vi`, `en`) theo registry (mầm bệnh registry không còn có thì là mã của nó). Trang danh sách nhóm dataset theo mầm bệnh (mỗi nhóm một `section` có tên), bộ chọn dataset trong viewer dùng `optgroup`; thứ tự nhóm theo thứ tự xuất hiện (API xếp theo slug, dengue đứng đầu).
- Byline và chú thích ảnh xuất ra nêu workflow theo `meta.workflow.repository` của bản publish (chỉ dạng `chủ/tên`), không viết cứng `nextstrain/dengue`; build cũ không dựng bằng workflow nào thì không nêu.
- Chữ "dengue" còn lại ở giao diện chỉ ở trang nộp mẫu và các thông báo kiểm chuỗi nộp: nộp mẫu chỉ dành cho dengue.

## Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| M1 | `pathogen.toml` của sởi và ncov đọc được; cấu hình hỏng bị từ chối với lỗi nêu trường | test registry |
| M2 | Workflow sởi và ncov chép vào `vendor/` có `SHA256SUMS`, kiểm bản chép trước khi chạy | test vendor |
| M3 | Overlay và đích đúng theo kiểu, chỉ đổi đầu vào, đích, mẫu | test |
| M4 | Nạp sởi; nạp ncov qua bước lọc trước, đo thời gian | test + chạy thật |
| M5 | Dựng thật một cây sởi N450 và một cây SARS-CoV-2 Việt Nam qua job của webapp; `augur validate` qua; viewer mở được | chạy thật + e2e |
| M6 | Dengue không đổi: hash đầu vào của 10 dataset không đổi; mọi test cũ qua | test + chạy thật |
| M7 | Mutation check; reviewer hai pha (nạp dữ liệu ngoài, chạy workflow mới) | `mutants_p29.py` |

## Kết quả (2026-10-26)

| # | Kết quả | Bằng chứng |
|---|---|---|
| M1 | Đạt. Cấu hình sởi và SARS-CoV-2 đọc được; 20 kiểu 61 trường hợp cấu hình hỏng (P29 thêm khoảng 11: kiểu workflow, `root`, `repository`, `interval_days`, cột, lọc trước, hai file tải trùng tên) bị từ chối với lỗi nêu trường | `tests/test_pathogen_registry.py` |
| M2 | Đạt. `vendor/nextstrain-measles` (commit `309d337`, 63 file), `vendor/nextstrain-ncov` (commit `c8c811b`, tag v18, 65 file), kiểm bản chép trước khi chạy | `tests/test_vendor.py`, `tests/test_build_workflow.py` |
| M3 | Đạt. Overlay sởi chỉ đổi đích, đầu vào, `custom_subsample`; ncov chỉ đổi đầu vào, `builds` (kiểu chọn `all`), `files.exclude/include`, `refine.root`. Sau đó P63 thay kiểu chọn `all` bằng scheme `vstrain_proximity` (`SPEC-covid-proximity.md`), P70 đưa chủng bắt buộc của sởi vào `include` (`SPEC-build-workflow.md`) | `tests/test_build_workflow.py` |
| M4 | Đạt. Nạp sởi (job 463): 30.036 bản ghi, 22 s. Nạp SARS-CoV-2 (job 465): tải 692 s (952 MB + 1,29 GB), lọc trước 26 + 23 + 134 s, bộ nhớ đỉnh 347 MB, 4.856 bản ghi (3.304 Việt Nam) | job thật; `tests/test_genbank_source.py`, `tests/test_prefilter.py` |
| M5 | Đạt. Sởi N450 (job 464): chọn 2.000, cây 1.817 tip (389 Việt Nam), workflow 356 s. SARS-CoV-2 (job 468): chọn 3.000, cây 2.931 tip (2.235 Việt Nam), workflow 1.279 s, Wuhan-Hu-1 có độ phân kỳ 0. `augur validate` qua cả hai (cảnh báo địa danh như upstream); dựng lại 100% node từ bản publish | `do-dac/results/bang-chung/evidence-p29-round-trip.txt`; e2e |
| M6 | Đạt. Hash đầu vào của 10 dataset dengue tính bằng mã `main` và mã nhánh trên cùng database giống hệt từng dòng; `dengue/pathogen.toml` không đổi (test ghim hash) | `evidence-p29-m6.txt` |
| M7 | Đạt. Mutation 57/57 (7 mutant sống ở lượt đầu, đã thêm test); reviewer hai pha: không có phát hiện mức cao, 3 sửa (xem mục Review) | `mutants_p29.py`, `evidence-p29-mutation-*.txt` |

### Điều cần biết

- **Hash đầu vào gồm hash của file cấu hình.** Thêm một dòng `repository` vào file dengue đã làm đổi hash của cả mười dataset (phát hiện bằng phép so trên database thật, trước khi worker kịp dựng lại); trường mới vì vậy có mặc định, và test ghim hash file dengue.
- **Tập mở SARS-CoV-2 ghi `?` cho bản ghi không có trên GenBank** (108 mẫu bối cảnh). Importer từng nhận một mẫu với accession `?` và gạt 107 mẫu còn lại là "trùng"; nay `?` tính là thiếu accession.
- **Bản đồ của cây SARS-CoV-2 gần như trống:** đa số mẫu Việt Nam chỉ ghi `division = Vietnam`; 6/2.235 mẫu xếp được theo tỉnh. Sởi: 147/389.
- **Lịch dựng lại cây khi dữ liệu đổi**, nên e2e không được viết cứng giá trị của dữ liệu: test chia sẻ lấy genotype từ bản publish. Cây DENV1 mới làm lộ một lỗi của P28: "Phóng vào phần đang lọc" với clade nhỏ chạm trần phóng thì đẩy clade ra khỏi khung (cắt tỉ lệ mà giữ độ dời); nay `fitWithin` đặt vùng vào giữa.
- **Nạp SARS-CoV-2 mỗi tuần cần khoảng 2,3 GB tải và 15 phút**; hai file nặng bị xoá sau khi nạp. Job dựng cây SARS-CoV-2 cần mạng (bộ dữ liệu Nextclade, file MLR).
- Khởi động lại `worker` lúc job đang chạy làm job đó hỏng sau 90 s (đã gặp: job 467), và lịch 168 giờ không tự thử lại trong tuần.

### Review

Reviewer độc lập hai pha (nạp dữ liệu ngoài, chạy workflow mới): pha 1 chỉ nhận yêu cầu và viết 30 điều cần kiểm; pha 2 nhận patch và bằng chứng (`do-dac/results/bang-chung/review-p29-pha{1,2}.txt`). Kết luận: không có phát hiện mức cao; 1 trung, 7 thấp. Mỗi phát hiện đã được kiểm lại trong mã.

| # | Mức | Phát hiện | Xử lý |
|---|---|---|---|
| 1 | trung | Nạp SARS-CoV-2 hỏng (lọc quá hạn, cột thiếu, cổng 5%) để lại hai file nguồn 2,3 GB, và `keep_latest` không chạy | Sửa: xoá file nặng và `keep_latest` trong `finally`. Test thấy đỏ trước: `test_a_prefiltered_ingest_that_fails_does_not_keep_its_big_files` |
| 2 | thấp | Bản publish có trước P29 không có `meta.workflow.repository`, nên byline không nêu workflow tới khi publish lại | Ghi nhận: sau khi cập nhật lên P29 chạy `python -m app.cli republish` (đã chạy trên máy phát triển, job 469–479) |
| 3 | thấp | Thiếu mẫu gốc Wuhan-Hu-1/2019 trong build thì job chạy khoảng 20 phút rồi hỏng ở `refine` | Sửa: dừng ở bước chuẩn bị với lỗi nêu tên mẫu gốc. Test thấy đỏ trước: `test_a_tree_without_the_sample_its_workflow_roots_on_stops_before_the_workflow_runs` |
| 4 | thấp | Sởi và ncov đưa mọi cột nguồn vào file metadata của công cụ (ví dụ `pathoplexus_strain`) | Ghi nhận: cột tên mẫu là mã nội bộ; các cột khác là dữ liệu công khai của GenBank/Pathoplexus, chỉ nằm trong file, không vào tham số lệnh; hai mầm bệnh này không nhận mẫu nộp. Thuộc tính của tip trên cây sởi thật không có `pathoplexus_strain` |
| 5 | thấp | Publish lại build của mầm bệnh registry không còn thì hỏng (`KeyError`) | Sửa: kho là `null` khi không biết. Test thấy đỏ trước: `test_a_build_of_a_pathogen_the_registry_no_longer_has_publishes_without_naming_a_repository` |
| 6 | thấp | Mẫu bối cảnh SARS-CoV-2 không bao giờ bị rút | Theo thiết kế; ghi ở Điều cần biết |
| 7 | thấp | `seqkit grep -f` và bộ đọc FASTA khớp phần tên trước khoảng trắng; tên mẫu có khoảng trắng mất chuỗi | Ghi nhận: 0 mẫu SARS-CoV-2 (cả 1.676 mẫu bối cảnh) có khoảng trắng; mẫu như vậy được đếm ở `missing_sequence` của báo cáo nạp. Sởi có 2.958 tên có khoảng trắng nhưng khoá FASTA là accession |
| 8 | thấp | `present_accessions` không bỏ `?` | Ghi nhận: vô hại, `?` không bao giờ là accession của một mẫu đã nạp |

Mutation sau review: thêm L02, U04 (bị bắt); G05 vẫn bắt việc giữ file nặng ở nhánh thành công. Tổng 57/57.

- **Mẫu bối cảnh SARS-CoV-2 không bị rút:** mẫu rời tập bối cảnh (từ Phase 63: kho ứng viên) ở tuần sau vẫn ở lại database và có thể vào cây; chỉ mẫu Việt Nam được xét rút. Đây là chủ ý: tập bối cảnh do Nextstrain chọn lại mỗi lần, không phải danh sách bản ghi còn sống.
- **Cây sởi không có trait suy luận (review lần ba, A12):** workflow `nextstrain/measles` không chạy `augur traits` cho cây N450 (upstream tắt), nên cây sởi không có cột theo node có `confidence`. Hệ quả ở viewer: không có dòng "độ tin cậy" của nước hay vùng khi rê chuột, và không có cảnh báo thiên lệch dưới legend (`SPEC-viewer-du-nhap-dot-bien.md`); hai thứ đó chỉ hiện khi cột có `alternatives`, nên giao diện không mời dùng chúng ở cây này. Câu hỏi "du nhập" trên cây sởi chỉ trả lời được bằng nước của các tip trong một cụm, không bằng nơi chốn suy luận của nút trong. Bật `traits` là đổi config khoa học của upstream, nằm ngoài ADR-011.

## Phase 74: cúm gia cầm H5N1 — cổng không qua (review lần ba, #27)

Plan của review lần ba định thêm một cây H5N1 đoạn HA bằng workflow `nextstrain/avian-flu` (nhánh `genome-focused`, nguồn
công khai), có cổng chạy trước khi viết mã: dựng được cây và có mẫu Việt Nam thật trong nguồn.

- **Kết quả cổng (2026-12-12):** `data.nextstrain.org/files/workflows/avian-flu/h5n1/metadata.tsv.zst` có 24.065 bản
  ghi, tất cả ở Bắc Mỹ (USA 23.895, Canada 167, Mexico 3), **không có bản ghi Việt Nam nào**; chuỗi HA cùng số bản ghi.
- **Lý do:** ingest NCBI của upstream lọc `Region_s:("North America")` (`ingest/build-configs/ncbi/defaults/config.yaml`
  của `nextstrain/avian-flu`, commit `f12b587`). Nguồn công khai đó phục vụ đợt dịch ở bò sữa Bắc Mỹ; các cây toàn cầu
  (`segment-focused`) dùng dữ liệu GISAID, không công khai. NCBI có mẫu H5N1 Việt Nam, nhưng muốn dùng thì phải tự viết
  bước nạp NCBI cho châu Á, tức là config khoa học và nguồn dữ liệu mới, ngoài ADR-011.
- **Quyết định:** không thêm H5N1. Không chép `avian-flu` vào `vendor/`, kiểu workflow vẫn là ba kiểu hiện có. Ghi là
  hạn chế ở README.

## Phase 78: RSV-A đoạn gen G, danh mục mầm bệnh và trang Hướng dẫn (review lần ba, #14, #27)

### Objective

Thêm mầm bệnh thứ tư — RSV (virus hợp bào hô hấp) — bằng workflow `nextstrain/rsv` chép nguyên vào repo, và làm
trang danh sách nói được **mầm bệnh này là gì, cây này là gì, và cây toàn cầu của Nextstrain ở đâu**, cộng một trang
Hướng dẫn song ngữ cho người mới (#14: "12 dataset mà không có một dòng mô tả nào").

### Cổng (chạy trước khi viết mã)

Như P20, P29 và P74: nguồn phải công khai và cây phải có mẫu Việt Nam thật. **Cổng qua**, số liệu ở
`do-dac/results/P78-rsv/cong-rsv.md`: nguồn `data.nextstrain.org/files/workflows/rsv/a/{metadata.tsv.gz,sequences.fasta.xz}`
(ingest Pathoplexus `ppx_open` của Nextstrain, cùng kiểu với sởi); workflow upstream chép nguyên dựng xong cây
`a/G/all-time` trong 1,5 phút (22/22 job); cây có 348 tip của 56 nước, **50 tip Việt Nam (14,4%) — nước nhiều tip
nhất**, clade A.3.1 (34), A.D (12), A.2.1 (3), A.D.3.1 (1).

Chọn **RSV-A, build `G`, resolution `all-time`**: build `genome` của upstream không dùng được cho Việt Nam (chỉ
50/337 bản ghi Việt Nam có `genome_coverage` > 0,3, vì mẫu Việt Nam gần hết là chuỗi gen G chứ không phải bộ gen).

Hai điều phải nói thật với người dùng, vì chúng giới hạn những gì cây này trả lời được:

1. dữ liệu Việt Nam công khai của RSV **gần như dừng ở 2015** (tip Việt Nam: 2009×8, 2010×29, 2013×5, 2014×2,
   2015×5, và 1 mẫu 2026);
2. **1 trên 50** mẫu Việt Nam có tỉnh, nên bản đồ của cây này gần như toàn "Không rõ nơi" và báo cáo theo tỉnh
   (Phase 76) gần như trống cho RSV.

Cả hai nằm trong mô tả của mầm bệnh (hiện ngay trên thẻ của trang danh sách, xem #14 dưới), trong README mục "Giới
hạn", và trong file kết quả của cổng. Ngày trên cây yếu như cây N450 của sởi (đồng hồ ước lượng trên một đoạn ngắn),
nên cây mở ở trục khoảng cách di truyền và mang `date_caveat = "short_segment"`.

### Kiểu workflow không còn là danh sách đóng (#27a)

Plan của review lần ba định mở khung workflow ở P74; P74 bị cắt vì cổng không qua, nên việc đó làm ở đây. Trước:
`WorkflowKind = Literal["dengue", "measles", "ncov"]` trong `registry.py`, tức thêm một kiểu phải sửa hai chỗ và
`Literal` có thể lệch khỏi `ADAPTERS` của `app/build/workflow.py` mà không ai biết. Sau:

- `kind` là một tên thường (`ColumnName`-style `Name`), registry không biết danh sách kiểu;
- `ADAPTERS` của `app/build/workflow.py` là nguồn sự thật duy nhất; `adapter_for` vẫn ném `UnknownWorkflow`;
- `check_workflows()` (cùng module) duyệt mọi mầm bệnh trong registry và gọi `adapter_for`, nên **mầm bệnh khai kiểu
  lạ bị bắt lúc khởi động**, không phải lúc job dựng cây chạy. Gọi trong `lifespan` của API và ở đầu worker.

Không gọi được lúc `load_all()` chạy (nó chạy khi `app.pathogens.registry` được import, mà `app.build.workflow`
import `app.pathogens`): vòng import. Vì vậy phép kiểm là một bước khởi động, không phải một validator của pydantic.

### Tên cột của nguồn được phép có dấu chấm

Metadata RSV có `qc.overallScore`, `qc.overallStatus`, mà `Name` của registry chỉ cho `[A-Za-z0-9_]`. Thêm
`ColumnName` (`[A-Za-z0-9_][A-Za-z0-9_.-]*`) cho `required_columns`, `known_columns` và `[source.columns]`; vẫn không
có khoảng trắng, tab hay ký tự điều khiển, nên tên cột đi vào tham số lệnh của bước lọc trước và vào dòng tiêu đề
TSV vẫn an toàn. Giá trị của các mầm bệnh cũ không đổi, nên 12 hash không đổi.

### Adapter `_Rsv`

| Điều | Cách làm |
|---|---|
| Đích | `subtypes = [serotype]`, `builds_to_run = [gene]`, `resolutions_to_run = ["all-time"]`; webapp chỉ dựng `all-time` |
| Đầu vào | `inputs` một mục trỏ `data/metadata.tsv`, `data/sequences.fasta` (như sởi, ncov) |
| Chọn mẫu | `custom_subsample` khoá `"<serotype>/<gene>/all-time"`, một mẫu `all` với `min_length` của dataset, `include: data/include.txt` và `exclude_where: ["qc.overallStatus=bad"]` (ngưỡng của chính upstream) |
| Khoá mẫu | `strain_id_field = "strain"`, **và `table()` ghi mã nội bộ vào cả cột `accession`** |
| `drop_stages` | rỗng: RSV không nhận mẫu nộp (không có `[lineages]`), như sởi |

Chỗ khác thường duy nhất là cột `accession`: `rule frequencies` của `nextstrain/rsv` viết cứng
`--metadata-id-columns accession` (`workflow/snakemake_rules/core.smk`), còn mọi rule khác đọc `strain_id_field`. Nếu
hai cột mang hai khoá khác nhau thì `augur frequencies` nhận một bảng không khớp tên tip của cây và file tần suất
tip ra rỗng — im lặng. Nên adapter viết mã nội bộ vào cả hai cột; accession thật của bản ghi vẫn còn trong
`PPX_accession` và `INSDC_accession` của cùng file. Danh sách loại của upstream (`config/outliers_ppx.txt`, khoá
theo accession) vẫn có tác dụng, vì bước chọn mẫu của webapp đọc nó (`workflow.exclude`), không phải workflow.

### #14: danh mục có mô tả, và trang Hướng dẫn

- `pathogen.toml` thêm `description_vi` và `description_en` (bắt buộc, 1–400 ký tự): mầm bệnh là gì, cây dựng trên
  dữ liệu nào, và điều gì cây này **không** trả lời được. Trường chỉ để hiển thị → nằm trong `_TREE_IRRELEVANT`, 12
  hash không đổi.
- `GET /api/datasets` thêm `pathogenDescription: {vi, en}`; `CatalogueBlock` thêm `description` và `globalTreeUrl`.
  Thẻ của mỗi mầm bệnh trên trang danh sách có tên, mô tả, số cây, bảng serotype × gen như trước, và link "Cây toàn
  cầu của Nextstrain" (mở tab mới, `rel="noreferrer"`).
- Trang **Hướng dẫn** ở `/guide` (đoạn dành riêng, thêm vào `RESERVED_SEGMENTS` của registry, `RESERVED` của
  `route.ts` và hai regex của `deploy/nginx/site.conf`): song ngữ qua `i18n.ts` như mọi trang khác, năm mục — đọc cây,
  đọc bản đồ và bộ lọc, nộp mẫu, tín hiệu giám sát và báo cáo, giới hạn — mỗi mục có link tới trang tương ứng.
  Mục "nộp mẫu" có nút tải **file TSV mẫu** (`name`, `collection_date`, `province`, `host`, `district`, `lab_code`,
  `sent_by`, hai dòng ví dụ), dựng ở trình duyệt bằng `tsv`/`spreadsheetSafe` của `tree/export.ts` như P76 — không
  thêm đường đọc file ở server, không thêm dependency.

### Tiêu chí nghiệm thu

| # | Tiêu chí | Cách kiểm |
|---|---|---|
| R1 | Cây RSV dựng bằng workflow upstream chép nguyên, nguồn công khai, có số mẫu Việt Nam kèm theo | Cổng đã chạy (`cong-rsv.md`); `verify_vendored` sạch; `kiem_blob_vendor.py` sạch |
| R1b | `WorkflowKind` không còn `Literal`; mầm bệnh khai kiểu lạ bị từ chối lúc khởi động | test `check_workflows` với một mầm bệnh kiểu lạ |
| R1c | `table()` của RSV ghi mã nội bộ vào cả `strain` và `accession`; overlay đúng đích `a/G/all-time` | test adapter |
| R2 | Danh mục có thẻ mô tả và link cây toàn cầu cho **mọi** mầm bệnh; trang Hướng dẫn có TSV mẫu tải được | test `catalogue`, vitest cho trang, e2e, ảnh 1280 px và 390 px |
| R3 | 12 hash cũ y hệt | `hash_dau_vao.py` trước và sau, so trên cùng dữ liệu (cách của P66) |
| R4 | Mỗi mầm bệnh trong cấu hình có `description_vi`, `description_en`; `check_addresses` qua với `/rsv/a/g` | test registry |

### Kết quả

| # | Tiêu chí | Kết quả |
|---|---|---|
| R1 | Cây RSV dựng bằng workflow upstream chép nguyên | **Đạt.** Cổng chạy trước khi viết mã: nguồn công khai `data.nextstrain.org/files/workflows/rsv/a/{metadata.tsv.gz,sequences.fasta.xz}` tải được (HTTP 200, `Last-Modified` 2026-12-08), RSV-A có 39.478 bản ghi trong đó **337 của Việt Nam**; `snakemake` chạy trên bản chép đầy đủ và trên bản vendor đã tỉa đều **22/22 job, exit 0** (~1,5 phút). Cây thử: 348 tip, 56 nước, **Việt Nam 50 tip (14,4%) — nước nhiều tip nhất**. `kiem_blob_vendor.py` trên index: **314/314 file khớp SHA256SUMS** |
| R1b | Kiểu workflow không còn `Literal`; kiểu lạ bị từ chối lúc khởi động | **Đạt.** `WorkflowKind` bỏ hẳn, `kind` chỉ còn ràng buộc dạng tên; `check_workflows()` gọi ở `lifespan` của API và `main()` của worker, ném `UnknownWorkflow` với tên kiểu trong câu lỗi |
| R1c | `table()` ghi mã nội bộ vào cả `strain` và `accession`; overlay đúng đích | **Đạt.** Overlay của `rsv-a-g` cho đúng `a/G/all-time` và đích `auspice/rsv_a_G_all-time{,_tip-frequencies}.json`; nhóm và đoạn gen lấy từ dataset (overlay của một `rsv-b-f` giả cho `b/F/all-time`) |
| R2 | Danh mục có thẻ mô tả và link cây toàn cầu; trang Hướng dẫn có TSV mẫu | **Đạt.** Cả 4 thẻ có mô tả (258–266 ký tự) và link cây toàn cầu (`target="_blank"`, `rel="noreferrer"`); trang Hướng dẫn 5 mục, mục lục 5 link khớp đúng 5 `id`; TSV tải về `mau-metadata.tsv` 3 dòng × 7 cột, không ô nào bắt đầu bằng `=+-@`. Ảnh 1280 px và 390 px, tràn ngang 0, `pageerror` rỗng |
| R3 | 12 hash cũ y hệt | **Đạt.** `hash_dau_vao.py` chạy trên mã `main` và mã sau phase, cùng dữ liệu (`git archive main backend/app vendor`): 12/12 dòng y hệt |
| R4 | Mỗi mầm bệnh có mô tả hai thứ tiếng; `check_addresses` qua với `/rsv/a/g` | **Đạt.** Test registry duyệt mọi mầm bệnh; cấu hình thiếu mô tả hay mô tả dưới 40 ký tự bị từ chối kèm tên trường |

Kiểm chứng (Git Bash và PowerShell, Node 24 portable):

- `pytest` trong `api` **1.864 passed / 26 skipped**, trong `worker` **1.890 passed**; `ruff check`, `ruff format --check` sạch.
- `vitest` **928 passed** (76 file); `tsc --noEmit`, ESLint, Prettier sạch.
- `npm run e2e` **189 passed / 1 skipped**; `npm run e2e:web` **198 passed / 1 skipped**.
- Mutation **34/34 bị bắt** (`do-dac/scripts/mutation/mutants_p78.py`, `mutants_p78_list.py`); `git diff` sau đó chỉ còn thay đổi của phase này.
- Số đo cổng, ảnh và kết quả: `do-dac/results/P78-rsv/` (`cong-rsv.md`, `anh/ket-qua.json`).

### Điều cần biết

- **Cổng chạy trước khi viết một dòng mã webapp.** Nếu nguồn không công khai hay quá ít mẫu Việt Nam thì phase này
  bị cắt, chỉ giữ phần danh mục và trang Hướng dẫn (đúng thứ tự cắt của plan).
- **Chỉ 50 trong 337 bản ghi Việt Nam vào được cây**, vì `min_length: 600` mà chính upstream đặt cho cây gen G loại
  phần lớn chuỗi RSV của Việt Nam (đa số là đoạn ngắn của vùng siêu biến thiên thứ hai). **Không hạ ngưỡng của
  upstream**: hạ xuống là tự đặt một ngưỡng khoa học khác với cây đối chứng. Mẫu Việt Nam gần như dừng ở 2015
  (một mẫu 2026) và **1 trên 50 mẫu có tỉnh**, nên mô tả của mầm bệnh, README và đặc tả đều nói thẳng cây này là
  bối cảnh lịch sử, không phải giám sát hiện tại.
- **`rule frequencies` của `nextstrain/rsv` viết cứng `--metadata-id-columns accession`.** Hỏng kiểu này im lặng:
  file tần suất tip ra rỗng, không báo lỗi nào. Adapter ghi mã nội bộ vào cả cột `accession`; thêm một mầm bệnh
  khác thì phải đọc lại mọi rule của workflow xem có chỗ nào khoá cứng tên cột như vậy không.
- **Kiểu workflow không kiểm được trong một validator của registry**: `load_all()` chạy ngay khi
  `app.pathogens.registry` được import, mà `app.build.workflow` lại import `app.pathogens` (vòng import). Nên danh
  sách kiểu là `ADAPTERS`, và `check_workflows()` chạy lúc khởi động của **cả hai** tiến trình.
- **Tên cột của nguồn được phép có dấu chấm** từ phase này (`qc.overallStatus`, `qc.overallScore` của ingest
  Pathoplexus), nhưng vẫn không được có khoảng trắng hay tab: tên cột đi vào tham số lệnh và dòng tiêu đề TSV.
- **Thêm một mầm bệnh làm lệch mọi test đếm theo danh sách mầm bệnh**: `test_build_selection.py` (số dataset mặc
  định, bảng `lineage`), `test_schedule.py` (mỗi mầm bệnh một lượt nạp), và e2e `viewer.spec.ts` (thẻ sởi nay có
  thêm link cây toàn cầu nên `getByRole("link")` đếm ra 2, phải khoanh vào `.catalogue__list`).
- **Trang Hướng dẫn chỉ vẽ**: nội dung là `GUIDE_SECTIONS`, nên thứ tự mục, các câu và các link kiểm được bằng
  vitest. Một link trong đó gõ sai (`/bogus`) **không** thành `notFound` — mọi địa chỉ một đoạn không dành riêng đều
  đọc được thành một cây — nên test phải so với đúng tên trang (`list`, `submit`, `report`).

## R4: cây RSV thật, dựng lại cây SARS-CoV-2 (2026-12-05)

Nạp nguồn RSV (43 giây, 39.478 bản ghi, **337 của Việt Nam**, mới nhất 2026-07-09, 12 mẫu có tỉnh) rồi dựng cây
`rsv-a-g` (1 phút 46 giây). Cây hiện hành: **756 tip, 63 nước, Việt Nam 50 tip (6,6%), nhiều thứ hai sau USA (58)**.
Cây SARS-CoV-2 dựng lại vì hash đổi ở Phase 79 (21 phút): 2.805 tip, bối cảnh 570 tip, 66 nước, trung vị số đột biến
từ tip Việt Nam tới bối cảnh gần nhất **vẫn là 7** như R3 — ghim bản Nextclade không làm cây xấu đi, chỉ làm lần
dựng sau lặp lại được. Số đầy đủ, ảnh và cách đo: `do-dac/results/R4-mam-benh-moi/`.

**Lỗi của Phase 78 mà chỉ cây thật mới lộ ra.** Lần dựng đầu hỏng ở rule **cuối cùng** của workflow
(`final_strain_name`): `scripts/set_final_strain_name.py` đọc `row[display_strain_field]` **sau** khi
`read_metadata(id_columns=strain_id_field)` đã biến cột ấy thành index của bảng, nên hai khoá trùng nhau là
`KeyError`. Overlay của webapp đặt `strain_id_field: strain` mà để nguyên `display_strain_field: strain` của vendor.
Sửa: overlay khai `display_strain_field: accession` — cột đó mang cùng mã nội bộ (xem mục về `rule frequencies`),
nên bước đổi tên không đổi tên tip nào.

| # | Tiêu chí | Kết quả |
|---|---|---|
| R4.1 | Cây RSV dựng được từ dữ liệu thật của webapp, có số mẫu Việt Nam kèm theo | Đạt: 756 tip, 50 tip Việt Nam |
| R4.2 | Overlay không để `strain_id_field` và `display_strain_field` trùng nhau; cột đặt tên có trong metadata webapp ghi | Đạt, test `test_the_rsv_overlay_renames_tips_from_a_column_the_index_did_not_eat` (đỏ trước) |
| R4.3 | Cây SARS-CoV-2 dựng lại với bản Nextclade đã ghim không xấu đi | Đạt: trung vị 7 đột biến như R3, bối cảnh 570/66 nước |

**Điều cần biết.** Cổng của một mầm bệnh mới chạy trên **metadata của upstream**, còn job dựng cây chạy trên
**metadata webapp ghi**: cổng qua không có nghĩa là cây thật dựng được. Lần sau, cổng nên chạy thêm một lượt với
một file metadata viết bằng `table(pathogen)` của adapter. Rule cuối của workflow là chỗ dễ hỏng nhất vì nó đụng
tên cột, mà mọi rule trước đó đã chạy xong nên job mất gần hết thời gian rồi mới hỏng.
