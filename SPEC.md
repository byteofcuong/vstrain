# Spec: VStrain

Đặc tả này là nguồn sự thật về "xây cái gì và thế nào là xong". Nó được suy ra từ plan đã duyệt ngày 2026-10-12 và từ số đo trong `D:\nextstrain\do-dac\`. Khi quyết định thay đổi, sửa file này trước rồi mới sửa mã.

## Objective

Một webapp giám sát bộ gen mầm bệnh cho Việt Nam, có tính năng lõi như Nextstrain (cây phát sinh loài theo thời gian, bản đồ, lọc và tô màu), nhưng thiết kế cho **vận hành liên tục** thay vì công bố theo lô.

Người dùng:
- **Khách:** xem dataset, cây, bản đồ; tra cứu mẫu.
- **Người nộp** (phòng xét nghiệm): nộp chuỗi kèm metadata, thấy mẫu của mình trên cây trong vòng chưa tới một phút.
- **Admin:** theo dõi job, chạy build, sửa địa danh chưa khớp.

Mục tiêu ban đầu là năm vấn đề đã đo được ở Nextstrain đều được xử lý và đo lại được (mục Success Criteria). Đọc lại sau review 2026-11-17 (`docs/KET-QUA.md`, mục "Đọc lại sau review"): ba vấn đề được giải (3 viewer ở cây lớn, 4 địa danh, 5 tên mẫu và tham số), một được né bằng tip tạm (1: dựng cây vẫn mất 6–22 phút; mẫu mới có vị trí ước lượng sau vài giây), một bị bỏ để đổi lấy đúng khoa học (2: từ P24 cây dựng bằng chính workflow của Nextstrain, nên gióng lại mỗi lần; ADR-011). VStrain là lớp vận hành và dữ liệu cho phòng xét nghiệm trong nước, đặt trên phần khoa học không đổi của Nextstrain; không phải một Nextstrain nhanh hơn.

## Capability map

| Module id | Trách nhiệm | Phụ thuộc | Mốc trong plan |
|---|---|---|---|
| `platform` | Repo, Docker Compose, kết nối DB, health check, khung test | — | M0 |
| `geo` | Đơn vị hành chính (63 tỉnh, 34 đơn vị, vùng), tên thay thế, chuẩn hoá địa danh | `platform` | M1 |
| `samples` | Bản ghi mẫu và chuỗi, nạp GenBank hằng ngày từ nguồn Nextstrain công bố, API tra cứu | `platform`, `geo` | M1, P25 |
| `job-queue` | Hàng đợi job trong PostgreSQL, worker, gọi công cụ ngoài an toàn | `platform` | M2 |
| `build` | Chọn mẫu theo dataset, chạy workflow dựng cây của Nextstrain đã chép vào repo (`vendor/`), publish file build | `samples`, `job-queue` | M2, P24 |
| `viewer` | Danh sách dataset, cây Canvas, lọc, tô màu, tooltip, song ngữ | `build` | M3 |
| `map` | Bản đồ tô màu theo tỉnh, chuyển bộ 63/34 | `viewer`, `geo` | M4 |
| `accounts` | Đăng nhập, phiên, vai trò | `platform` | M5 |
| `submission` | Nộp mẫu, QC, đặt mẫu tạm vào cây, hiển thị tip tạm | `accounts`, `samples`, `job-queue`, `build`, `viewer` | M5 |
| `operations` | Lịch build, trang theo dõi job, trang sửa địa danh | `job-queue`, `build`, `geo`, `accounts` | M6 |
| `signals` | Tín hiệu giám sát: cặp (tỉnh, dòng) xuất hiện lần đầu, mẫu nộp trên cành dài; đường đọc theo phòng | `build`, `submission`, `geo` | P75 |
| `reports` | Báo cáo theo tỉnh × tuần ISO, dòng đang lưu hành, in A4 và tải TSV | `signals`, `samples`, `geo` | P76 |
| `evaluation` | Đo lại năm chỉ số, README, bảng kết quả | tất cả | M7 |

Thứ tự xây: `platform` → `geo` → `samples` → `job-queue` → `build` → `viewer` → `map` và `accounts` → `submission` → `operations` → `evaluation`.

Mỗi module có đặc tả riêng ở `specs/SPEC-<module id>.md`, viết ngay trước khi bắt đầu module đó. Ba module đầu đủ nhỏ nên chung một đặc tả, `specs/SPEC-nen-tang.md`.

Hai module cuối bảng không thuộc mốc nào của plan gốc: chúng là hai việc Nextstrain không làm, thêm sau khi ứng dụng đã ngang Nextstrain (`specs/SPEC-tin-hieu-giam-sat.md`, `specs/SPEC-bao-cao-tinh-tuan.md`). Thứ tự các phase đã làm sau mốc M7 nằm ở `do-dac/tasks/todo.md` (ngoài repo); đặc tả của từng phase nằm trong `specs/`.

## Tech Stack

| Thành phần | Chọn | Ghi chú |
|---|---|---|
| Backend | Python ≥ 3.11, FastAPI, SQLAlchemy 2, Alembic, psycopg 3 | API chạy trên `python:3.12-slim`; worker chạy trong image dẫn xuất từ `nextstrain/base:build-20260930T105229Z` (Python 3.11) |
| Cơ sở dữ liệu | PostgreSQL 16 | Kiêm hàng đợi job (`FOR UPDATE SKIP LOCKED`) |
| Công cụ sinh học | Augur 34.1.4, Nextclade 3.24, IQ-TREE 3.0.1, TreeTime 0.12.1 | Đúng phiên bản đã đo |
| Frontend | React 19, TypeScript, Vite, Zustand | Cây vẽ bằng Canvas, bản đồ vẽ bằng SVG; không dùng thư viện bản đồ (ADR-007) |
| Triển khai | Docker Compose trên một máy; nginx 1.28 là cổng vào (`http://127.0.0.1:8080`) | HTTPS tuỳ chọn qua `deploy/docker-compose.https.yml` (`https://127.0.0.1:8443`, chứng chỉ tự ký); chưa lên server |

