# Tạm dừng lịch trong lúc chạy e2e (Phase 46)

## Objective

Worker xét lịch mỗi 60 giây. Dataset nào có lần thử gần nhất cũ hơn `build_interval_hours` mà đầu vào đổi thì được xếp một job dựng cây. Test e2e nộp lô công bố mẫu thử, nên đầu vào đổi ngay giữa lượt chạy. Ngày 2026-10-28 (P44), lịch đã xếp hai job:
- job 949 công bố build 199 của `dengue-all-e` làm bản hiện hành, có một mẫu thử bên trong;
- bước dọn của test hỏng (khoá ngoại `build_sample`), để lại hai tài khoản thử.

Phase này cho phép **tạm dừng lịch trong một khoảng có hạn**; e2e tự đặt lúc bắt đầu và tự gỡ lúc kết thúc.

## Thiết kế

- **Bảng `schedule_hold`** (migration `0017`), tối đa một dòng: `until` (hết hạn), `reason` (tối đa 200 ký tự), `created_at`.
- **Lịch** (`app/jobs/schedule.py`): `enqueue_due_builds` và `enqueue_due_ingests` không xếp gì khi đang có một lần tạm dừng chưa hết hạn.
  - Hết hạn thì lịch tự chạy lại, nên một lượt e2e chết giữa chừng không tắt lịch mãi.
  - Lần nạp bị hoãn sẽ chạy ở lượt xét đầu tiên sau khi gỡ, vì nó xét "chưa có job nạp nào từ mốc của hôm nay".
- **Không chặn** "Dựng ngay" của admin (`request_build`) hay lệnh `enqueue`: đó là người vận hành chủ động.
- **Đang tạm dừng** khi có dòng với `until > now`; `until == now` là đã hết hạn. Mọi thời điểm là `timestamptz`, so với `now` (UTC) mà bên gọi truyền vào.
- **Thứ tự với một lượt xét đang chạy:**
  - mỗi hàm xếp theo lịch lấy khoá advisory **dùng chung** (`pg_advisory_xact_lock_shared`, mã riêng, khác khoá của lịch nạp) trên chính session của nó, **rồi mới** đọc `schedule_hold`;
  - khoá giữ tới khi transaction kết thúc. Phần build chạy trong một savepoint: nếu savepoint đó rollback thì khoá của nó được nhả cùng các job nó đã xếp, và phần nạp lấy lại khoá trước khi đọc;
  - lệnh tạm dừng lấy khoá đó ở chế độ **độc quyền**, ghi dòng và nhật ký trong cùng transaction, rồi commit. Nó chờ lượt xét đang dở commit xong (tối đa `lock_timeout` 30 giây, quá thì báo lỗi, không ghi gì);
  - khi lệnh tạm dừng trả về, không lượt xét nào còn có thể xếp job. Nhưng lượt xét vừa dở **có thể đã kịp xếp job**, nên e2e kiểm job đang chờ **sau** khi đặt tạm dừng.
- **Tối đa một dòng:** `id smallint` là khoá chính và có `CHECK (id = 1)`; ghi bằng `INSERT … ON CONFLICT (id) DO UPDATE`.
- **Lệnh** (`python -m app.cli`):
  - `schedule-hold --minutes N --reason TEXT`: N nguyên từ 1 tới 120; lý do không rỗng sau khi bỏ khoảng trắng hai đầu, tối đa 200 ký tự. Đặt lại khi đang tạm dừng thì thay hạn và lý do cũ. In hạn mới (UTC).
  - `schedule-release [--reason TEXT]`: gỡ tạm dừng; có `--reason` thì chỉ gỡ khi lý do của lần tạm dừng đúng bằng nó (e2e không gỡ tạm dừng do người vận hành đặt). Không có gì để gỡ thì không lỗi và không ghi nhật ký.
  - Bị từ chối thì thoát với mã khác 0 và một dòng lý do, không ghi gì. Thành công thì ghi `audit_log` (`schedule_held`, `schedule_released`; `actor_id` rỗng như các việc của lệnh dòng lệnh).
  - Chạy được khi không có worker nào.
