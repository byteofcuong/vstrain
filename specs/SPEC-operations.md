# Spec: module `operations` (mốc M6)

Trạng thái: **đã triển khai và đã qua review độc lập** (2026-10-13). Các câu hỏi mở dùng phương án đề xuất ở cuối file.

## Objective

Hệ thống tự chạy được mà không cần người gõ lệnh: cây được dựng lại theo lịch khi có mẫu mới, admin thấy job nào đang chạy và job nào hỏng, và admin sửa được địa danh chưa khớp ngay trên giao diện.

Ba việc này hiện đều phải làm bằng dòng lệnh trong container (`python -m app.cli enqueue ...`, `job <id>`, sửa file seed rồi `seed-geo`). Với Nextstrain, cả ba cũng nằm ngoài ứng dụng: lịch là GitHub Actions, tiến độ là log của Snakemake, địa danh là file TSV trong repo.

## Thiết kế

### Lịch build (`app/jobs/schedule.py`)

- `dataset_def.build_interval_hours`: số giờ giữa hai lần build tự động; `NULL` là không tự build.
- Một build tự động được xếp hàng khi đủ ba điều kiện:
  1. dataset chưa có job dựng cây nào đang chờ hoặc đang chạy;
  2. lần thử gần nhất (kể cả lần hỏng, và kể cả job hỏng trước khi kịp chọn mẫu) bắt đầu cách đây ít nhất `build_interval_hours`, hoặc dataset chưa từng được build;
  3. **tập đầu vào sẽ được chọn khác với tập đầu vào của cây đang được phát.** Mỗi build ghi `inputs_hash`: hash của danh sách mẫu nó chọn, vai trò, ngày lấy mẫu và hash chuỗi của từng mẫu. Việc chọn mẫu là tất định (`selection.py`), nên so hash là đủ để biết dựng lại có cho cây khác hay không. Phép so là với build hiện hành, không phải với lần thử gần nhất: một lần build hỏng không thành build hiện hành, nên nó được thử lại ở chu kỳ sau. Địa danh và tên hiển thị không nằm trong hash, vì chúng không đổi cây.
- Không có mẫu nào đủ điều kiện thì không xếp hàng.
- Worker chung gọi việc xét lịch mỗi phút. Worker chỉ nhận `ingest_sample` thì không xét lịch. Việc xét khoá dòng của dataset, nên hai worker cùng xét không xếp hai job.
- Admin bấm "Dựng ngay" thì bỏ qua điều kiện 2 và 3, giữ điều kiện 1. Lệnh quản trị `enqueue build_dataset` đi qua cùng hàm đó, nên cũng không xếp được job thứ hai.

### Theo dõi job

- Danh sách job cho admin: loại, trạng thái, tham số, thời điểm, thời gian chạy, worker, dòng đầu của lỗi; lọc theo trạng thái và loại. Chi tiết một job: các bước với thời gian và đuôi log của từng bước.
- Đếm job theo trạng thái và tuổi của job chờ lâu nhất, để thấy hàng đợi có bị nghẽn không.
- **Chạy lại một job hỏng**: xếp một job mới cùng loại, cùng tham số, cùng độ ưu tiên; job cũ giữ nguyên để tra cứu. Với `ingest_sample`, lần nộp trỏ sang job mới, nên mẫu rời tình trạng "Việc kiểm tra bị lỗi". Chỉ job hỏng mới chạy lại được, và một job chỉ được chạy lại một lần (job mới ghi `retry_of`).

### Sửa địa danh

- Danh sách các cách viết chưa khớp của mẫu trong nước (từ `division_raw`, `location_raw`), kèm số mẫu của từng cách viết.
- Admin gán một cách viết cho một đơn vị (tỉnh của bộ 63 hoặc 34, vùng, miền). Hệ thống thêm một dòng `place_alias` (nguồn `admin`), rồi **phân giải lại địa danh của mọi bản ghi GenBank trong nước** bằng đúng bộ phân giải dùng lúc nhập. Mẫu do phòng xét nghiệm nộp không bị đụng tới: tỉnh của nó do người nộp chọn.
- Build hiện hành nào có mẫu vừa đổi thì được **publish lại** (job `publish_build`): cột tỉnh và vùng của bản publish được viết lại từ database, cây không bị dựng lại. Đây là chỗ bản publish theo hash (ADR-006) trả công: sửa một địa danh tốn vài giây thay vì một lần build.
- Admin xoá được alias do admin thêm (alias của seed thì không); việc phân giải lại và publish lại chạy như trên.
- Khoá của alias là `place_key(cách viết)`: chữ và số của bất kỳ bảng chữ nào, đã bỏ dấu. Khoá rỗng, khoá dài hơn 80 ký tự (`PLACE_TOO_LONG`), khoá đã có, đơn vị không tồn tại đều bị từ chối.

### Dọn định kỳ

- Worker chung, lúc rảnh, mỗi giờ: xoá phiên đăng nhập đã hết hạn và dòng `audit_log` cũ hơn `VS_AUDIT_RETENTION_DAYS` (mặc định 365, ít nhất 1: giá trị 0 sẽ xoá sạch nhật ký nên bị từ chối ở cả cấu hình lẫn hàm dọn).

### API (mọi endpoint dưới đây chỉ dành cho admin: 401 khi chưa đăng nhập, 403 với người nộp)

| Endpoint | Việc |
|---|---|
| `GET /api/admin/jobs?status=&kind=&limit=&offset=` | danh sách job, mới nhất trước, kèm số job theo trạng thái |
| `GET /api/admin/jobs/{id}` | một job và các bước của nó |
| `POST /api/admin/jobs/{id}/retry` | chạy lại một job hỏng; 409 nếu job chưa hỏng hoặc đã được chạy lại |
| `PATCH /api/admin/datasets/{slug}` | đặt `buildIntervalHours` (số nguyên 1 tới 8760, hoặc `null`; chuỗi, số lẻ và `true` bị từ chối) |
| `POST /api/admin/datasets/{slug}/builds` | dựng ngay; 409 nếu đang có job dựng cây của dataset |
| `GET /api/admin/places/unresolved` | các cách viết chưa khớp, kèm số mẫu |
| `GET /api/admin/places/aliases` | alias do admin thêm |
| `POST /api/admin/places/aliases` | thêm alias, phân giải lại, publish lại; trả số mẫu đổi và các dataset được publish lại |
| `DELETE /api/admin/places/aliases/{key}` | xoá alias do admin thêm |

`GET /api/datasets` có thêm `buildIntervalHours` (công khai: người xem biết cây được cập nhật bao lâu một lần).

### Giao diện