Lý do của từng lựa chọn lớn được ghi thành ADR trong `docs/decisions/`.

## Commands

Chạy từ thư mục gốc của repo (`D:\nextstrain\webapp`), bằng Git Bash hoặc PowerShell.

```
Khởi động:      docker compose -f deploy/docker-compose.yml up -d --build
Dừng:           docker compose -f deploy/docker-compose.yml down
Test (tất cả):  docker compose -f deploy/docker-compose.yml run --rm api pytest
Test (một file): docker compose -f deploy/docker-compose.yml run --rm api pytest tests/test_health.py
Lint:           docker compose -f deploy/docker-compose.yml run --rm api ruff check .
Format (kiểm):  docker compose -f deploy/docker-compose.yml run --rm api ruff format --check .
Health:         curl -s http://127.0.0.1:8000/api/health
Khởi tạo DB:    docker compose -f deploy/docker-compose.yml run --rm init
Nhập GenBank:   docker compose -f deploy/docker-compose.yml run --rm api python -m app.cli import-genbank --metadata /data/genbank-dengue/metadata_all.tsv --sequences /data/genbank-dengue/sequences_all.fasta
Báo cáo địa danh: docker compose -f deploy/docker-compose.yml run --rm api python -m app.cli geo-report
Test cần công cụ sinh học: docker compose -f deploy/docker-compose.yml run --rm worker pytest -m tools
Xếp một job:    docker compose -f deploy/docker-compose.yml run --rm api python -m app.cli enqueue tool_versions
Xem một job:    docker compose -f deploy/docker-compose.yml run --rm api python -m app.cli job 1
Log của worker: docker compose -f deploy/docker-compose.yml logs -f worker ingest
Tạm dừng lịch:  docker compose -f deploy/docker-compose.yml exec api python -m app.cli schedule-hold --minutes 30 --reason "bảo trì"   (gỡ: schedule-release; trên trang /admin/datasets cũng làm được; xem specs/SPEC-tam-dung-lich.md, specs/SPEC-bao-hong.md. Tắt hẳn lịch dựng cây: VS_BUILD_SCHEDULE=off, như stack e2e)
Tạo tài khoản:  docker compose -f deploy/docker-compose.yml exec api python -m app.cli create-user --email ten@donvi.vn --name "Tên hiển thị" --role submitter --lab "Tên phòng"   (phòng chưa có thì tạo; mẫu thuộc về phòng, specs/SPEC-quyen-lab.md)
Sao lưu ngay:   docker compose -f deploy/docker-compose.yml run --rm backup sh /opt/vstrain/backup.sh once
Diễn tập khôi phục: docker compose -f deploy/docker-compose.yml run --rm backup sh /opt/vstrain/backup.sh drill
Test sao lưu:   docker compose -f deploy/docker-compose.yml run --rm backup sh /opt/vstrain/test-backup.sh
```

