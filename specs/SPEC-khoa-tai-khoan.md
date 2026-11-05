# Khoá tài khoản khi nhập sai, và admin cuối cùng (Phase 57)

## Objective

Lần review 2026-11-17 thấy:

- **A1:** 5 lần sai mật khẩu trong 15 phút thì tài khoản bị khoá 15 phút, mật khẩu đúng cũng bị từ chối. Ai biết email
  đều giữ được tài khoản bị khoá mãi: chỉ cần gửi lại 5 lần sai mỗi 15 phút. Giới hạn của nginx (30 lần mỗi phút theo
  IP) không chặn được việc này. Không có lệnh CLI mở khoá.
- **A5:** hai admin khoá nhau cùng lúc thì không còn admin nào.
- **G12:** trang admin hiện tài khoản đang bị khoá tạm là "Đang dùng".

Mọi request từ máy tới nginx mang cùng một IP (Docker Desktop), nên giới hạn theo cặp tài khoản và IP không làm được.

Sau phase này:

- Khoá cứng 15 phút được thay bằng **thời gian chờ tăng dần** theo tài khoản.
- **Trình duyệt quen** (device cookie, theo khuyến nghị của OWASP về khoá tài khoản) có bộ đếm riêng. Lần sai từ nơi khác
  chỉ làm chậm các lần thử từ nơi khác, không chặn được chủ tài khoản trên trình duyệt họ đã từng đăng nhập.
- Admin thấy tài khoản nào đang phải chờ, tới lúc nào, và gỡ được. CLI có lệnh `unlock-user`.
- Không khoá được admin cuối cùng còn dùng được.

## Thiết kế

### Thời gian chờ tăng dần

- Bốn lần sai đầu của một chuỗi không phải chờ. Lần sai thứ 5 thì phải chờ 1 phút mới được thử lại. Mỗi lần sai sau đó
  gấp đôi (2, 4, 8 phút), trần 15 phút (`service.wait_after`).
- Trong lúc chờ, mọi lần thử bị từ chối, kể cả mật khẩu đúng. Lần thử đó không được đếm thêm và không kéo dài thời gian
  chờ. Câu trả lời giống hệt mọi lần thất bại khác (401 `INVALID_CREDENTIALS`), và vẫn tốn đúng một lần băm.
- Chuỗi lần sai về 0 khi đăng nhập đúng, hoặc khi đã 24 giờ (`STREAK_RESET`) không có lần sai nào.
- So với cách cũ: người gõ nhầm vài lần không bị khoá 15 phút ngay. Kẻ dò mật khẩu bị chậm dần, còn kẻ muốn giữ tài
  khoản bị khoá thì vẫn giữ được, nhưng chỉ với các lần thử từ trình duyệt lạ.
- Cột `app_user.failed_since` đổi tên thành `last_failed_at` (giờ của lần sai gần nhất). `locked_until` là lúc hết
  thời gian chờ.

### Trình duyệt quen

- Đăng nhập thành công thì trình duyệt nhận cookie `vs_device`. Cookie mang một token ngẫu nhiên 256 bit; database chỉ
  giữ SHA-256 của token, gắn với một tài khoản (bảng `trusted_device`). Cookie có `HttpOnly`, `SameSite=Strict`,
  `Path=/api/auth`, `Secure` theo `VS_COOKIE_SECURE`, sống 180 ngày.
- Mỗi tài khoản giữ tối đa 10 trình duyệt quen, dùng gần nhất trước; trình duyệt cũ hơn bị xoá. Trình duyệt vừa đăng
  nhập không bao giờ bị xoá trong chính lần đó.
- Hạn 180 ngày được kiểm ở server: trình duyệt không dùng trong 180 ngày (`last_used_at`) thì cookie của nó như không có,
  và dòng của nó bị việc dọn dẹp của worker xoá. Đăng nhập đúng từ một trình duyệt quen làm mới `last_used_at` và hạn của
  cookie; không tạo dòng mới.
- Lần đăng nhập mang cookie hợp lệ **của đúng tài khoản đó** dùng bộ đếm và thời gian chờ của chính trình duyệt ấy, cùng
  luật như trên. Thời gian chờ của tài khoản không chặn nó.
