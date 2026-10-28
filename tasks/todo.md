# Task list: VStrain

Quy ước: `DC` là `docker compose -f deploy/docker-compose.yml`. Mỗi task xong khi đạt tiêu chí nghiệm thu **và** Definition of Done trong `SPEC.md`.

---

## Phase 1: `platform`

### T1.1 Walking skeleton
**Mô tả:** Dựng đường đi ngắn nhất qua toàn hệ thống: container DB và API khởi động được, API nối được DB, có khung test và lint.

**Nghiệm thu:**
- [x] `GET /api/health` trả 200 với `{"status": "ok", "db": "ok"}` khi DB chạy
- [x] Khi không nối được DB, trả 503 với `{"status": "degraded", "db": "down"}`

**Kiểm chứng:**
- [x] `DC run --rm api pytest`
- [x] `DC run --rm api ruff check .` và `ruff format --check .`
- [x] `DC up -d --build` rồi `curl -s http://127.0.0.1:8000/api/health`

**Phụ thuộc:** không. **Cỡ:** M (toàn file cấu hình).
**File:** `deploy/docker-compose.yml`, `deploy/api.Dockerfile`, `backend/requirements*.txt`, `backend/pyproject.toml`, `backend/app/{config,db,main}.py`, `backend/tests/test_health.py`

## Checkpoint A
- [x] Test qua, lint qua, health trả 200 khi chạy thật

---

## Phase 2: `geo`

### T2.1 `place_key()`: chuẩn hoá tên địa danh
**Mô tả:** Hàm thuần biến một tên địa danh thành khoá so khớp, để mọi cách viết của cùng một nơi cho cùng một khoá.

**Nghiệm thu:**
- [x] "Đắk Lắk", "Dak Lak", "DAKLAK", "dak-lak" cho cùng một khoá
- [x] Bỏ tiền tố và hậu tố hành chính: "Tỉnh Đắk Lắk", "TP. Hồ Chí Minh", "Thành phố Huế", "Dak Lak Province", "Ho Chi Minh City"
- [x] Không cắt nhầm tên thật: "Thanh Hoa" giữ nguyên chữ "thanh"; chuỗi rỗng hoặc toàn dấu cho khoá rỗng

**Kiểm chứng:** `DC run --rm api pytest tests/test_geo_normalize.py`
**Phụ thuộc:** T1.1. **Cỡ:** S.
**File:** `backend/app/geo/normalize.py`, `backend/tests/test_geo_normalize.py`

### T2.2 Bảng `admin_unit`, `place_alias` và khung migration
**Mô tả:** Thêm Alembic, migration đầu tiên tạo hai bảng địa danh, và database riêng cho test.

**Nghiệm thu:**
- [x] `alembic upgrade head` tạo `admin_unit` và `place_alias`; `alembic downgrade base` xoá sạch
- [x] `admin_unit` có mã, cấp, bộ đơn vị, tên tiếng Việt, tên tiếng Anh (với tỉnh là tên không dấu), đơn vị cha, đơn vị kế thừa, `valid_from`, `valid_to`
- [x] Test chạy trên database `vietstrain_test`, không đụng database chính

**Kiểm chứng:** `DC run --rm api pytest tests/test_geo_schema.py tests/test_migrations.py`; `DC up -d` (service `migrate` chạy `alembic upgrade head`)
**Phụ thuộc:** T1.1. **Cỡ:** M.
**File:** `backend/alembic.ini`, `backend/migrations/*`, `backend/app/models.py`, `backend/app/schema.py`, `backend/tests/{conftest,support}.py`, `backend/tests/test_geo_schema.py`, `backend/tests/test_migrations.py`, `deploy/docker-compose.yml`

### T2.3 Seed đơn vị hành chính và tên thay thế
**Mô tả:** Nạp 63 tỉnh (hiệu lực tới 30/6/2025), 34 đơn vị (từ 1/7/2025), 3 miền và 6 vùng, cùng các tên thay thế, từ file dữ liệu trong repo.

**Nghiệm thu:**
- [x] Sau khi seed: 63 đơn vị bộ `vn63`, 34 đơn vị bộ `vn34`, 9 vùng; mỗi tỉnh `vn63` có đúng một đơn vị kế thừa `vn34`
- [x] Chạy seed hai lần cho cùng kết quả (không nhân đôi, không lỗi)
- [x] Hai tên khác nhau trùng khoá mà trỏ tới hai đơn vị khác nhau thì seed báo lỗi rõ ràng

**Kiểm chứng:** `DC run --rm api pytest tests/test_geo_seed.py`; `DC run --rm init` (chạy `python -m app.cli init-db`: migration rồi seed)
**Phụ thuộc:** T2.1, T2.2. **Cỡ:** M.
**File:** `backend/app/geo/data/{*.tsv,NGUON.md}`, `backend/app/geo/seed.py`, `backend/app/cli.py`, `backend/tests/test_geo_seed.py`

### T2.4 `resolve_place()`: gán đơn vị theo tên và ngày
**Mô tả:** Từ địa danh gốc (division, location) và ngày lấy mẫu, trả về mã đơn vị, mã vùng và trạng thái.

**Nghiệm thu:**
- [x] Ví dụ thật: "Nha Trang" → Khánh Hòa; "South" → miền Nam (cấp vùng); location "Hanoi" thắng division "Red River Delta"
- [x] Theo ngày: "Binh Dinh" lấy mẫu năm 2010 → `vn63:binh-dinh`; lấy mẫu từ 1/7/2025, hoặc không rõ ngày → đơn vị kế thừa `vn34:gia-lai`
- [x] Trống → `missing`; có chữ nhưng không khớp → `unresolved`, giữ nguyên văn bản gốc

**Kiểm chứng:** `DC run --rm api pytest tests/test_geo_resolve.py`
**Phụ thuộc:** T2.3. **Cỡ:** M.
**File:** `backend/app/geo/resolve.py`, `backend/tests/test_geo_resolve.py`

## Checkpoint B
- [x] Tiêu chí 4c: chạy 331 cách viết của 63 tỉnh, ≥ 95% ra đúng tỉnh; ghi kết quả vào `do-dac/results/` → 320/331 (96,7%) chỉ nhờ chuẩn hoá, 331/331 khi có bảng tên thay thế đầy đủ (`do-dac/results/W1-dia-danh-webapp/`)
- [x] ADR-002 (địa danh) được viết

---

## Phase 3: `samples`

### T3.1 Bảng `sample`, `sample_sequence`; ngày không đầy đủ
**Mô tả:** Lưu mỗi mẫu thành một bản ghi có mã nội bộ; ngày lấy mẫu không đầy đủ được lưu thành khoảng.

**Nghiệm thu:**
- [x] `parse_collection_date("2019-XX-XX")` → (2019-01-01, 2019-12-31); "2019-03-XX" → cả tháng 3; "2019-03-15" → một ngày; "XXXX-XX-XX" hoặc rỗng → không có ngày
- [x] Mỗi mẫu có `internal_id` dạng `S0000123`, duy nhất, chỉ gồm chữ ASCII và số
- [x] Địa danh gốc được lưu nguyên văn bên cạnh mã đã chuẩn hoá

**Kiểm chứng:** `DC run --rm api pytest tests/test_dates.py tests/test_samples_schema.py`
**Phụ thuộc:** T2.2. **Cỡ:** M.
**File:** `backend/app/samples/dates.py`, `backend/app/models.py`, `backend/migrations/versions/0002_*.py`, 2 file test

### T3.2 Lệnh nhập GenBank
**Mô tả:** Nhập file metadata TSV và FASTA do ingest của Nextstrain tạo ra; bản ghi Việt Nam được gán địa danh.

**Nghiệm thu:**
- [x] Nhập bộ mẫu nhỏ cho đúng số bản ghi, đúng chuỗi, đúng trạng thái địa danh
- [x] Chạy lại lệnh không tạo bản ghi trùng (khoá là accession)
- [x] Bản ghi thiếu chuỗi hoặc thiếu accession bị đếm và báo cáo, không làm hỏng cả lô

**Kiểm chứng:** `DC run --rm api pytest tests/test_import_genbank.py`
**Phụ thuộc:** T2.4, T3.1. **Cỡ:** M.
**File:** `backend/app/samples/importer.py`, `backend/app/cli.py`, `backend/tests/test_import_genbank.py` (dữ liệu thử được viết ngay trong từng test)

### T3.3 Nhập dữ liệu thật và báo cáo địa danh
**Mô tả:** Nhập 59.551 bản ghi dengue; đo tỉ lệ gán địa danh cho 4.305 bản ghi Việt Nam.

**Nghiệm thu:**
- [x] 59.551 bản ghi trong DB, trong đó 4.305 của Việt Nam
- [x] Tiêu chí 4: ≥ 781 bản ghi gán được tỉnh; tiêu chí 4b: 2.306 gán được tỉnh hoặc vùng; không còn bản ghi `unresolved` → 782 (18,2%) ra tỉnh, 2.306 (53,6%) ra tỉnh hoặc vùng, 0 `unresolved`

**Kiểm chứng:** `DC run --rm api python -m app.cli geo-report`; kết quả lưu ở `do-dac/results/`
**Phụ thuộc:** T3.2. **Cỡ:** S.
**File:** `backend/app/samples/report.py`, `backend/app/cli.py` (lệnh `geo-report`), kết quả ở `do-dac/results/W2-nhap-mau-webapp/`

### T3.4 API tra cứu mẫu
**Mô tả:** Endpoint trả danh sách mẫu theo bộ lọc, điều mà Nextstrain không làm được ở phía server.

**Nghiệm thu:**
- [x] `GET /api/samples?unit=<mã>&dateFrom=&dateTo=&limit=&offset=` trả đúng mẫu và tổng số; lọc theo đơn vị bộ 34 gồm cả mẫu của các tỉnh cũ đã sáp nhập vào nó
- [x] `GET /api/samples/{internal_id}` trả một mẫu; mã không tồn tại → 404
- [x] `limit` có trần (≤ 500); tham số sai → 422

**Kiểm chứng:** `DC run --rm api pytest tests/test_samples_api.py`; một lệnh `curl` trên dữ liệu thật
**Phụ thuộc:** T3.2. **Cỡ:** M.
**File:** `backend/app/samples/{api,queries,schemas}.py`, `backend/app/{errors,apimodel,main}.py`, `backend/tests/test_samples_api.py`

## Checkpoint C (hết mốc M1)
- [x] Tiêu chí 4, 4b, 4c đạt; số liệu ghi trong `do-dac/results/`
- [x] Toàn bộ test và lint qua; nhánh `feature/*` được gộp vào `main`

---

## Phase 4: `job-queue`

### T4.1 Bảng `job`, `job_step`; `enqueue()` và `claim()`
**Mô tả:** Hàng đợi job là một bảng trong PostgreSQL. Worker lấy job bằng `FOR UPDATE SKIP LOCKED` nên nhiều worker không lấy trùng.

**Nghiệm thu:**
- [x] `enqueue` tạo job `queued`; `claim` trả job ưu tiên cao nhất, cũ nhất trước, đổi sang `running`, ghi tên worker và giờ bắt đầu
- [x] 4 luồng cùng `claim` 20 job trên kết nối thật: mỗi job được lấy đúng một lần
- [x] `finish` ghi `succeeded` kèm kết quả; `fail` ghi `failed` kèm lỗi; hàng đợi trống thì `claim` trả `None`

**Kiểm chứng:** `DC run --rm api pytest tests/test_job_queue.py`
**Phụ thuộc:** T2.2. **Cỡ:** M.
**File:** `backend/app/models.py`, `backend/migrations/versions/0003_*.py`, `backend/app/jobs/queue.py`, `backend/tests/test_job_queue.py`

### T4.2 `run_tool()`: gọi công cụ ngoài không qua shell
**Mô tả:** Một chỗ duy nhất được phép chạy tiến trình ngoài. Đây là câu trả lời cho việc Augur ghép lệnh thành chuỗi bash.

**Nghiệm thu:**
- [x] Lệnh là danh sách đối số: đối số `; touch x` hay `$(touch x)` được truyền nguyên văn, không file nào được tạo
- [x] Chỉ chạy công cụ trong danh sách cho phép; tên khác bị từ chối trước khi chạy
- [x] Quá thời gian thì tiến trình và tiến trình con bị dừng (`ToolTimeout`); mã thoát khác 0 thì `ToolFailed` kèm đuôi log
- [x] Trả về thời gian chạy, CPU time và đỉnh bộ nhớ; log ghi ra file; tiến trình con không thấy biến môi trường chứa URL database

**Kiểm chứng:** `DC run --rm api pytest tests/test_run_tool.py`
**Phụ thuộc:** không. **Cỡ:** M.
**File:** `backend/app/jobs/tools.py`, `backend/tests/test_run_tool.py`

### T4.3 Worker, bước của job, image worker
**Mô tả:** Tiến trình worker lấy job, chạy handler theo loại job, ghi từng bước vào DB để giao diện thấy tiến độ.

**Nghiệm thu:**
- [x] Mỗi bước có một dòng `job_step` (tên, trạng thái, bắt đầu, kết thúc, số đo, đuôi log), đọc được khi job còn đang chạy
- [x] Handler ném lỗi thì job thành `failed` và worker chạy tiếp; loại job lạ thì `failed`
- [x] Job `running` mà worker ngừng báo nhịp quá 90 giây được đánh dấu `failed`
- [x] Service `worker` trong Compose (image dẫn xuất từ `nextstrain/base`, chạy bằng user thường) xử lý job `tool_versions`, kết quả ghi phiên bản augur, nextclade, iqtree

**Kiểm chứng:** `DC run --rm api pytest tests/test_job_steps.py tests/test_worker.py`; `DC up -d --build` rồi `DC run --rm api python -m app.cli enqueue tool_versions` và xem dòng `job`
**Phụ thuộc:** T4.1, T4.2. **Cỡ:** M.
**File:** `backend/app/jobs/{steps,worker,handlers}.py` (worker chạy bằng `python -m app.jobs.worker`), `deploy/worker.Dockerfile`, `deploy/docker-compose.yml`, `backend/app/cli.py`, 2 file test

## Checkpoint (hết Phase 4)
- [x] ADR-003 (mã nội bộ, gọi công cụ bằng danh sách đối số) và ADR-004 (bước pipeline là hàm Python có trạng thái trong DB) được viết
- [x] Một job thật chạy trong container worker, từ lúc xếp hàng tới lúc có kết quả

---

## Phase 5: `build`

Test của phase này chạy công cụ thật (Nextclade, IQ-TREE, Augur) nên chạy trong image worker: `DC run --rm worker pytest -m tools`.

### T5.1 Cấu hình pathogen; gióng và QC một lô mẫu bằng Nextclade
**Mô tả:** Mỗi mẫu được gióng theo reference đúng một lần và kết quả được lưu lại; build về sau chỉ ghép các chuỗi đã gióng.

**Nghiệm thu:**
- [x] Cấu hình dengue có bốn lineage (`denv1` tới `denv4`), mỗi lineage có reference, annotation và định nghĩa clade; nguồn ghi trong `NGUON.md`
- [x] `align_batch` chạy Nextclade trên một lô mẫu; file FASTA đưa cho công cụ chỉ chứa mã nội bộ; chuỗi đã gióng dài đúng bằng reference và được lưu cùng số nucleotide hợp lệ
- [x] Mẫu không gióng được được ghi `failed` kèm lý do và không làm hỏng lô. Nextclade vẫn gióng được genome khác serotype (khoảng 31% vị trí khác reference), nên có thêm ngưỡng phân kỳ 15%; đoạn gene ngắn vẫn gióng được nhưng có ít nucleotide hợp lệ nên không vào build
- [x] Mẫu tên "Hà_Nội/01/2024" đi qua bước này

**Kiểm chứng:** `DC run --rm worker pytest -m tools tests/test_align.py`
**Phụ thuộc:** T4.3, T3.1. **Cỡ:** M.
**File:** `backend/app/pathogens/*`, `backend/app/build/align.py`, `backend/app/models.py`, migration, `backend/tests/test_align.py`

### T5.2 Gióng toàn bộ genome đã nhập
**Mô tả:** Job nền gióng mọi mẫu có serotype và đủ dài mà chưa có kết quả.

**Nghiệm thu:**
- [x] Job `align_pending` chia lô, mỗi lô là một bước; chạy lại thì chỉ làm phần còn thiếu
- [x] Số mẫu `aligned` và `failed` theo lineage cùng thời gian chạy được ghi vào `do-dac/results/` → 21.909 genome trong một job 34 giây (Nextclade chạy 17 giây); 21.892 gióng được, 17 không; DENV1 có 7.988 genome đủ điều kiện, 1.621 của Việt Nam (`do-dac/results/W3-giong-mau-webapp/`)

**Kiểm chứng:** `DC run --rm api python -m app.cli enqueue align_pending` rồi xem `job`, `job_step`
**Phụ thuộc:** T5.1. **Cỡ:** S.

### T5.3 `dataset_def`, `build`; chọn mẫu cho một dataset
**Mô tả:** Một dataset là một quy tắc chọn mẫu có trần; mỗi lần build ghi lại đúng những mẫu nó dùng.

**Nghiệm thu:**
- [x] Chọn mẫu Việt Nam đạt điều kiện của lineage trước (tối đa 75% trần, để luôn còn chỗ cho bối cảnh), rồi thêm mẫu bối cảnh thế giới chia đều theo (nước, năm) cho tới trần
- [x] Cùng dữ liệu cho cùng tập mẫu; thêm một mẫu mới thì các mẫu bối cảnh đã chọn gần như giữ nguyên
- [x] Chỉ nhận mẫu có ít nhất năm lấy mẫu và ít nhất 10.000 nucleotide hợp lệ
- [x] Mỗi dataset có nhiều nhất một build hiện hành (ràng buộc trong DB)

**Kiểm chứng:** `DC run --rm api pytest tests/test_build_selection.py`
**Phụ thuộc:** T5.1. **Cỡ:** M.
**File:** `backend/app/build/{selection,datasets}.py`, `backend/app/models.py`, `backend/migrations/versions/0005_*.py`, `backend/tests/test_build_selection.py`
**Trên dữ liệu thật:** `dengue-denv1` với trần 2.000 chọn 1.500 mẫu Việt Nam (trong 1.578 mẫu đủ điều kiện) và 500 mẫu bối cảnh từ 91 nước, mất 0,09 giây.

### T5.4 Các bước dựng cây, chạy trên bộ nhỏ
**Mô tả:** Job `build_dataset` chạy các bước `prepare`, `tree`, `refine`, `ancestral`, `translate`, `clades`, `export` bằng `run_tool`.

**Nghiệm thu:**
- [x] Build khoảng 30 mẫu chạy hết các bước; mỗi bước có dòng `job_step` kèm thời gian, CPU time, đỉnh bộ nhớ
- [x] Không có bước gióng hàng; alignment được ghép từ chuỗi đã lưu
- [x] File đưa cho công cụ chỉ có mã nội bộ và ngày lấy mẫu; không có tên hiển thị hay địa danh
- [x] Cây Auspice v2 xuất ra dùng được làm cây nền cho Nextclade: đặt thử một mẫu ngoài build thành công
- [x] Tiêu chí 5: mẫu tên "Hà_Nội/01/2024" có mặt trong cây. Tiêu chí 5b: tham số chứa `; touch <file>` không tạo file

**Kiểm chứng:** `DC run --rm worker pytest -m tools tests/test_build_pipeline.py`
**Phụ thuộc:** T5.3. **Cỡ:** L (chia nhỏ khi làm, mỗi phần một commit).
**File:** `backend/app/build/{inputs,pipeline}.py`, `backend/app/pathogens/__init__.py`, `backend/migrations/versions/0006_*.py`, `backend/tests/test_build_{inputs,pipeline}.py`