- `#/admin/jobs`: bảng job, tự tải lại khi còn job chờ hoặc đang chạy; mở một job để xem các bước và log; nút "Chạy lại" ở job hỏng.
- `#/admin/datasets`: mỗi dataset một dòng: build hiện hành, lịch, nút "Dựng ngay".
- Mã của ba trang được tải riêng (15 KB), người xem cây không phải tải.
- `#/admin/places`: cách viết chưa khớp, chọn đơn vị, nút "Gán"; danh sách alias đã thêm, nút "Xoá".
- Ba trang chỉ có trong thanh điều hướng của admin. Người không phải admin mở địa chỉ đó thấy lời báo không có quyền; quyền thật được kiểm ở API.

## Tiêu chí nghiệm thu

| # | Tiêu chí | Ngưỡng |
|---|---|---|
| O1 | Build tới hạn và có mẫu mới thì được xếp hàng; tập mẫu không đổi thì không; chưa tới hạn thì không | Có test cho từng nhánh |
| O2 | Hai worker xét lịch cùng lúc | Đúng một job được xếp |
| O3 | Mẫu nộp thành tip chính thức qua build theo lịch, không lệnh tay nào | Test với công cụ thật; chạy lại việc xét lịch ngay sau đó không xếp thêm job |
| O4 | Admin xem được job, các bước và lỗi; người khác không | 401 và 403 cho mọi endpoint admin của module |
| O5 | Chạy lại job kiểm tra đã hỏng đưa mẫu tới kết luận | Test: mẫu từ "bị lỗi" sang "đang kiểm tra", job cũ còn nguyên |
| O6 | Thêm alias: mẫu chưa khớp được gán đơn vị, bản publish mới có cột tỉnh đã đổi, `tree.json` giữ nguyên từng byte | Có test; đo thời gian trên build DENV1 thật so với một lần build |
| O7 | Mẫu do phòng xét nghiệm nộp không bị việc phân giải lại đổi tỉnh | Có test |
| O8 | Phiên hết hạn và nhật ký quá hạn bị xoá định kỳ; phiên còn hạn và nhật ký còn hạn thì không | Có test |
| O9 | Ba trang admin dùng được trên stack thật | Test đầu-cuối: dựng ngay, xem job, chạy lại, gán một địa danh |

## Kết quả (2026-10-13)

| # | Kết quả | Nguồn |
|---|---|---|
| O1 | đạt: mỗi nhánh một test (chưa từng build, không có lịch, chưa tới hạn, đầu vào không đổi, đổi mẫu, đổi ngày, đổi chuỗi, build hỏng, job hỏng trước khi chọn mẫu) | `tests/test_schedule.py` |
| O2 | đạt: bốn luồng bị giữ lại giữa việc xét rồi mới cho đi tiếp, đúng một job được xếp | `tests/test_schedule.py` |
| O3 | đạt: mẫu nộp qua form thành tip chính thức nhờ đúng một build do lịch xếp, chạy bằng vòng lặp của worker với công cụ thật; lần xét ngay sau đó và một lần xét "một tuần sau" không xếp thêm gì | `tests/test_ingest.py` |
| O4 | đạt: 401 và 403 cho cả 10 đường của module; mọi đường ghi cần header chống CSRF | `tests/test_operations_api.py` |
| O5 | đạt: lần nộp trỏ sang job mới, job cũ còn nguyên; bốn lời gọi chạy lại cùng lúc cho đúng một job mới | `tests/test_operations_api.py` |
| O6 | đạt. Trên database thật và cây DENV1 thật (1.964 tip): lời gọi API 83 ms, bản publish mới tới người xem sau 0,64 giây (trung vị 3 lần), không job dựng cây nào được xếp, `tree.json` giữ nguyên hash; lần dựng cây gần nhất mất 682 giây | `tests/test_operations_api.py`; `do-dac/results/W8-van-hanh/sua_dia_danh_tron_luong.json` |
| O7 | đạt | `tests/test_operations_api.py` |
| O8 | đạt; thời hạn giữ nhật ký bằng 0 bị từ chối ở cấu hình và ở hàm dọn | `tests/test_housekeeping.py`, `tests/test_worker.py` |
| O9 | đạt: bốn test đầu-cuối, chạy cả qua nginx | `frontend/e2e/admin.spec.ts` |

Kiểm chứng trên commit cuối: backend `pytest` trong image api 599 passed, 17 skipped; trong image worker (công cụ thật) 616 passed; frontend 277 test đơn vị, `typecheck` và `lint` sạch; `npm run e2e` 46 passed; `npm run e2e:web` 52 passed. Mutation check: 123 chỗ sửa thử (112 của module, 11 của các bản sửa sau review), tất cả bị test bắt. Ở lượt đầy đủ đầu tiên có sáu chỗ sống sót và một test treo; lượt thứ hai còn hai chỗ; test được bổ sung cho từng chỗ.

## Review độc lập (2026-10-13)

Reviewer không viết code, làm ba bước: liệt kê 30 điều sẽ kiểm khi chỉ có đặc tả; đọc code và bằng chứng; đọc lại bản sửa. Kết quả bước hai: 25 đạt, 3 không đạt, 2 không xác định được; không tìm ra đường nào vượt quyền admin, bỏ qua CSRF, làm mất hay nhân đôi việc khi chạy lại job, hay làm lịch dựng mãi hoặc không bao giờ dựng. Bước ba: chấp nhận bản sửa. Reviewer đọc code và số đo, không tự chạy test.

| Phát hiện | Xử lý |
|---|---|
| Cách viết không phải chữ Latinh (chữ Kirin, chữ Hán) gán được nhưng không bỏ được: đường xoá chỉ nhận khoá a-z và 0-9 | Đã sửa: đường xoá nhận mọi khoá mà `place_key` sinh ra được |
| Cách viết có khoá rất dài làm API trả 500 | Đã sửa: khoá dài hơn 80 ký tự bị từ chối với `PLACE_TOO_LONG`. Giới hạn là 80 chứ không phải 100 vì khoá còn được ghi vào `audit_log.subject` sau tiền tố `place:` |
| Lệnh quản trị `enqueue build_dataset` xếp job dựng cây mà không khoá dòng dataset | Đã sửa: lệnh đi qua `request_build`. Bảo đảm nằm ở code, không có ràng buộc ở database; reviewer chấp nhận và ghi nhận một index duy nhất sẽ là lưới an toàn thêm |
| Chi phí của việc xét lịch (lặp mỗi phút khi tới hạn mà đầu vào không đổi) chưa có số đo | Đã đo: 19 tới 64 ms mỗi dataset; ghi vào ADR-010 |
| Số 71 ms đo trên một bản ghi nằm ngoài cây, nên không có job publish nào được xếp trong phép đo đó | Đã đo lại trọn đường trên một mẫu nằm trong cây (dòng O6 ở trên) |
| Thêm một alias phân giải lại mọi bản ghi GenBank trong nước, không riêng bản ghi dùng cách viết đó | Giữ nguyên, đúng thiết kế. Hệ quả: nếu bảng đơn vị hay file seed đã đổi từ lúc nhập, các thay đổi đó được áp cùng lúc; số mẫu đổi hiện trên giao diện |
| Dọn định kỳ chỉ chạy khi hàng đợi trống | Giữ nguyên, đúng thiết kế |