- Đăng nhập đúng từ trình duyệt quen chỉ xoá bộ đếm của trình duyệt đó. Nếu xoá cả bộ đếm của tài khoản, kẻ đang dò từ
  nơi khác sẽ được bắt đầu lại từ 0.
- Cookie của tài khoản khác, cookie lạ hay cookie đã bị xoá thì như không có: lần thử dùng bộ đếm của tài khoản. Đăng
  nhập đúng lúc đó thì trình duyệt nhận một token mới.
- Cookie không cho quyền gì khác: vẫn phải đúng mật khẩu; khoá do admin vẫn chặn.
- Đổi mật khẩu thu hồi các trình duyệt quen (review pha 1, mục 12): người ta đổi mật khẩu thường vì nghi bị lộ, và một
  cookie bị trộm không nên giữ bộ đếm riêng thêm 180 ngày. Form tự đổi giữ lại trình duyệt đang gửi request (cookie có
  `Path=/api/auth` nên đi kèm `POST /api/auth/password`); admin đặt lại mật khẩu thì thu hồi hết. Admin khoá tài khoản
  không thu hồi: khoá đã chặn mọi lần đăng nhập.

### Đổi mật khẩu

- Form đổi mật khẩu của chính mình (đã có phiên, cần mật khẩu hiện tại) đếm lần sai như đăng nhập: vào bộ đếm của trình
  duyệt quen nếu request mang cookie hợp lệ của tài khoản (cookie có `Path=/api/auth` nên đi kèm `POST /api/auth/password`),
  không thì vào bộ đếm của tài khoản; 429 `TOO_MANY_ATTEMPTS` trong lúc chờ. Như vậy kẻ lạ giữ tài khoản phải chờ không
  chặn được chủ đổi mật khẩu trên trình duyệt quen, đúng lúc họ nghi bị lộ (review pha 2, phát hiện 2). Đổi thành công
  thì bộ đếm của tài khoản và của trình duyệt đó về 0.
- Đăng nhập đúng từ trình duyệt lạ cũng xoá bộ đếm của tài khoản (như trước): ai có mật khẩu thì vào được, và kẻ dò không
  có mật khẩu thì không xoá được bộ đếm của mình.

### Mở khoá

- "Mở khoá" của admin (`POST /api/admin/users/{id}/unlock`) gỡ cả khoá do admin, thời gian chờ và bộ đếm của tài khoản,
  lẫn bộ đếm của mọi trình duyệt quen của tài khoản.
- Lệnh `python -m app.cli unlock-user --email <email>` làm đúng việc đó, ghi nhật ký `user_unlocked` (người làm rỗng: dòng
  lệnh). Email không có tài khoản thì thoát mã khác 0, không ghi gì.
- `GET /api/admin/users` thêm `waitUntil` (lúc hết thời gian chờ của tài khoản, `null` khi không chờ). Trang tài khoản
  hiện "Đang chờ vì nhập sai, tới HH:MM" thay cho "Đang dùng", và có nút "Gỡ chờ" (gọi cùng endpoint mở khoá).

### Admin cuối cùng

- Khoá một admin mà sau đó không còn admin nào chưa bị khoá thì bị từ chối (409 `LAST_ADMIN`).
- `set_locked` khoá mọi dòng admin theo thứ tự `id` **trước** khi khoá dòng tài khoản cần đổi: hai admin khoá nhau cùng
  lúc thì lần sau chờ lần trước commit, thấy chỉ còn mình, và bị từ chối. Thứ tự khoá chung tránh deadlock giữa các lần
  khoá với nhau.
- Mọi khoá dòng `app_user` là `FOR NO KEY UPDATE`, không phải `FOR UPDATE` (review pha 2, phát hiện 1). Khoá ngoại tới
  `app_user` (`audit_log.actor_id`, `user_session.user_id`, `trusted_device.user_id`) lấy khoá chia sẻ `KEY SHARE` trên
  dòng được tham chiếu; `FOR UPDATE` chặn khoá đó, `FOR NO KEY UPDATE` thì không. Với `FOR UPDATE`, admin X đặt lại mật
  khẩu của U (giữ dòng U, rồi ghi nhật ký với `actor_id = X`) và admin Y khoá U (giữ mọi dòng admin, gồm X, rồi chờ dòng
  U) chờ nhau thành vòng, và PostgreSQL huỷ một bên (đã tái hiện bằng hai kết nối thật).