- **API:** `GET /api/admin/schedule` (chỉ admin) trả `{ "heldUntil": <thời điểm ISO có múi giờ> | null, "reason": <chuỗi> | null }`. Lần tạm dừng đã hết hạn trả `null` (dòng không bị xoá). Trang `/admin/datasets` hiện "Lịch tự động đang tạm dừng tới HH:MM (lý do)", giờ theo múi giờ của trình duyệt, lý do hiện như chữ.
- **e2e:** `e2e/global-setup.mjs` và `e2e/global-teardown.mjs` (gọi module chung `e2e/schedule-hold.mjs`) là `globalSetup` và `globalTeardown` của `playwright.config.ts`; `.web` và `.https` kế thừa từ đó.
  - Setup gọi `schedule-hold --minutes 60 --reason e2e` qua `docker compose -f <đường dẫn tuyệt đối> exec -T api`; lệnh hỏng thì setup hỏng.
  - **Sau** khi đặt, setup xem job: có job `build_dataset` **đang chờ** thì gỡ tạm dừng và từ chối chạy, vì job đó chọn mẫu lúc bắt đầu và sẽ lấy mẫu thử. Job đang chạy thì đã chọn mẫu xong: chỉ in cảnh báo.
  - Teardown gọi `schedule-release --reason e2e`; lỗi ở teardown chỉ in ra, không che kết quả test. Teardown không chạy (lượt chạy bị giết) thì tạm dừng tự hết hạn sau 60 phút. Một lượt e2e mất khoảng 4–5 phút.
- **Không đổi:** job `publish_build` và `place_pending` không bị tạm dừng; chúng chỉ viết lại thuộc tính hay gắn tạm trên một build có sẵn, không chọn lại mẫu.

## Tiêu chí nghiệm thu

| ID | Tiêu chí | Kiểm |
|---|---|---|
| H1 | Đang tạm dừng: lịch không xếp job dựng cây hay job nạp nào; hết hạn (kể cả `until == now`) hoặc đã gỡ: xếp như cũ; lần nạp bị hoãn chạy ở lượt xét đầu tiên sau đó | pytest `test_schedule_hold.py` |
| H2 | "Dựng ngay" và lệnh `enqueue` vẫn xếp được job khi đang tạm dừng | pytest |
| H3 | Lệnh từ chối N ngoài 1–120, lý do rỗng, toàn khoảng trắng hoặc dài hơn 200 ký tự, không ghi gì; đặt lại thì thay hạn (vẫn một dòng); `--reason` của lệnh gỡ không khớp thì không gỡ; gỡ khi không có gì thì không lỗi; thành công thì ghi nhật ký | pytest |
| H4 | Lệnh tạm dừng chờ một lượt xét lịch đang giữ khoá; sau khi nó trả về, lượt xét mới không xếp gì; quá `lock_timeout` thì báo lỗi | pytest (hai kết nối) |
| H5 | Migration lên, xuống, lên lại; model khớp schema | `test_migrations.py` |
| H6 | `GET /api/admin/schedule`: admin đọc được, người khác 401/403, hết hạn trả `null` | pytest |
| H7 | e2e đặt tạm dừng lúc bắt đầu (test đọc `heldUntil` giữa lượt chạy) và gỡ lúc kết thúc; setup từ chối khi có job dựng cây đang chờ | e2e `admin.spec.ts`, chạy tay |
| H8 | Trang `/admin/datasets` hiện câu tạm dừng khi có | e2e |

## Kết quả (2026-10-28)