### T5.5 Định dạng cột, publish theo hash, `GET /api/datasets`
**Mô tả:** Kết quả build được xuất thành hai dạng: Auspice v2 JSON (tương thích) và dạng cột cho viewer; thuộc tính của tip lấy từ DB lúc publish.

**Nghiệm thu:**
- [x] `tree.json` là các mảng song song theo thứ tự duyệt trước (cha luôn đứng trước con); số node, quan hệ cha con, độ phân kỳ và ngày khớp với cây Auspice
- [x] Mỗi thuộc tính của tip là một file cột mã hoá từ điển, sinh từ DB; sửa địa danh rồi publish lại không cần dựng lại cây
- [x] Thư mục publish đặt tên theo hash nội dung; build mới thành hiện hành trong một transaction; build cũ còn nguyên
- [x] `GET /api/datasets` và `GET /api/datasets/{slug}` trả dataset cùng build hiện hành và đường dẫn manifest

**Kiểm chứng:** `DC run --rm api pytest tests/test_columnar.py tests/test_publish.py tests/test_datasets_api.py`; `curl` trên build thật (ở T5.6)
**Phụ thuộc:** T5.4. **Cỡ:** M.
**File:** `backend/app/build/{columnar,publish,api}.py`, `backend/app/build/pipeline.py` (bước `publish`, job `publish_build`), `backend/migrations/versions/0007_*.py`, 3 file test

### T5.6 Build thật cho DENV1; so thời gian với P1
**Nghiệm thu:**
- [x] Build 2.000 mẫu chạy xong, có dòng `build` hiện hành và bộ file publish → job 4, 682 s, 1.964 tip, publish ở `dengue-denv1/b000001/p-40c9b4f4f6f1`
- [x] Tiêu chí 2: bảng thời gian từng bước so với P1 (771 s, trong đó `align` 72 s), ghi vào `do-dac/results/` → trên đúng tập mẫu của P1: 755 s so với 771 s; bước gióng mất đi 77 s, nhưng `refine` chậm hơn 75 s trong lần chạy đó (`do-dac/results/W4-build-webapp/`, `TIEN-DO.md` mục 15)

**Kiểm chứng:** truy vấn `job_step`; `curl http://127.0.0.1:8000/api/datasets`
**Phụ thuộc:** T5.2, T5.5. **Cỡ:** S.

### T5.7 Sửa lỗi theo review độc lập (hàng đợi job, gọi công cụ, đầu vào build)
**Nghiệm thu:**
- [x] Worker không chết khi ghi kết quả lỗi hoặc gặp lỗi ngoài handler; job đã bị đánh dấu thất bại không bị ghi đè thành thành công
- [x] Byte NUL trong log và thông báo lỗi không làm hỏng việc ghi DB; job quá thời gian giữ được đuôi log
- [x] Job có tham số lạ bị từ chối; chuỗi có ký tự không phải nucleotide không tới công cụ; `/builds/` chỉ phát đúng dạng đường dẫn của bản publish

**Kiểm chứng:** 14 test mới thất bại trên mã cũ; `DC run --rm worker pytest` → 267 passed; `DC run --rm api pytest` → 255 passed, 12 skipped (commit `f94412d`)

## Checkpoint D (hết mốc M2): dừng lại để bạn xem
- [x] Tiêu chí 5 và 5b đạt
- [x] Tiêu chí 2 (build N = 2.000 không chậm hơn 771 s, không có bước gióng): đạt sát ngưỡng. Ba lần chạy trên đúng tập mẫu của P1: 755, 770, 770 s. Build không nhanh hơn P1: phần gióng tiết kiệm được (77 s) bị `refine` chậm hơn ăn hết (xem `TIEN-DO.md` mục 15, ADR-005)
- [x] ADR-005 (gióng từng mẫu một lần) được viết
- [x] Trình bày kết quả, đặc tả module `viewer`, `accounts`, `submission` và các câu hỏi mở (các câu hỏi mở đang dùng phương án đề xuất, ghi ở cuối file này)
- [x] Xin phép cài dependency cho frontend (đồng ý ngày 2026-10-12, Node 24 portable)

---

## Việc còn lại trước mốc M3

Mỗi mục một việc, một lệnh kiểm chứng, một commit. Làm xong một nhóm thì dừng chờ.

**Nhóm đóng Checkpoint D**
- [x] D1: chạy lại build 2 lần trên tập mẫu của P1, và chạy `refine` của webapp trên đầu vào của P1 (W4b). Kết quả: chênh lệch không phải nhiễu (649, 659, 660 s so với 570–584 s của P1); ít nhất 54 s đến từ đầu vào. Số liệu ở `do-dac/results/W4-build-webapp/`
- [x] D2: commit ba bản đặc tả nháp trong `specs/`; gộp `feature/build` vào `main` (`98efe17`)
- [ ] D3 (việc của bạn, không chặn việc đang làm): đọc `specs/SPEC-accounts.md`, `SPEC-submission.md` và mục "Quyết định cho các câu hỏi mở" ở cuối file; đổi chỗ nào thì báo. Dependency frontend đã được đồng ý

**Nhóm dọn nợ kỹ thuật backend** (từ review, chưa sửa; mỗi mục cỡ S)
- [x] N1: worker rảnh thì dọn thư mục làm việc của job đã kết thúc quá 7 ngày (`a613d1f`)
- [x] N2: publish xoá thư mục `.tmp-*` còn sót của lần chạy hỏng, trừ thư mục mới hơn một giờ (`81fd3ee`)
- [x] N3: IQ-TREE nhận seed cố định từ cấu hình lineage (`967fd3f`). Kiểm chứng: test đọc dòng `Seed:` trong log của IQ-TREE. Chưa kiểm chứng rằng hai lần build cho đúng cùng một cây: IQ-TREE chọn số luồng tự động (`-T AUTO`), và số luồng khác nhau có thể cho kết quả khác nhau dù cùng seed

---

## Phase 6: `viewer` (mốc M3)

Đặc tả: `specs/SPEC-viewer.md`. Dependency frontend đã được đồng ý ngày 2026-10-12 (Node 24 portable ở `do-dac/tools/node24`, không đụng Node của máy). Lệnh chạy trong `frontend/`: `npm run test` (vitest), `npm run lint`, `npm run build`, `npm run e2e` (Playwright).

- [x] T6.1 Khung Vite + React + TypeScript; lint, format, vitest chạy được; trang danh sách dataset đọc `GET /api/datasets`. Kiểm chứng: `npm run test`, `npm run lint`, `npm run build`
- [x] T6.2 Lõi dữ liệu cây ngoài React: đọc `tree.json` thành typed array, kiểm tra tính hợp lệ (cha đứng trước con, độ dài mảng khớp). Kiểm chứng: vitest trên một cây nhỏ viết tay và một cây ngẫu nhiên 5.000 tip; file thật của DENV1 được test đầu-cuối đọc
- [x] T6.3 Bố cục chữ nhật (trục thời gian và trục độ phân kỳ) trong hệ toạ độ [0, 1] × [0, 1]; phép biến đổi sang pixel (vừa khít, phóng quanh con trỏ, kéo, giới hạn). Kiểm chứng: vitest so với kết quả tính tay
- [x] T6.4 Web Worker tải manifest, cây, cột; trả typed array bằng transfer; cột tải lỗi thì báo và cho thử lại. Kiểm chứng: vitest cho phần thuần (tên file trong manifest, đối chiếu số node, cột); Playwright cho luồng thật và cho trường hợp một cột tải lỗi
- [x] T6.5 Vẽ Canvas: nhánh và tip, gộp tip trùng pixel; phóng to, thu nhỏ, kéo; trục vẽ trên canvas. Kiểm chứng: Playwright mở DENV1, có khung hình, số tip khớp manifest (tiêu chí V2)
- [x] T6.6 Tô màu theo cột (tối đa tám màu, phần còn lại gộp thành "giá trị khác") và chú giải. Kiểm chứng: vitest cho việc gán màu; bảng màu qua `validate_palette.js` của quy trình dataviz
- [x] T6.7 Lọc theo khoảng ngày và theo giá trị cột; tìm mẫu theo tên hoặc accession. Kiểm chứng: vitest cho mặt nạ lọc và hàm tìm; Playwright so số mẫu còn hiện với số tính từ file cột
- [x] T6.8 Lưới không gian tìm tip dưới con trỏ; tooltip; bấm mở bảng chi tiết mẫu. Kiểm chứng: Playwright rê chuột và bấm 100 tip ngẫu nhiên, ra đúng mẫu cả 100 lần (tiêu chí 3c)
- [x] T6.9 Bố cục toả tròn. Kiểm chứng: vitest; Playwright đổi bố cục và trục, không mất tip nào
- [x] T6.10 Song ngữ Việt, Anh; đổi ngôn ngữ không tải lại dữ liệu (tiêu chí V3). Kiểm chứng: Playwright đếm request sau khi đổi ngôn ngữ (0)
- [x] T6.11 Đo tiêu chí 3, 3b, V1 trên dataset 35 nghìn và 100 nghìn tip. Số liệu ở `do-dac/results/W5-viewer-webapp/`, diễn giải ở `do-dac/bao-cao/TIEN-DO.md` mục 16
- [x] T6.12 Service `web` (nginx 1.28) ở cổng 8080 phục vụ frontend đã build và thư mục publish, chuyển `/api` sang `api` (ADR-006). Kiểm chứng: `npm run e2e:web` → 14 passed (9 test của viewer chạy qua nginx với CSP bật, 5 test của cấu hình nginx); sửa thử 15 chỗ trong `nginx.conf`, cả 15 bị test bắt. Khác kế hoạch: nén gzip lúc phát thay vì nén sẵn brotli (image nginx chính thức không có brotli; với dataset có trần 2.000 mẫu, nén lúc phát tốn 10–30 ms cho lần tải đầu)

**Kết quả kiểm chứng của T6.1–T6.10 (2026-10-13):** `npm run test` → 97 passed; `npm run typecheck`, `npm run lint` sạch; `npm run e2e` → 9 passed trên bản build, với dataset DENV1 thật (1.964 tip).

**Kết quả của T6.11 (2026-10-13, commit `e9f6145`; Chromium headless, 5 lần mỗi dataset):**

| Tiêu chí | Ngưỡng | Đo được | Đạt |
|---|---|---|---|
| 3: khung hình đầu ở 35 nghìn tip | ≤ 1 s | 313 ms (trung vị; 463 / 313 / 306 / 327 / 312) | có |
| 3b: lọc theo ngày, đổi cột màu ở 35 nghìn tip | main thread bận ≤ 100 ms, không task trên 50 ms | bận nhiều nhất 67,7 ms; task dài nhất 44,1 ms | có |
| V1: dataset 100 nghìn tip mở được | có khung hình, không lỗi | khung hình đầu 464 ms; 0 lỗi; 14 thao tác chạy xong ở cả 5 lần | có |

- Các số trên đo bản build do `vite preview` phục vụ (không nén). Qua service `web` (nginx, nén gzip lúc phát), khung hình đầu là 418 ms ở 35 nghìn tip và 804 ms ở 100 nghìn tip; tiêu chí 3 và 3b vẫn đạt.
- Ngoài phạm vi tiêu chí 3b: lần đầu đổi sang bố cục toả tròn trong một phiên có một task 51–77 ms ở 35 nghìn tip.
- Bộ vẽ được tối ưu trong lúc đo (`1123011`, `b23cf3e`, `e9f6145`): chỉ vẽ nét thêm pixel mới, tip nhỏ vẽ thành ô 2 × 2 pixel, bố cục toả tròn bỏ nhánh ngoài khung nhìn, mỗi lượt màu chỉ duyệt node của màu đó. Khi kéo cây liên tục ở 35 nghìn tip, main thread cần 12–25 ms cho một khung hình (trước: 21–37 ms); ở 100 nghìn tip 22–38 ms (trước: 44–94 ms).
- Kiểm chứng sau các thay đổi này: `npm run test` → 142 passed; `npm run typecheck`, `npm run lint` sạch; `npm run e2e` → 9 passed. Mutation check trên `draw.ts`: 59 chỗ sửa, 57 bị test bắt; 2 chỗ còn lại không đổi hình vẽ.
- Chưa làm: bỏ qua cả cây con nằm ngoài khung nhìn (mỗi khung hình vẫn duyệt mọi node); phần raster nằm ngoài hàm vẽ (7–17 ms mỗi khung hình ở 35 nghìn tip); đo trên Chrome có GPU, mạng chậm, CPU chậm.

**Đã biết, chưa giải thích được:** một lần chạy `npm run e2e` (khi còn chạy trên dev server) có 1 test thất bại (lọc theo chú giải); chạy lại 112 lượt test liên tiếp không tái hiện, log của API không có request nào lỗi, và đầu ra của lần hỏng không được giữ lại. Từ nay đầu ra của test đầu-cuối luôn được ghi ra file.

## Checkpoint E (hết mốc M3)
- [x] Tiêu chí 3, 3b, 3c, V1, V2, V3 có số đo (bảng dưới)
- [x] Ảnh chụp màn hình viewer với dataset DENV1 thật: năm ảnh ở `do-dac/results/W5-viewer-webapp/anh/`, chụp qua service `web` bằng `do-dac/scripts/w5-viewer/chup_man_hinh.mjs`

| Tiêu chí | Ngưỡng | Kết quả | Nguồn |
|---|---|---|---|
| 3 | khung hình đầu ≤ 1 s ở 35 nghìn tip | 313 ms; 418 ms qua nginx | T6.11 |
| 3b | lọc theo ngày, đổi cột màu ở 35 nghìn tip: main thread bận ≤ 100 ms, không task trên 50 ms | bận nhiều nhất 67,7 ms; task dài nhất 44,1 ms | T6.11 |
| 3c | rê chuột và bấm 100 tip ngẫu nhiên, ra đúng mẫu | 100 / 100; ngày trên cây của cả 100 mẫu nằm trong ngày lấy mẫu đã khai | test `(criterion 3c)` |
| V1 | dataset 100 nghìn tip mở được, không lỗi | khung hình đầu 464 ms; 0 lỗi | T6.11 |
| V2 | số tip, khoảng ngày, màu theo cột khớp file publish | 1.964 tip; giới hạn của hai ô chọn ngày là ngày của tip sớm nhất và muộn nhất; danh sách cột và số đếm trong chú giải khớp manifest và file cột | ba test `(criterion V2)` |
| V3 | đổi ngôn ngữ không tải lại dữ liệu | 0 request | test `(criterion V3)` |

**Kiểm chứng lúc đóng checkpoint (2026-10-13, commit `f14b8e6`):** `npm run test` → 148 passed; `npm run typecheck`, `npm run lint` sạch; `npm run e2e` → 12 passed; `npm run e2e:web` → 17 passed (12 test của viewer qua nginx, 5 test của cấu hình nginx).

**Hai lỗi tìm ra khi đối chiếu tiêu chí V2 với file publish, đã sửa (`f14b8e6`):**
- **Ngày trên cây lệch một ngày.** Trong `tree.json`, tip nằm ở giữa ngày lấy mẫu (quy ước của TreeTime) và `augur export` làm tròn 3 chữ số thập phân; viewer lại làm tròn tới nửa đêm gần nhất. Trên build DENV1, 606 trong 1.964 tip hiện một ngày nằm ngoài ngày lấy mẫu đã khai (352 trong 773 mẫu có ngày đầy đủ bị muộn một ngày; mẫu chỉ khai năm 1971 hiện 1972-01-01). Sau khi sửa: 0.
- **Bộ lọc "Đến ngày" làm rơi tip ở cuối ngày.** Cận trên đặt ở 99% của ngày được chọn, nên tip có thời điểm rơi vào mấy phút cuối ngày bị loại (3 tip của build DENV1). Nay bộ lọc giữ hai ngày dạng chữ và đổi sang một khoảng thời điểm khớp với cách viewer gọi tên ngày.
- Test cũ của V2 chỉ so số tip, nên cả hai lỗi lọt qua. Test mới thất bại trên bản build cũ ở đúng hai chỗ này. Mutation check cho phần ngày: 28 chỗ sửa thử, cả 28 bị test bắt.

**Dọn dẹp:** hai dataset tổng hợp (`synth-35000`, `synth-100000`) đã xoá khỏi DB và thư mục publish, danh sách dataset chỉ còn dengue. File nguồn vẫn ở `data/tmp/synth/`; mốc M7 cần đo lại thì tạo lại bằng lệnh ghi ở đầu `do-dac/scripts/w5-viewer/xuat_dataset_tong_hop.py`.

---

## Phase 7: `map` (mốc M4)

Đặc tả: `specs/SPEC-map.md`; quyết định: ADR-007. Nguồn đường biên được đồng ý ngày 2026-10-13 (HDX cho bộ 34, geoBoundaries cho bộ 63); không cài thêm gói nào.

- [x] T7.1 Bộ dựng hình học (`npm run build:map`): khớp tên với mã của `admin_unit`, gộp 63 tỉnh thành 6 vùng và 3 miền, rút gọn lớp HDX, chiếu và ghi `src/map/vn-map.json` (138 KB, 25 KB khi nén). Kiểm chứng: 50 test đơn vị; mutation check trên `generate.ts`: 34 chỗ sửa, cả 34 bị bắt (`bf10c14`)
- [x] T7.2 Xếp mẫu vào địa bàn ở bốn lớp, đếm, độ phủ, cấp mở đầu, bộ lọc theo địa bàn (thuần logic). Kiểm chứng: vitest
- [x] T7.3 Bảng bản đồ SVG: thang màu năm lớp (qua `validate_palette.js --ordinal`), chú giải, dòng tóm tắt, danh sách địa bàn, tooltip, bàn phím; nối vào bộ lọc chung của cây. Kiểm chứng: Playwright
- [x] T7.4 Đo tiêu chí B7 và chụp ảnh. Số liệu ở `do-dac/results/W5-viewer-webapp/viewer_denv1_2000_qua_nginx_co_ban_do.json`, ảnh `06`–`08` trong `anh/`

## Checkpoint F (hết mốc M4)

| Tiêu chí | Ngưỡng | Kết quả | Nguồn |
|---|---|---|---|
| B1 | đủ địa bàn mỗi cấp, mã khớp `admin_unit` | 3 miền, 6 vùng, 63 tỉnh, 34 đơn vị; 106 mã và tên khớp bảng xuất từ DB | `vn-map.test.ts`; test `(criterion B1)` |
| B2 | số mẫu khớp file publish ở mọi cấp | khớp ở cả bốn lớp, từng địa bàn và số "chưa xếp được"; build DENV1: 925 trong 1.489 mẫu Việt Nam theo miền, 209 theo vùng và theo tỉnh | test `(criterion B2)` |
| B3 | bản đồ là bộ lọc dùng chung | bấm một miền: dòng đếm, số tip cây vẽ, chú giải và bản đồ cùng đổi và khớp; lọc theo genotype thì số trên bản đồ đổi theo | test `(criterion B3)` |
| B4 | bộ 34 cộng mẫu của các tỉnh gộp vào | đúng với cả 34 đơn vị | `placement.test.ts`; test `(criterion B4)` |
| B5 | hình học đúng | hình gộp có đúng diện tích các tỉnh thành phần; hình trên lưới lệch nhiều nhất 1,05%; bộ 34 (HDX) so với 63 tỉnh gộp lại (geoBoundaries) lệch dưới 10% ở 33 đơn vị, nhiều nhất 15% | `vn-map.test.ts` |
| B6 | Hoàng Sa, Trường Sa có mặt | thuộc Đà Nẵng và Khánh Hòa ở cả bốn lớp, có nhãn | `vn-map.test.ts`; test `(criterion B6)` |
| B7 | không làm chậm cây | hình học là file riêng, không nằm trong bundle chính (bundle chính tăng 14 KB); khung hình đầu của DENV1 qua nginx 184 ms khi có bản đồ, 179 ms trước đó (các lần chạy lẻ dao động 172–189 ms) | kích thước build; `do_viewer.mjs` |
| B8 | dùng được bằng bàn phím | địa bàn có mẫu focus được, đọc tên và số mẫu, Enter và phím cách bật tắt bộ lọc; địa bàn trống không nằm trong thứ tự Tab | test `(criterion B8)` |

