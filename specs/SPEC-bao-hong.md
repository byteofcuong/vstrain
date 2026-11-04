# Báo khi hỏng, và lịch chạy đúng (Phase 56)

## Objective

Lần review 2026-11-17 thấy hệ thống có thể ngừng phục vụ, ngừng nạp dữ liệu hay ngừng sao lưu mà không có gì báo (G4,
N2, I3; lúc review, `db`, `api`, `worker`, `web` đều không chạy). Cùng lần đó còn bốn lỗi của lịch và hàng đợi:

- **Đ1:** worker nhanh chỉ nhận `ingest_sample`, nên `publish_build` và `place_pending` (công bố mẫu, gắn lại tip tạm)
  chờ hết lần dựng cây đang chạy, 6–21 phút.
- **Đ2, B4:** mỗi phút lịch build tính lại tập mẫu của mọi dataset quá hạn mà đầu vào không đổi, trong lúc giữ
  `FOR UPDATE` các dòng `dataset_def`; không ai biết lần xét gần nhất ra sao.
- **B5:** lịch nạp chỉ mở từ giờ nạp tới hết ngày (UTC); máy tắt suốt khoảng đó thì mất lần nạp của ngày ấy.
- **B9:** máy ngủ giữa lúc dựng cây thì lúc thức dậy job còn sống bị đánh dấu hỏng, vì nhịp báo của nó chưa kịp chạy.

Thêm G12: tạm dừng lịch chỉ làm được bằng CLI.

Sau phase này:

- `/api/health` trả 503 khi hệ thống `degraded`; `/api/health/live` cho healthcheck của container.
- Trang admin có băng cảnh báo: worker vắng, job hỏng, việc chờ lâu, lần nạp quá hạn hay hỏng, sao lưu cũ, lịch tạm
  dừng.
- "Mẫu của tôi" nói khi việc kiểm tra mẫu lâu hơn thường lệ, và không còn ngừng tự cập nhật trong im lặng.
- Worker nhanh nhận cả `publish_build` và `place_pending`.
- Lượt xét lịch được lưu; dataset đã xét "không đổi" không bị tính lại mỗi phút.
- Lịch nạp bù lần đã lỡ.
- Một lần đồng hồ nhảy (máy ngủ) không làm hỏng job còn sống.
- Admin tạm dừng và gỡ tạm dừng lịch ngay trên trang.

Khoa học không đổi: không đụng `vendor/`, chọn mẫu, hash.

## Thiết kế

### `/api/health` và `/api/health/live` (N2)

- `/api/health` giữ nguyên nội dung trả về. Mã HTTP là 200 khi `status` là `ok`, 503 khi `degraded` (worker vắng hay
  im lặng, hoặc database không trả lời). Công cụ theo dõi chỉ cần đọc mã HTTP.
- `/api/health/live` trả 200 `{"status": "ok"}` khi tiến trình API trả lời được. Nó không đọc database và không nói gì
  về worker. Healthcheck của service `api` và lúc chờ stack e2e lên dùng đường này, để worker chết không làm container
  API bị coi là hỏng.

### Làn nhanh (Đ1)

- `app/jobs/worker.py` khai `FAST_LANE = {"ingest_sample", "publish_build", "place_pending"}`: việc có người đang chờ
  và chạy trong vài giây. Lệnh `python -m app.jobs.worker --lane fast` chỉ nhận các loại này, với vai `fast`.
- Service `ingest` chạy `--lane fast`. `VS_EXPECTED_WORKERS` mặc định thành `all;fast`.
- An toàn khi chạy song song với một lần dựng cây:
  - mọi lần publish lấy cùng một khoá advisory (`lock_for_publish`) tới khi commit;
  - publish một build cũ không lấy chỗ hiện hành của build mới hơn;
  - `place_pending` gắn lên build hiện hành lúc nó chạy, và lần publish build mới lại xếp một `place_pending` mới.
- Migration `0021` xoá dòng `worker_presence` của vai cũ `ingest_sample`. Không xoá thì vai đó im lặng và làm hệ thống
  `degraded` suốt một tuần, tới khi bị quên.

### Lưu lượt xét lịch (Đ2, B4)

- Bảng `schedule_check(dataset_id, checked_at, outcome, inputs_hash)`, một dòng cho mỗi dataset, cascade theo
  `dataset_def`. Mỗi lượt xét lịch build ghi đè dòng của từng dataset có lịch.
- `outcome` là một trong:
  - `queued`: đã xếp job;
  - `unchanged`: đầu vào như cây hiện hành;
  - `no_samples`: không có mẫu nào để chọn;
  - `too_soon`: chưa hết `build_interval_hours` kể từ lần thử gần nhất;
  - `waiting`: đã có job dựng cây chờ hay đang chạy;
  - `not_buildable`: workflow không có đích cho dataset.