### Migration `0022`

- Bảng `trusted_device(id, user_id, token_hash UNIQUE, created_at, last_used_at, failed_logins, last_failed_at,
  locked_until)`, cascade theo `app_user`.
- Đổi tên `app_user.failed_since` thành `last_failed_at`. Giá trị cũ là giờ bắt đầu chuỗi sai, nên chuỗi đang dở bị coi
  là cũ hơn thật; ảnh hưởng nhiều nhất là chờ ít hơn một lần.
- Downgrade xoá bảng và đổi tên cột lại.

## Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| K1 | Lịch chờ 0, 0, 0, 0, 1, 2, 4, 8, 15, 15 phút theo số lần sai | pytest `test_account_lockout.py` |
| K2 | Trong lúc chờ: mật khẩu đúng bị từ chối, không tạo phiên, không nhận cookie; không đếm thêm; không kéo dài; câu trả lời (mã, nội dung, header) và số lần băm như mọi lần thất bại; nhiều lần sai gửi cùng lúc đều được đếm đúng | pytest (cả song song) |
| K3 | Đăng nhập đúng xoá chuỗi; 24 giờ không sai thì chuỗi về 0 (ranh giới 24 giờ) | pytest |
| K4 | Cookie `vs_device`: thuộc tính đúng; DB chỉ có SHA-256; mỗi tài khoản tối đa 10, kể cả khi đăng nhập song song; trình duyệt quen dùng lại dòng của nó; quá 180 ngày thì như không có và bị dọn | pytest |
| K5 | Tài khoản đang chờ: trình duyệt quen với mật khẩu đúng vẫn vào; lần sai từ trình duyệt quen đếm và chờ riêng; đăng nhập đúng từ đó không xoá bộ đếm của tài khoản; cookie của tài khoản khác hay cookie lạ thì đếm vào tài khoản | pytest |
| K6 | Form đổi mật khẩu đếm vào trình duyệt quen (không có thì vào tài khoản), theo luật chờ mới; tài khoản đang chờ không chặn chủ đổi mật khẩu trên trình duyệt quen; đổi thành công thu hồi trình duyệt quen khác, giữ trình duyệt đang dùng; admin đặt lại thu hồi hết | pytest |
| K7 | Mở khoá (API và CLI) gỡ khoá, thời gian chờ, bộ đếm của tài khoản và mọi trình duyệt quen; ghi nhật ký | pytest |
| K8 | `waitUntil` ở danh sách tài khoản; trang hiện "Đang chờ…" và nút "Gỡ chờ" | pytest, e2e |
| K9 | Không khoá được admin cuối cùng (409); hai admin khoá nhau cùng lúc: đúng một lần thành công, không deadlock; khoá một tài khoản trong lúc admin khác đặt lại mật khẩu của nó: cả hai xong, không deadlock | pytest (hai kết nối) |
| K10 | Migration `0022` lên, xuống, lên lại; giá trị cột đổi tên còn nguyên | `test_migrations.py` |
| K11 | e2e: tài khoản bị dò từ trình duyệt lạ, chủ tài khoản vẫn đăng nhập được trên trình duyệt quen | e2e `accounts.spec.ts` |

## Kết quả

Chạy ngày 2026-11-20, trên mã cuối.