**Kiểm chứng lúc đóng checkpoint (2026-10-13):** `npm run test` → 226 passed; `npm run typecheck`, `npm run lint` sạch; `npm run e2e` → 27 passed; `npm run e2e:web` → 32 passed (27 test của viewer và bản đồ qua nginx, 5 test của cấu hình nginx). Mutation check cho phần bản đồ chạy trong trình duyệt: 43 chỗ sửa thử, cả 43 bị bắt (22 bởi test đơn vị, 21 qua nginx).

**Lỗi tìm ra trong lúc làm, đã sửa:**
- **Bản đồ chọn cấp mở đầu trước khi các cột địa bàn về.** Khi máy bận, nó mở ở cấp tỉnh rồi tự nhảy sang cấp miền, làm mất lựa chọn người xem vừa bấm. Lỗi chỉ lộ ra khi chạy cả bộ test song song. Nay bản đồ chờ đủ cột rồi mới vẽ; chạy cả bộ đầu-cuối 4 lần song song, 104 lượt đều qua.
- **Cột địa bàn tải lỗi thì bản đồ lặng lẽ hiện số 0.** Nay nó báo lỗi và cho thử lại.

**Điều cần biết:**
- Dữ liệu công khai mỏng ở cấp tỉnh: build DENV1 chỉ có 2 tỉnh có mẫu (Khánh Hòa 205, Hà Nội 4). Bản đồ vì thế mở ở cấp miền. Mẫu nộp qua mốc M5 sẽ mang mã tỉnh.
- Hai lớp tỉnh đến từ hai nguồn, nên đường bờ biển lệch nhau chút ít khi đổi giữa bộ 63 và bộ 34.
- Mã tỉnh của Tổng cục Thống kê cho 34 đơn vị đã có trong file hình học, chưa đưa vào bảng `admin_unit`.
- Chưa làm: phóng to và kéo bản đồ; nhớ việc ẩn bản đồ giữa các lần mở trang; vùng của 34 đơn vị mới theo cách chia sau sáp nhập.

---

## Phase 8: `accounts` (mốc M5, phần đăng nhập)

Đặc tả: `specs/SPEC-accounts.md`; quyết định: ADR-008. Không thêm dependency nào.

- [x] T8.1 Băm mật khẩu bằng scrypt của thư viện chuẩn, chuỗi băm tự mô tả, chuẩn hoá NFKC, trần số lần băm cùng lúc. Kiểm chứng: `tests/test_passwords.py`
- [x] T8.2 Bảng `app_user`, `user_session`, `audit_log` (migration 0008); đăng nhập, đăng xuất, `GET /api/auth/me`, khoá sau 5 lần sai, header chống CSRF cho mọi request ghi, `CurrentUser` và `AdminUser`. Kiểm chứng: `tests/test_auth_api.py`
- [x] T8.3 Lệnh `python -m app.cli create-user`. Kiểm chứng: test trong `tests/test_auth_api.py` và script bằng chứng trên stack thật
- [x] T8.4 Trang `#/login` và khối tài khoản ở thanh đầu trang. Kiểm chứng: `frontend/e2e/auth.spec.ts` trên stack thật, tài khoản tạm tạo bằng lệnh quản trị và xoá sau khi chạy
- [x] T8.5 Review độc lập hai bước, sửa theo review, reviewer đọc lại bản sửa (chấp nhận). Chi tiết ở mục "Review độc lập" của đặc tả

| Tiêu chí | Kết quả | Nguồn |
|---|---|---|
| A1 đăng nhập, `me`, đăng xuất có hiệu lực ngay ở server | đạt | `test_auth_api.py`; cookie cũ gửi lại sau khi đăng xuất nhận 401 qua nginx |
| A2 endpoint admin: 401 khi chưa đăng nhập, 403 với người nộp | đạt | `test_auth_api.py` |
| A3 chuỗi băm và token không rời server, không vào nhật ký | đạt | `test_auth_api.py`; quét hai bảng trên stack thật: 0 bí mật |
| A4 khoá sau 5 lần sai, giữ qua các request | đạt, kể cả khi các lần sai được gửi cùng lúc | test dùng session thật của ứng dụng; test 8 lần sai song song |
| A5 request ghi thiếu header bị từ chối | đạt | 4 phương thức x 5 đường dẫn |
| A6 review độc lập trước khi gộp | đạt | 18 điều kiểm: 16 đạt, 2 không đạt và đã sửa; bản sửa được chấp nhận |
| A7 trang đăng nhập | đạt | 8 test đầu-cuối |

**Kiểm chứng lúc đóng (2026-10-13):** backend `pytest` trong image api → 372 passed, 13 skipped; trong image worker → 385 passed. Mutation check của module: 81 chỗ sửa thử, cả 81 bị test bắt. Frontend: `npm run test` → 235 passed; `npm run e2e` → 35 passed; `npm run e2e:web` → 40 passed.

**Số đo qua nginx, tham số băm thật:** bốn kiểu đăng nhập thất bại trả lời giống nhau từng byte, trung vị 285 đến 292 ms; 30 lần đăng nhập sai gửi cùng lúc vào một tài khoản thì 12 lần được kiểm tra, 18 lần nhận 503, `/api/health` trong lúc đó chậm nhất 61 ms và database thấy nhiều nhất 4 kết nối bận.

**Lỗi do review tìm ra, đã sửa:** các lần đăng nhập vào cùng một email xếp hàng sau khoá của dòng tài khoản trước khi trần số lần băm được xét, nên một loạt 20 request làm cả API treo. Test của tôi trước đó chỉ thử trần ở tầng hàm băm, không thử qua endpoint với cùng một tài khoản.

**Chưa làm (đã ghi trong ADR-008):** giới hạn tần suất theo IP ở nginx, HTTPS, đổi và đặt lại mật khẩu, giao diện admin để khoá tài khoản, dọn định kỳ phiên hết hạn và nhật ký.

## Phase 9: `submission` (mốc M5, phần nộp mẫu)

Đặc tả: `specs/SPEC-submission.md`; quyết định: ADR-009. Không thêm dependency nào.

- [x] T9.1 Kiểm tra một lần nộp: FASTA, tên, ngày, vật chủ; mọi lỗi báo trong một lượt. Kiểm chứng: `tests/test_submission_validate.py`
- [x] T9.2 `sample.status`, bảng `submission` và `sample_placement` (migration 0009); API nộp, xem mẫu của mình, tip tạm của dataset, admin ẩn và hiện; trần số mẫu đang chờ. Kiểm chứng: `tests/test_submissions_api.py`, `tests/test_submissions_commit.py`
- [x] T9.3 Job `ingest_sample` (tự tìm serotype, nhận hoặc từ chối, gắn tạm bằng Nextclade) và `place_pending` sau mỗi build; worker riêng cho mẫu nộp. Kiểm chứng: `tests/test_ingest.py` với công cụ thật, `tests/test_placement_read.py`
- [x] T9.4 Trang nộp mẫu, trang "Mẫu của tôi", tip tạm trên cây (hình thoi rỗng, tooltip, bảng chi tiết, công tắc). Kiểm chứng: `frontend/e2e/submission.spec.ts` trên stack thật
- [x] T9.5 Đo tiêu chí 1 và thử việc tự tìm serotype trên stack thật. Số liệu ở `do-dac/results/W7-nop-mau/`
- [x] T9.6 Review độc lập hai bước (23 điều kiểm: 18 đạt, 2 không đạt, 3 không xác định được), sửa theo review, reviewer đọc lại bản sửa (chấp nhận). Chi tiết ở mục "Review độc lập" của đặc tả

## Checkpoint G (hết mốc M5)

| Tiêu chí | Ngưỡng | Kết quả | Nguồn |
|---|---|---|---|
| 1 | nộp tới tip tạm công khai ≤ 30 giây, dataset ≤ 5.000 tip | đạt ở cây 1.964 tip: trung vị 1,07 giây, chậm nhất 1,18 (20 lần, qua nginx); khi worker chung bị dừng, trung vị 1,13 giây (5 lần). **Chưa đo ở 5.000 tip** | `do-dac/results/W7-nop-mau/` |
| 1b | hàng xóm gần nhất trùng cây dựng lại ≥ 85% | **chưa đo trên ứng dụng**, để mốc M7 | |
| 5 | tên "Hà_Nội/01/2024" đi trọn luồng | đạt, cả với tên có `; touch pwned`: không file nào của job chứa tên, tên có trong bản publish của build kế tiếp | `test_ingest.py`; `submission.spec.ts` |
| S1 | file sai bị từ chối 422, không tạo job | đạt; request trên 4 MB nhận 413 thay vì 422 (có chủ ý) | `test_submissions_api.py` |
| S2 | genome khác serotype được gán đúng hoặc bị từ chối | đạt: 20 trong 20 genome GenBank gán đúng, 3 trong 3 chuỗi ngẫu nhiên bị từ chối | `test_ingest.py`; `serotype.json` |
| S3 | người nộp chỉ thấy và sửa được mẫu của mình | **đạt phần "thấy"; phần "sửa" chưa làm** | `test_submissions_api.py` |

**Kiểm chứng lúc đóng checkpoint (2026-10-13):** backend `pytest` trong image api → 525 passed, 17 skipped; trong image worker (công cụ thật) → 542 passed. Frontend: `npm run test` → 268 passed; `npm run typecheck`, `npm run lint` sạch; `npm run e2e` → 42 passed; `npm run e2e:web` → 48 passed. Mutation check: kiểm tra lúc nộp 47 chỗ sửa thử, luồng nộp và gắn 103, các chỗ sửa sau review 25; tất cả bị test bắt (4 chỗ ở lượt đầu sống sót, đã bổ sung test).

**Lỗi tìm ra trong lúc làm, đã sửa:**
- **Mẫu đạt kiểm tra nhưng chưa gắn xong bị báo là "chưa có cây"**, làm trang "Mẫu của tôi" ngừng tự tải lại. Test đầu-cuối tìm ra.
- **Tám lần nộp gửi cùng lúc đều lọt qua trần số mẫu đang chờ.** Nay dòng tài khoản được khoá trong lúc đếm và ghi.
- **nginx trả 502 cho mọi request API sau khi container `api` khởi động lại** (nó giữ địa chỉ cũ). Nay tên `api` được phân giải lúc chạy.
- **nginx từ chối file FASTA trên 1 MB bằng một trang HTML**, trong khi API nhận tới 2 MB. Nay giới hạn của nginx rộng hơn của API.
- **Bảng bên cuộn cả trang** (có từ mốc M3, lộ ra trên ảnh chụp màn hình thấp).
- **Do review tìm ra:** mẫu có job hỏng chiếm chỗ trong trần mãi mãi; một mẫu không gắn được chặn mọi mẫu đứng sau nó; lùi migration làm lộ mẫu chưa công khai.

**Điều cần biết:**
- Sửa mẫu đã nộp chưa có. Muốn sửa thì admin ẩn mẫu và người nộp nộp lại.
- Job kiểm tra đã hỏng không tự chạy lại; từ mốc M6 admin chạy lại bằng nút bấm ở trang job.
- Mẫu bị ẩn sau khi đã vào một build vẫn nằm trong file của build đó cho tới lần build kế tiếp.
- Dữ liệu công khai không có genome Việt Nam nào đứng ngoài build, nên phép đo dùng genome GenBank của nước khác.
- 261 trong 2.633 genome Việt Nam đã gióng dài hơn 10.000 nucleotide nhưng có dưới 10.000 vị trí đọc được: chúng qua kiểm tra lúc nộp rồi bị từ chối ở bước gióng, với lý do nói rõ.

## Phase 10: `operations` (mốc M6)

Đặc tả: `specs/SPEC-operations.md`; quyết định: ADR-010. Không thêm dependency nào.

- [x] T10.1 Lịch dựng cây: `build_interval_hours`, `inputs_hash`, `retry_of` (migration 0010); worker chung xét lịch mỗi phút và dọn phiên, nhật ký mỗi giờ. Kiểm chứng: `tests/test_schedule.py`, `tests/test_worker.py`, `tests/test_housekeeping.py`
- [x] T10.2 Mẫu nộp thành tip chính thức qua build do lịch xếp, với công cụ thật. Kiểm chứng: `tests/test_ingest.py` trong image worker
- [x] T10.3 API quản trị: danh sách và chi tiết job, chạy lại job hỏng, đặt lịch, dựng ngay, địa danh chưa khớp, thêm và bỏ tên thay thế (phân giải lại, publish lại không dựng cây). Kiểm chứng: `tests/test_operations_api.py`
- [x] T10.4 Ba trang `#/admin/jobs`, `#/admin/datasets`, `#/admin/places`, tải riêng (15 KB). Kiểm chứng: `frontend/e2e/admin.spec.ts` trên stack thật
- [x] T10.5 Đo O6 và chi phí xét lịch trên database thật. Số liệu ở `do-dac/results/W8-van-hanh/`
- [x] T10.6 Mutation check (123 chỗ sửa thử) và review độc lập ba bước (30 điều kiểm: 25 đạt, 3 không đạt, 2 không xác định được); sửa theo review, reviewer chấp nhận bản sửa. Chi tiết ở mục "Review độc lập" của đặc tả

## Checkpoint H (hết mốc M6)

| Tiêu chí | Ngưỡng | Kết quả | Nguồn |
|---|---|---|---|
| O1 | build được xếp khi tới hạn và có mẫu mới; không xếp khi tập mẫu không đổi hoặc chưa tới hạn | đạt, mỗi nhánh một test | `test_schedule.py` |
| O2 | hai worker xét lịch cùng lúc xếp đúng một job | đạt (bốn luồng bị giữ chồng lên nhau) | `test_schedule.py` |
| O3 | mẫu nộp thành tip chính thức qua build theo lịch, không lệnh tay | đạt với công cụ thật; lần xét kế tiếp không xếp thêm | `test_ingest.py` |
| O4 | chỉ admin xem được job | đạt: 401 và 403 cho cả 10 đường | `test_operations_api.py` |
| O5 | chạy lại job kiểm tra đã hỏng đưa mẫu tới kết luận | đạt | `test_operations_api.py` |
| O6 | thêm alias: mẫu được gán đơn vị, cột tỉnh của bản publish đổi, `tree.json` giữ nguyên | đạt; trên cây DENV1 thật: 0,64 giây từ lời gọi API tới bản publish mới, so với 682 giây của một lần dựng cây | `sua_dia_danh_tron_luong.json` |
| O7 | mẫu do phòng xét nghiệm nộp không bị đổi tỉnh | đạt | `test_operations_api.py` |
| O8 | phiên hết hạn và nhật ký quá hạn bị xoá định kỳ | đạt | `test_housekeeping.py` |
| O9 | ba trang admin dùng được trên stack thật | đạt: bốn test đầu-cuối | `admin.spec.ts` |

**Kiểm chứng lúc đóng checkpoint (2026-10-13):** backend `pytest` trong image api → 599 passed, 17 skipped; trong image worker (công cụ thật) → 616 passed. Frontend: `npm run test` → 277 passed; `npm run typecheck`, `npm run lint` sạch; `npm run e2e` → 46 passed; `npm run e2e:web` → 52 passed. Mutation check: 123 chỗ sửa thử, tất cả bị test bắt sau khi bổ sung test (lượt đầu sáu chỗ sống sót và một test treo, lượt hai còn hai chỗ).

**Lỗi tìm ra trong lúc làm, đã sửa:**
- **Thanh đầu trang của người đã đăng nhập làm trang rộng thêm 152 px ở màn hình 390 px** (có từ mốc M5, lộ ra khi admin có thêm một liên kết).
- **Test "hai worker cùng xét lịch" vẫn xanh khi bỏ khoá dòng của dataset**: bốn luồng chạy đủ nhanh để không bao giờ chồng lên nhau. Mutation check tìm ra.
- **Một test của vòng lặp worker lặp vô hạn thay vì hỏng.** Các test đó nay có giới hạn thời gian.
- **Do review tìm ra:** cách viết không phải chữ Latinh gán được nhưng không bỏ được; cách viết rất dài làm API trả 500; lệnh quản trị `enqueue build_dataset` đi vòng qua quy tắc "mỗi dataset một job dựng cây chưa xong".

**Điều cần biết:**
- Dữ liệu thật hiện không có địa danh Việt Nam nào chưa khớp; trang sửa địa danh dành cho lần nhập kế tiếp.
- Hash đầu vào không thấy thay đổi của công cụ, tham số pipeline hay định nghĩa clade; sau đó phải bấm "Dựng ngay".
- Lịch chưa được để chạy qua nhiều ngày trên dữ liệu thật.
- Bản publish cũ không bị xoá; job hỏng không tự chạy lại; chưa huỷ được job đang chạy. *(Sau mốc M7: đã có huỷ và dọn, Phase 15.)*
- Còn mở từ mốc M5: sửa mẫu đã nộp (S3), tiêu chí 1 ở 5.000 tip, tiêu chí 1b. Hai tiêu chí sau thuộc mốc M7.

## Phase 11: `evaluation` (mốc M7)

Đặc tả: `specs/SPEC-evaluation.md`. Không thêm tính năng, không thêm dependency.

- [x] T11.1 Tiêu chí 1 trên cây 4.949 tip và thời gian build ở 5.000 mẫu (dataset tạm, dựng bằng worker của ứng dụng, đã xoá sau khi đo)
- [x] T11.2 Tiêu chí 1b trên ứng dụng: giấu 100 mẫu, dựng lại, gắn tạm từng mẫu bằng hàm của job nộp mẫu; kèm trần của chỉ số
- [x] T11.3 Chạy lại harness viewer ở 35 nghìn tip, báo cáo địa danh và các test an toàn trên bản cuối
- [x] T11.4 `docs/KET-QUA.md` (bảng trước và sau, cách đo, giới hạn) và file số liệu ở `docs/so-lieu/`
- [x] T11.5 `README.md`

## Checkpoint I (hết mốc M7)

| Tiêu chí | Ngưỡng | Kết quả | Nguồn (`docs/so-lieu/`) |
|---|---|---|---|
| 1 | nộp tới tip tạm công khai ≤ 30 giây, cây ≤ 5.000 tip | đạt: trung vị 2,40 giây ở cây 4.949 tip (20 lần, 1,85–2,78); 1,07 giây ở cây 1.964 tip | `thoi_gian_nop_5000.json`, `thoi_gian_nop_2000.json` |
| 1b | hàng xóm gần nhất trùng cây dựng lại ≥ 85% | đạt: 95 trong 100 (mẫu Việt Nam 69 trong 74); trần đo được 100 trong 100 | `gan_tam.json` |
| 2 | build N = 2.000 không chậm hơn 771 giây; không có bước gióng; thời gian từng bước được ghi | đạt sát ngưỡng: 755, 770, 770 giây trên cùng tập mẫu. **Không nhanh hơn**: ở 5.000 mẫu 2.026 giây so với 2.020 giây | `build_tap_p1_lan*.json`, `job_build_denv1_5000.json` |
| 3 | 35 nghìn tip: khung hình đầu ≤ 1 giây | đạt: 0,47 giây qua nginx trên bản cuối | `viewer_35000_tip.json` |
| 3b | 35 nghìn tip: lọc hoặc đổi màu, main thread bận ≤ 100 ms | đạt: nhiều nhất 40 ms, task dài nhất 26 ms | `viewer_35000_tip.json` |
| 3c | rê chuột và bấm cho đúng mẫu | đạt: 100 tip ngẫu nhiên | `frontend/e2e/viewer.spec.ts` |
| 4, 4b | gán được tỉnh ≥ 781; tỉnh hoặc vùng 2.306 | đạt: 782 và 2.306 trên 4.305 | `dia_danh.json` |
| 4c | 331 cách viết ra đúng tỉnh ≥ 95% | đạt: 96,7% chỉ nhờ chuẩn hoá | `dia_danh_331_cach_viet.json` |
| 5, 5b | tên có dấu đi trọn luồng; chuỗi tấn công không được thực thi | đạt: 61 test của năm file liên quan qua với công cụ thật | `test_an_toan.txt` |