## Điều cần biết

- Dữ liệu GenBank hiện có không còn địa danh Việt Nam nào chưa khớp, nên trang sửa địa danh chưa có việc thật để làm; nó dành cho lần nhập kế tiếp. Các phép đo và test đầu-cuối tự tạo cách viết lạ rồi trả lại như cũ.
- Hash đầu vào không thấy thay đổi của công cụ, tham số pipeline hay định nghĩa clade. Sau những thay đổi đó admin bấm "Dựng ngay".
- Lịch chưa được để chạy qua nhiều ngày trên dữ liệu thật: bằng chứng là test với đồng hồ được truyền vào và một lần chạy vòng lặp worker với công cụ thật.
- Bản publish cũ không bị xoá khi có bản mới (1,7 MB mỗi bản ở DENV1). *Sau mốc M7: đã có việc dọn, xem mục "Huỷ job và dọn bản dựng cũ".*
- Job hỏng không tự chạy lại; chưa huỷ được một job đang chạy. *Sau mốc M7: huỷ được, xem cùng mục.*
- Migration 0010 mới được thử lên, xuống rồi lên lại trên database rỗng và chạy một lần trên database phát triển; chưa có test với dữ liệu có sẵn. Mọi cột mới đều cho phép để trống.

## Ngoài phạm vi

- Lịch kiểu cron (giờ cố định trong ngày). Khoảng cách tính bằng giờ là đủ cho việc "mỗi đêm" hoặc "mỗi tuần".
- Huỷ một job đang chạy.
- Sửa `max_samples` và các quy tắc chọn mẫu của dataset trên giao diện.
- Tạo và khoá tài khoản trên giao diện (vẫn bằng lệnh quản trị).
- Sửa đơn vị hành chính (thêm tỉnh, đổi hiệu lực): vẫn qua file seed.

## Huỷ job và dọn bản dựng cũ (bổ sung sau mốc M7)

Trạng thái: **đã triển khai và đã qua review độc lập** (2026-10-14).

Tới mốc M7 còn hai giới hạn ghi ở "Điều cần biết": một job đang chạy không dừng được (một lần dựng cây 5.000 mẫu mất hơn nửa giờ; bấm nhầm thì phải chờ hoặc khởi động lại container), và bản publish cũ không bao giờ bị xoá.

### Huỷ job

- Trạng thái mới của job: `cancelled` (migration 0011 nới ràng buộc của cột `status`; đi xuống thì job đã huỷ thành job hỏng với lỗi ghi rõ là đã bị huỷ).
- `POST /api/admin/jobs/{id}/cancel`, chỉ admin. 404 `JOB_NOT_FOUND`; 409 `JOB_ALREADY_FINISHED` với job đã xong, đã hỏng hoặc đã huỷ.
- **Job đang chờ** thành `cancelled` ngay; không worker nào nhận nó nữa.
- **Job đang chạy** được ghi `cancelled` ngay trong database, rồi worker tự dừng:
  - Worker báo nhịp mỗi 15 giây. Lần báo nhịp thấy job không còn ở trạng thái đang chạy thì dừng công cụ đang chạy, cả nhóm tiến trình của nó (SIGKILL).
  - Trước khi bắt đầu mỗi bước, worker hỏi lại database; job không còn đang chạy thì không bước nào mới được bắt đầu.
  - Bước bị dừng ghi trạng thái `cancelled`. Worker không ghi đè kết cục của job (quy tắc đã có từ mốc M2) và nhận job kế tiếp.
- Cùng cơ chế áp dụng cho job bị đánh dấu hỏng vì worker im lặng quá lâu: khi worker đó quay lại, nó dừng việc thay vì chạy tiếp một việc mà kết quả sẽ bị bỏ.
- **Việc đã ghi xong không được hoàn lại.** Bước chạy trong Python (chọn mẫu, publish) chạy hết rồi mới dừng. Lệnh huỷ tới đúng lúc bước publish đang chạy (dưới một giây) thì cây vẫn được publish, còn job ghi là đã huỷ.
- Job đã huỷ **chạy lại được** như job hỏng, cùng quy tắc một lần. Lần nộp có job kiểm tra bị huỷ hiện "Việc kiểm tra bị lỗi", như khi job hỏng.
- Thư mục làm việc của job đã huỷ được dọn như của job đã kết thúc khác.
- Nhật ký `job_cancelled`: ai huỷ, job nào, lúc đó nó đang chờ hay đang chạy.
- Giao diện: nút "Huỷ" ở chi tiết của job đang chờ hoặc đang chạy, hỏi lại một lần trước khi huỷ; tình trạng "Đã huỷ"; bộ lọc và dòng đếm có thêm số job đã huỷ.

### Dọn bản dựng cũ

Mỗi lần publish lại (sửa địa danh, sửa mẫu) để lại một thư mục `p-<hash>` không còn ai trỏ tới; mỗi lần dựng lại để lại build cũ cùng cây và bản publish của nó. Worker chung dọn hai thứ đó lúc rảnh, cùng nhịp với các việc dọn khác (mỗi giờ):

1. **Bản publish đã bị thay thế:** thư mục `p-*` trong thư mục của một build mà dòng `build` không còn trỏ tới. Chúng bị xoá khi lần publish gần nhất của build đó đã cũ hơn `VS_PUBLICATION_RETENTION_DAYS` ngày (mặc định 7, ít nhất 1), tức là mọi bản khác đã bị thay thế ít nhất chừng ấy ngày. Thời hạn này để trình duyệt đang mở bản cũ còn tải được các cột nó chưa tải; tính theo lúc bị thay thế chứ không theo lúc được tạo, vì một bản publish dùng cả tháng rồi mới bị thay vẫn có người đang mở.
2. **Build cũ:** mỗi dataset giữ build hiện hành và `VS_KEEP_BUILDS` build mới nhất ngoài nó (mặc định 5; 0 là chỉ giữ build hiện hành). Build nằm ngoài số đó bị xoá khi cả ba điều sau đúng: nó được tạo trước đây hơn `VS_PUBLICATION_RETENTION_DAYS` ngày; lần publish gần nhất của build hiện hành cũng đã cũ hơn chừng ấy (build vừa bị thay thế chưa bị xoá ngay); và job của nó không còn chờ hay đang chạy. Thư mục `b<mã>` bị xoá trước, dòng `build` sau (kéo theo danh sách mẫu của build). Xoá thư mục không xong thì dòng được giữ lại để lần sau thử tiếp.