Có hai worker: `worker` nhận mọi loại job; `ingest` ở làn nhanh (`python -m app.scheduling.worker --lane fast`): kiểm tra mẫu vừa nộp, publish lại một build, gắn lại tip tạm, để các việc đó không phải chờ một lần dựng cây đang chạy (Phase 56). `worker` còn tự xét lịch build của các dataset mỗi phút (ADR-010), xếp việc nạp GenBank mỗi ngày một lần sau `VS_INGEST_HOUR_UTC` (mặc định 20 giờ UTC; lỡ giờ thì nạp bù ở lượt xét đầu tiên sau đó; `specs/SPEC-ingest-genbank.md`) và, lúc rảnh, dọn thư mục làm việc cũ, phiên đăng nhập hết hạn, nhật ký quá hạn (`VS_AUDIT_RETENTION_DAYS`, mặc định 365), bản publish đã bị thay thế và build cũ (`VS_PUBLICATION_RETENTION_DAYS`, mặc định 7; `VS_KEEP_BUILDS`, mặc định 5; xem `specs/SPEC-operations.md`). Chỉ chạy một worker chung. Mỗi worker ghi dấu hiệu còn sống theo vai (`worker_presence`); `/api/health` báo `degraded` và trả 503 khi một vai im quá 5 phút hoặc một vai được chờ (`VS_EXPECTED_WORKERS`, mặc định `all;fast`) vắng mặt; healthcheck của container dùng `/api/health/live`. Trang admin có băng cảnh báo (`GET /api/admin/alerts`: worker vắng, job hỏng, việc chờ lâu, lần nạp, sao lưu, lịch tạm dừng; `specs/SPEC-bao-hong.md`).

Service `backup` (image `postgres:16`) sao lưu database và thư mục bản dựng mỗi ngày vào `backups/`, giữ `VS_BACKUP_KEEP_DAYS` ngày (mặc định 14); khôi phục chỉ vào database tên `*_restore`. Chi tiết: README, mục "Sao lưu và khôi phục", và `specs/SPEC-operations.md`.

Bộ test đầy đủ chạy được ở cả hai image. Trong image `api` (Python 3.12) các test đánh dấu `tools` tự bỏ qua; trong image `worker` (Python 3.11, có Augur, Nextclade, IQ-TREE) chúng chạy thật.

Trong Git Bash, lệnh có đường dẫn kiểu `/data/...` phải đặt `MSYS_NO_PATHCONV=1` ở trước, nếu không Git Bash đổi nó thành đường dẫn Windows. PowerShell không cần.

`init` chạy migration rồi nạp dữ liệu địa danh (`python -m app.cli init-db`); nó cũng tự chạy mỗi lần khởi động và chạy lại bao nhiêu lần cũng được. Test dùng database riêng `vstrain_test`, được tạo lại ở đầu mỗi phiên test.