- Dataset có lần xét gần nhất là `unchanged` hay `no_samples` trong vòng `RECHECK_AFTER` (60 phút) thì không tính lại
  tập mẫu. Lượt xét vẫn ghi `checked_at` mới với kết quả cũ. Một mẫu mới làm cây khác đi chậm nhiều nhất 60 phút so
  với trước; lịch dựng lại vốn đã tính bằng ngày.
- `GET /api/admin/schedule` thêm `checks`: mỗi dataset có `checkedAt` và `outcome`. Trang `/admin/datasets` hiện "Lần
  xét lịch: …" thành một dòng nhỏ dưới ô lịch của mỗi dataset (không thành cột riêng: bảng đã chật ở 390 px).

### Nạp bù (B5)

- Mốc của lịch nạp là lần gần nhất giờ nạp đã tới: hôm nay nếu đã qua giờ đó, không thì hôm qua. Ngoài ra lịch giữ như
  cũ: chưa có job nạp nào được tạo từ mốc (lùi thêm `interval_days − 1` ngày) thì xếp. Máy tắt từ 19 giờ tới 10 giờ
  sáng hôm sau (UTC) thì lượt xét đầu tiên lúc 10 giờ xếp lần nạp đã lỡ.

### Đồng hồ nhảy (B9)

- Nhịp báo của job và của worker đã lấy giờ `now()` của database từ trước (`queue.heartbeat`, `presence.report`).
  Chỗ hỏng là lúc máy thức dậy: giờ của database nhảy tới trước nhiều giờ, worker nào xét job bỏ dở (`fail_stale`)
  trước khi luồng nhịp của job kịp chạy (15 giây) sẽ đánh hỏng một job còn sống.
- Mỗi worker giữ một `SleepGuard`: ở mỗi lần xét job bỏ dở, nó so khoảng giờ database đã trôi với khoảng
  `time.monotonic()` đã trôi kể từ lần xét trước. Đồng hồ đơn điệu không chạy khi máy ảo bị dừng. Lệch quá
  `CLOCK_JUMP` (30 giây) thì coi là đồng hồ đã nhảy, và worker không đánh hỏng job nào trong `stale_after` (90 giây)
  kể từ lúc đó: đủ để nhịp của job còn sống chạy lại. Job thật sự bỏ dở bị đánh hỏng chậm hơn 90 giây.

### Băng cảnh báo cho admin (I3, G4)

`GET /api/admin/alerts` (chỉ admin) trả `items`, mỗi mục có `kind`, `level` (`error`, `warning`, `info`) và các giá
trị. Giao diện tự viết câu chữ theo `kind`.

| `kind` | Khi nào | Mức |
|---|---|---|
| `worker_silent` | Một vai im lặng quá 5 phút (như `/api/health`) | error |
| `worker_missing` | Một vai được chờ chưa từng báo, hoặc đã bị quên | error |
| `jobs_failed` | Có job hỏng trong 24 giờ qua mà chưa được chạy lại; kèm số job và mã job mới nhất | warning |
| `queue_slow` | Việc của làn nhanh chờ quá 10 phút, hay việc khác chờ quá 12 giờ; kèm làn, số giây, mã job | warning |
| `ingest_failed` | Lần nạp gần nhất của một mầm bệnh hỏng | warning |
| `ingest_stale` | Lịch nạp đang bật mà mầm bệnh chưa có lần nạp thành công nào trong `interval_days` ngày cộng 12 giờ | warning |
| `backup_stale` | Bản dump hay bản nén bản dựng mới nhất không phải của hôm nay hay hôm qua (UTC); cùng phép kiểm với `backup.sh status` | error |
| `schedule_held` | Lịch đang tạm dừng; kèm hạn và lý do | info |

- Ngày của bản sao lưu đọc từ tên file (`db/vietstrain-YYYYMMDD.dump`, `builds/builds-YYYYMMDD.tar.gz`) trong
  `VS_BACKUP_DIR`. Service `api` mount `../backups` chỉ đọc. Không đặt `VS_BACKUP_DIR` (stack e2e không sao lưu) thì
  không có cảnh báo này.
- Băng hiện ở đầu mọi trang admin, tự tải lại mỗi phút, mỗi cảnh báo một dòng, có link tới trang liên quan.

### "Mẫu của tôi" khi việc kiểm tra chậm (G4)

- Mẫu còn ở bước "Đang kiểm tra" quá 2 phút sau `submittedAt` thì dòng của nó có câu "Lâu hơn thường lệ". Câu nói
  việc này thường mất vài giây, mẫu vẫn được giữ, và nếu vẫn thế thì báo admin.