Giới hạn an toàn: chỉ xoá thư mục thật nằm đúng chỗ (`builds/<slug>/b<mã>` và `p-<12 chữ số hex>` ngay trong nó), ứng với một dòng `build` trong database; liên kết tượng trưng, ở bất kỳ cấp nào của đường dẫn, và thư mục tên lạ không bị đụng tới. Build hiện hành và bản publish nó đang trỏ tới không bao giờ bị xoá, với bất kỳ cấu hình nào.

Bổ sung sau review (2026-10-14):

- Một thư mục `p-*` chỉ bị xoá khi chính nó cũng được ghi trước mốc thời hạn. Một lần publish ghi thư mục mới trước rồi mới đổi con trỏ trong database; thư mục vừa ghi mà chưa ai trỏ tới có thể là bản sắp thành bản hiện hành.
- Dataset không có thư mục thật `builds/<slug>` (ổ dữ liệu chưa gắn, hoặc là một liên kết) thì không có gì của nó bị đụng tới, kể cả dòng của build dở dang không có file nào. Hệ quả: dòng của build hỏng thuộc một dataset chưa từng publish thì không bao giờ bị dọn.
- Mỗi build bị xoá được commit ngay sau khi thư mục của nó mất. Một dataset không đọc được thư mục (lỗi quyền chẳng hạn) được ghi log và bỏ qua, không chặn các dataset khác.
- Việc dọn chạy trong vòng lặp của worker chung, giữa hai job, nên không chạy cùng lúc với một lần publish. Chạy hai worker chung là ngoài thiết kế này; phép kiểm tra thời điểm ghi ở trên chỉ che một phần trường hợp đó (publish ra thư mục mới, không che publish lại đúng nội dung của một bản cũ).

### Tiêu chí nghiệm thu

| # | Tiêu chí | Ngưỡng |
|---|---|---|
| C1 | Huỷ job đang chờ: job thành `cancelled` và không worker nào nhận nó | Có test |
| C2 | Huỷ job đang chạy một công cụ: tiến trình của công cụ và tiến trình con của nó bị dừng sau một nhịp báo, job vẫn là `cancelled`, worker nhận được job kế tiếp | Có test với tiến trình thật |
| C3 | Sau khi job bị huỷ, không bước mới nào bắt đầu, kể cả khi nhịp báo kế tiếp chưa tới | Có test |
| C4 | Job đã kết thúc không huỷ được (409); mã lạ (404); 401, 403 và header chống CSRF như các endpoint quản trị khác; có dòng nhật ký | Có test |
| C5 | Job đã huỷ chạy lại được đúng một lần; lần nộp có job bị huỷ hiện là kiểm tra bị lỗi và rời tình trạng đó khi job được chạy lại | Có test |
| C6 | Migration 0011 lên, xuống, lên lại được; đi xuống không làm mất job đã huỷ | Chạy thật trên database rỗng và database có job đã huỷ |
| C7 | Trên stack thật: admin huỷ một lần dựng cây đang chạy trên giao diện; job dừng, tiến trình dựng cây không còn, worker rảnh để nhận việc khác | Test đầu-cuối |
| C8 | Bản publish đã bị thay thế và quá hạn bị xoá; bản đang được trỏ tới và bản chưa quá hạn còn nguyên | Có test |
| C9 | Build cũ ngoài số được giữ và quá hạn bị xoá cả thư mục lẫn dòng; build hiện hành, các build được giữ, build chưa quá hạn, build có job chưa xong còn nguyên; liên kết tượng trưng và thư mục tên lạ không bị đụng | Có test |
| C10 | Worker chung chạy việc dọn này lúc rảnh; worker chỉ kiểm tra mẫu thì không | Có test |
| C11 | Sau một lần dọn trên stack thật, cây hiện hành vẫn mở được và mọi file trong manifest của nó còn đủ | Chạy thật |
| C12 | Phần này có reviewer độc lập đọc lại trước khi gộp (dừng tiến trình và xoá file là việc sai thì đắt) | mục review |

### Kết quả (2026-10-14)

| # | Kết quả | Kiểm bằng |
|---|---|---|
| C1 | Đạt | `test_operations_api.py`: job đang chờ thành `cancelled`, `claim` không trả nó; `test_job_queue.py`: job đã huỷ không được giao cho worker |
| C2 | Đạt | `test_worker.py`: worker thật, nhịp báo 0,1 giây, công cụ là một tiến trình Python sinh một tiến trình `sleep` con; huỷ (và cả trường hợp bị coi là bỏ dở) thì cả hai tiến trình chết, job giữ kết cục đã ghi, worker chạy xong job kế tiếp. `test_run_tool.py`: dừng cả nhóm tiến trình; lệnh dừng có sẵn thì không tiến trình nào được tạo |
| C3 | Đạt | `test_job_steps.py`, `test_worker.py`: job bị đóng giữa hai bước thì bước sau không bắt đầu, không cần nhịp báo; lệnh dừng đi xuyên qua handler bắt mọi `Exception` |
| C4 | Đạt | `test_operations_api.py`: 409 với job đã xong, đã hỏng, đã huỷ; 404; 401, 403, thiếu header chống CSRF; nhật ký ghi người huỷ và tình trạng lúc huỷ; lệnh huỷ được lưu qua các request (session thật); job xong đúng lúc bị huỷ chỉ có một kết cục (hai luồng thật) |
| C5 | Đạt | `test_operations_api.py`, `test_submissions_api.py` |
| C6 | Đạt | `test_migrations.py`: lên, xuống, lên lại trên database rỗng; đi xuống khi có job đã huỷ biến nó thành job hỏng ghi rõ lý do. Database phát triển: `docker compose run --rm init` (0010 → 0011) |
| C7 | Đạt | `frontend/e2e/admin.spec.ts`, cả qua nginx: huỷ một lần dựng cây 400 mẫu khi IQ-TREE đang chạy. Đo riêng (`do-dac/results/W12-huy-va-don/huy_mot_lan_dung_cay.json`): lệnh huỷ được ghi sau 0,06–0,10 giây; Augur và IQ-TREE biến khỏi worker sau 13,6–15,7 giây |
| C8 | Đạt | `test_prune.py` |
| C9 | Đạt | `test_prune.py`: số build giữ lại, từng điều kiện riêng chặn việc xoá, build hiện hành với `VS_KEEP_BUILDS=0`, liên kết ở mọi cấp, tên lạ, thư mục không xoá được, thư mục gốc không có hay rỗng, dataset không đọc được, lỗi không lường trước sau khi đã xoá |
| C10 | Đạt | `test_prune.py`: việc dọn định kỳ của worker chung gọi việc dọn build; `main()` truyền đúng hai cấu hình, worker chỉ kiểm tra mẫu thì không dọn |
| C11 | Đạt | Chạy thật (`do-dac/scripts/w12-huy-job/thu_don_ban_dung.py`): với đồng hồ hiện tại không có gì bị xoá; với đồng hồ tám ngày sau, bản publish đã bị thay thế bị xoá, bản hiện hành còn đủ 9 file đúng hash, test đầu-cuối của trang xem cây vẫn qua |
| C12 | Đạt | Mục "Review độc lập (2026-10-14)" ngay dưới |