**Kiểm chứng lúc đóng checkpoint (2026-10-13):** backend `pytest` trong image api → 603 passed, 17 skipped; trong image worker (công cụ thật) → 620 passed; `ruff` sạch. Frontend không đổi từ Checkpoint H (277 passed); `npm run e2e` → 46 passed; `npm run e2e:web` → 52 passed, hai lần liền. Thay đổi mã duy nhất của mốc này là bản sửa lỗi 502 ở dưới (4 test mới, 4 chỗ sửa thử đều bị bắt).

**Lỗi tìm ra lúc đóng mốc, đã sửa:**
- **Request ghi bị API từ chối trước khi đọc thân có lúc thành 502 của nginx.** API trả lời rồi đóng kết nối trong lúc nginx còn đang gửi thân; với thân 4,5 MB, 2 trong 160 request nhận trang 502 thay cho lời từ chối 413 mà giao diện đọc được (102 lần nginx ghi nhận kết nối phía sau bị đứt). Test đầu-cuối của nginx hỏng một lần vì thế. Nay API đọc bỏ thân (tới 8 MB) rồi mới trả lời: 640 request liền đều nhận 413, không lần đứt kết nối nào. Thân khai dài hơn 8 MB thì không đọc.

**Điều tìm ra trong lúc đo:**
- **Dựng cây không nhanh hơn Nextstrain ở cả hai cỡ.** Bỏ bước gióng tiết kiệm 77 và 322 giây, nhưng `refine` chậm hơn 85 và 282 giây trên đầu vào của ứng dụng. Chưa tìm hiểu vì sao.
- **Ở lần build 5.000 mẫu, cộng thời gian các bước thiếu 37 giây so với tổng**, gần hết ở bước `refine`. Có thể hai đồng hồ của máy ảo lệch nhau trong lần chạy dài; chưa kiểm chứng. Ở 2.000 mẫu hai cách tính khớp nhau.
- **Trần của tiêu chí 1b ra 100 trong 100**, cao hơn prototype (94–97%). Chưa tìm hiểu vì sao.
- **Console của trình duyệt ghi một dòng 401 mỗi lần khách mở trang** (câu trả lời của `GET /api/auth/me`). Không phải lỗi JavaScript, nhưng harness đếm nó là một lỗi.

**Điều cần biết:**
- Mọi phép đo dùng DENV1, một máy, một người dùng tại một thời điểm.
- Cây 100 nghìn tip không được đo lại trên bản cuối; số của nó là số ở mốc M3.
- Các lệnh trong README đã được chạy trên stack này, ở mốc này hoặc các mốc trước; chưa thử làm theo README trên một máy khác từ một bản clone mới.
- Mấy file cấu hình dengue chép từ `nextstrain/dengue`, repo không có file giấy phép (`backend/app/pathogens/dengue/NGUON.md`).
- Còn mở: sửa mẫu đã nộp (S3 của mốc M5).

## Phase 12: sửa mẫu đã nộp (sau mốc M7)

Đặc tả: mục "Sửa mẫu đã nộp" của `specs/SPEC-submission.md`. Đóng tiêu chí S3 còn mở từ mốc M5. Không thêm dependency, không đổi schema.

- [x] T12.1 `PATCH /api/submissions/{id}`: người nộp sửa tên, ngày, tỉnh, vật chủ của mẫu đã được nhận; cùng phép kiểm tra và mã lỗi với lúc nộp; nhật ký `sample_edited`. Kiểm chứng: `tests/test_submissions_api.py`
- [x] T12.2 Mẫu đang là tip chính thức thì cây được publish lại, không dựng lại (dùng chung hàm với việc sửa địa danh, nay ở `app/jobs/schedule.py`); sửa ngày làm hash đầu vào đổi. Kiểm chứng: cùng file test
- [x] T12.3 Trang `#/mine/<mã>/edit` và liên kết "Sửa" ở trang "Mẫu của tôi"; bốn trường dùng chung một component với form nộp. Kiểm chứng: `frontend/e2e/submission.spec.ts` trên stack thật

**Kiểm chứng (2026-10-13):** backend `pytest` trong image api → 631 passed, 17 skipped; trong image worker → 648 passed; `ruff` sạch. Frontend: `npm run test` → 282 passed; `typecheck`, `lint` sạch; `npm run e2e` → 48 passed; `npm run e2e:web` → 54 passed. Mutation check: 19 chỗ sửa thử, cả 19 bị bắt.

**Điều cần biết:** chuỗi không sửa được; admin không sửa hộ; hai lần sửa cùng lúc thì lần ghi sau thắng; sửa ngày của một tip chính thức chỉ đổi vị trí trên trục thời gian ở lần dựng cây kế tiếp.

## Phase 13: khách mở trang không còn dòng lỗi 401 (sau mốc M7)

- [x] T13.1 `GET /api/auth/session` trả 200 với `user: null` cho khách; giao diện hỏi endpoint này thay cho `/me`. `/me` không đổi. Kiểm chứng: `tests/test_auth_api.py` (2 test mới), `frontend/src/api.test.ts`
- [x] T13.2 Test đầu-cuối: khách mở một cây không có request nào trả mã từ 400 trở lên, không dòng lỗi nào trong console. Test này hỏng trên bản cũ (`401 /api/auth/me` và một dòng console) và qua trên bản mới. Kiểm chứng: `frontend/e2e/auth.spec.ts`

**Kiểm chứng (2026-10-13):** backend `pytest` trong image api → 633 passed, 17 skipped; trong image worker → 650 passed; `ruff` sạch. Frontend: `npm run test` → 282 passed; `typecheck`, `lint` sạch; `npm run e2e` → 49 passed; `npm run e2e:web` → 55 passed.

## Phase 14: đổi mật khẩu và quản lý tài khoản (sau mốc M7)

Đặc tả: mục "Đổi mật khẩu và quản lý tài khoản" của `specs/SPEC-accounts.md`. Không thêm dependency, không đổi schema.

- [x] T14.1 `POST /api/auth/password`: đổi mật khẩu của chính mình, cần mật khẩu hiện tại; lần sai được đếm chung với đăng nhập sai; đổi xong các phiên khác kết thúc. Kiểm chứng: `tests/test_account_management.py`
- [x] T14.2 `/api/admin/users`: admin xem danh sách, tạo tài khoản, khoá, mở khoá, đặt lại mật khẩu của người khác; không tự khoá mình, không đặt lại mật khẩu của mình qua đường này. Kiểm chứng: cùng file test
- [x] T14.3 Trang `#/account` (tên ở thanh đầu trang dẫn tới) và tab `#/admin/users`. Kiểm chứng: `frontend/e2e/accounts.spec.ts` trên stack thật; ảnh chụp ở 1280 px và 390 px
- [x] T14.4 Reviewer độc lập đọc lại (phần này đụng xác thực); sửa bốn phát hiện, mỗi cái có test. Kiểm chứng: mục "Review độc lập (2026-10-14)" của đặc tả

**Kiểm chứng (2026-10-14):** backend `pytest` trong image api → 697 passed, 17 skipped; trong image worker → 714 passed; `ruff` sạch. Frontend: `npm run test` → 290 passed; `typecheck`, `lint` sạch; `npm run e2e` → 53 passed; `npm run e2e:web` → 59 passed. Mutation check: 36 chỗ sửa thử, cả 36 bị bắt.

**Điều cần biết:** không có "quên mật khẩu" qua email; mật khẩu admin đặt không bị ép đổi; hệ thống không giữ lại admin cuối cùng. Lỗi reviewer tìm ra (gửi nhiều lần đoán cùng lúc thì chỉ bị đếm một) không lộ ra trong 32 mutant ban đầu, vì mutant chỉ sửa mã đang có chứ không nghĩ ra trường hợp còn thiếu.

## Phase 15: huỷ job và dọn bản dựng cũ (sau mốc M7)

Đặc tả: mục "Huỷ job và dọn bản dựng cũ" của `specs/SPEC-operations.md`. Không thêm dependency; migration 0011 nới ràng buộc tình trạng của job.

- [x] T15.1 Trạng thái `cancelled`, `POST /api/admin/jobs/{id}/cancel`; worker dừng công cụ đang chạy (cả nhóm tiến trình) ở lần báo nhịp kế tiếp và không bắt đầu bước mới. Kiểm chứng: `tests/test_run_tool.py`, `test_job_steps.py`, `test_worker.py`, `test_operations_api.py`
- [x] T15.2 Nút huỷ (hỏi lại một lần) ở chi tiết công việc; tình trạng, bộ lọc và dòng đếm "đã huỷ"; job đã huỷ chạy lại được. Kiểm chứng: `frontend/e2e/admin.spec.ts` huỷ một lần dựng cây thật khi IQ-TREE đang chạy
- [x] T15.3 Worker chung dọn bản publish đã bị thay thế và build cũ (`VS_PUBLICATION_RETENTION_DAYS`, `VS_KEEP_BUILDS`). Kiểm chứng: `tests/test_prune.py`; chạy thật trên dữ liệu DENV1
- [x] T15.4 Reviewer độc lập đọc lại; sửa bốn phát hiện về việc dọn, mỗi cái có test. Kiểm chứng: mục review của đặc tả

**Kiểm chứng (2026-10-14):** backend `pytest` trong image api → 752 passed, 17 skipped; trong image worker → 769 passed; `ruff` sạch. Frontend: `npm run test` → 292 passed; `typecheck`, `lint` sạch; `npm run e2e` → 54 passed; `npm run e2e:web` → 60 passed.

**Điều cần biết:** công cụ dừng ở lần báo nhịp kế tiếp (đo được 13,6–15,7 giây sau khi bấm); bước chạy bằng Python chạy hết rồi mới dừng; chỉ chạy một worker chung.

## Phase 16: giới hạn đăng nhập theo địa chỉ IP (sau mốc M7)

Đặc tả: mục "Thiết kế" của `specs/SPEC-accounts.md`. Chỉ đổi cấu hình nginx và một lời báo ở trang đăng nhập.

- [x] T16.1 nginx: 30 lần đăng nhập liền nhau từ một địa chỉ, sau đó một lần mỗi 2 giây; vượt thì 429 `TOO_MANY_LOGINS` cùng dạng lỗi với API. Trang đăng nhập có lời báo riêng. Kiểm chứng: `frontend/e2e/limits.spec.ts` (hỏng trước khi đổi cấu hình: 40 trên 40 request tới API)
- [x] T16.2 Sửa lỗi tìm ra khi chạy bộ test: trang công việc ngừng tự tải lại khi một job kết thúc đúng giữa câu truy vấn danh sách và câu truy vấn phần đếm, nên dòng của nó đứng yên ở "Đang chạy". Nay trang còn hỏi lại khi một dòng đang hiện chưa kết thúc. Kiểm chứng: `src/admin/format.test.ts` (hỏng trước khi sửa)

**Kiểm chứng (2026-10-15):** frontend `npm run test` → 293 passed; `typecheck`, `lint` sạch; `npm run e2e` → 54 passed; `npm run e2e:web` → 61 passed, nginx từ chối đúng 20 request (của test giới hạn), không request nào của các test khác.

## Phase 17: HTTPS tuỳ chọn (sau mốc M7)

Không thêm dependency hay image: chứng chỉ tự ký tạo bằng `openssl` của Git Bash; nginx dùng module SSL và HTTP/2 có sẵn trong image.

- [x] T17.1 Tách phần dùng chung của nginx ra `deploy/nginx/` (cấp `http` và thân `server`); bản HTTP không đổi hành vi. Kiểm chứng: `e2e/deploy.spec.ts` và cả `npm run e2e:web` trước và sau khi tách
- [x] T17.2 `deploy/docker-compose.https.yml`, `deploy/nginx-https.conf.template`, `deploy/make-dev-cert.sh`: cổng 8443 với TLS 1.2 và 1.3, HTTP/2; cổng 8080 chuyển hướng mọi đường dẫn; cookie phiên `Secure`; HSTS `max-age=0` ở máy phát triển. Kiểm chứng: `npm run e2e:https` (3 test, hỏng trước khi có cấu hình: không có gì nghe ở 8443); `openssl s_client` cho thấy TLS 1.3 và ALPN `h2`, TLS 1.1 bị từ chối

**Kiểm chứng (2026-10-15):** `npm run e2e:https` → 3 passed khi stack bật kèm file HTTPS; bật lại bản HTTP thì `npm run e2e:web` → 61 passed, `VS_COOKIE_SECURE` không còn được đặt.

## Phase 18: báo chuỗi giống hệt khi nộp (sau mốc M7)

Đặc tả: mục "Báo chuỗi giống hệt khi nộp" của `specs/SPEC-submission.md`. Không thêm dependency; migration 0012 thêm index cho hash của chuỗi.

- [x] T18.1 `POST /api/submissions` trả 409 `IDENTICAL_SEQUENCE` (kèm `matches`, `matchCount`) khi chuỗi giống hệt một mẫu người nộp được phép biết; `allowIdentical: true` thì nhận. Kiểm chứng: `tests/test_submissions_api.py`, `test_submissions_commit.py`, `test_migrations.py`
- [x] T18.2 Form nộp hiện lời hỏi lại và nút "Vẫn nộp"; sửa form thì lời hỏi biến mất. Kiểm chứng: `src/submit/form.test.ts`, `src/api.test.ts`, `frontend/e2e/submission.spec.ts`
- [x] T18.3 Reviewer độc lập đọc lại; sửa ba phát hiện nhỏ. Kiểm chứng: mục review của đặc tả

**Kiểm chứng (2026-10-15):** backend `pytest` trong image api → 766 passed, 17 skipped; trong image worker → 783 passed; `ruff` sạch. Frontend: `npm run test` → 298 passed; `typecheck`, `lint` sạch; `npm run e2e` → 54 passed; `npm run e2e:web` → 61 passed.

## Phase 19: thử README trên một bản clone sạch (sau mốc M7)

- [x] T19.1 Clone `main` (`463c7c3`) ra thư mục mới, chạy từng bước của README với database mới (`-p vstrain-thu`, volume riêng). Kết quả: cả sáu bước chạy được đúng như viết; gióng 39 giây, dựng cây DENV1 704 giây (README ghi "chừng nửa phút" và "khoảng 11 phút"); cây 1.959 tip, không lỗi console; phần HTTPS cũng chạy được. Hai image build lại không dùng cache (mọi phiên bản đã ghim vẫn cài được). Không có gì trong README phải sửa. Ghi chép: `do-dac/results/W14-thu-readme/`

**Chưa thử được:** một máy thật sự mới. Image nền (`python:3.12-slim`, `nextstrain/base`, `postgres:16`, `nginx`) đã có sẵn trong Docker của máy này, và bước nạp dữ liệu dùng file GenBank đã có thay vì chạy workflow `ingest` của nextstrain/dengue.

## Phase 20: thử chạy workflow `nextstrain/dengue` trong worker (cổng go/no-go)

Không sửa mã. Script và số đo nằm ngoài repo (`do-dac/scripts/p20-spike/`, `do-dac/results/P20-thu-workflow/`).

- [x] T20.1 Chạy workflow ở commit `f6bb8a3`, nguyên vẹn, từ một bản chép trong `/work`, với config overlay và tên mẫu là mã nội bộ, trong image worker: DENV1 200 và 2.000 mẫu (75% Việt Nam), đích genome + E + tip-frequencies. Kết quả: 26/26 rule qua cả hai cỡ; 118 s và 930 s
- [x] T20.2 Kiểm đầu ra: tên tip 100% là mã nội bộ; trait `country`/`region` kèm độ tin cậy ở mọi nút trong; genotype; đột biến nt/aa; khoảng tin cậy của ngày; `root_sequence`; `augur validate export-v2` qua; `refine` chạy `--clock-rate 0.00061 --coalescent const`
- [x] T20.3 Chạy lại 200 mẫu với `--network none` và metadata có tiếng Việt cùng `$(…)`, backtick, `;`, `|`: qua 26/26, chuỗi đi nguyên vẹn vào `auspice.json`, không lệnh nào chạy

**Cổng: qua** (R1 có; R2 = 118 s / 930 s). Đi tiếp Phase 21.

**Điều cần biết:** `python3` trong image worker là venv của ứng dụng (không có Biopython), nên snakemake phải chạy với `PATH` bỏ venv; `--configfile` nuốt các đích đứng sau nó; overlay được gộp sâu, list bị thay cả; `exclude.txt` khoá theo accession và 145/2.000 mẫu được chọn nằm trong đó (phần lớn là bản trùng), nên phải loại trước khi chọn mẫu.

## Phase 21: đặc tả "ngang" và ADR-011

- [x] T21.1 `specs/SPEC-parity.md`: ma trận khoa học (K1–K11), tự động và vận hành (T1–T8), viewer theo việc của người dùng Việt Nam (V1–V7, ưu tiên 1–7), chỉ số và ngưỡng của bộ đối chứng (chốt trước khi chạy), các dòng "không áp dụng" kèm lý do, lợi thế phải giữ
- [x] T21.2 `docs/decisions/ADR-011-khoa-hoc-chay-bang-workflow-nextstrain.md`; ghi chú "sửa bởi / thay thế bởi ADR-011" ở ADR-003, ADR-004, ADR-005 (không xoá)

## Phase 22: sao lưu, lịch mặc định, sức khoẻ worker

Đặc tả: mục "Sao lưu, lịch mặc định, sức khoẻ worker (Phase 22)" của `specs/SPEC-operations.md`. Không thêm dependency hay image (service `backup` dùng `postgres:16` có sẵn); migration 0013.

- [x] T22.1 Migration 0013: dataset trống lịch thành 24 giờ; dataset mới cũng 24 giờ. Kiểm chứng: `tests/test_migrations.py`, `tests/test_build_selection.py`
- [x] T22.2 Bảng `worker_presence`; worker báo theo vai khi khởi động, khi rảnh và trong nhịp báo của job; `/api/health` thêm `workers`, `oldestQueuedSeconds`, vai được chờ (`VS_EXPECTED_WORKERS`); healthcheck compose cho `api`. Kiểm chứng: `tests/test_presence.py`, `tests/test_health.py`, `tests/test_worker.py`; thử thật bằng cách dừng `ingest`
- [x] T22.3 Service `backup` và `deploy/backup/{backup.sh,restore.sh}`: dump và nén độc lập mỗi ngày, giữ 14 ngày, khôi phục chỉ vào `*_restore`, diễn tập, healthcheck. Kiểm chứng: `deploy/backup/test-backup.sh` (125 kiểm tra); diễn tập thật khớp 17 bảng
- [x] T22.4 Reviewer độc lập hai pha, đọc lại hai lượt; sửa bảy phát hiện, mỗi cái có test. Kiểm chứng: mục review của đặc tả