### Frontend

Chạy trong `frontend/`, bằng Node 24 portable (không dùng Node của máy). Trong Git Bash: `export PATH="/d/nextstrain/do-dac/tools/node24:$PATH"`; trong PowerShell: `$env:PATH = "D:\nextstrain\do-dac\tools\node24;$env:PATH"`.

```
Cài:            npm install
Chạy khi phát triển: npm run dev        (http://127.0.0.1:5173, chuyển /api và /builds sang backend ở cổng 8000)
Test logic:     npm run test            (vitest)
Kiểm tra kiểu:  npm run typecheck
Lint và format: npm run lint            (eslint và prettier --check)
Build:          npm run build
Fixture e2e:    node e2e/fixture.mjs build   (một lần; stack riêng `vstrain-e2e`, xem specs/SPEC-e2e-co-lap.md)
Test đầu-cuối:  npm run e2e             (Playwright trên stack riêng của test, tự khôi phục từ snapshot)
Test qua nginx: npm run e2e:web         (cùng bộ test, cộng kiểm tra của nginx của stack riêng; tự dựng `dist-e2e`;
                                         test cuối dùng hết lượt đăng nhập của máy, nên chờ một phút trước lần chạy kế tiếp)
Test bản HTTPS: npm run e2e:https       (bản HTTPS của stack riêng; cần chứng chỉ trong `deploy/certs/`)
Dựng bản đồ:    npm run build:map       (ghi lại src/map/vn-map.json; chạy khi file đường biên hoặc file seed địa danh đổi)
```

Test đầu-cuối tự build frontend vào `dist-e2e` rồi phục vụ bản build ở cổng 4173 (cổng này phải đang trống), nên nó thử đúng thứ sẽ được triển khai; `dist` của stack phát triển không bị đụng tới. Khi một lần chạy thất bại, đọc lỗi và thư mục `test-results/` trước khi chạy lại: lần chạy sau xoá chúng. Phiên bản `@playwright/test` được ghim đúng 1.60.0; Chromium của nó cài bằng `node node_modules/playwright/cli.js install chromium`.

### Bản triển khai trên máy

`docker compose ... up -d` bật thêm service `web` (nginx) ở `http://127.0.0.1:8080`: đây là địa chỉ để dùng webapp. Nó phát `frontend/dist`, nên phải chạy `npm run build` trước; chưa build thì trang trả 404. Build lại frontend không cần khởi động lại nginx. Sửa `deploy/nginx.conf` hay các file trong `deploy/nginx/` thì nạp lại bằng `docker compose -f deploy/docker-compose.yml exec web nginx -s reload`. Lý do của cấu hình ở `docs/decisions/ADR-006-*.md`.

Bản HTTPS: `sh deploy/make-dev-cert.sh` (một lần) rồi `docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.https.yml up -d`. nginx khi đó đọc `deploy/nginx-https.conf.template`; phần dùng chung với bản HTTP nằm ở `deploy/nginx/http.conf` (cấp `http`) và `deploy/nginx/site.conf` (thân của `server`). Cổng 8080 chỉ còn chuyển hướng, nên `npm run e2e:web` chỉ chạy được sau khi bật lại stack không kèm file HTTPS.

## Project Structure

```
SPEC.md               → đặc tả tổng (file này)
specs/                → đặc tả từng module
docs/decisions/       → ADR: lý do của các quyết định kiến trúc
deploy/               → docker-compose.yml, Dockerfile, nginx.conf (service `web`)
backend/app/          → mã backend, mỗi module một gói con (geo/, samples/, ...)
backend/app/pathogens/ → cấu hình mầm bệnh: <id>/pathogen.toml (reference cho mẫu nộp, workflow, dataset mặc định)
backend/migrations/   → migration Alembic
backend/tests/        → pytest
frontend/             → React: src/tree (cây, tip tạm), src/map (bản đồ), src/submit (form nộp mẫu), src/components, e2e
frontend/map-data/    → hai file đường biên và nguồn, giấy phép của chúng (NGUON.md)
frontend/scripts/     → script dựng file hình học của bản đồ
vendor/               → workflow của Nextstrain chép vào repo ở commit đã ghim (VENDORED.md, SHA256SUMS); gắn chỉ đọc vào /srv/vendor
data/                 → dữ liệu cục bộ và file build; không đưa vào git
```