Lệnh và kết quả (Git Bash): `pytest` trong image api → 752 passed, 17 skipped; trong image worker → 769 passed; `ruff` sạch. Frontend: `npm run test` → 292 passed; `typecheck`, `lint` sạch; `npm run e2e` → 54 passed; `npm run e2e:web` → 60 passed. Mutation check: 23 chỗ sửa thử ở phần huỷ job, 39 ở phần dọn build (gồm bản viết lại sau review); tất cả bị bắt trừ một chỗ đã thành thừa (kiểm tra thư mục gốc có tồn tại, nay đã được phép kiểm tra thư mục của từng dataset che).

Về cách làm: test được viết trước mã. Với phần huỷ job, test chạy trên khung rỗng thì 24 test hỏng; với phần dọn build, 14 trên 19. Năm test còn lại của phần dọn là loại "không được xoá gì", qua được cả trên khung rỗng; độ nhạy của chúng dựa vào mutation check.

Ghi nhận trong lúc thử trên stack phát triển: script thử việc dọn bị chạy hai lần do một lỗi trong dòng lệnh. Lần đầu, với đồng hồ tám ngày sau, nó xoá cả bốn bản publish thật đã bị thay thế của DENV1 (để lại từ các lần sửa địa danh và sửa mẫu trước đó), đúng theo quy tắc; bản hiện hành không bị đụng tới.

### Review độc lập (2026-10-14)

Một reviewer không viết mã này làm hai bước: viết danh sách 35 điều cần kiểm từ yêu cầu, rồi mới đọc diff và bằng chứng. Kết quả: 31 điều đạt, 3 điều không đạt, 1 điều chưa kết luận được. Phần huỷ job đạt mọi điều. Mỗi phát hiện được đối chiếu lại với mã trước khi sửa, và test cho nó được thấy hỏng trước khi sửa.

| Phát hiện | Xử lý |
|---|---|
| Việc dọn chỉ commit một lần ở cuối: một dataset hỏng ở giữa thì các dòng đã xoá quay lại, trỏ vào thư mục đã mất; một dataset hỏng mãi thì chặn việc dọn của mọi dataset khác | Sửa: commit ngay sau mỗi build; dataset không đọc được thì ghi log và bỏ qua |
| Một lần publish ghi thư mục mới trước rồi mới đổi con trỏ; nếu việc dọn chạy đúng giữa hai việc đó (cần hai worker chung, hôm nay không có), thư mục mới bị coi là bản đã bị thay thế | Sửa: thư mục `p-*` phải được ghi trước mốc thời hạn mới bị xoá. Đặc tả ghi rõ chỉ chạy một worker chung |
| Chỉ kiểm tra liên kết tượng trưng ở cấp cuối của đường dẫn | Sửa: `builds/<slug>` và `b<mã>` cũng phải là thư mục thật |
| Ổ dữ liệu chưa gắn nhưng chỗ gắn vẫn có thì dòng của các build cũ bị xoá | Sửa: dataset không có thư mục thật thì không gì của nó bị đụng tới |
| Chưa có test cho việc `main()` truyền đúng cấu hình; `SPEC.md` chưa nói tới việc dọn | Sửa |
| Một tiến trình con tự tạo phiên mới (`setsid`) thì thoát khỏi lệnh dừng cả nhóm | Không đổi: Augur và IQ-TREE không làm vậy; test đầu-cuối cho thấy chúng không còn sau khi huỷ |
| Build hỏng hoặc bị huỷ cũng được tính vào số build được giữ, nên một loạt lần dựng hỏng đẩy các build tốt cũ ra ngoài | Không đổi: đúng với đặc tả; build hiện hành không bao giờ bị đụng tới |

Bản sửa được chính reviewer đó đọc lại và chấp nhận. Hai ghi chú còn lại, đã đưa vào "Điều cần biết": phép kiểm tra thời điểm ghi chỉ che trường hợp publish ra một thư mục mới (publish lại đúng nội dung của một bản cũ thì thư mục cũ giữ thời điểm ghi cũ), nên với hai worker chung nó không đủ; và nếu thư mục của dataset có mà phần chứa các build cũ chưa được gắn thì dòng của chúng vẫn bị xoá.

Reviewer không chạy lệnh nào (chỉ đọc mã, patch và file bằng chứng), và không đọc các file kết quả mutation.

### Điều cần biết

- Lệnh huỷ có hiệu lực trong database ngay, nhưng công cụ đang chạy chỉ dừng ở lần báo nhịp kế tiếp của worker (mỗi 15 giây). Bước chạy bằng Python (chọn mẫu, publish, gióng từng mẫu) chạy hết rồi mới dừng.
- Thời gian chạy của job đã huỷ tính tới lúc bấm huỷ; bước bị dừng ghi thời gian tới lúc nó dừng thật.
- Dòng của build hỏng thuộc một dataset chưa từng publish (không có thư mục `builds/<slug>`) không bao giờ bị dọn.
- Chỉ chạy một worker chung. Hai worker chung cùng dọn và cùng publish là ngoài thiết kế này.
- Việc dọn coi "thư mục của build không còn" là build đã mất file khi thư mục `builds/<slug>` có mặt. Nếu thư mục đó có mà phần chứa các build cũ nằm trên một ổ khác chưa được gắn, dòng của các build cũ đó vẫn bị xoá. Cấu hình hiện tại để cả `builds/` trên một volume nên không gặp trường hợp này.

## Sao lưu, lịch mặc định, sức khoẻ worker (Phase 22)

Trạng thái: **đã triển khai và đã qua review độc lập** (2026-10-23). Thuộc dòng T4, T7, T8 của `specs/SPEC-parity.md`.

Ba lỗ hổng vận hành tới commit `003702a`: database và các bản dựng không có bản sao nào (mất volume `pgdata` là mất mọi mẫu nộp, tài khoản, nhật ký); dataset mặc định không có lịch, nên mẫu nộp nằm dạng tip tạm tới khi admin bấm "Dựng ngay"; và `/api/health` chỉ biết database, không biết worker đã chết hay hàng đợi đang nghẽn.

### Sao lưu và khôi phục