| # | Kết quả |
|---|---|
| K1 | Đạt. `wait_after` cho 0, 0, 0, 0, 1, 2, 4, 8, 15, 15 phút, và 15 phút với 10.000 lần sai; sai sau khi hết chờ thì chờ gấp đôi |
| K2 | Đạt. Mật khẩu đúng trong lúc chờ: không phiên, không cookie, bộ đếm và mốc giờ không đổi. Bảy kiểu thất bại (email lạ, sai, đang chờ với mật khẩu đúng và sai, cookie bịa, trình duyệt quen sai và đang chờ, bị admin khoá) cho cùng mã, nội dung, tập header, không `Set-Cookie`, đúng một lần băm. Bảy lần sai gửi cùng lúc (bảy kết nối thật): năm lần được đếm, hai lần tới trong lúc chờ |
| K3 | Đạt. Ranh giới 24 giờ (đúng 24 giờ vẫn đếm tiếp, thêm một giây thì về 0); đăng nhập đúng xoá chuỗi |
| K4 | Đạt. `Set-Cookie` thật có `HttpOnly`, `SameSite=strict`, `Path=/api/auth`, `Max-Age=15552000`, và `Secure` khi `VS_COOKIE_SECURE`; DB chỉ có SHA-256; trình duyệt quen dùng lại dòng và token của nó; tối đa 10, giữ trình duyệt dùng gần nhất, kể cả 12 lần đăng nhập cùng lúc; quá 180 ngày thì như không có và bị dọn |
| K5 | Đạt. Tài khoản đang chờ: trình duyệt quen vẫn vào, bộ đếm của tài khoản giữ nguyên; lần sai trên trình duyệt quen chỉ làm nó chờ; cookie của tài khoản khác đếm vào tài khoản đang thử; lần thất bại không bao giờ tạo trình duyệt quen |
| K6 | Đạt. Form đổi mật khẩu của trình duyệt quen đếm vào trình duyệt ấy; không có cookie thì vào tài khoản; tài khoản đang chờ không chặn chủ đổi mật khẩu; đổi thành công quên các trình duyệt khác, giữ trình duyệt đang dùng; admin đặt lại thì quên hết |
| K7 | Đạt. Mở khoá (API và CLI) gỡ khoá, thời gian chờ, bộ đếm của tài khoản và mọi trình duyệt quen; nhật ký ghi admin, hay rỗng với CLI; CLI từ chối email không có tài khoản (thoát mã 1, đã thử trên stack thật) |
| K8 | Đạt. `waitUntil` chỉ có khi còn chờ; trang hiện "Đang chờ vì nhập sai, tới HH:MM" và nút "Gỡ chờ" (e2e, ảnh `do-dac/results/P57-khoa-tai-khoan/anh/`) |
| K9 | Đạt. Admin cuối cùng: 409 `LAST_ADMIN`; hai admin khoá nhau cùng lúc (hai kết nối, rào chắn ở chỗ ghi nhật ký): đúng một lần thành công; khoá U trong lúc admin khác đặt lại mật khẩu của U: cả hai xong |
| K10 | Đạt. Migration `0022` lên, xuống, lên lại; giá trị cột đổi tên còn nguyên cả hai chiều; `token_hash` duy nhất; xoá tài khoản thì xoá trình duyệt quen. Database phát triển đã lên `0022` (0 tài khoản) |
| K11 | Đạt. e2e `accounts.spec.ts`: năm lần sai từ trình duyệt lạ, chủ vẫn đăng nhập trên trình duyệt quen; admin thấy thời gian chờ và gỡ |

Kiểm chứng:

- pytest api 1.550 qua / 24 bỏ qua; worker 1.574 qua; `ruff check`, `ruff format --check` sạch.
- vitest 744; typecheck, lint sạch.
- `npm run e2e` 147 qua / 1 bỏ qua (trước các sửa đổi sau review, vốn chỉ đụng backend); `npm run build && npm run e2e:web`
  (mã cuối) 156 qua / 1 bỏ qua. Cả hai `--workers=1`.
- Mutation 35/35 (`do-dac/scripts/mutation/mutants_p57.py`), chạy lại toàn bộ sau các sửa đổi của review. Lượt đầu Q15 là
  mutant tương đương do viết sai (thay đổi nằm trong nhánh không bao giờ thấy giá trị rỗng); đã viết lại.
- Test mới chạy trên mã cũ: không nạp được (model `TrustedDevice` chưa có); test migration hỏng ở cột `last_failed_at`;
  vitest hỏng ở `accountState`. Test của review chạy trên mã trước khi sửa: test deadlock hỏng với `OperationalError`
  (PostgreSQL phát hiện deadlock), hai test đổi mật khẩu trên trình duyệt quen hỏng.