| ID | Kết quả |
|---|---|
| H1 | đạt (`test_schedule_hold.py`: build, nạp, `until == now`, lần nạp bị hoãn chạy ở lượt xét kế tiếp, phần nạp sau khi savepoint của phần build rollback) |
| H2 | đạt |
| H3 | đạt; thêm `--keep-other` sau review |
| H4 | đạt: hai kết nối thật, lệnh tạm dừng trả về sau khi lượt xét đang dở commit; quá `lock_timeout` thì `OperationalError`, không ghi gì |
| H5 | đạt (`test_migrations.py`); migration `0017` đã chạy trên database phát triển |
| H6 | đạt (`test_operations_api.py`, cả hai test quyền) |
| H7 | đạt: mỗi lượt e2e in "Schedule held until …" rồi "Schedule released"; setup từ chối khi có job dựng cây đang chờ (chạy tay, `do-dac/results/bang-chung/evidence-p46-e2e-setup.txt`) |
| H8 | đạt (`admin.spec.ts`; hỏng trước khi có giao diện) |

Kiểm chứng (mã cuối): pytest api 1.257 passed / 15 skipped, worker 1.272 passed; `ruff` sạch; `npm test` 658 passed; typecheck, lint sạch; `npm run e2e` 122 passed; `npm run e2e:web` 131 passed; `npm run e2e:https` 3 passed. Sau các lượt chạy: `schedule_hold` 0 dòng, 0 tài khoản, 0 mẫu nộp, 0 job chờ hay chạy. Mutation: 15/15 bị bắt (`do-dac/scripts/mutation/mutants_p46.py`; bản đầu của S12 bị bắt giả vì mã mutant không biên dịch, đã viết lại).

## Review

Reviewer độc lập hai pha (`do-dac/results/bang-chung/review-p46-pha{1,2}.txt`). Pha 1 thêm vào đặc tả:
- mã khoá riêng;
- khoá lấy trước khi đọc;
- savepoint của phần build;
- `CHECK (id = 1)` cùng upsert;
- lý do toàn khoảng trắng bị từ chối;
- đặt tạm dừng trước rồi mới xem job;
- gỡ theo lý do;
- `lock_timeout`;
- múi giờ.

Pha 2 chấp nhận, với bốn phát hiện thấp:
1. Lần tạm dừng của e2e thay lần tạm dừng của người vận hành. Đã sửa bằng `--keep-other`, có test hỏng trước, mutant S14.
2. Mọi lỗi database đều được báo là quá hạn khoá. Đã sửa: chỉ SQLSTATE 55P03; có test hỏng trước, mutant S15.
3. Khe hở giữa lúc kiểm job và lúc worker nhận job. Chấp nhận, xem dưới.
4. Thiếu test cho phần nạp sau rollback. Đã thêm test.

## Điều cần biết

- Worker xét lịch mỗi 60 giây (không phải mỗi giờ). Dataset tới hạn khi lần thử gần nhất cũ hơn `build_interval_hours` và đầu vào đổi.
- Khe hở còn lại: một job dựng cây vừa được worker nhận (chuyển sang `running`) đúng lúc setup kiểm thì chỉ bị cảnh báo, dù nó có thể chưa chọn mẫu xong. Khe hở chỉ vài giây và nằm trước khi test nào công bố mẫu.
- Lượt xét lấy khoá dùng chung hai lần trong cùng transaction (phần build, phần nạp). PostgreSQL cho cùng phiên lấy lại khoá advisory nó đang giữ, kể cả khi có yêu cầu khoá độc quyền đang chờ, nên không bế tắc.
- Mỗi lượt e2e ghi hai dòng nhật ký (`schedule_held`, `schedule_released`, lý do `e2e`). Đó là nhật ký vận hành thật, việc dọn nhật ký cũ của worker xoá chúng theo hạn giữ như mọi dòng khác.
- Mutant giao diện phải vẫn biên dịch được: `{false && heldUntil && (` làm `tsc` hỏng và webServer của e2e không lên (bị bắt giả); bản dùng được là `{heldUntil === "never" && (`.