- Service compose `backup`, image `postgres:16` (đã có; không thêm image hay dependency). Script nằm ở `deploy/backup/`, gắn vào container chỉ đọc.
- Từ Phase 65 (`SPEC-don-dep.md`), database, user và tên file mang tên `vstrain`: `backups/db/vstrain-YYYYMMDD.dump`, `vstrain_restore`. Phần dưới giữ tên lúc viết.
- **Mỗi ngày một bản** (ngày UTC): `backups/db/vietstrain-YYYYMMDD.dump` (`pg_dump -Fc`) và `backups/builds/builds-YYYYMMDD.tar.gz` (thư mục `data/builds`, gắn chỉ đọc). `backups/` nằm ở gốc repo, không vào git.
- Service kiểm mỗi giờ và chỉ làm **phần còn thiếu** của hôm nay: thiếu bản dump thì dump, thiếu bản nén thì nén. Khởi động lại container không tạo bản thứ hai trong ngày, và một phần hỏng được thử lại sau một giờ. Lỗi được ghi ra log của container; service không thoát vì một lần hỏng.
- **Database và bản dựng sao lưu độc lập** (sau review): bước nén hỏng không kéo bản dump tốt theo, và ngược lại. Database là phần không thay được.
- **Không để lại bản dở:** ghi ra tệp tạm mang số tiến trình (một lần chạy tay không xoá tệp mà service đang ghi) rồi mới đổi tên; tệp tạm bỏ dở quá một ngày bị dọn. Bản dump phải đọc được bằng `pg_restore --list` mới được đổi tên; bản nén phải đọc được bằng `tar -tzf`.
- **Giữ `VS_BACKUP_KEEP_DAYS` ngày** (mặc định 14, số nguyên ≥ 1; giá trị khác thì service báo lỗi và không xoá gì). Sau mỗi lần sao lưu thành công một loại, tệp cùng loại có ngày trong tên cũ hơn hôm nay quá số ngày đó bị xoá. Giới hạn an toàn:
  - **tệp mới nhất của mỗi loại không bao giờ bị xoá**, kể cả khi đã quá hạn (sao lưu hỏng nhiều ngày liền không được xoá sạch các bản cũ);
  - chỉ xoá tệp đúng mẫu tên `vietstrain-YYYYMMDD.dump`, `builds-YYYYMMDD.tar.gz`; tệp khác trong thư mục không bị đụng tới;
  - ngày tính theo tên tệp, không theo thời điểm sửa (thời điểm sửa trên ổ Windows gắn vào container không đáng tin).
- `sh deploy/backup/backup.sh once` (trong container `backup`) sao lưu ngay, bất kể hôm nay đã có bản hay chưa. Từ Phase 64 nó ghi một cặp mang giờ (`…-YYYYMMDD-HHMMSS…`) và không ghi đè bản của hôm nay; một lần sao lưu là một cặp dump và bản nén khớp nhau (`SPEC-trien-khai.md`).
- **Khôi phục:** `deploy/backup/restore.sh <tệp dump> [database đích]` khôi phục vào database đích, mặc định `vietstrain_restore` (xoá rồi tạo lại nếu đã có), rồi in số dòng của các bảng. **Chỉ nhận tên đích kết thúc bằng `_restore`** (danh sách cho phép, sau review; bản đầu dùng danh sách cấm và đã gây sự cố ghi ở mục review), không trùng database đang chạy (`$PGDATABASE`, không phân biệt hoa thường). Tệp dump được kiểm đọc được **trước** khi database đích bị xoá. Đưa bản khôi phục thành database chính là việc làm tay, có hướng dẫn trong README (dừng `api`, `worker`, `ingest`; đổi tên database).
- **Diễn tập:** `sh deploy/backup/backup.sh drill` đếm số dòng của **mọi bảng** trong database đang chạy, dump ra tệp tạm, đếm lại, khôi phục vào `vietstrain_restore`, rồi kiểm: bảng không đổi giữa hai lần đếm thì bản khôi phục phải bằng đúng; bảng đổi trong lúc dump (một build đang ghi các bước của nó) thì phải nằm giữa hai lần đếm; danh sách bảng phải trùng; mọi bảng đều rỗng cũng là hỏng. Sau đó kiểm bản nén mới nhất đọc được và xoá `vietstrain_restore` (tên đổi được bằng `VS_DRILL_DB`; test dùng tên riêng).
- **Healthcheck của service `backup`:** `backup.sh status` thoát mã 0 khi bản dump mới nhất là của hôm nay hoặc hôm qua; không thì `docker compose ps` báo `unhealthy` (sao lưu hỏng hay cấu hình sai không còn chỉ nằm trong log). Lệch thì thoát mã khác 0 và in bảng so sánh.

### Lịch mặc định

- Migration `0013`: mọi dataset có `build_interval_hours IS NULL` được đặt thành 24. Dataset đã có lịch khác giữ nguyên. Đi xuống không đặt lại `NULL` (không biết dòng nào vốn trống); admin tắt lịch được như cũ.
- Dataset mới do `seed_datasets` tạo có lịch 24 giờ.
- Lịch vẫn chỉ dựng khi đầu vào đổi (ADR-010), nên 24 giờ là trần độ trễ, không phải 24 giờ máy mỗi ngày.

### Sức khoẻ worker

- Bảng `worker_presence` (migration `0013`): một dòng cho mỗi **vai** của worker — `all` cho worker nhận mọi loại job, hoặc danh sách loại job đã sắp xếp, nối bằng dấu phẩy, cho worker có `--only` (ví dụ `ingest_sample`) — kèm tên tiến trình gần nhất và `seen_at` (giờ của database).
- Worker cập nhật dòng của vai mình khi khởi động, trong vòng lặp nhiều nhất mỗi 30 giây, và ở mỗi nhịp báo của job đang chạy (15 giây). Một worker kẹt trong một công cụ chạy lâu vì thế vẫn được thấy là còn sống, đúng như job của nó.
- Worker chung xoá dòng của vai im lặng quá 7 ngày, cùng nhịp với các việc dọn khác: một vai không còn được triển khai thôi bị tính sau 7 ngày.
> Từ Phase 56 (`specs/SPEC-bao-hong.md`): `/api/health` trả 503 khi `degraded`; worker nhanh ở làn nhanh có vai `fast` (`VS_EXPECTED_WORKERS` mặc định `all;fast`); healthcheck của `api` gọi `/api/health/live`. Phần dưới đây mô tả lúc làm Phase 22.

