# Spec: test đầu-cuối trên stack riêng (Phase 51)

Trạng thái: **xong** (2026-11-17).

## Vấn đề

Test đầu-cuối chạy trên database phát triển và lịch thật:

- Test nộp mẫu, test quản trị ghi vào database `vietstrain`, rồi tự dọn. Lượt chạy hỏng giữa chừng để lại dữ liệu thử.
- Lịch dựng cây xét mỗi phút. Phase 44 từng gặp cây có mẫu thử được công bố làm bản hiện hành. Phase 46 phải tạm dừng lịch trong lúc test, và test từ chối chạy khi có job dựng cây đang chờ.
- `npm run e2e` dựng lại `frontend/dist`, chính thư mục mà nginx của stack đang phát. Một lượt mutation còn để lại bản build từ mã mutant.
- Kết quả của test phụ thuộc vào dữ liệu GenBank của ngày hôm đó.

Ngoài ra (C1): khi tải `manifest.json` hoặc `tree.json` lỗi, trang trắng hoàn toàn, vì một hook nằm sau lệnh `return` sớm và ứng dụng không có ErrorBoundary.

## Thiết kế

- **Stack riêng:** project Compose `vstrain-e2e`, chạy bằng `deploy/docker-compose.yml` cộng `deploy/docker-compose.e2e.yml`.
  - Database và volume riêng: tên DB và user là `vstrain_e2e`; volume của project tự tách.
  - Thư mục `data-e2e/` thay cho `data/`. Nguồn GenBank của stack chính được gắn chỉ đọc vào `/srv/sources`.
  - Cổng: api 18000, web 18080. DB không mở cổng ra máy.
  - Một worker, không có `ingest` và `backup` (profile `main-only`), vì RAM máy thấp.
  - `VS_BUILD_SCHEDULE=off` (setting mới; stack chính để mặc định `on`), `VS_INGEST_HOUR_UTC=""`, `VS_EXPECTED_WORKERS=all`.
  - Frontend của test dựng vào `frontend/dist-e2e`; nginx của stack e2e phát thư mục đó.
- **Fixture** (`backend/e2e/`, chạy bằng `python -m e2e.fixture`):
  - Danh sách accession cố định trong repo: `backend/e2e/accessions/dengue.txt`, `measles.txt`. Danh sách do lệnh `choose` sinh một lần từ nguồn đã tải, theo luật tất định.
  - Lệnh `load` đọc bản nguồn mới nhất trong `/srv/sources` (`augur read-file`) và chỉ giữ các accession trong danh sách.
  - Genome DENV1 của Việt Nam lấy theo loại địa danh (Nha Trang, Red River Delta, South, trống) và chỉ cần biết năm (`2006-XX-XX` được nhận, như nguồn GenBank): mẫu có ngày đủ của Việt Nam chỉ ở Khánh Hòa, nên bản đồ của fixture sẽ chỉ có một tỉnh. Mẫu bối cảnh và chuỗi gen E cần ngày đủ.
  - Nạp bằng `import_genbank`, như job nạp GenBank.
  - Đặt trần 150 mẫu cho `dengue-denv1` và `dengue-denv1-e`, để còn genome nằm ngoài cây.
  - Dựng thật `dengue-denv1`, `dengue-denv1-e`, `measles-n450` bằng workflow. Cây SARS-CoV-2 là một cây nhỏ tự sinh, publish với dòng tip giả, vì workflow ncov cần mạng.
  - `load` từ chối chạy khi database không phải `vstrain_e2e`.
- **Snapshot và khôi phục** (`frontend/e2e/fixture.mjs build|restore`, chạy bằng Node trên máy):
  - `build`: bật stack e2e, nạp fixture, chờ các job dựng cây xong, rồi chụp snapshot: `pg_dump -Fc` và bản chép `data-e2e/builds`, ở `data-e2e/snapshot/`.
  - `restore`: dừng api và worker; xoá và tạo lại database; `pg_restore` đọc từ stdin; chép lại `builds`; chạy `init-db` (migration mới, nếu có, chạy trên dữ liệu cũ); bật lại.
  - `restore` chạy trong `globalSetup` của Playwright, nên mỗi lượt e2e bắt đầu từ cùng một trạng thái.
  - Mọi lệnh đi qua một hàm duy nhất, hàm này từ chối khi project không phải `vstrain-e2e`.
  - Không dùng `docker exec … sh -c`. Xoá thư mục bằng `fs.rm` với đường dẫn cố định.
- **Test dùng chung một nguồn cấu hình** (`frontend/e2e/stack.mjs`): tham số Compose, tên DB, địa chỉ api, web, https.
  - `vite.config.ts` đọc `VS_BACKEND` (mặc định cổng 8000, như cũ); Playwright truyền cổng 18000.
- **C1:**
  - đưa hook lên trước `return` sớm trong `DatasetView.tsx`;
  - thêm `ErrorBoundary` ở gốc ứng dụng, có lời báo và nút tải lại.

Khác plan: không đưa giá trị của `docker-compose.yml` ra biến. File override đủ cho stack e2e; bản triển khai có file riêng ở Phase 64.

## Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm chứng |
|---|---|---|
| E1 | Chạy toàn bộ e2e không đổi số dòng `job`, `build`, `sample`, `app_user` của database `vietstrain`, và không đổi danh sách `data/builds` | đếm trước và sau |
| E2 | `npm run e2e` và `npm run e2e:web` qua trên stack e2e, kể cả khi stack chính đang dựng cây | chạy thật; ghi RAM |
| E3 | `node e2e/fixture.mjs build` dựng fixture từ đầu bằng một lệnh, dưới 10 phút; `restore` dưới 1 phút | đo |
| E4 | Tải manifest hoặc cây lỗi (404, mất mạng, JSON sai định dạng) thì hiện lời báo, không trắng trang | e2e `errors.spec.ts`; mutation |
| E5 | Lịch dựng cây tắt được bằng `VS_BUILD_SCHEDULE=off`; lịch nạp vẫn được xét | pytest `test_schedule.py` |
| E6 | Lớp chặn từ chối mọi lệnh nhắm vào project khác `vstrain-e2e`, và `load` từ chối database khác `vstrain_e2e` | vitest `e2e/stack.unit.ts`; pytest |

## Kết quả

| # | Kết quả |
|---|---|
| E1 | đạt: trước và sau cả bộ e2e (và sau lượt mutation có mutant G05), database `vietstrain` giữ nguyên số tài khoản, lần nộp, mẫu, `audit_log`, `schedule_hold`, `sample_placement`. Job và build mới đều do lịch của chính stack phát triển tạo (dựng lại cây sau lần nạp GenBank) |
| E2 | đạt: `npm run e2e` 140 qua, 1 bỏ qua (5,3 phút); `npm run e2e:web` 149 qua, 1 bỏ qua (4,2 phút); `npm run e2e:https` 3 qua; chạy với `--workers=1` trong lúc stack phát triển dựng cây SARS-CoV-2. RAM: stack e2e khoảng 350 MiB (api 85–210, db 52, web 12, worker 75 MiB), worker của stack phát triển 3,2 GiB, máy còn trống 0,4–1,0 GB |
| E3 | đạt: `node e2e/fixture.mjs build` 187 giây (253 accession dengue, 50 sởi; dựng thật ba cây); `restore` 12–14 giây |
| E4 | đạt: `errors.spec.ts` (manifest 404, mất mạng khi tải cây, manifest sai `format`, lỗi khi vẽ trang) |
| E5 | đạt: `test_schedule.py`, `test_worker.py` |
| E6 | đạt: `e2e/stack.unit.ts`, `test_e2e_fixture.py` |

Kiểm chứng trên mã cuối: pytest api 1.272 qua, 15 bỏ qua; worker 1.287; `ruff` sạch; vitest 717; typecheck và lint sạch. Mutation 13/13 bị bắt (lịch, lớp chặn, trang tới đúng API, trắng trang, thư mục job, đường dẫn ngắn).

Test bỏ qua là `frame.spec.ts` (cần cây gen E của DENV2, fixture không dựng).

## Điều cần biết

- Test viết cho dữ liệu của stack phát triển, chạy trên fixture nhỏ thì năm test hỏng vì dữ liệu. Đã sửa để test không dựa vào cỡ dữ liệu:
  - D4: `/dengue` của fixture không có `dengue-all`; test đi `/measles`. Đường dẫn ngắn nay ưu tiên cây đã có bản dựng (`resolveDataset`), như nextstrain.org chỉ chuyển tới dataset có thật.
  - X2 tách cây theo `country` (cây 150 tip có các clade liền khối).
  - Bản đồ cần hai tỉnh trở lên: mẫu Việt Nam có ngày đủ chỉ ở Khánh Hòa, nên fixture nhận mẫu Việt Nam có ngày chỉ biết năm (thêm Hà Nội và "South").
  - Animation chờ tới 20 giây cho ba giá trị khác nhau.
  - K4 kiểm clade to ra khi bấm, không đếm tip của cả cây (ở bố cục clock, tip ngoài clade nằm trong khung bao của clade vẫn hiện).
  - `deploy.spec.ts`: stack e2e có một worker.
- Khôi phục snapshot làm mã job đếm lại từ đầu, còn volume `/work` giữ thư mục `job-<id>` của lượt trước: job dựng cây mới hỏng vì `FileExistsError`. Khôi phục database thật từ bản sao lưu cũng gặp đúng lỗi này. Worker nay xoá thư mục cùng tên trước khi chạy job (chạy lại một job là tạo job mới, nên thư mục có sẵn không bao giờ là của chính job đó).
- `restore` dựng lại cả `api` và `web` với bộ file Compose của lượt chạy: bản HTTPS cần `VS_COOKIE_SECURE` ở api.
- Lượt e2e đầy đủ đầu tiên chạy khi `vite.config.ts` còn trỏ cứng cổng 8000: trang test gọi API phát triển, ghi 9 dòng `login_failed` vào `audit_log` của database phát triển (không có thay đổi nào khác). Từ đó `globalSetup` so danh sách build qua trang và qua API e2e, lệch thì dừng trước test đầu tiên (mutant G05).
- Đổi danh sách accession: chạy `python -m e2e.fixture choose`, rồi `node e2e/fixture.mjs build`.