**Kiểm chứng (2026-10-23):** backend `pytest` trong image api → 792 passed, 17 skipped; trong image worker → 809 passed; `ruff` sạch; test shell → 125 kiểm tra, 0 hỏng. Frontend: `npm run test` → 298 passed; `typecheck`, `lint` sạch; `npm run e2e:web` → 61 passed (sau khi sửa một test vốn giả định còn dataset chưa có bản dựng). Mutation check: 65 chỗ sửa thử, tất cả bị bắt. Bốn lần dựng theo lịch đầu tiên đều qua: DENV2–4 lần đầu có cây (1.999, 1.985, 1.404 tip; 497–790 giây mỗi lần).

**Điều cần biết:** lúc chạy "hỏng trước" test từ chối của `restore.sh`, bản đầu (chặn theo danh sách cấm) đã ghi đè database phát triển; đã khôi phục bằng chính bản sao lưu của service và thủ tục trong README. Test từ chối giờ chạy với công cụ giả. Migration 0013 bật lịch cho cả dataset admin cố ý để trống; ngay sau khi lên, worker dựng lại DENV1 và lần đầu dựng DENV2–4.

## Phase 23: workflow chép vào repo, cấu hình mầm bệnh, dataset trỏ đích workflow

Đặc tả: `specs/SPEC-pathogens.md`. Không thêm dependency (`tomllib` của thư viện chuẩn, pydantic có sẵn); migration 0014.

- [x] T23.1 `vendor/nextstrain-dengue/`: `phylogenetic/`, `shared/`, `nextstrain-pathogen.yaml` ở commit `f6bb8a3` (69 file), `VENDORED.md`, `SHA256SUMS`; gắn chỉ đọc vào `/srv/vendor`. Kiểm chứng: `tests/test_vendor.py` (file sửa, đổi xuống dòng, thừa, thiếu; commit; đích của Snakefile; reference trùng byte)
- [x] T23.2 `app/pathogens/dengue/pathogen.toml` + `app/pathogens/registry.py` (đọc lúc import, lỗi nêu file và trường); bỏ dict `DENGUE`. Kiểm chứng: `tests/test_pathogen_registry.py` (giá trị trùng bản cũ; 44 ca hỏng)
- [x] T23.3 Migration 0014 (`serotype`, `gene`, `min_length`; `lineage` tuỳ chọn có ràng buộc; đi xuống từ chối khi có dataset không lineage); seed đủ 10 dataset từ TOML, không ghi đè dataset đã có. Kiểm chứng: `tests/test_migrations.py`, `tests/test_build_selection.py`; database phát triển 0013 → 0014
- [x] T23.4 Một điều kiện `tree_lineage` cho mọi cửa: lịch bỏ qua dataset gen E và `all`; "Dựng ngay", "Chạy lại", `app.cli enqueue` bị từ chối (409 `DATASET_NOT_BUILDABLE`); job đã nằm trong hàng đợi hỏng trước khi tạo build. Gắn tạm chỉ vào cây genome cùng serotype. Kiểm chứng: `tests/test_schedule.py`, `tests/test_build_pipeline.py`, `tests/test_operations_api.py`, `tests/test_submissions_api.py`; e2e `admin.spec.ts`
- [x] T23.5 Reviewer độc lập hai pha; sửa hai phát hiện (lệnh `enqueue` in traceback; dataset của mầm bệnh không có cấu hình làm hỏng lượt xét lịch), mỗi cái có test hỏng trước. Kiểm chứng: mục review của đặc tả

**Kiểm chứng (2026-10-23):** backend `pytest` trong image api → 874 passed, 17 skipped; trong image worker → 891 passed; `ruff` sạch. Frontend: `npm run test` → 298 passed; `typecheck`, `lint` sạch; `npm run e2e:web` → 62 passed. Mutation check: 61 chỗ sửa thử, tất cả bị bắt. Ảnh 1280/390 px: `do-dac/results/P23-cau-hinh-mam-benh/anh/`.

**Điều cần biết:** sáu dataset mới hiện "Chưa có bản dựng" cho tới Phase 24. Thư mục `vendor/` được gắn vào container chứ không nằm trong image; quên gắn thì `init`, `api`, `worker` dừng ngay với lỗi `workflow.path`. Chèn test mới sau dòng trống kết thúc test trước, không sau dòng cuối của nó (đã làm dòng cuối của một test cũ bị kéo sang test mới).

## Phase 24: dựng cây bằng workflow của Nextstrain

Đặc tả: `specs/SPEC-build-workflow.md`. Không thêm dependency (`snakemake` có sẵn trong image worker, đã duyệt); migration 0015.

- [x] T24.1 Chọn mẫu theo điều kiện của workflow (`min_length` trên số A/C/G/T, độ phủ gen, vùng, `is_lab_host`, danh sách loại của workflow và của hệ thống); migration 0015 thêm cột sinh `sample_sequence.acgt_count`; `buildable` thay `tree_lineage`. Kiểm chứng: `tests/test_build_selection.py`, `tests/test_migrations.py`
- [x] T24.2 Đầu vào theo schema ingest của Nextstrain (`app/build/metadata.py`, `inputs.py`): tên mẫu là mã nội bộ, ngày dạng Augur kể cả khoảng; hash đầu vào theo đúng dòng metadata sẽ ghi. Kiểm chứng: `tests/test_build_inputs.py`, `tests/test_schedule.py`
- [x] T24.3 Chạy workflow (`app/build/workflow.py`): chép vendor vào thư mục job, kiểm bản chép, `overlay.yaml`, `snakemake` (đích trước `--configfile`), benchmark thành bước con kể cả khi hỏng. Kiểm chứng: `tests/test_build_workflow.py`, `tests/test_build_pipeline.py`, test `tools` (cây genome và cây gen E DENV1)
- [x] T24.4 Sau khi dựng: mẫu bị workflow loại bị bỏ khỏi build; mẫu nộp bị loại có ghi chú `dropped_from`, API trả kèm tiêu đề, trang "Mẫu của tôi" hiện ghi chú; gắn tạm lấy `root_sequence` của cây làm reference. Bỏ `align_pending` và đường dựng cũ. Kiểm chứng: `tests/test_submissions_api.py`, `tests/test_placement_read.py`, e2e `submission.spec.ts`, `admin.spec.ts`
- [x] T24.5 Dựng thật mười dataset trên máy phát triển, ghi thời gian. Kiểm chứng: `do-dac/results/P24-build-workflow/README.md`
- [x] T24.6 Reviewer độc lập hai pha; 10 phát hiện (không có mức cao): 5 sửa mã, 2 thêm test và mutant; mỗi sửa đổi hành vi có test hỏng trước. Kiểm chứng: mục review của đặc tả

**Kiểm chứng (2026-10-23):** backend `pytest` trong image api → 921 passed, 13 skipped; trong image worker → 934 passed; `ruff` sạch. Frontend: `npm test` → 298 passed; `typecheck`, `lint` sạch; `npm run e2e:web` → 63 passed. Mutation check: 56 chỗ sửa thử, tất cả bị bắt. Mười cây dựng thật: khoảng 90 phút tổng. Ảnh 1280/390 px: `do-dac/results/P24-build-workflow/anh/`.

**Điều cần biết:** cây `all/E` mất khoảng 14% mẫu ở rule cắt gen E của workflow gốc (Nextclade theo reference DENV4); các cây khác mất 0,4–1,8% ở bộ lọc đồng hồ của `refine`. Lên P24 làm lịch dựng lại cả mười cây một lần. Ba lỗi chỉ lộ ra khi chạy thật (overlay JSON, thiếu `MAFFT_BINARIES`, gốc cây khác reference khi gắn tạm), xem đặc tả.

## Phase 25: nạp GenBank hằng ngày

Đặc tả: `specs/SPEC-ingest-genbank.md`. Không thêm dependency (`urllib`, `fractions` của thư viện chuẩn; `augur` có sẵn trong image worker); không migration. Tải dữ liệu `data.nextstrain.org/files/workflows/dengue/` đã được duyệt.

- [x] T25.1 `run_tool(stdout_path=…, max_output_bytes=…)`: stdout của công cụ vào file nguyên byte, stderr vào log; file vượt trần thì dừng cả nhóm tiến trình. Kiểm chứng: `tests/test_run_tool.py`
- [x] T25.2 Job `ingest_genbank` (`app/samples/source.py`): tải có hạn tổng, giới hạn kích thước, không theo redirect, vào `<ngày>.part/` rồi mới đổi tên; giải nén bằng `augur read-file`; kiểm cột; ngưỡng rút 5%; nạp; ẩn bản ghi bị rút sau khi nạp xong. Kiểm chứng: `tests/test_genbank_source.py` (máy chủ HTTP cục bộ; test `tools` giải nén `.zst` thật)
- [x] T25.3 `[source]` có `known_columns`; `required_columns` thêm `is_lab_host`, `E_coverage`. Kiểm chứng: `tests/test_pathogen_registry.py`
- [x] T25.4 Lịch nạp mỗi ngày sau `VS_INGEST_HOUR_UTC` (mặc định 20 giờ UTC), advisory lock, độc lập với lịch build; nhãn job ở trang công việc. Kiểm chứng: `tests/test_schedule.py`, `src/admin/format.test.ts`
- [x] T25.5 Ba lần nạp thật trên máy phát triển. Kiểm chứng: `do-dac/results/P25-nap-genbank/README.md`
- [x] T25.6 Reviewer độc lập hai pha; 9 phát hiện (không có mức cao): sửa mã ở F1, F3, F4, F6 và mục 45 của pha 1; thêm test và mutant ở F2, F9; ghi nhận F5, F7, F8. Kiểm chứng: mục review của đặc tả

**Kiểm chứng (2026-10-23):** backend `pytest` trong image api → 970 passed, 14 skipped; trong image worker → 984 passed; `ruff` sạch. Frontend: `npm test` → 298 passed; `typecheck`, `lint` sạch; `npm run e2e:web` → 63 passed. Mutation check: 38 chỗ sửa thử, tất cả bị bắt. Ảnh 1280/390 px: `do-dac/results/P25-nap-genbank/anh/`.

**Điều cần biết:** lần nạp thật đầu tiên thêm 989 bản ghi mới (60.540 tổng), 0 bị rút, 37 giây. Nạp tay trước 20 giờ UTC không thay cho lần nạp theo lịch. Bản ghi bị rút bị ẩn và mang `meta.withdrawn_at`; xuất hiện lại thì tự hiện lại; bản ghi admin ẩn không bao giờ bị đụng tới.

## Phase 26: đối chứng khoa học (K9)

Đặc tả: `specs/SPEC-parity.md`, mục "Đối chứng khoa học" (chỉ số và ngưỡng chốt trước khi chạy). Không đổi mã của ứng dụng; script đo nằm ngoài repo.

- [x] T26.1 Chụp tập 2.000 mẫu của build DENV1 genome (job 323); viết đầu vào (A) workflow nguyên bản và (B) bằng chính các hàm của job `build_dataset`
- [x] T26.2 10 lần mỗi bên, xen kẽ, `augur validate export-v2` qua 20/20
- [x] T26.3 Năm chỉ số trên 45 cặp A–A và 100 cặp A–B; cả năm đạt. Kiểm chứng: mục "Kết quả (P26…)" của đặc tả

**Điều cần biết:** ngày gốc dao động 1908–1927 ngay giữa các lần chạy nguyên bản, rộng hơn nhiều so với khoảng tin cậy 95% của mỗi lần (khoảng 4 năm). Số mẫu bị clock filter loại đổi theo cây (269–300 trên 2.000).

## Phase 27: publish định dạng 2 (hợp đồng dữ liệu viewer v2)

Đặc tả: `specs/SPEC-publish-v2.md`. Không thêm dependency, không migration. Viewer chỉ đổi tối thiểu để đọc định dạng 2; chức năng mới ở Phase 28, 29.

- [x] T27.1 `app/build/columnar.py`: cây thành mảng (thứ tự duyệt trước, `descendants`, `branchLabels`), mọi coloring của workflow thành cột (phạm vi node/tip, kiểu, màu theo scale, độ tin cậy và entropy của trait), bảng đột biến, entropy như Auspice, tần suất theo thứ tự tip. Không đệ quy. Kiểm chứng: `tests/test_columnar.py`
- [x] T27.2 `publish_build` định dạng 2: `tree.json`, `tips.json` (ghi công GenBank), `meta.json`, `mutations.json`, `entropy.json`, `frequencies.json`, `col.<key>.json`, `auspice.json` nguyên byte; `region` của webapp thành `vn_region`. Kiểm chứng: `tests/test_publish.py`, bộ dựng lại độc lập `tests/publish_check.py`
- [x] T27.3 `build_dataset` lưu tần suất tip, phiên bản công cụ (`versions.json`) và commit workflow lúc dựng (`workflow.json`) cạnh cây. Kiểm chứng: `tests/test_build_pipeline.py`, `tests/test_run_tool.py`
- [x] T27.4 `python -m app.cli republish` xếp job publish lại cho build hiện hành của mọi dataset. Kiểm chứng: `tests/test_publish.py`
- [x] T27.5 `app/build/deep_json.load_json`: đọc cây sâu hơn giới hạn đệ quy của `json.loads` (Python 3.11 của image worker hỏng ở 500 tầng). Kiểm chứng: `tests/test_deep_json.py`
- [x] T27.6 Viewer đọc định dạng 2 (`SUPPORTED_FORMAT = 2`, chỉ cột từ điển), vùng Việt Nam từ `vn_region`. Kiểm chứng: `src/data/load.test.ts`, e2e
- [x] T27.7 Publish lại 10 build thật, round-trip 100% node. Kiểm chứng: `do-dac/results/P27-publish-v2/README.md`
- [x] T27.8 Reviewer độc lập hai pha; 6 phát hiện (không có mức cao): sửa mã ở F1, F2, F6; thêm test ở F3, F5; ghi nhận F4. Kiểm chứng: mục review của đặc tả

**Kiểm chứng (2026-10-23):** backend `pytest` trong image api → 1.092 passed, 14 skipped; trong image worker → 1.106 passed; `ruff` sạch. Frontend: `npm test` → 299 passed; `typecheck`, `lint` sạch; `npm run e2e` → 56 passed, `npm run e2e:web` → 63 passed (2026-10-24). Mutation check: 42 chỗ sửa thử, tất cả bị bắt. Ảnh 1280/390 px: `do-dac/results/P27-publish-v2/anh/`.

**Điều cần biết:** `region` nay là vùng (châu lục) của workflow; vùng Việt Nam là `vn_region`. Thứ tự chú giải của workflow nằm ở thứ tự khoá của `colors`, không ở `values`. Build dựng trước Phase 27 publish với `toolVersions: {}` và `workflow.commit: null` cho tới lần dựng lại. Đọc JSON cây bằng `load_json`, không `json.loads`.

## Phase 28: viewer ngang Auspice cho ba việc đầu (cụm dịch, tình hình, chia sẻ)

Đặc tả: `specs/SPEC-viewer-cum-dich.md`, `specs/SPEC-viewer-tinh-hinh.md`, `specs/SPEC-viewer-chia-se.md`; dòng V1–V3, V6.1 của `specs/SPEC-parity.md`. Không thêm dependency, không migration. Một endpoint mới (`POST /api/datasets/{slug}/sequences`) và một zone giới hạn tần suất của nginx.

- [x] T28.1 Cụm dịch: tip 4/7 px, độ dày nhánh, thanh CI, nhãn nhánh và nhãn tip theo ngưỡng của Auspice; rê chuột vào nhánh (số mẫu, ngày + CI, đột biến phân loại như Auspice, nạp lười qua worker); bấm phóng vào clade, Esc lùi, "Phóng vào phần đang lọc"; bảng đột biến của mẫu. Kiểm chứng: `src/tree/{mutations,draw.parity,grid,clade}.test.ts`, `e2e/parity.spec.ts`
- [x] T28.2 Tình hình: màu như `calcColorScale` (bảng `colors` của Auspice, scale của workflow, không gộp "Khác"), tô theo ngày, lọc theo mọi thuộc tính và tác giả, tìm theo thuộc tính, rê legend vẽ to tip, panel tần suất (mặc định mẫu Việt Nam). Kiểm chứng: `src/tree/{colors,temporal,frequencies}.test.ts`, `e2e/situation.spec.ts`
- [x] T28.3 Trạng thái xem trên URL theo tên tham số của Auspice; nút sao chép liên kết. Kiểm chứng: `src/state/view.test.ts`, `src/route.test.ts`, `e2e/share.spec.ts`
- [x] T28.4 Tải về: Newick (thời gian, độ phân kỳ), Nexus, metadata, tác giả, ghi công của phần đang lọc; Auspice JSON; ảnh SVG (bộ vẽ của cây ghi ra SVG) và PNG. Kiểm chứng: `src/tree/{export,svg}.test.ts`, `e2e/download.spec.ts`
- [x] T28.5 `POST /api/datasets/{slug}/sequences`: FASTA chỉ của mẫu công khai trong build hiện hành của dataset, trần số mẫu và dung lượng, viết trọn trước khi trả; nginx giới hạn 6 lần/phút mỗi địa chỉ. Kiểm chứng: `tests/test_sequences_api.py`, `e2e/limits.spec.ts`
- [x] T28.6 Khung trang: chọn dataset, byline, tóm tắt, ghi công, banner `meta.warning`, đơn vị trục độ phân kỳ, thanh bên thu gọn, hướng dẫn trên màn hình. Kiểm chứng: `e2e/frame.spec.ts`
- [x] T28.7 Reviewer độc lập hai pha cho endpoint FASTA: 4 phát hiện (1 trung bình, 3 thấp) cùng 2 điểm thấp ở lượt đọc lại; sửa mã ở F1, F2, N1 (có test thấy đỏ trước), ghi nhận F3, F4, N2. Kiểm chứng: mục review của `specs/SPEC-viewer-chia-se.md`

**Kiểm chứng (2026-10-24, mã cuối):** backend `pytest` trong image api → 1.116 passed, 14 skipped; trong image worker → 1.130 passed; `ruff` sạch. Frontend: `npx vitest run` → 423 passed; `typecheck`, `lint` sạch; `npm run e2e` → 73 passed; `npm run build && npm run e2e:web` → 81 passed. Mutation check: 95 chỗ sửa thử (nhóm 1: 35, nhóm 2: 29, nhóm 3: 31), tất cả bị bắt. Ảnh 1280/390 px: `do-dac/results/P28-viewer/anh-nhom{1,2,3}/`.

**Điều cần biết:** e2e:web bắt được hai lỗi mà `vite preview` không thấy: CSP chặn ảnh `blob:` (xuất PNG hỏng; nay `img-src 'self' blob:`) và giới hạn thân của location regex mới. Chụp ảnh bắt được hai lỗi bố cục: chú thích của panel tần suất ẩn hiện làm cột bên phải co giãn, và nút chia sẻ đè lên nút phóng khi khung cây hẹp. Phần 35 nghìn tip của C9 dời sang Phase 29. Trên Docker Desktop, giới hạn tải FASTA là chung cho mọi người dùng ở máy phát triển.

## Phase 29a: mầm bệnh thứ hai (sởi N450) và SARS-CoV-2 (dataset demo)

Đặc tả: `specs/SPEC-nhieu-mam-benh.md`. Dengue vẫn là mầm bệnh lõi; nộp mẫu chỉ cho dengue. Không thêm dependency, không migration. Thêm `csvtk`, `seqkit` (có sẵn trong image `nextstrain/base`) vào `ALLOWED_TOOLS`.