- Tự tải lại mỗi giây trong 60 lần đầu, rồi mỗi 15 giây, tới khi trang mở được 30 phút. Hết hạn đó trang hiện câu
  "đã ngừng tự cập nhật" và nút "Tải lại", không còn dừng trong im lặng.

### Tạm dừng lịch trên trang (G12)

- `POST /api/admin/schedule/hold` (`minutes` 1–120, `reason` 1–200 ký tự) và `DELETE /api/admin/schedule/hold`. Cả
  hai gọi đúng hàm của CLI (`hold_schedule`, `release_schedule`), và nhật ký ghi admin đã làm. Đang có tạm dừng với lý
  do khác thì lệnh mới thay nó, như CLI không có `--keep-other`.
- `/admin/datasets` có ô số phút (30, 60, 120), ô lý do, nút "Tạm dừng lịch"; khi đang tạm dừng thì có nút "Gỡ tạm
  dừng".

## Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| B1 | `/api/health` 200 khi `ok`, 503 khi `degraded` (vai im lặng, vai vắng, không có worker, database hỏng), nội dung như cũ; `/api/health/live` 200 cả khi database hỏng | pytest `test_health.py`, `test_presence.py` |
| B2 | Healthcheck của `api` và lúc chờ stack e2e dùng `/api/health/live`; stack chính lên với `api` healthy | chạy tay `docker compose ps`; e2e |
| B3 | `--lane fast` chỉ nhận ba loại của làn nhanh, vai `fast`; mặc định `VS_EXPECTED_WORKERS` là `all;fast`; `--lane` và `--only` không đi cùng nhau | pytest `test_worker.py` |
| B4 | Migration `0021` lên, xuống, lên lại; xoá dòng presence `ingest_sample`; model khớp schema | `test_migrations.py` |
| B5 | Mỗi lượt xét lịch ghi đúng `outcome` cho từng dataset; `unchanged`/`no_samples` trong 60 phút không gọi lại `select_samples`, quá 60 phút thì gọi | pytest `test_schedule.py` |
| B6 | Lịch nạp xếp lần đã lỡ khi xét trước giờ nạp của hôm nay; không xếp hai lần; `interval_days` của SARS-CoV-2 vẫn giữ | pytest |
| B7 | Đồng hồ nhảy: job còn sống không bị đánh hỏng trong 90 giây sau lần nhảy; job bỏ dở bị đánh hỏng sau đó; không nhảy thì như cũ | pytest (`SleepGuard` với đồng hồ giả, và worker thật) |
| B8 | `/api/admin/alerts`: từng `kind` ra đúng khi có và không ra khi không có; người khác 401/403 | pytest `test_alerts.py` |
| B9 | Băng cảnh báo hiện trên trang admin, đúng câu chữ cho từng `kind` | vitest, e2e `admin.spec.ts` |
| B10 | "Mẫu của tôi": câu "lâu hơn thường lệ" sau 2 phút; nhịp tải lại chậm dần; hết hạn thì có câu và nút "Tải lại" | vitest, e2e (`page.route`) |
| B11 | Tạm dừng và gỡ tạm dừng qua API và trang: kiểm như CLI, ghi nhật ký kèm admin; người khác 401/403 | pytest, e2e |
| B12 | 12 hash đầu vào y hệt | `hash_dau_vao.py` |

## Kết quả

Chạy ngày 2026-11-20 (giờ UTC còn là ngày 19-11), trên mã cuối.