## Code Style

Tên bằng tiếng Anh; docstring và comment bằng tiếng Việt, chỉ giải thích lý do. Có type hint. Hàm ngắn, làm một việc.

```python
def place_key(raw: str) -> str:
    """Khoá so khớp địa danh: bỏ dấu, chữ thường, bỏ tiền tố hành chính, chỉ giữ chữ và số.

    "Tỉnh Đắk Lắk", "Dak Lak" và "DAKLAK" đều cho "daklak".
    """
    tokens = _strip_admin_words(_ascii_tokens(raw))
    return "".join(tokens)
```

- Python: `ruff` (lint và format), dòng tối đa 120 ký tự.
- SQL đi qua SQLAlchemy; thay đổi schema đi qua migration.
- Gọi công cụ ngoài bằng danh sách đối số, không bao giờ qua shell.
- Tên test mô tả hành vi: `test_place_key_ignores_diacritics_and_spacing`.

## API conventions

- JSON và tham số truy vấn dùng camelCase (`dateFrom`, `internalId`); mã Python dùng snake_case, chuyển đổi nằm ở lớp `ApiModel`.
- Mọi lỗi có một dạng: `{"error": {"code": "SAMPLE_NOT_FOUND", "message": "...", "details": [{"field": "...", "message": "..."}]}}`. `code` dành cho máy, giao diện dịch theo mã này; `details` chỉ có ở lỗi 422. Một mục của `details` có thể kèm `code` riêng của nó (ví dụ `SEQUENCE_TOO_SHORT`), để giao diện dịch được từng lỗi của form. Một vài mã mang thêm trường riêng bên cạnh `code` và `message` (bổ sung sau mốc M7): `IDENTICAL_SEQUENCE` (409) có `matches` và `matchCount`, xem `specs/SPEC-submission.md`.
- Request ghi (POST, PUT, PATCH, DELETE) phải mang header `X-Requested-With`, khai `Content-Length`, và thân không quá 4 MB; không thì bị từ chối trước khi thân được đọc (403, 411, 413).
- Endpoint danh sách luôn phân trang: `{"items": [...], "total": n, "limit": l, "offset": o}`, `limit` tối đa 500.
- Thay đổi về sau chỉ thêm trường, không đổi nghĩa hay kiểu của trường đã có.
- Tài liệu tự sinh: `http://127.0.0.1:8000/api/docs`.

## Testing Strategy

- **Quy trình:** viết test thất bại trước, rồi viết mã cho nó qua (red → green → refactor).
- **Unit (phần lớn):** hàm thuần như chuẩn hoá địa danh, phân tích ngày, chuyển định dạng cây. Không I/O.
- **Tích hợp:** API và truy vấn chạy với PostgreSQL thật trong container (database riêng cho test); không mock DB.
- **Pipeline:** chạy công cụ thật (Nextclade, Augur) trên bộ dữ liệu nhỏ vài chục chuỗi, trong image worker.
- **Đầu-cuối:** Playwright, chỉ cho các luồng chính (xem dataset; nộp mẫu → tip tạm → build).
- **Hiệu năng:** harness đo riêng, không nằm trong bộ test chặn commit.

## Boundaries