- [x] T29.1 Chép workflow `nextstrain/measles` (commit `309d337`) và `nextstrain/ncov` (commit `c8c811b`, tag v18) vào `vendor/`, có `SHA256SUMS`. Kiểm chứng: `tests/test_vendor.py`
- [x] T29.2 `pathogen.toml` có kiểu workflow (`dengue`, `measles`, `ncov`), thư mục gốc của bản chép, kho GitHub, cột của nguồn, trường mang tiêu đề FASTA, chu kỳ nạp, trần tải, lọc trước; mọi trường mới có mặc định theo dengue, file của dengue không đổi. Kiểm chứng: `tests/test_pathogen_registry.py`
- [x] T29.3 Overlay, đích và file đầu vào theo kiểu workflow; gốc cây ncov là mã nội bộ của Wuhan-Hu-1/2019, thiếu thì dừng trước khi chạy. Kiểm chứng: `tests/test_build_{workflow,inputs,pipeline}.py`
- [x] T29.4 Chọn mẫu: ngày đủ (ncov), danh sách loại theo tên mẫu, mẫu bắt buộc ngoài trần. Kiểm chứng: `tests/test_build_selection.py`
- [x] T29.5 Nạp: cột riêng của nguồn, tiêu đề FASTA theo tên mẫu, accession `?` là thiếu; lọc trước tập mở SARS-CoV-2 bằng `csvtk`/`seqkit` trên file nén; rút bản ghi chỉ trong mẫu nước nhà; nạp mỗi tuần; xoá file nguồn nặng cả khi hỏng. Kiểm chứng: `tests/test_{import_genbank,genbank_source,prefilter,schedule}.py`
- [x] T29.6 Publish: chuỗi gốc ở file riêng (ncov), `meta.workflow.repository`. Viewer: byline và chú thích ảnh nêu đúng workflow; danh sách và bộ chọn dataset nhóm theo mầm bệnh (`pathogenName` của API). Kiểm chứng: `tests/test_{publish,datasets_api}.py`, `src/{api,data/load}.test.ts`, `e2e/{viewer,frame,download}.spec.ts`
- [x] T29.7 Sửa lỗi của P28 lộ ra trên cây mới: "Phóng vào phần đang lọc" với clade nhỏ chạm trần phóng (`fitWithin`). Kiểm chứng: `src/tree/layout.test.ts`, `e2e/parity.spec.ts`
- [x] T29.8 Chạy thật qua job: nạp sởi và SARS-CoV-2, dựng `measles-n450` (1.817 tip) và `sars-cov-2-vietnam` (2.931 tip), `augur validate`, round-trip 100% node. Kiểm chứng: `do-dac/results/P29-mam-benh/README.md`
- [x] T29.9 Reviewer độc lập hai pha: không có phát hiện mức cao; sửa 3 (file nặng khi nạp hỏng, thiếu mẫu gốc, mầm bệnh không còn), ghi nhận 5. Kiểm chứng: mục Review của đặc tả

**Kiểm chứng (2026-10-26, mã cuối):** backend `pytest` trong image api → 1.155 passed, 15 skipped; trong image worker → 1.170 passed; `ruff` sạch. Frontend: `npx vitest run` → 429 passed; `typecheck`, `lint` sạch; `npm run e2e` → 74 passed; `npm run build && npm run e2e:web` → 82 passed. Mutation check: 57 chỗ sửa thử, tất cả bị bắt (7 sống ở lượt đầu, đã thêm test). M6: hash đầu vào của 10 dataset dengue giống hệt giữa mã `main` và mã mới trên database thật. Ảnh 1280/390 px: `do-dac/results/P29-mam-benh/anh/`.

**Điều cần biết:** hash đầu vào gồm hash của file cấu hình mầm bệnh, nên thêm một dòng vào file dengue là dựng lại cả mười cây (đã gặp, đã chặn bằng test ghim hash). Nạp SARS-CoV-2 cần khoảng 2,3 GB tải và 15 phút mỗi tuần; job dựng cây SARS-CoV-2 cần mạng. Sau khi cập nhật lên phase này, chạy `python -m app.cli republish` để bản publish cũ có kho workflow. E2e không được viết cứng giá trị của dữ liệu: lịch dựng lại cây khi GenBank có dữ liệu mới.

## Phase 29b: viewer việc 4–6 (du nhập, theo dõi đột biến, mẫu của tôi)

Đặc tả: `specs/SPEC-viewer-du-nhap-dot-bien.md`; dòng V4.1, V5.1, V6.2 của `specs/SPEC-parity.md`. Không thêm dependency, không migration; định dạng publish vẫn là 2 (chỉ thêm trường).

- [x] T29b.1 Bản publish: cột trait suy luận thêm `alternatives` (tối đa 4 giá trị hợp lệ có xác suất cao nhất mỗi node, như `hover.js`). Kiểm chứng: `tests/test_columnar.py`, `tests/publish_check.py`
- [x] T29b.2 Tooltip nhánh và tip liệt kê các giá trị đó kèm phần trăm khi tô theo trait suy luận. Kiểm chứng: `src/tree/columns.test.ts`, `e2e/introduction.spec.ts`
- [x] T29b.3 Panel "Đa dạng theo vị trí": chọn gen, entropy hay số sự kiện, phóng theo khoảng vị trí; bấm thanh tô cây theo kiểu gen (`c=gt-<gen>_<vị trí>`), legend là các allele, lọc theo allele. Kiểm chứng: `src/tree/{entropy,genotype}.test.ts`, `e2e/entropy.spec.ts`
- [x] T29b.4 URL: `d=…,entropy`, `gmin`, `gmax`, `f_gt-…`; khoá kiểu gen sai về cách tô mặc định. Kiểm chứng: `src/state/view.test.ts`, `e2e/entropy.spec.ts`
- [x] T29b.5 "Mẫu của tôi" → tip trên cây chính thức. Kiểm chứng: `e2e/mine.spec.ts`
- [x] T29b.6 Đo lại C9 ở quy mô lớn (dời từ P28): DENV1 vẽ dưới 16 ms; cây tổng hợp 35.000 tip mở trong 671 ms và phóng được; 100.000 tip mở trong 1.399 ms. Chậm hơn lần đo ở M7 (418 ms ở 35k), chưa tối ưu. Kiểm chứng: `do-dac/results/P29-quy-mo/README.md`

**Kiểm chứng (2026-10-26, mã cuối):** backend `pytest` trong image api → 1.157 passed, 15 skipped; trong image worker → 1.172 passed; `ruff` sạch. Frontend: `npx vitest run` → 456 passed; `typecheck`, `lint` sạch; `npm run e2e` → 79 passed; `npm run build && npm run e2e:web` → 87 passed. Mutation check: 17 chỗ sửa thử, tất cả bị bắt (1 sống ở lượt đầu, đã thêm test). Ảnh 1280/390 px: `do-dac/results/P29-mam-benh/anh-viewer-4-6/`.

**Điều cần biết:** cột bên phải chỉ rộng khi có panel lớn (bản đồ, tần suất, đa dạng); quên thêm panel mới vào quy tắc `.context:not(:has(…))` thì panel bị ép hẹp (đã gặp, ảnh chụp bắt được). Bản publish cũ không có `alternatives`; publish lại để có (đã chạy, job 491–502).

## Phase 30: đo lại các tiêu chí sau khi đưa dựng cây về workflow

Không thêm dependency, không migration. Kết quả: `docs/KET-QUA.md`, mục "Đo lại sau khi đưa dựng cây về workflow của Nextstrain".

- [x] T30.1 Đo lại tiêu chí 1 (2,1 s, trung vị 20 lần), 3/3b/3c (số của T29b.6), 4/4b/4c (782, 2.306, 320/331), 5/5b (qua, kể cả qua Snakemake), sửa địa danh (1,51 s); tiêu chí 2 thay bằng ADR-011 kèm thời gian dựng cây mới. Kiểm chứng: `docs/so-lieu/*_p30.json`
- [x] T30.2 Tên nước ("Vietnam", "Viet Nam", "Việt Nam") ở chỗ của tỉnh là thiếu thông tin, không phải cách viết chưa khớp (3.298 mẫu SARS-CoV-2); tên nước không che tỉnh ở trường kia. Kiểm chứng: `tests/test_geo_resolve.py`
- [x] T30.3 `geo-report --pathogen` để tiêu chí 4 chỉ đếm mẫu dengue. Kiểm chứng: `tests/test_geo_report.py`
- [x] T30.4 Điền kết quả mọi dòng K, T và V7.1 của `specs/SPEC-parity.md`
- [x] T30.5 README theo số đo lại: phần khoa học là workflow của Nextstrain, ba mầm bệnh, kết quả K9, điều không làm tốt hơn (kể cả chậm hơn mốc M7), giới hạn mới

**Kiểm chứng (2026-10-26, mã cuối):** backend `pytest` trong image api → 1.163 passed, 15 skipped; trong image worker → 1.178 passed; `ruff` sạch. Frontend không đổi từ Phase 29b (vitest 456, e2e 79, e2e:web 87). Mutation check: 3 chỗ sửa thử, tất cả bị bắt (một mutant ban đầu tương đương vì `place_key` đã gộp "Viet Nam" với "Vietnam", nên mã rút về một khoá).

**Điều cần biết:** tiêu chí 1 chậm gấp đôi mốc M7 trên cây nhỏ hơn, chưa rõ vì sao. Sửa một địa danh nay xếp một job publish cho mỗi cây chứa mẫu (cây genome và cây gen E), nên chậm hơn. Script đo sửa địa danh phải trả lại mọi dataset chứa mẫu thử, không chỉ dataset đang đo (lần chạy đầu để sót).

## Phase 31: nhãn nhánh không chồng nhau, hàng nút không che cây

Chỉ giao diện; không thêm dependency, không đụng backend. Đặc tả: `specs/SPEC-viewer-cum-dich.md`, mục "Nhãn nhánh không chồng nhau".

- [x] T31.1 Nhãn nhánh đè lên một nhãn đã vẽ thì bị bỏ; nhánh nhiều tip đang hiện hơn được vẽ trước, bằng nhau thì node gần gốc; chữ tràn mép trái được dời vào. Kiểm chứng: `src/tree/draw.parity.test.ts`
- [x] T31.2 `Surface.measureText`; `SvgSurface` đo bằng `OffscreenCanvas`, không có thì ước lượng. Kiểm chứng: `src/tree/svg.test.ts`
- [x] T31.3 Lề trên của cây theo đáy hàng nút (`ResizeObserver`), kể cả khi hàng nút cao lên mà khung không đổi cỡ (đổi ngôn ngữ ở 640 px). Kiểm chứng: e2e `viewer.spec.ts` "the zoom and share buttons never cover the tree"
- [x] T31.4 Ảnh 1280/390 px: SARS-CoV-2 (clade, aa), sởi N450, DENV1, dengue tổng. Kiểm chứng: `do-dac/results/P31-nhan-nhanh/anh/`

**Kiểm chứng (2026-10-26, mã cuối):** `npm test` 461 passed; `npm run typecheck`, `npm run lint` sạch; `npm run e2e` 80 passed; `npm run build` rồi `npm run e2e:web` 88 passed. Mutation check: 18 chỗ sửa thử (12 ở bộ vẽ nhãn, 6 ở lề trên), tất cả bị bắt. Backend không đổi.

**Điều cần biết:** test cũ "chỉ hiện ở nhánh có hơn 3%…" đặt nhãn "cụm hai tip" lên cha của tip 0, mà ở cây ngẫu nhiên đó cha ấy là gốc, nên hai nhãn nằm cùng node; nay test chọn một cụm hai tip thật. Khi chỉ lề trên đổi, vùng đang xem phải đo theo lề cũ, nếu không phần trên của cây bị cắt khỏi khung (test e2e bắt được ở bước đổi ngôn ngữ). Nhãn aa dài vẫn có thể tràn qua mép phải của canvas, như Auspice.

## Phase 32: cây hiển thị và thao tác như Auspice

Theo yêu cầu ngày 2026-10-26: cây trông và dùng như Auspice. Chỉ giao diện; không thêm dependency, không đụng backend. Đặc tả: `specs/SPEC-viewer-hien-thi-auspice.md` (A1–A14), đối chiếu từng chỗ với mã Auspice v3.0.0.

- [x] T32.1 Màu của Auspice: nhánh pha 60% với `#BBB` (theo entropy khi cột có độ tin cậy), tip viền màu gốc và lõi `brighter(0,65)`, màu nhấn `getEmphasizedColor`; khớp từng giá trị với d3. Kiểm chứng: `src/tree/paint.test.ts`
- [x] T32.2 Bộ vẽ: đoạn nối (đầu bằng) vẽ trước mọi thân nhánh (đầu tròn, lùi ½ chênh độ dày), rồi tip; nhánh bị lọc 0,5 px giữ màu; rê nhánh vẽ lại bằng màu nhấn kèm CI của node; rê tip bán kính 8; CI vẽ sau tip; lưới `#DDD` 2 px. Kiểm chứng: `src/tree/draw.auspice.test.ts`, `draw.test.ts`, `draw.radial.test.ts`
- [x] T32.3 Rê chuột vào đoạn nối dọc là rê vào nhánh; con trỏ bàn tay. Kiểm chứng: `src/tree/grid.test.ts`, e2e `auspice.spec.ts` (A5)
- [x] T32.4 Bảng rê chuột như `hover.js` (nội dung, thứ tự, vị trí, độ rộng). Kiểm chứng: `src/tree/hoverInfo.test.ts`, e2e A5, `parity.spec.ts`, `introduction.spec.ts`
- [x] T32.5 Bảng chi tiết `NodeDetail` thay bảng "Mẫu": bấm tip, hay shift + bấm nhánh; bảng thông tin (mọi trait), bảng đột biến bấm được, chép TSV; Esc hay bấm ra ngoài thì đóng; khi mở bảng của tip, cây chỉ còn tip đó. Kiểm chứng: `src/tree/nodeDetail.test.ts`, e2e A8–A10, `viewer.spec.ts`, `share.spec.ts` (A11)
- [x] T32.6 Bấm nhánh gốc của khung đang xem lùi ra clade cha (`getParentBeyondPolytomy`). Kiểm chứng: `src/tree/clade.test.ts`, e2e A8
- [x] T32.7 Ảnh 1280/390 px; đo lại tốc độ vẽ (A12). Kiểm chứng: `do-dac/results/P32-hien-thi-auspice/`

**Kiểm chứng (2026-10-26, mã cuối):** `npm test` 519 passed; `npm run typecheck`, `npm run lint` sạch; `npm run e2e` 85 passed; `npm run build` rồi `npm run e2e:web` 93 passed. Mutation check: 50 chỗ sửa thử (màu, bộ vẽ, lưới bắt chuột, bảng rê chuột, lùi ra clade cha, bảng chi tiết, thao tác bấm), tất cả bị bắt sau khi thêm test cho 7 chỗ sống ở lượt đầu. Đo lại bằng harness W5: DENV1 đạt (lần vẽ lớn nhất 14 ms); cây 35.000 tip mở được, nhưng lọc và đổi màu bận 113–252 ms (P29: 33–73 ms), chưa tối ưu. Backend không đổi.

**Điều cần biết:** chỗ "đứt đoạn" là do đoạn nối và thân nhánh nằm chung một lớp gom theo màu: đoạn nối của màu vẽ sau cắt ngang thân của màu vẽ trước. Tách lớp là đủ sửa; trong một lớp vẫn gom theo (màu, độ dày) để cây lớn nhanh. Hàng nút của khung cây nằm trên lớp phủ của bảng chi tiết, để link chép lúc bảng của mẫu đang mở vẫn mang `s=`. Clipboard của Windows trả về dòng kết thúc bằng CRLF (test TSV tách theo `\r?\n`). Esc của bảng bắt ở `window` pha capture: nếu chỉ dựa vào tiêu điểm, người dùng bàn phím Tab về canvas rồi Esc sẽ vừa đóng bảng vừa lùi khung nhìn.

## Phase 33: viewer về dưới 100 ms ở 35 nghìn tip

Sau P32, lọc và đổi màu ở cây 35.000 tip bận main thread 113–252 ms, vượt ngưỡng 100 ms của tiêu chí 3. Không đổi hình vẽ, không thêm dependency, không đụng backend. Đặc tả: `specs/SPEC-viewer-hien-thi-auspice.md`, mục "Tốc độ ở quy mô lớn" (S1–S9).

- [x] T33.1 Đo nguyên nhân trước khi sửa: CPU profile và trace của Chromium. Raster canvas trên main thread là khối lớn nhất; `prepareGroups` chỉ 7–18 ms; bỏ đầu tròn chỉ bớt khoảng 10 ms. Kiểm chứng: `do-dac/results/P33-toc-do/` (mục "Tìm nguyên nhân")
- [x] T33.2 Sắp xếp đếm (`orderByKey`) thay `sort` khi gom nét, cùng thứ tự. Kiểm chứng: `src/tree/order.test.ts`
- [x] T33.3 Vẽ cây trong Web Worker trên `OffscreenCanvas`: hàm vẽ khung hình dùng chung (`tree/frame.ts`), gửi cảnh theo phần thay đổi và màu dạng bảng màu (`tree/renderProtocol.ts`), vòng vẽ của worker (`tree/renderLoop.ts`, `tree/render.worker.ts`), chọn đường vẽ và dự phòng trên main thread (`tree/renderer.ts`). Kiểm chứng: `frame.test.ts`, `renderProtocol.test.ts`, `renderLoop.test.ts`, `renderer.test.ts`
- [x] T33.4 Hook debug giữ nghĩa: chỉ đếm khung hình vẽ cảnh mới nhất; `pixelAt` thay việc đọc canvas bằng `getContext`; `renderer` cho biết đường vẽ. Kiểm chứng: e2e `auspice.spec.ts` (thêm test S6)
- [x] T33.5 Harness W5 đo đúng main thread khi có worker vẽ; đo lại 35k và DENV1; so ảnh từng pixel với P32. Kiểm chứng: `do-dac/results/P33-toc-do/README.md`

**Kiểm chứng (2026-10-26, mã cuối):** `npm test` 548 passed; `npm run typecheck`, `npm run lint` sạch; `npm run e2e` 86 passed; `npm run e2e:web` 94 passed. Mutation check: 27 chỗ sửa thử, 26 bị bắt (`do-dac/scripts/mutation/mutants_p33.py`); chỗ còn sống là việc `TreeCanvas` truyền lần vẽ đang chờ vào `countsAsDrawn`, chỉ sai khi một khung hình cũ báo về đúng lúc main thread còn lần vẽ chờ gửi, e2e không tái hiện chắc chắn được. Harness W5, 35.000 tip, main thread bận (trung vị): đổi cột màu 66 ms, lọc theo giá trị 18, bỏ lọc 13, lọc theo ngày 12, đổi sang toả tròn 47 (P32: 148, 113, 252, 213, 517). DENV1: lần vẽ lớn nhất 8,7 ms. Khung hình đầu ở 35.000 tip 787 ms (P32: 707). Backend không đổi.

**Điều cần biết:** giả thuyết của P32 (chậm vì `sort` và số lần `stroke`) sai chỗ: đo trước khi sửa mới thấy raster canvas chiếm phần lớn. Vẽ không đồng bộ làm lộ hai lỗi chỉ thấy khi chạy e2e (đọc pixel trước khi vẽ cảnh đang chờ; đếm khung hình cũ), sửa bằng cách đánh số cảnh. Chữ vẽ trên canvas khác ở pixel mép chữ so với P32 (Chromium khử răng cưa chữ trên `OffscreenCanvas` hơi khác); phần còn lại của ảnh trùng từng pixel.

## Phase 34: tip tạm qua bộ lọc, lên bản đồ, nói rõ với người nộp

Tới P33, hễ có một bộ lọc theo thuộc tính hay địa bàn là mọi tip tạm bị ẩn, và bản đồ chỉ đếm tip của build. Không đổi cách gắn tạm, cách chọn mẫu hay workflow. Đặc tả: `specs/SPEC-submission.md`, mục "Tip tạm qua bộ lọc và trên bản đồ (Phase 34)" (T1–T8).