- `GET /api/health` (công khai, không lộ tên tiến trình):

  ```json
  {"status": "ok", "db": "ok",
   "workers": {"all": {"status": "ok", "lastSeenSeconds": 12}, "ingest_sample": {"status": "ok", "lastSeenSeconds": 4}},
   "oldestQueuedSeconds": null}
  ```

  - `workers.<vai>.status` là `silent` khi `lastSeenSeconds` > 300;
  - `status` là `degraded` khi có vai `silent`, khi một **vai được chờ** không có dòng nào (`missing`: chưa từng báo, hoặc đã bị quên sau 7 ngày), hoặc khi không có vai nào. Vai được chờ đọc từ `VS_EXPECTED_WORKERS` (các vai cách nhau bởi dấu chấm phẩy; mặc định `all;ingest_sample`, đúng hai worker của file compose). Thêm sau review: không có nó, worker kiểm tra mẫu chết trước lần báo đầu tiên thì health vẫn `ok`;
  - `oldestQueuedSeconds`: tuổi của job đang chờ lâu nhất, `null` khi không có job chờ. Chỉ để xem: một lần dựng cây dài làm job khác chờ lâu là bình thường, nên con số này không làm `status` thành `degraded`;
  - HTTP 200 khi database trả lời, kể cả khi `degraded` vì worker: API vẫn phục vụ được. Database không trả lời thì 503, `{"status": "degraded", "db": "down"}` như cũ. Công cụ theo dõi phải đọc trường `status`, không chỉ mã HTTP.
- Healthcheck compose cho `api`: gọi `/api/health` bằng Python có sẵn trong image, nhận mã 200.

### Tiêu chí nghiệm thu

| # | Tiêu chí | Ngưỡng |
|---|---|---|
| H1 | Migration 0013: dataset trống lịch thành 24, dataset có lịch giữ nguyên; tạo `worker_presence`; lên, xuống, lên lại được | Có test |
| H2 | Dataset mới tạo bởi `seed_datasets` có lịch 24 giờ | Có test |
| H3 | Worker ghi `worker_presence` khi khởi động, khi rảnh (≤ 30 giây), và ở nhịp báo của job đang chạy; vai đúng với `--only` | Có test |
| H4 | `/api/health`: `ok` khi mọi vai mới thấy; `degraded` khi một vai im quá 300 giây, khi một vai được chờ không có dòng, và khi chưa có vai nào; ranh giới 300 giây; `oldestQueuedSeconds` đúng và `null` khi không có job chờ; 503 khi database không trả lời | Có test |
| H5 | Dòng vai im quá 7 ngày bị xoá ở việc dọn của worker chung; dòng mới hơn còn nguyên | Có test |
| H6 | Chính sách giữ bản sao lưu: xoá tệp quá hạn; giữ tệp trong hạn; giữ tệp mới nhất của mỗi loại dù quá hạn; không đụng tệp tên lạ; `VS_BACKUP_KEEP_DAYS` không hợp lệ (0, âm, chữ, rỗng) thì không xoá gì và báo lỗi. Dump và nén độc lập; vòng lặp chỉ làm phần thiếu; `status` | Test bằng shell (`deploy/backup/test-backup.sh`) chạy trong container `backup` |
| H7 | Sao lưu rồi khôi phục một database thử ra đúng số dòng; `restore.sh` từ chối mọi tên không kết thúc bằng `_restore` và database đang chạy, **mà không gọi lệnh xoá hay tạo nào** (kiểm bằng công cụ giả) | Cùng test shell, trên database thử riêng |
| H8 | Diễn tập trên database phát triển: dump → khôi phục vào `vietstrain_restore` → số dòng mọi bảng khớp (theo quy tắc hai lần đếm) → `vietstrain_restore` bị xoá | Chạy thật; quy tắc đếm có test |
| H9 | Service `backup` trên stack thật tạo đủ hai tệp của hôm nay; khởi động lại không tạo thêm | Chạy thật |
| H10 | Healthcheck của `api` báo `healthy` trên stack thật | `docker inspect` |
| H11 | Reviewer độc lập hai pha (sao lưu, xoá tệp, migration là việc sai thì đắt) | mục review |

### Kết quả (2026-10-23)

| # | Kết quả | Kiểm bằng |
|---|---|---|
| H1 | Đạt | `test_migrations.py`: dataset trống lịch, 6, 24, 8760 giờ trước migration ra 24, 6, 24, 8760; đi xuống giữ nguyên lịch và bỏ bảng; lên lại được. Database phát triển: `docker compose run --rm init` (0012 → 0013), bốn dataset thành 24 giờ |
| H2 | Đạt | `test_build_selection.py` |
| H3 | Đạt | `test_worker.py`: báo khi khởi động và không dày hơn chu kỳ; báo liên tục khi rảnh; job dài với chu kỳ vòng lặp 3.600 giây vẫn làm mới dấu hiệu qua nhịp báo của job; worker không vai thì không báo, kể cả khi chạy job; lỗi khi báo không làm dừng worker; `main()` đặt vai `all` và `ingest_sample`, chu kỳ 30 giây |
| H4 | Đạt | `test_presence.py`, `test_health.py`: `ok`; vai im 301 giây thì `silent` và `degraded`, 295 giây thì `ok`; vai được chờ chưa từng báo hay đã bị quên thì `missing`; cấu hình vai được chờ; tuổi job chờ lâu nhất chỉ tính job đang chờ; không lộ tên tiến trình; 503 khi database không trả lời. Stack thật: dừng `ingest` thì sau 5 phút `ingest_sample: silent`, `degraded`, HTTP 200, container `api` vẫn `healthy`; bật lại thì về `ok`; worker chung đang chạy một build dài vẫn `lastSeenSeconds` 2–14 (`do-dac/results/bang-chung/evidence-p22-health-that.txt`) |
| H5 | Đạt | `test_presence.py`: vai im hơn 7 ngày bị xoá, vai im 6 ngày còn |
| H6 | Đạt | `deploy/backup/test-backup.sh`. Trên ổ Windows gắn vào container: tệp mồi quá hạn bị xoá, tệp lạ và bản mới nhất còn |
| H7 | Đạt | Cùng test shell; các phép thử từ chối dùng `dropdb`, `createdb`, `pg_restore` giả và kiểm không có lời gọi nào |
| H8 | Đạt | Diễn tập thật trong lúc một build đang chạy: 17 bảng khớp, 59.551 mẫu, bản dump 52 MB, bản nén đọc được (`evidence-p22-drill.txt`) |
| H9 | Đạt | Lần sao lưu đầu: dump 52 MB, bản nén 616 KB; `docker compose restart backup` không tạo thêm tệp |
| H10 | Đạt | `docker inspect`: `api` và `backup` đều `healthy` |
| H11 | Đạt | Mục review ngay dưới |

Lệnh và kết quả (Git Bash): `pytest` trong image api → 792 passed, 17 skipped; trong image worker → 809 passed; `ruff` sạch; test shell trong container `backup` → 125 kiểm tra, 0 hỏng. Frontend: `npm run test` → 298 passed; `typecheck`, `lint` sạch; `npm run e2e:web` → 61 passed. Sau khi bật lịch, bốn lần dựng đầu tiên đều qua, DENV2–4 lần đầu có cây. Mutation check (`do-dac/scripts/mutation/mutants_p22.py`): 65 chỗ sửa thử (27 ở backend, 38 ở script sao lưu), tất cả bị bắt; 10 cái chỉ bị bắt sau khi thêm test còn thiếu.