| # | Kết quả |
|---|---|
| B1 | Đạt. `test_health.py`, `test_presence.py`: 200 khi `ok`; 503 khi vai im lặng, vai vắng, không có worker, database hỏng; `/live` 200 cả khi database hỏng. Stack thật: dừng `ingest`, sau 304 giây `/api/health` trả 503 với `fast: silent` |
| B2 | Đạt. Stack thật: container `api` vẫn `healthy` trong lúc `/api/health` trả 503; fixture e2e chờ `/api/health/live` |
| B3 | Đạt. `main(["--lane", "fast"])` cho vai `fast` và đúng ba loại job; `--lane` cùng `--only` thì lệnh từ chối; mặc định `all;fast`. Stack thật: `ingest` chạy `worker --lane fast`, `/api/health` có `all` và `fast` |
| B4 | Đạt. `test_migrations.py`; database phát triển lên `0021`, dòng presence `ingest_sample` đã xoá |
| B5 | Đạt. `test_schedule.py`: sáu kết quả, hash ghi khi đã tính; `unchanged`/`no_samples` không tính lại trước 60 phút, tới 60 phút thì tính và thấy mẫu mới; lịch tạm dừng không ghi gì. Stack thật: lượt đầu ghi 12 dòng `too_soon` (R1 dựng lúc 09:20 UTC ngày 19-11) |
| B6 | Đạt. Lỡ giờ nạp thì nạp bù lúc 10 giờ; không xếp lại trước giờ của hôm nay; nguồn bảy ngày một lần nạp bù một lần |
| B7 | Đạt. `SleepGuard` với đồng hồ giả (không nhảy, nhảy ba giờ, lệch 31 và 32 giây) và worker thật: job còn sống không bị đánh hỏng lúc 0 và 60 giây sau lần nhảy, bị đánh hỏng ở giây 91 |
| B8 | Đạt. `test_alerts.py` (19 ca) và `test_operations_api.py`. Stack thật: không có cảnh báo nào; dừng `ingest` thì có `worker_silent` của vai `fast` |
| B9 | Đạt. vitest `admin/alerts.test.ts`; e2e: băng cảnh báo ở cả bốn trang admin đếm đúng số job hỏng chưa chạy lại, link tới trang công việc |
| B10 | Đạt. vitest `submit/progress.test.ts`; e2e (`mine.spec.ts`, đồng hồ giả): câu "lâu hơn thường lệ" sau 5 phút, sau 31 phút thì có câu "đã ngừng tự cập nhật" và không còn request nào, nút "Tải lại" tải và bắt đầu lại |
| B11 | Đạt. pytest: giới hạn như CLI (8 ca bị từ chối), nhật ký ghi admin, gỡ khi không có gì thì không ghi; e2e: tạm dừng, băng cảnh báo nói, gỡ |
| B12 | Đạt. 12 hash tính bằng mã của `main` và bằng mã P56 trên cùng dữ liệu y hệt |

Kiểm chứng:

- pytest api 1.516 qua / 24 bỏ qua; worker 1.540 qua; `ruff check`, `ruff format --check` sạch.
- vitest 741; typecheck, lint sạch.
- `npm run e2e`: 138 qua, 1 hỏng (regex của test mới không cho khoảng trắng cuối thông báo; đã sửa), 7 test admin sau nó
  không chạy; chạy lại project `admin`: 11/11. `npm run build && npm run e2e:web` (mã cuối): 155 qua / 1 bỏ qua. Cả hai
  `--workers=1`.
- Mutation 36/37 (`do-dac/scripts/mutation/mutants_p56.py`): mutant "dataset vừa xếp job cũng không bị tính lại" là tương
  đương — lượt kế tiếp luôn ghi đè kết quả `queued` bằng `waiting` hay `too_soon`, nên kết quả đó không bao giờ là kết quả
  cũ được dùng lại.
- Test mới chạy trên mã cũ: 18 test hỏng, ba file không nạp được (module, model chưa có). Hai helper của giao diện viết
  cùng lúc với vitest của chúng; mutation bắt đủ.
- Xem ảnh tìm ra hai lỗi mà e2e chưa kiểm: câu "lâu hơn thường lệ" mang màu chữ phụ của bảng (rule `small` của bảng mạnh
  hơn); cột "Lần xét lịch" làm bảng chật thêm ở 390 px. Đã sửa (selector mạnh hơn; dòng nhỏ dưới ô lịch). Ảnh 1280 và
  390 px ở `do-dac/results/P56-bao-hong/anh/`.
- Sao lưu trước migration: `backups/db/vietstrain-truoc-p56-20261120.dump`.

## Điều cần biết

- Lần đầu chạy trên một máy mới (chưa có job nạp nào), lịch nạp xếp ngay ở lượt xét đầu tiên, không chờ tới 20 giờ UTC.
- Mẫu nộp làm cây khác đi được lịch thấy chậm nhiều nhất 60 phút (`RECHECK_AFTER`), cộng với `build_interval_hours`.
- Job thật sự bị bỏ dở mà đúng lúc đồng hồ nhảy thì bị đánh hỏng chậm hơn 90 giây. Worker mới khởi động không có mốc để
  so, nên lần xét đầu tiên của nó vẫn đánh hỏng ngay job im lặng.
- Một job nạp hỏng hiện ở cả hai cảnh báo: `jobs_failed` (đếm chung) và `ingest_failed` (nói mầm bệnh nào).
- Băng cảnh báo tự tải lại mỗi phút: sau khi tạm dừng hay gỡ tạm dừng trên trang lịch, băng chưa đổi ngay (câu tạm dừng
  ngay dưới tiêu đề thì đổi ngay).
- `/api/health` trả 503 khi `degraded`: công cụ nào trước đây coi 200 là "còn sống" thì phải đổi sang `/api/health/live`.
- Bảng "Mẫu của tôi" vẫn cuộn ngang ở 390 px (có từ P38); sửa ở P59.