- [x] T34.1 `GET .../placements` trả `regionCode` và `attributes` (giá trị mẫu sẽ mang trong các cột của build, tính bằng chính hàm dòng metadata của build: `app/submissions/attributes.py`), phân trang `total`, `limit`, `offset`. Kiểm chứng: `tests/test_submissions_api.py`
- [x] T34.2 Trần `VS_MAX_PLACEMENTS_PER_BUILD` (2.000) ở `ingest_sample` (`full`) và `place_pending` (mới nhất trước, `skipped`), đếm đúng tập tip tạm mà API trả về. Kiểm chứng: `tests/test_submissions_api.py`, `tests/test_ingest.py`
- [x] T34.3 Viewer: `provisionalMask` lọc theo từng cột như `tipMask`, ẩn ở cột không biết giá trị và nêu tên cột đó; bộ lọc địa bàn từ mã tỉnh, mã vùng (`placeCodes`, `codesSelectionMask`); `getPlacements` đọc mọi trang. Kiểm chứng: `provisional.test.ts`, `placement.test.ts`, `api.test.ts`
- [x] T34.4 Bản đồ đếm tip tạm đang hiện ở từng địa bàn và ở câu tóm tắt, ghi "trong đó N mẫu tạm"; "Mẫu của tôi" nói mẫu tạm chỉ có trên cây genome cùng serotype, và lý do thường gặp khi một lần dựng không giữ mẫu. Kiểm chứng: e2e `submission.spec.ts` (T7)

**Kiểm chứng (2026-10-26, mã cuối):** pytest api 1.169 passed / 15 skipped, worker 1.184 passed; `ruff` sạch; `npm test` 555 passed; `npm run typecheck`, `npm run lint` sạch; `npm run e2e` 87 passed; `npm run e2e:web` 95 passed. Mutation check: 33 chỗ sửa thử, 33 bị bắt (`do-dac/scripts/mutation/mutants_p34.py`; ba chỗ sống ở lượt đầu bị bắt sau khi thêm test). Ảnh: `do-dac/results/P34-tip-tam/`.

**Điều cần biết:** câu tóm tắt của bản đồ lúc đầu chưa đếm tip tạm (ghi "4 trong 4" khi Miền Bắc ghi 5), phát hiện khi xem ảnh. Mọi cột của cây DENV1 là cột tip tạm biết giá trị, nên trường hợp "cột không biết" chỉ kiểm bằng vitest. Test e2e đổi bộ lọc phải tải lại trang và chờ tip tạm tải xong, không thì bước "ẩn" qua mà không kiểm gì.

## Phase 35: nói rõ cây lệch về Việt Nam

Cây cố ý dồn mẫu vào Việt Nam nhưng người xem không được cho biết. Không đổi cách chọn mẫu, không đổi workflow. Đặc tả: `specs/SPEC-viewer-chia-se.md`, mục "Nói rõ cây lệch về Việt Nam (Phase 35)" (L1–L5).

- [x] T35.1 `GET /api/datasets` có `minContextShare`. Kiểm chứng: `tests/test_datasets_api.py`
- [x] T35.2 Byline: tỉ lệ mẫu Việt Nam, số mẫu bối cảnh theo cột `role`, mức tối đa của Việt Nam trong trần (`tree/sampling.ts`). Kiểm chứng: `sampling.test.ts`, e2e `frame.spec.ts`
- [x] T35.3 Cảnh báo dưới legend khi tô theo nơi chốn suy luận (`country`, `region`, `division` có độ tin cậy). Kiểm chứng: `sampling.test.ts`, e2e `frame.spec.ts`

**Kiểm chứng (2026-10-27, mã cuối):** pytest api 1.169 passed / 15 skipped, worker 1.184 passed; `ruff` sạch; `npm test` 562 passed; `npm run typecheck`, `npm run lint` sạch; `npm run e2e` 88 passed; `npm run e2e:web` 96 passed. Mutation check: 11/11 bị bắt (`do-dac/scripts/mutation/mutants_p35.py`). Ảnh: `do-dac/results/P35-lech-viet-nam/`.

**Điều cần biết:** DENV1 có 88% mẫu Việt Nam dù mức chọn là 75%: cây chỉ có 210 mẫu bối cảnh, ít hơn 500 chỗ dành cho nước khác. Câu ở byline theo cấu hình hiện tại của dataset, nên đổi cấu hình thì câu đổi trước cây.

## Phase 36: nộp nhiều chuỗi một lần

Một phòng xét nghiệm phải nộp từng mẫu một qua form. Không đổi cách kiểm tra, cách gắn tạm hay workflow. Đặc tả: `specs/SPEC-submission.md`, mục "Nộp nhiều chuỗi một lần (Phase 36)" (B1–B10). Có reviewer hai pha.

- [x] T36.1 Đọc FASTA nhiều bản ghi và TSV metadata, ghép theo tên (`read_fasta_records`, `read_metadata`, `pair_batch` trong `validate.py`). Kiểm chứng: `tests/test_submission_validate.py`
- [x] T36.2 `POST /api/submissions/batch`: lô tính như một khối dưới khoá dòng tài khoản, mỗi dòng qua đúng phép kiểm tra của nộp lẻ, tỉnh theo mã hoặc tên (`AMBIGUOUS_UNIT` năm 2025), chuỗi giống hệt hỏi theo từng dòng. Kiểm chứng: `tests/test_submissions_api.py`, `tests/test_submissions_commit.py`
- [x] T36.3 Trang nộp mẫu có chế độ "Nhiều mẫu": hai file, file TSV mẫu, kết quả từng dòng, nộp lại riêng các dòng giống hệt (`components/BatchSubmit.tsx`, `submit/batch.ts`). Kiểm chứng: `src/submit/batch.test.ts`, e2e `submission.spec.ts` (B9)
- [x] T36.4 Reviewer hai pha (`do-dac/results/bang-chung/review-p36-pha{1,2}.txt`): chấp nhận; sửa lỗi bấm đúp gửi hai lô

**Kiểm chứng (2026-10-27, mã cuối):** pytest api 1.209 passed / 15 skipped, worker 1.224 passed; `ruff` sạch; `npm test` 570 passed; `npm run typecheck`, `npm run lint` sạch; `npm run e2e` 89 passed; `npm run e2e:web` 97 passed. Mutation check: 28/28 bị bắt (`do-dac/scripts/mutation/mutants_p36.py`). Ảnh: `do-dac/results/P36-nop-nhieu/`.

**Điều cần biết:** trần lô là 20, không phải 50 như plan, vì trần 20 mẫu đang chờ làm lô lớn hơn không bao giờ qua được. Lô toàn dòng hỏng không tốn lượt nào của hai trần (như nộp lẻ), đã ghi vào "Chưa làm" của đặc tả.

## Phase 36b: dọn mã viết cứng

Thêm mầm bệnh thứ tư phải sửa ba hàm rẽ nhánh theo `workflow.kind` và đọc qua các hằng `PATHOGEN`, `HOME_COUNTRY`, `"vietnam"`. Không đổi hành vi. Đặc tả: `specs/SPEC-pathogens.md`, mục "Dọn mã viết cứng (Phase 36b)" (H1–H5).

- [x] T36b.1 Một adapter cho mỗi kiểu workflow (`ADAPTERS`, `adapter_for`, `UnknownWorkflow` trong `app/build/workflow.py`); `input_names`, `overlay`, `metadata.table` chuyển việc cho adapter. Kiểm chứng: `tests/test_build_workflow.py`
- [x] T36b.2 Mầm bệnh nhận mẫu nộp lấy từ registry (`service.submission_pathogen()`), nước nhà từ `settings.home_country` (`VS_HOME_COUNTRY`) cho luồng nộp và bộ nhập GenBank. Kiểm chứng: `tests/test_submissions_api.py`, `tests/test_import_genbank.py`
- [x] T36b.3 API dataset có `homeCountry`; viewer bỏ hằng `HOME_COUNTRY`. Kiểm chứng: `tests/test_datasets_api.py`, vitest, e2e
- [x] T36b.4 Hash đầu vào của 12 dataset y hệt trước khi sửa (`do-dac/scripts/p36b-don-ma/hash_dau_vao.py`)

**Kiểm chứng (2026-10-27, mã cuối):** pytest api 1.214 passed / 15 skipped, worker 1.229 passed; `ruff` sạch; `npm test` 570 passed; `npm run typecheck`, `npm run lint` sạch; `npm run e2e` 89 passed; `npm run e2e:web` 97 passed. Mutation check: 8/8 bị bắt (`do-dac/scripts/mutation/mutants_p36b.py`).

**Điều cần biết:** `VS_HOME_COUNTRY` chỉ đổi phía nộp mẫu và nạp GenBank; chọn mẫu và viewer đọc `dataset_def.home_country` của từng dataset.

## Phase 37: đo lại và sửa báo cáo

Đo lại các tiêu chí mà Phase 32–36b có thể đã đổi, trên mã cuối, cùng máy và cùng script với các lần trước. Kết quả: `docs/KET-QUA.md`, mục "Đo lại sau khi sửa viewer và tip tạm".

- [x] T37.1 Tiêu chí 1b trên cây dựng bằng workflow (script mới `do-dac/scripts/p37-do-lai/do_gan_tam_workflow.py`): 96 trong 100, trần 99 trong 99. Số liệu: `docs/so-lieu/gan_tam_p37.json`
- [x] T37.2 Tiêu chí 3, 3b bằng harness W5 qua nginx: 35 nghìn tip khung hình đầu 783 ms, lọc và đổi màu nhiều nhất 93 ms; 100 nghìn tip 1,67 giây. Số liệu: `docs/so-lieu/viewer_*_p37.json`
- [x] T37.3 Sửa báo cáo đồ án theo Phase 32–37 (ngoài repo)

**Điều cần biết:** dataset tạm của phép đo 1b và hai dataset tổng hợp đã xoá; database lại 12 dataset. Cây 100 nghìn tip mở chậm hơn lần đo 2026-10-26 (1,40 giây), chưa tìm nguyên nhân.

## Phase 38: mẫu chưa công bố

Mẫu nộp đạt kiểm tra từng công khai ngay. Nay mẫu nộp mặc định chưa công bố: vẫn được kiểm tra và gắn tạm, nhưng chỉ người nộp và admin thấy, cho tới khi người nộp hoặc admin công bố nó. Đặc tả: `specs/SPEC-submission.md`, mục "Mẫu chưa công bố (Phase 38)" (U1–U8); quyết định: ADR-012. Có reviewer hai pha.

- [x] T38.1 Cột `sample.published_at` (migration `0016`, mặc định `now()` cho dữ liệu có sẵn); điều kiện công khai `PUBLIC` dùng chung cho API mẫu, tip tạm, FASTA, chọn mẫu, chuỗi giống hệt. Kiểm chứng: `tests/test_submissions_api.py`, `test_samples_api.py`, `test_sequences_api.py`, `test_build_selection.py`, `test_migrations.py`
- [x] T38.2 Cờ `publish` khi nộp lẻ và nộp lô; `POST /api/submissions/{id}/publish` (người nộp hoặc admin, khoá dòng, không rút lại); `placements?scope=mine` cho người nộp và admin, `no-store`. Kiểm chứng: như trên và `tests/test_submissions_commit.py`
- [x] T38.3 Giao diện: lựa chọn "Ai được thấy mẫu" ở form nộp lẻ và lô, nhãn và nút "Công bố" ở "Mẫu của tôi" và bảng chi tiết tip tạm, tip chưa công bố viền đứt. Kiểm chứng: vitest, e2e `submission.spec.ts`
- [x] T38.4 Hash đầu vào của 12 dataset không đổi (`do-dac/scripts/p38-chua-cong-bo/hash_hai_dieu_kien.py`)

**Kiểm chứng (2026-10-27, mã cuối):** pytest api 1.231 passed / 15 skipped, worker 1.246 passed; `ruff` sạch; `npm test` 576 passed; `npm run typecheck`, `npm run lint` sạch; `npm run e2e` 90 passed; `npm run e2e:web` 98 passed. Mutation check: 26/26 bị bắt (`do-dac/scripts/mutation/mutants_p38.py`). Ảnh: `do-dac/results/P38-chua-cong-bo/anh/`.

**Điều cần biết:** với cột có mặc định phía server, `None` lúc INSERT là "dùng mặc định", nên luồng nộp ghi `null()`. Sửa kèm: ô radio của `Choice` tràn trang ở 390 px khi nhãn xuống dòng.

## Phase 39: bố cục "Lai", panel tần suất và đa dạng theo Auspice

Cây và bản đồ chia nhau phần trên của trang dataset (khoảng 60/40), tần suất và đa dạng theo vị trí chia đôi hàng dưới, trang không cuộn; hai biểu đồ phụ vẽ và thao tác như Auspice; panel đa dạng tính lại trên các mẫu đang hiện. Đặc tả: `specs/SPEC-viewer-panel-auspice.md` (L1–L3, F1–F4, E1–E5). Không mời reviewer (chỉ giao diện, không đụng dữ liệu hay quyền).

- [x] T39.1 Bố cục lưới `stage--side`, `stage--bottom`; màn hình hẹp xếp chồng với chiều cao tự nhiên. Kiểm chứng: e2e `layout.spec.ts`
- [x] T39.2 Biểu đồ tần suất theo kích thước panel: dải theo thứ tự legend đảo, nhãn trên dải, ô chú thích khi rê chuột, trục thời gian như Auspice (`tree/timeTicks.ts`), lựa chọn "Chuẩn hoá tần suất". Kiểm chứng: `frequencies.test.ts`, `timeTicks.test.ts`, e2e F1–F3 của `situation.spec.ts`
- [x] T39.3 Đa dạng tính lại trong worker tải dữ liệu trên tip đang hiện (`tree/diversity.ts`), đọc chú thích gen của bản publish. Kiểm chứng: `diversity.test.ts`, `load.test.ts`, e2e E1, D2
- [x] T39.4 Panel đa dạng có dải gen, dải điều hướng kéo vùng được (`tree/brush.ts`), tự phóng khi chọn vị trí; tô theo kiểu gen ở nhiều vị trí bằng Shift + bấm (`gt-E_a,b`). Kiểm chứng: `brush.test.ts`, `genotype.test.ts`, `view.test.ts`, e2e E2, E3, D3

**Kiểm chứng (2026-10-27, mã cuối):** `npm test` 595 passed; `npm run typecheck`, `npm run lint` sạch; `npm run e2e` 96 passed; `npm run e2e:web` 104 passed (cả hai với `--workers=1`). Backend không đổi. Mutation check: 34/34 bị bắt (`do-dac/scripts/mutation/mutants_p39.py`). Ảnh: `do-dac/results/P39-bo-cuc-lai/anh/`.

**Điều cần biết:** xem ảnh mới thấy hai lỗi mà test chưa bắt: phần đầu của hai panel dưới chiếm gần nửa hàng dưới (271 px ở 1280 × 800), và ở 390 px panel đa dạng tràn ra đè lên thanh bên. Cả hai đã sửa, lỗi thứ hai có kiểm e2e và mutant (C04, C05).

## Phase 40: animation theo thời gian

Một cửa sổ thời gian trượt qua cây, bản đồ và legend, như nút "Play" của Auspice; kèm thanh trượt ngày hai đầu. Đặc tả: `specs/SPEC-viewer-animation.md` (A1–A6). Không mời reviewer (chỉ giao diện).

- [x] T40.1 Công thức của Auspice ở `state/animation.ts` (nhịp 50 ms, cửa sổ 7,5%, ba tốc độ, lặp, tích luỹ, chạy tiếp, hết lượt thì trả khoảng ngày); `dateExtent` ở `tree/dates.ts`. Kiểm chứng: `animation.test.ts`, `dates.test.ts`
- [x] T40.2 URL `animate=<đầu>,<cuối>,<lặp>,<tích luỹ>,<ms>`, không có `dmin`, `dmax` khi chạy; link có `animate` tự chạy. Kiểm chứng: `view.test.ts`, e2e `animation.spec.ts`
- [x] T40.3 Thanh trượt ngày, nút "Chạy theo thời gian"/"Dừng", "Đặt lại", tốc độ, lặp, tích luỹ ở thanh bên (`components/DateSlider.tsx`, `useAnimation.ts`); tần suất và đa dạng giữ hình khi chạy. Kiểm chứng: e2e `animation.spec.ts`

**Kiểm chứng (2026-10-27, mã cuối):** `npm test` 611 passed; `npm run typecheck`, `npm run lint` sạch; `npm run e2e` 101 passed; `npm run e2e:web` 109 passed (cả hai với `--workers=1`). Backend không đổi. Mutation check: 17/17 bị bắt (`do-dac/scripts/mutation/mutants_p40.py`). Ảnh: `do-dac/results/P40-animation/anh/`.

**Điều cần biết:** link có `animate` bật chạy trước khi cây tải xong, nên vòng nhịp phải chờ có khoảng ngày thay vì dừng. Số đo mỗi nhịp ở cây 35 nghìn tip (A5) để P42.

## Phase 41: bố cục clock

Ngày theo trục ngang, độ phân kỳ theo trục dọc, nhánh thẳng từ cha tới con, đường hồi quy qua gốc trên tip đang hiện, như bố cục "Clock" của Auspice. Đặc tả: `specs/SPEC-viewer-clock.md` (K1–K6). Không mời reviewer (chỉ giao diện).

- [x] T41.1 Toạ độ clock (`tree/layout.ts`, `yMin`, `yMax`), nhánh thẳng, ẩn nhánh, đường hồi quy và nhãn tốc độ (`tree/draw.ts`, `tree/regression.ts`). Kiểm chứng: `layout.test.ts`, `regression.test.ts`, `draw.clock.test.ts`
- [x] T41.2 Lưới hai trục (`tree/axis.ts`: `numericGrid`, mốc ngày `timeTicks`), dải nhãn trục dọc. Kiểm chứng: `axis.test.ts`, `draw.clock.test.ts`
- [x] T41.3 Rê, bấm, phóng, tip tạm ở clock (`tree/grid.ts`, `tree/clade.ts`, `tree/provisional.ts`, `TreeCanvas.tsx`). Kiểm chứng: `grid.test.ts`, `clade.test.ts`, `provisional.test.ts`, e2e `clock.spec.ts`
- [x] T41.4 URL `l=clock`, `branches=hide`, `regression=hide`; thanh bên "Đồng hồ", "Nhánh", "Đường hồi quy"; xuất SVG. Kiểm chứng: `view.test.ts`, `svg.test.ts`, e2e `clock.spec.ts`

**Kiểm chứng (2026-10-27, mã cuối):** `npm test` 641 passed; `npm run typecheck`, `npm run lint` sạch; `npm run e2e` 105 passed rồi `clock.spec.ts` 5 passed sau khi thêm hai kiểm; `npm run e2e:web` 114 passed (với `--workers=1`). Backend không đổi. Mutation check: 27/27 bị bắt (`do-dac/scripts/mutation/mutants_p41.py`). Ảnh: `do-dac/results/P41-clock/anh/`.

**Điều cần biết:** nhãn tốc độ ở góc trái (không giữa như Auspice) vì đường hồi quy cắt ngang nhãn đặt giữa; nhánh chéo chưa gom theo pixel, đo ở P42.

## Phase 42: đo lại viewer, sửa lưới tìm nhánh, sửa báo cáo

Đo lại viewer sau P38–P41 bằng harness W5 cộng ba phép đo mới (bố cục clock, nhịp animation, panel đa dạng khi lọc); sửa lưới tìm nhánh khi đo thấy đổi sang clock ở 100 nghìn tip bận 306 ms. Kết quả: `docs/KET-QUA.md`, mục "Đo lại sau bố cục Lai, animation và bố cục clock"; chi tiết `do-dac/results/P42-do-lai/README.md`. Không mời reviewer (đo và một chỗ sửa hiệu năng của giao diện).