Về cách làm: test được viết trước mã. Backend: 21 test hỏng trên khung rỗng; script: 37 trên 74 kiểm tra hỏng trên script rỗng. Mỗi phát hiện của reviewer có test thấy hỏng trước khi sửa.

### Review độc lập (2026-10-23)

Reviewer viết 42 điều cần kiểm từ yêu cầu, rồi mới đọc patch và bằng chứng; sau đó đọc lại hai lượt bản sửa. Lượt đầu: 31 đạt, 6 đạt một phần, 1 không đạt, 4 không kết luận được.

| Phát hiện | Xử lý |
|---|---|
| Nén thư mục bản dựng hỏng thì xoá luôn bản dump database tốt | Sửa: hai bước độc lập; vòng lặp chỉ làm phần còn thiếu |
| "ok" giả: worker kiểm tra mẫu chết trước lần báo đầu tiên, hoặc im một tuần rồi bị quên | Sửa: vai được chờ (`VS_EXPECTED_WORKERS`) không có dòng thì `missing` |
| Sao lưu hỏng hay cấu hình sai chỉ thấy trong log | Sửa: healthcheck của service `backup`, xét cả bản dump lẫn bản nén |
| `restore.sh` chặn theo danh sách cấm: `vietstrain_old` (bản cũ sau thủ tục đổi tên) bị xoá được | Sửa: chỉ nhận tên kết thúc bằng `_restore` |
| Chạy `once` bằng tay trong lúc service đang sao lưu: hai tiến trình đụng tệp tạm của nhau. Bản sửa đầu dùng số tiến trình, nhưng lượt đọc lại chỉ ra trong mỗi container `sh` đều là PID 1 | Sửa: tên tệp tạm ngẫu nhiên (`mktemp`) |
| Lượt đọc lại: `drill` xoá database của nó ở cuối mà không kiểm tên (`VS_DRILL_DB=vietstrain` sẽ xoá database chính) | Sửa: kiểm tên bằng cùng lớp chặn với `restore.sh` (`restore.sh --check`) trước mọi việc |
| Lượt đọc lại: dọn tệp tạm xoá mọi `*.tmp` cũ | Sửa: chỉ tệp tạm đúng mẫu tên của script |
| Thiếu mutant cho vòng lặp, bước nén, healthcheck, 200 so với 503 | Sửa: thêm |
| Diễn tập khôi phục bản vừa dump chứ không khôi phục bản đã lưu; chỉ so số dòng | Không đổi: đúng yêu cầu. Bản đã lưu được khôi phục thật trong sự cố dưới đây |
| Dump trước, nén sau: một bản dựng publish giữa hai bước có trong bản nén mà không có trong dump | Không đổi; ghi ở "Điều cần biết" |

**Sự cố trong lúc làm (2026-10-23).** Khi chạy "hỏng trước" các test từ chối mới trên `restore.sh` bản đầu (danh sách cấm), hai đích `vietstrain` và `vietstrain_old` được nhận, nên **database phát triển bị ghi đè bằng database thử** của test. Đây đúng là lỗ hổng của phát hiện thứ tư, và test đã kích nó trên database thật. Khôi phục bằng chính hệ thống sao lưu: bản dump của service lúc 23:17 UTC (trước sự cố; trạng thái trước migration 0013) → `restore.sh` vào `vietstrain_restore` → thủ tục đổi tên trong README → `up -d` (migration 0013 chạy lại). Mất: các dòng job và bước của những lần dựng theo lịch trong khoảng 23:17–23:30 UTC; không có dữ liệu người dùng (database phát triển không có tài khoản). Còn lại một bản publish không ai trỏ tới trong `dengue-denv1/b000031`, việc dọn định kỳ xoá nó sau 7 ngày. Các database rác do mutant của lớp chặn tạo ra lúc trước (bản sao database thử, kể cả hai bảng lọt vào database `postgres`) đã được xem rồi xoá. Phòng lặp lại: mọi phép thử từ chối chạy với công cụ giả chỉ ghi lời gọi; diễn tập trong test dùng tên riêng; sau mỗi lượt mutation, danh sách database được kiểm lại (chỉ còn `postgres`, `template0`, `template1`, `vietstrain`, `vietstrain_test`). Bản ghi: `do-dac/results/bang-chung/evidence-p22-su-co-khoi-phuc.txt`.

Reviewer không chạy lệnh nào (chỉ đọc mã, patch và tệp bằng chứng).

### Điều cần biết

- **Migration 0013 đặt lịch 24 giờ cho mọi dataset trống lịch, kể cả dataset admin cố ý để trống** (migration không phân biệt được). Ngay sau `up -d` trên máy phát triển, worker xếp dựng lại DENV1 và lần đầu dựng DENV2–4; các job này chiếm worker chung hàng chục phút, trong lúc đó job khác (publish lại, gắn lại mẫu) phải chờ.
- Healthcheck của `api` chỉ đòi mã 200, nên worker chết không làm container `api` bị coi là hỏng; xem trường `status` của `/api/health`. Với `VS_EXPECTED_WORKERS` rỗng, worker chưa từng báo không bị phát hiện; chạy stack chỉ với `worker` (không có `ingest`) thì health luôn `degraded` trừ khi đặt lại biến này.
- Hai bản sao của cùng một vai dùng chung một dòng: một bản chết bị bản còn sống che.
- Một worker kẹt bên trong một công cụ vẫn được thấy là còn sống (nhịp báo của job vẫn chạy), như job của nó.
- Sao lưu: dump trước, nén sau; một bản dựng publish giữa hai bước có trong bản nén mà không có trong dump. `VS_BACKUP_KEEP_DAYS` sai thì service dừng sao lưu; healthcheck chuyển `unhealthy` khi bản mới nhất quá hôm qua. Bản sao lưu nằm trên cùng máy với database.
- Sau khi khôi phục một bản dump cũ, sequence của `build` và `job` lùi về giá trị lúc dump: thư mục của build tạo sau thời điểm đó có thể bị một build mới cùng mã ghi tiếp vào (đã gặp ở sự cố trên, không gây lỗi).

## Quyết định cho các câu hỏi mở

1. Lịch do worker chung tự xét, không thêm service hay công cụ lập lịch nào.
2. Dataset mặc định có lịch 24 giờ (từ Phase 22; trước đó mặc định không có lịch). Admin đổi hoặc tắt cho từng dataset.
3. Nhật ký hành động giữ 365 ngày.