- Sao lưu trước migration: `backups/db/vietstrain-truoc-p57-20261120.dump`.

## Review

Reviewer độc lập, hai pha. Pha 1 chỉ nhận yêu cầu, viết 40 điều cần kiểm (`do-dac/results/bang-chung/review-p57-pha1.txt`).
Ba điều làm đổi thiết kế trước khi viết mã: thu hồi trình duyệt quen khi đổi mật khẩu (mục 12), hạn 180 ngày kiểm ở server
(mục 31), test song song thật cho bộ đếm và trần 10 trình duyệt (mục 13, 19).

Pha 2 nhận patch và bằng chứng, kết luận "chấp nhận kèm sửa", không có phát hiện mức cao
(`review-p57-pha2.txt`). Mỗi phát hiện được kiểm lại trong mã và có test thấy hỏng trước khi sửa:

| # | Phát hiện | Xử lý |
|---|---|---|
| 1 | Trung bình. Deadlock: admin Y khoá mọi dòng admin `FOR UPDATE` rồi chờ dòng U, admin X giữ dòng U rồi ghi nhật ký với `actor_id = X` (khoá ngoại cần `KEY SHARE` trên dòng X) | Tái hiện bằng hai kết nối (`OperationalError`); mọi khoá dòng `app_user` thành `FOR NO KEY UPDATE`; test và mutant Q34 |
| 2 | Thấp–trung bình. Kẻ lạ giữ tài khoản phải chờ thì chủ bị chặn ở form đổi mật khẩu | Form đổi mật khẩu dùng bộ đếm của trình duyệt quen, như đăng nhập; ba test, mutant Q35 |
| 3 | Thấp. Thiếu mutant bỏ khoá dòng khi đăng nhập, đổi thứ tự băm, cờ `Secure`; Q19 bị bắt vì khoá ngoại; bảng so câu trả lời thiếu nhánh trình duyệt quen | Thêm Q31–Q33, test cờ `Secure`, viết lại Q19, thêm hai nhánh |
| 4 | Thấp. Tài liệu cũ còn ghi "5 lần trong 15 phút" | Sửa `SPEC-accounts.md`, ADR-008, chú thích ở `deploy/nginx/http.conf`; ontology cập nhật; báo cáo đồ án và báo cáo kỹ thuật sửa ở P65 |
| 5 | Thấp. Admin không thấy thời gian chờ riêng của một trình duyệt quen | Chấp nhận, ghi ở "Điều cần biết" |
| 6 | Thấp, nghi ngờ. Email có thật chạy thêm một truy vấn khi có cookie (dưới 1 ms so với một lần băm) | Chấp nhận, ghi ở "Điều cần biết" |

## Điều cần biết

- Lần sai từ trình duyệt lạ vẫn giữ được tài khoản phải chờ với mọi trình duyệt lạ (kể cả trình duyệt mới của chính chủ),
  nhiều nhất 15 phút mỗi lần; admin gỡ được bằng "Gỡ chờ" hay `unlock-user`.
- Trang tài khoản chỉ hiện thời gian chờ của tài khoản, không hiện thời gian chờ riêng của từng trình duyệt quen (tự hết
  sau nhiều nhất 15 phút; "Mở khoá", "Gỡ chờ" và `unlock-user` gỡ cả chúng).
- Khi có cookie `vs_device`, email có thật chạy thêm một truy vấn mà email lạ không chạy: chênh lệch dưới 1 ms so với một
  lần băm scrypt, nên không làm lộ được email nào có tài khoản trong thực tế.
- Xoá cookie của trình duyệt (hay dùng cửa sổ ẩn danh) thì trình duyệt thành trình duyệt lạ.
- Đổi mật khẩu thì các trình duyệt quen khác phải đăng nhập lại một lần mới thành trình duyệt quen.
- Trang tài khoản ở 390 px cuộn ngang trong khung bảng, nên cột tình trạng và nút "Gỡ chờ" không thấy ngay (có từ trước;
  sửa cùng bảng "Mẫu của tôi" ở P59).