- [x] T42.1 Harness `do-dac/scripts/p42-do-lai/do_viewer_p42.mjs` (dựng từ W5 bằng `tao_harness_p42.py`); đo 35 nghìn, 100 nghìn tip và DENV1 qua nginx, 5 lần mỗi cây. Kiểm chứng: `tom_tat.txt`, các tiêu chí 3, 3b, 3d (A5), 3e (E4) đạt
- [x] T42.2 Lưới tìm nhánh ghi đoạn chéo vào đúng các ô nó đi qua (`tree/grid.ts`). Kiểm chứng: `grid.test.ts` (số mục không quá số ô các đoạn đi qua; tìm nhánh khớp phép tìm vét cạn ở clock và toả tròn), đổi sang clock ở 100 nghìn tip 306 thành 168 ms
- [x] T42.3 Ghi số vào `KET-QUA.md`, `SPEC-parity.md` (V1.9, V2.6, V2.7, V5.2, V6.3; V7.1 cắt kèm lý do), `SPEC-viewer-{animation,panel-auspice,clock}.md`, README (tính năng, giới hạn)
- [x] T42.4 Báo cáo đồ án: `do-dac/bao-cao/ban-chuyen-nghiep/p42_bao_cao.py`; bản đầy đủ dựng lại (165 trang), bản gọn dựng lại; các bước kiểm không lỗi

**Kiểm chứng (2026-10-27, mã cuối):** pytest api 1.231 passed / 15 skipped, worker 1.246 passed, `ruff` sạch; `npm test` 643 passed; `npm run typecheck`, `npm run lint` sạch; `npm run e2e` 106 passed; `npm run e2e:web` 114 passed (cả hai với `--workers=1`). Mutation check: 4/4 bị bắt (`do-dac/scripts/mutation/mutants_p42.py`).

**Điều cần biết:** đo mỗi lần bằng một tiến trình riêng cho trình duyệt nguội ở mọi lần (khung hình đầu chậm thêm khoảng 200 ms, trông như vượt ngưỡng); đo như P37, 5 lần trong một tiến trình. Cây 100 nghìn tip mở trong 1,45 và 1,72 giây ở hai lượt đo với cùng mã ở phần tải: dao động chưa tìm hiểu.

## Phase 43: giao diện gọn

Theo yêu cầu ngày 2026-10-27: bản đồ vừa khung (không cuộn trong vùng bản đồ), bỏ các dòng chú thích thường trực, nhìn như một ứng dụng làm việc. Không đổi chức năng, không đổi URL, không thêm dependency. Đặc tả: `specs/SPEC-viewer-giao-dien.md` (G1–G8). Không mời reviewer (chỉ giao diện).

- [x] T43.1 Nút ⓘ (`components/InfoTip.tsx`, hộp gắn vào `body`, một hộp một lúc, đi theo nút khi cuộn) và biểu tượng (`components/Icon.tsx`); chữ giải thích của thanh bên, bản đồ, tần suất, đa dạng, tip tạm, hướng dẫn của cây chuyển vào ⓘ. Kiểm chứng: e2e `compact.spec.ts` (G2)
- [x] T43.2 Bản đồ vừa khung theo cả hai chiều (`MapPanel.tsx`, `useSize`), thang màu đè góc, chế độ "Bản đồ / Danh sách", câu tóm tắt ngắn. Kiểm chứng: `compact.spec.ts` (G1), `map.spec.ts` (B2, B8)
- [x] T43.3 Hàng nút biểu tượng của cây, thanh trên một dòng (VI, EN), thanh bên một dòng tóm tắt, ô nhập vị trí của panel đa dạng thu gọn, trang danh sách dạng bảng. Kiểm chứng: `compact.spec.ts` (G3, G4), `frame.spec.ts`, `viewer.spec.ts`

**Kiểm chứng (2026-10-27, mã cuối):** `npm test` 644 passed; `npm run typecheck`, `npm run lint` sạch; `npm run e2e` 114 passed; `npm run e2e:web` 122 passed (cả hai với `--workers=1`). Backend không đổi. Mutation check: 13/13 mutant có hiệu lực bị bắt, một mutant tương đương (`do-dac/scripts/mutation/mutants_p43.py`, `evidence-p43-mutation.txt`). Ảnh: `do-dac/results/P43-giao-dien/anh/`.

**Điều cần biết:** nút ⓘ mang tên "Giải thích" và "Giải thích: <tiêu đề>" ở `title` (ghi tiêu đề vào `aria-label` làm `getByLabel` của Playwright khớp hai phần tử); test tìm nó bằng `getByTitle`. Hộp ⓘ không được đóng ở mọi lần cuộn (cuộn đưa nút vào tầm nhìn tới ngay sau cú bấm).

## Phase 44: đường dẫn của các trang, trang bộ dữ liệu gom theo mầm bệnh

Theo yêu cầu ngày 2026-10-28: trang danh sách gọn như nextstrain.org, URL "chuyên nghiệp". API đã theo REST, không đổi. Cây có đường dẫn `/<pathogen>/<serotype>/<gene>` (người dùng chọn dạng ba đoạn cố định), các trang khác bỏ `/#`. Đặc tả: `specs/SPEC-duong-dan.md` (D1–D10); quyết định: ADR-013. Không mời reviewer (chỉ giao diện và định tuyến; nginx được `deploy.spec.ts` khoá).

- [x] T44.1 Router bằng History API (`src/route.ts`: `parseRoute`, `legacyPath`, `datasetPath`, `resolveDataset`, `navigate`), `components/Link.tsx`; mọi `href="#/…"` và `window.location.hash =` đổi sang `Link`, `navigate`. Link `#/…` cũ được chuyển, giữ phần sau `?`. Kiểm chứng: `route.test.ts`, e2e `routes.spec.ts` (D1–D6)
- [x] T44.2 DatasetView tìm cây theo slug hoặc theo các đoạn của đường dẫn, đổi sang địa chỉ chuẩn bằng `replaceState`; trạng thái xem ghi lên đường dẫn mới. Kiểm chứng: `routes.spec.ts`, `share.spec.ts`
- [x] T44.3 Trang danh sách gom theo mầm bệnh (`src/catalogue.ts`, bảng serotype × gen), ô chọn cây trong viewer theo serotype và gen. Kiểm chứng: `catalogue.test.ts`, `viewer.spec.ts` (D8), `frame.spec.ts` (D9)
- [x] T44.4 nginx: hai location regex trả `index.html` (trang cố định; dạng của một cây trừ đoạn đầu dành riêng), còn lại vẫn 404. Kiểm chứng: `deploy.spec.ts` (D7)

**Kiểm chứng (2026-10-28, mã cuối):** `npm test` 651 passed; `npm run typecheck`, `npm run lint` sạch; `npm run e2e` 121 passed; `npm run e2e:web` 130 passed (cả hai với `--workers=1`); `nginx -t` ok. Backend không đổi. Mutation check: 14/14 bị bắt (`do-dac/scripts/mutation/mutants_p44.py`, `evidence-p44-mutation.txt`, `evidence-p44-mutation-c03.txt`). Ảnh: `do-dac/results/P44-duong-dan/anh/`.

**Điều cần biết (P44):** đường dẫn có dạng một cây mà không có cây (`/khong-co`) nhận trang ứng dụng (200) và trang báo không có, vì nginx không biết danh sách dataset. `npm run e2e` có thể va với lịch dựng cây (worker xét lịch mỗi phút; test nộp lô công bố mẫu thử). P46 sửa việc này: e2e tự tạm dừng lịch.

## Phase 45: đổi tên sản phẩm sang VStrain

Theo quyết định ngày 2026-10-28 (plan `do-dac/bao-cao/PLAN-P45-P50.md`): tên hiển thị là VStrain, trong mã viết `vstrain`; database, project Compose, service `backup` và tên package giữ tên cũ. Đặc tả: `specs/SPEC-doi-ten.md` (R1–R4); quyết định: ADR-014. Không mời reviewer.

- [x] T45.1 Đổi tên hiển thị (thanh trên, tiêu đề tab, API, CLI, ảnh SVG, README, `SPEC.md`) và tên trong mã (hook debug `window.__vstrain`, sự kiện, header, image, thư mục nginx, chứng chỉ dev, tên file tải về). Kiểm chứng: `src/name.test.ts`, `download.spec.ts`
- [x] T45.2 Khoá localStorage cũ vẫn được đọc (`readStored` ở `state/store.ts`). Kiểm chứng: `src/state/storage.test.ts`
- [x] T45.3 Áp dụng trên máy: `docker tag` cho hai image, đổi tên chứng chỉ dev, `up -d`, `nginx -t`; script đo trong `do-dac/scripts/` đổi theo hook mới

**Kiểm chứng (2026-10-28, mã cuối):** `npm test` 658 passed; `npm run typecheck`, `npm run lint` sạch; `npm run e2e` 121 passed; `npm run e2e:web` 130 passed; `npm run e2e:https` 3 passed; pytest api 1.231 passed / 15 skipped, worker 1.246 passed; `ruff check`, `ruff format --check` sạch. Mutation check: 7/7 bị bắt (`do-dac/scripts/mutation/mutants_p45.py`). Ảnh: `do-dac/results/P45-doi-ten/anh/`.

## Phase 46: tạm dừng lịch trong lúc chạy e2e

Theo plan P45–P50: ở P44 lịch (xét mỗi 60 giây) đã công bố một cây có mẫu thử giữa lượt e2e. Đặc tả: `specs/SPEC-tam-dung-lich.md` (H1–H8). Reviewer độc lập hai pha (`do-dac/results/bang-chung/review-p46-pha{1,2}.txt`), chấp nhận với bốn phát hiện thấp, hai đã sửa có test hỏng trước.

- [x] T46.1 Bảng `schedule_hold` (migration `0017`, một dòng, `CHECK (id = 1)`); `hold_schedule`, `release_schedule`, `schedule_hold` ở `app/jobs/schedule.py`; hai lịch không xếp gì khi đang tạm dừng; khoá advisory dùng chung và độc quyền `SCHEDULE_LOCK`. Kiểm chứng: `tests/test_schedule_hold.py` (H1–H4), `test_migrations.py` (H5)
- [x] T46.2 Lệnh `schedule-hold --minutes N --reason TEXT [--keep-other]`, `schedule-release [--reason TEXT]`; `GET /api/admin/schedule`; câu "Lịch tự động đang tạm dừng tới…" ở `/admin/datasets`. Kiểm chứng: `test_operations_api.py` (H6), `admin.spec.ts` (H8)
- [x] T46.3 `globalSetup`/`globalTeardown` của Playwright (`e2e/global-setup.mjs`, `global-teardown.mjs`, `schedule-hold.mjs`): tạm dừng 60 phút, từ chối khi có job dựng cây đang chờ, gỡ theo lý do `e2e`. Kiểm chứng: `admin.spec.ts` (H7), chạy tay lần từ chối

**Kiểm chứng (2026-10-28, mã cuối):** pytest api 1.257 passed / 15 skipped, worker 1.272 passed; `ruff` sạch; `npm test` 658 passed; typecheck, lint sạch; `npm run e2e` 122 passed; `npm run e2e:web` 131 passed; `npm run e2e:https` 3 passed. Mutation check: 15/15 bị bắt (`do-dac/scripts/mutation/mutants_p46.py`). Migration `0017` đã chạy trên database phát triển.

**Điều cần biết:** e2e giờ từ chối chạy khi có job dựng cây đang chờ (đợi nó xong hoặc huỷ ở `/admin/jobs`). Mutant giao diện kiểu `{false && x && (` làm `tsc` hỏng (bị bắt giả); dùng `{x === "never" && (`.

## Phase 47: bản đồ biểu đồ tròn theo màu đang tô

Theo plan P45–P50: chỗ khác Auspice lớn nhất của viewer. Đặc tả: `specs/SPEC-viewer-ban-do-tron.md` (M1–M9). Không mời reviewer (chỉ giao diện).

- [x] T47.1 Module thuần `map/pies.ts` (`makePies`, `pieRadius`, `meanColor`, `slicePath`) theo `mapHelpers.js`, `mapHelpersLatLong.js` của Auspice. Kiểm chứng: `map/pies.test.ts`
- [x] T47.2 `MapPanel.tsx`: chế độ "Tròn" (mặc định) và "Mật độ" (`mapStyle=density`), hình lớn vẽ trước, tooltip có các giá trị nhiều nhất, dải màu ở chế độ "Danh sách"; `DatasetView` dựng `MapColoring` (gồm mã của tip tạm, màu từng tip khi tô theo ngày). Kiểm chứng: e2e `map-pies.spec.ts` (M1–M5, M7)
- [x] T47.3 Rê một địa bàn: tip của nó to lên trên cây (`emphasisTips` của cảnh vẽ, phần nặng của giao thức worker, `DrawStats.tipsEmphasized`). Kiểm chứng: `draw.parity.test.ts`, `renderProtocol.test.ts`, `map-pies.spec.ts` (M6)

**Kiểm chứng (2026-10-28, mã cuối):** `npm test` 671 passed; typecheck, lint sạch; `npm run e2e` 128 passed; `npm run e2e:web` 137 passed. Backend không đổi. Mutation check: 14/14 bị bắt (`do-dac/scripts/mutation/mutants_p47.py`). Đo DENV1 qua nginx: đổi màu, lọc như P42; một nhịp animation khoảng 8,3 ms (P42: 5,3; ngưỡng 30). Ảnh: `do-dac/results/P47-bieu-do-tron/anh/`.

**Điều cần biết:** dataset tổng hợp 35 nghìn tip không có cột địa danh nên không đo được biểu đồ tròn ở cỡ đó. Bán kính tính bằng pixel màn hình như Auspice, nên trên điện thoại hình tròn lớn so với bản đồ.

## Phase 48: các chức năng Auspice nhỏ

Theo plan P45–P50. Đặc tả: `specs/SPEC-viewer-auspice-nho.md` (N1–N6). Không mời reviewer (chỉ giao diện).

- [x] T48.1 "Hiện mọi nhãn" (`showBranchLabels=all`): bỏ ngưỡng 3% và bước bỏ nhãn đè nhau; `DrawStats.branchLabelsDrawn`. Kiểm chứng: `draw.parity.test.ts`, `view.test.ts`, e2e `auspice-small.spec.ts`
- [x] T48.2 Mục "Kiểu gen…" trong ô tô màu (gen theo chú thích genome, vị trí theo `parsePositions`). Kiểm chứng: `genotype.test.ts`, e2e
- [x] T48.3 Tải "Genetic diversity data (TSV)" (`diversityTable`; chế độ của panel đa dạng lên store). Kiểm chứng: `export.test.ts`, e2e
- [x] T48.4 Bố cục `p=full`, `p=grid` ("Lai" vẫn mặc định). Kiểm chứng: `view.test.ts`, e2e
- [x] T48.5 Thanh trượt ngày bắt đầu từ ngày của gốc (`sliderExtent`); animation giữ khoảng của tip. Kiểm chứng: `dates.test.ts`, e2e

**Kiểm chứng (2026-10-28, mã cuối):** `npm test` 681 passed; typecheck, lint sạch; `npm run e2e` 133 passed; `npm run e2e:web` 142 passed. Backend không đổi. Mutation check: 14/14 bị bắt (`do-dac/scripts/mutation/mutants_p48.py`). Ảnh: `do-dac/results/P48-auspice-nho/anh/`.

**Điều cần biết:** thử cho animation chạy từ ngày của gốc như Auspice thì e2e A1 hỏng: gốc DENV1 sớm hơn tip đầu tiên vài chục năm, gần nửa lượt chạy không có tip; giữ animation trong khoảng của tip.

## Phase 49: các chức năng Auspice lớn

Theo plan P45–P50. Đặc tả: `specs/SPEC-viewer-auspice-lon.md` (X1–X4). Không mời reviewer (chỉ giao diện, file chỉ đọc trong trình duyệt).

- [x] T49.1 Thứ tự dọc chung cho Focus và Explode (`tree/arrange.ts`: `explodeTree`, `arrangeRows`, `focusSpacing`); `Positions.owner`. Kiểm chứng: `arrange.test.ts`
- [x] T49.2 Vẽ cây đã tách: không nối dọc về cha cũ, độ dày theo cây con, lưới tìm nhánh, hộp phóng clade. Kiểm chứng: `draw.test.ts`, `grid.test.ts`, `clade.test.ts`
- [x] T49.3 "Tập trung vào mẫu đang hiện" (`focus=selected`): khung nhìn vừa các node đang hiện. Kiểm chứng: `view.test.ts`, e2e `auspice-large.spec.ts`
- [x] T49.4 "Tách cây theo" (`ex=<cột>`), báo khi cột không đổi giá trị trên cây. Kiểm chứng: `view.test.ts`, e2e
- [x] T49.5 Kéo thả hay chọn file CSV, TSV (`data/dropped.ts`, `DroppedMetadata.tsx`). Kiểm chứng: `dropped.test.ts`, e2e

**Kiểm chứng (2026-10-28, mã cuối):** `npm test` 711 passed; typecheck, lint sạch; `npm run e2e` 137 passed; `npm run e2e:web` 146 passed. Backend không đổi. Mutation check: 32/32 bị bắt (`do-dac/scripts/mutation/mutants_p49.py`). Ảnh: `do-dac/results/P49-auspice-lon/anh/`.

**Điều cần biết:** Focus trên cây đã tách từng chỉ bao cây con chứa gốc (thấy khi xem ảnh 390 px); đã sửa có test hỏng trước. Focus ở 35 nghìn tip chưa đo.

## Phase 50: báo cáo và tài liệu

Theo plan P45–P50. Không đổi mã.

- [x] T50.1 `docs/KET-QUA.md`: mục "Bản đồ biểu đồ tròn và các chức năng Auspice cuối" (M8 của P47 trên DENV1, số đo Focus của P49), số test của mã cuối, hai việc chưa đo (biểu đồ tròn và Focus ở 35 nghìn tip)
- [x] T50.2 README: chức năng mới ở mục "Ứng dụng làm được gì"; mục "Giới hạn" bỏ các chức năng đã làm, thêm "không có lịch sử bản dựng"
- [x] T50.3 Báo cáo đồ án, bản gọn và báo cáo kỹ thuật 1.2 (ngoài repo, `do-dac/bao-cao/`): tiêu đề mới có tên VStrain, chương viewer, tên image `vstrain-*`, số test, ảnh so sánh chụp lại

**Kiểm chứng (2026-10-28):** `npx vitest run src/name.test.ts` qua (tên sản phẩm trong mã và tài liệu). Báo cáo đồ án: `kiem-tra.mjs`, `kiem-chuong.js` không lỗi, 167 trang; bản gọn: `gon/kiem.js`, `gon/kiem-so.js` không lỗi; báo cáo kỹ thuật: `kiem.js` không lỗi. Hậu xử lý Word của bản gọn và báo cáo kỹ thuật do người dùng chạy.

## Quyết định cho các câu hỏi mở (mặc định đề xuất trong đặc tả, áp dụng tới khi bạn đổi)
- Build frontend bằng Node 24 portable trên máy; chạy được offline hoàn toàn (không font, không CDN ngoài).
- Định dạng cột giữ JSON. Số đo ở T6.11 không cho lý do để đổi: `tree.json` 3,48 MB ở 35 nghìn tip và 10,05 MB ở 100 nghìn tip, khung hình đầu 313 ms và 464 ms (máy cục bộ, chưa nén). Xét lại nếu phép đo trên mạng chậm cho kết quả khác.
- Tài khoản do admin tạo (CLI); có bảng `audit_log` đơn giản.
- Mẫu nộp hiện ngay với nhãn "tạm" sau khi qua kiểm tra chất lượng; admin có nút ẩn. Mỗi lần nộp một chuỗi.