- **Luôn làm:** chạy test và lint trước mỗi commit; mỗi lát cắt được kiểm chứng lúc chạy thật; pipeline chỉ thấy mã nội bộ của mẫu; thay đổi schema có migration; chuỗi hiển thị đi qua lớp dịch.
- **Hỏi trước:** cài thêm dependency hoặc image ngoài danh sách đã duyệt; tải bộ dữ liệu ngoài (đường biên tỉnh); đổi công nghệ; migration làm mất dữ liệu; xoá volume dữ liệu; đổi cấu hình máy.
- **Không bao giờ:** push lên remote khi chủ repo chưa bảo; commit secret hoặc file dữ liệu; đưa chuỗi do người dùng nhập vào shell; tắt hoặc xoá test để bộ test qua; sửa file trong `D:\nextstrain\repos\`.

## Definition of Done (áp cho mọi task)

- Tiêu chí nghiệm thu của task đều đạt, đã kiểm chứng lúc chạy thật.
- Hành vi mới có test, và test đó đã từng thất bại trước khi có mã.
- Toàn bộ test qua; lint và format qua.
- Task có commit riêng; kết quả nghiệm thu ghi vào đặc tả của module.
- Quyết định kiến trúc mới hoặc giao diện công khai mới được ghi lại (ADR hoặc SPEC).

## Success Criteria

Ngưỡng dưới đây suy từ số đo baseline; cột cuối ghi nguồn.

| # | Tiêu chí | Ngưỡng | Baseline đã đo |
|---|---|---|---|
| 1 | Nộp một genome hợp lệ vào dataset ≤ 5000 tip, tip tạm hiện trên cây | ≤ 30 giây từ lúc nộp | Dựng lại toàn bộ: 2020 s. Baseline đúng hơn (P65): `nextclade run --input-tree` chạy tay, 0,36 s trên cây DENV1 1.733 tip; VStrain chạy đúng lệnh đó, phần thêm là vòng đời của mẫu |
| 1b | Mẫu đặt tạm có hàng xóm gần nhất trùng với cây dựng lại | ≥ 85% | Prototype A: 88–91% (trần 94–97%) |
| 2 | Build không chạy lại bước gióng hàng; thời gian từng bước được ghi | Build N = 2000 không chậm hơn 771 s. **Bỏ từ P24** (ADR-011): cây dựng bằng workflow của Nextstrain, gióng lại mỗi lần; chỉ còn "thời gian từng bước được ghi" | P1: 771 s, trong đó `align` 72 s |
| 3 | Dataset 35k tip: thời gian tới khung hình đầu | ≤ 1 giây | Auspice 4,44 s; prototype B 0,44 s |
| 3b | Dataset 35k tip: lọc hoặc đổi màu | ≤ 100 ms main thread bận | Auspice 1971–2879 ms |
| 3c | Hover và click vào tip cho đúng mẫu | Có | Prototype B chưa có |
| 4 | 4.305 bản ghi dengue Việt Nam: gán được tỉnh | ≥ 781 bản ghi (18,1%) | Nextstrain: 88 (2,0%) |
| 4b | Gán được tỉnh hoặc vùng | 2.306 bản ghi (53,6%), tức mọi giá trị không trống | — |
| 4c | 331 cách viết của 63 tỉnh ra đúng tỉnh | ≥ 95% | Augur ra đúng tỉnh 245/331 (74%), khi bỏ qua khác biệt dấu và dấu cách; trong đó luật của Augur chỉ đổi 30 giá trị, phần còn lại vốn đã đúng tên (một định nghĩa, thống nhất ở P65) |
| 5 | Mẫu tên "Hà_Nội/01/2024" đi trọn luồng nộp và build | Qua | `augur tree` thoát mã 2 |
| 5b | Chuỗi tấn công trong tham số không được thực thi | Không tạo file, job bị từ chối | `--tree-builder-args` thực thi lệnh |

Trần của tiêu chí 4 và 4b do chính dữ liệu quyết định: 1.999 bản ghi để trống địa danh.

## Assumptions

1. Tên sản phẩm là "VStrain" (ADR-014; trước 2026-10-28 là một tên tạm).
2. Chạy trên một máy bằng Docker Compose; chưa triển khai lên server. HTTPS là tuỳ chọn, mới thử với chứng chỉ tự ký.
3. Pathogen đầu tiên là dengue; mỗi đích của workflow (serotype hoặc cả bốn, nhân genome hoặc gen E) là một dataset (Phase 23).
4. Chỉ bản ghi có ít nhất `min_length` vị trí A, C, G, T mới vào build (genome 5.000, gen E 1.000, theo workflow của Nextstrain; Phase 24); bản ghi ngắn hơn vẫn được lưu và tra cứu. Mẫu nộp theo cùng ngưỡng từ Phase 54: nhận từ 1.000 nt, là genome từ 5.000 vị trí A, C, G, T hoặc gen E phủ từ 90% (`specs/SPEC-gen-e.md`); trước đó mẫu nộp phải có 10.000 vị trí đọc được sau khi gióng.
5. Giao diện mặc định tiếng Việt, có tiếng Anh; trình duyệt desktop hiện đại; chưa tối ưu cho điện thoại.
6. Dữ liệu công khai, trừ mẫu nộp chưa công bố (Phase 38, ADR-012): chỉ thành viên của phòng xét nghiệm đã nộp và admin thấy mẫu đó. Từ Phase 58 mẫu thuộc về phòng, không thuộc về một tài khoản (`specs/SPEC-quyen-lab.md`): một tài khoản thuộc đúng một phòng, không có vai trò riêng trong phòng.
7. Mã đơn vị hành chính là mã nội bộ (`vn63:dak-lak`) cho tới khi đối chiếu danh mục chính thức.
8. Commit sau mỗi lát cắt trên nhánh `feature/*`, gộp vào `main` khi module qua checkpoint. Repo có trên GitHub (`byteofcuong/vstrain`) từ 2026-10-13; push do chủ repo quyết định.

## Open Questions

1. ~~Tên chính thức của dự án.~~ *Đã quyết (2026-10-28, ADR-014): VStrain.*
2. Các ngưỡng ở Success Criteria có đúng với kỳ vọng của bạn và của giảng viên hướng dẫn không.
3. (`accounts`) Ai được tạo tài khoản: chỉ admin, hay cho tự đăng ký?
4. ~~(`submission`) Mẫu nộp qua web hiện công khai ngay khi đạt QC, hay cần admin duyệt?~~ *Đã quyết (2026-10-27, ADR-012): mẫu nộp chưa công bố cho tới khi người nộp hoặc admin công bố nó.*
5. (`geo`, `map`) Nguồn mã tỉnh chính thức và nguồn đường biên có giấy phép mở.
6. (`geo`) Vùng của 34 đơn vị mới: cách chia sáu vùng đã đổi sau sáp nhập, cần nguồn chính thức. Hiện đơn vị bộ 34 chưa được gán vùng.

### Quyết định cho các câu hỏi mở của mốc M3 (áp dụng tới khi đổi)

- Build frontend bằng Node 24 portable trên máy; chạy được offline hoàn toàn (không font, không CDN ngoài).
- Định dạng cột giữ JSON. Số đo ở T6.11 không cho lý do để đổi: `tree.json` 3,48 MB ở 35 nghìn tip và 10,05 MB ở 100 nghìn tip, khung hình đầu 313 ms và 464 ms (máy cục bộ, chưa nén). Xét lại nếu phép đo trên mạng chậm cho kết quả khác.
- Tài khoản do admin tạo (CLI); có bảng `audit_log` đơn giản.
- Mẫu nộp hiện ngay với nhãn "tạm" sau khi qua kiểm tra chất lượng; admin có nút ẩn. Mỗi lần nộp một chuỗi. *Đã đổi: từ Phase 36 nộp tới 20 chuỗi một lần; từ Phase 38 (ADR-012) mẫu nộp chưa công bố cho tới khi được công bố.*
