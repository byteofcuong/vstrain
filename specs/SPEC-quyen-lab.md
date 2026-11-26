# Quyền theo phòng xét nghiệm (Phase 58)

## Objective

Lần review 2026-11-17 thấy:

- **G6:** một tài khoản là một phòng. Hai người của cùng một phòng không thấy mẫu chưa công bố của nhau, không sửa hay
  công bố hộ nhau được. Tip công khai không ghi đơn vị đã nộp.
- **A3:** trần 2.000 tip tạm của một build là chung cho mọi người và đếm cả mẫu chưa công bố. Một phòng nộp nhiều thì
  chiếm hết chỗ của các phòng khác, mà các phòng khác không thấy những mẫu đó.

Sau phase này mẫu thuộc về một **phòng xét nghiệm** (`lab`), không thuộc về một tài khoản. Mọi điều kiện "của tôi" tính
theo phòng. Bản publish ghi tên phòng đã nộp mẫu. Đây là bản tối thiểu: một tài khoản thuộc đúng một phòng, không có vai
trò riêng trong phòng, không xoá phòng.

## Thiết kế

### Dữ liệu (migration `0023`)

- Bảng `lab`: `id`, `name` (1–100 ký tự in được, đã cắt khoảng trắng hai đầu), `name_key` (NFC rồi `casefold` của tên,
  duy nhất), `created_at`. Hai tên chỉ khác nhau ở chữ hoa, chữ thường hay cách dựng dấu là cùng một phòng. Khoá so
  sánh tính ở Python vì `lower()` của PostgreSQL phụ thuộc locale của database.
- `app_user.lab_id`: khoá ngoại tới `lab`, `ON DELETE RESTRICT`. Ràng buộc check: tài khoản `submitter` phải có phòng;
  admin có thể không có.
- `submission.lab_id`: khoá ngoại tới `lab`, `NOT NULL`, `ON DELETE RESTRICT`, có index. Đây là phòng sở hữu mẫu, ghi
  lúc nộp. `submission.submitter_id` giữ nguyên, chỉ để biết ai đã nộp.
- Không có endpoint xoá phòng. Phòng không xoá được khi còn tài khoản hay mẫu (khoá ngoại).
- **Chuyển dữ liệu:** mỗi tài khoản `submitter`, và mỗi tài khoản đã từng nộp mẫu (kể cả admin), thành một phòng riêng.
  Mẫu đã nộp thuộc phòng của người nộp. Mẫu GenBank không có dòng `submission` nên không đổi gì.
- **Tên phòng do migration tạo** là "Phòng <id của tài khoản>", không lấy tên hay email của người dùng (review pha 1,
  mục 3): tên phòng là thông tin công khai trên cây, còn tên hiển thị của tài khoản có thể là tên một người. Admin đổi
  tên sau. Cùng luật cho `accounts.service.create_user` khi không được chỉ phòng cho người nộp (CLI không có `--lab`,
  test cũ); tên đã có người dùng thì thêm hậu tố "-2", "-3"…
- Downgrade bỏ hai cột và bảng. `submitter_id` vẫn còn, nên quyền về lại theo người như trước.

### Ai thấy, ai sửa

- Tài khoản là **thành viên** của phòng khi `app_user.lab_id = submission.lab_id`. Mọi điều kiện "của tôi" đi qua một
  hàm duy nhất, `app/submissions/ownership.py: of_lab(user)`. Tài khoản không có phòng thì hàm trả `false()`, không bao
  giờ trả `lab_id IS NULL`: với `outerjoin`, mẫu GenBank có `submission.lab_id` rỗng, và so `== None` của SQLAlchemy sẽ
  biến chúng thành "của tôi" (review pha 1, mục 11).
- Thành viên của phòng thấy mọi mẫu của phòng ở "Mẫu của phòng" (`GET /api/submissions?scope=mine`) và ở trang chi tiết.
  Họ sửa và công bố được mẫu của phòng, và thấy mẫu chưa công bố của phòng làm tip tạm (`placements?scope=mine`).
- Tài khoản của phòng khác nhận 404 như mẫu không tồn tại.
- Admin vẫn thấy và công bố được mọi mẫu. Admin sửa được mẫu của phòng mình. Mẫu của phòng khác thì admin nhận 403
  `FORBIDDEN` như trước, vì admin không phải người chịu trách nhiệm về metadata của mẫu đó.
- Mẫu bị admin ẩn không hiện làm tip tạm với ai, kể cả thành viên của phòng. Điều này không đổi.
- **Chuyển một tài khoản sang phòng khác:** mẫu ở lại phòng cũ. Tài khoản mất quyền với mẫu của phòng cũ và có quyền với
  mẫu của phòng mới. Dòng nhật ký `user_lab_changed` ghi phòng cũ và phòng mới.
- **Lúc nộp, phòng của mẫu là phòng đọc sau khi khoá dòng tài khoản.** `_hold_limits` khoá dòng `app_user` bằng
  `FOR NO KEY UPDATE` (theo luật của P57) và trả về `lab_id` vừa đọc. Đổi phòng khoá cùng dòng đó, nên một lần nộp chạy
  song song với một lần đổi phòng ghi mẫu vào đúng phòng của tài khoản lúc mẫu được ghi (review pha 1, mục 23). Tài
  khoản không có phòng (admin) nộp mẫu thì nhận 403 `NO_LAB`.
- **Trần nộp** (`MAX_PENDING` 20 mẫu đang chờ, `MAX_PER_DAY` 200 mẫu một ngày) vẫn tính theo tài khoản: trần này chống
  một tài khoản làm đầy hàng đợi, và nếu tính theo phòng thì một người làm cả phòng phải chờ.

### Chuỗi giống hệt

- "Của tôi" nay là "của phòng". Báo giống hệt chỉ nói về mẫu công khai và mẫu của phòng. Mẫu của phòng đứng trước và có
  mã nội bộ. Mẫu chưa công khai của phòng khác không bao giờ được đếm hay nêu tên, như trước P58.
- Admin không có phòng chỉ được báo về mẫu công khai.

### Trần tip tạm theo phòng (A3)

- `VS_MAX_PLACEMENTS_PER_LAB` (mặc định 2.000) thay `VS_MAX_PLACEMENTS_PER_BUILD`: số tip tạm **của một phòng** trên một
  build, gồm cả mẫu đã công bố lẫn chưa công bố của phòng đó. Mẫu của phòng khác không chiếm chỗ của phòng này.
- `ingest_sample` không gắn mẫu lên build mà phòng của nó đã đủ trần (`full`). `place_pending` gắn mẫu mới nhất trước,
  mỗi phòng tới đủ trần của nó, và đếm số mẫu bị bỏ (`skipped`).
- Lời báo `full` ở "Mẫu của phòng" nói phòng của người xem đã đủ trần, không nói gì về phòng khác.
- Trần này là trần mềm: hai job gắn tạm chạy cùng lúc trên hai worker có thể vượt vài mẫu. Mục đích của nó là giới hạn
  số tip mà viewer tải, không phải một quyền.
- Viewer công khai tải nhiều nhất (số phòng × 2.000) tip tạm. Với vài chục phòng, con số này vẫn dưới quy mô đã đo
  (35.000 tip, P42).

### Tên phòng trong bản publish (G6)

- Bản publish của dataset nhận mẫu nộp (dengue: mọi cây của mầm bệnh có `lineages`) có thêm cột của webapp `lab` (vi
  "Phòng nộp mẫu", en "Submitting lab"), tip scope, categorical. Giá trị là tên **hiện tại** của phòng sở hữu mẫu. Mẫu
  GenBank để trống ("thiếu"). Sởi và SARS-CoV-2 không nhận mẫu nộp nên không có cột này.
- Mẫu chưa công bố hay bị ẩn bị cắt khỏi cây trước mọi cột (P53), nên tên phòng chỉ đi ra cùng mẫu đã công bố.
- Tip tạm mang thuộc tính `lab` cùng giá trị (`app/submissions/attributes.py`), để lọc theo phòng giống tip chính thức.
- **Đổi tên phòng** xếp publish lại mọi build hiện hành có mẫu của phòng làm tip (`queue_republish`), trong cùng
  transaction. Cây không được dựng lại.
- Tên phòng không vào hash đầu vào của build: nó chỉ là thuộc tính khi publish. 12 hash đầu vào phải y hệt trước và sau.
- Sau khi triển khai, publish lại 12 build hiện hành một lần bằng job `publish_build` (CLI `enqueue`) để cây đang có
  nhận cột mới.

### Admin

- `GET /api/admin/labs`: mọi phòng, kèm số tài khoản và số mẫu.
- `POST /api/admin/labs` `{name}`: tạo phòng (201). Tên sai thì 422 `VALIDATION_ERROR` (trường `name`, mã
  `INVALID_LAB_NAME`); trùng thì 409 `LAB_TAKEN`.
- `POST /api/admin/labs/{id}/name` `{name}`: đổi tên. Lỗi như trên, cộng 404 `LAB_NOT_FOUND`. Khoá dòng `lab` bằng
  `FOR NO KEY UPDATE`: INSERT mẫu chỉ cần khoá `KEY SHARE` trên dòng đó, nên lần nộp không phải chờ lần đổi tên.
- `POST /api/admin/users` nhận thêm `labId`. Tài khoản `submitter` phải có (422, trường `labId`, mã `LAB_REQUIRED`).
  Phòng không tồn tại thì 422 với mã `UNKNOWN_LAB`.
- `POST /api/admin/users/{id}/lab` `{labId}`: chuyển phòng (204). Chỉ admin mới được bỏ phòng (`labId: null`).
- `AccountOut` có thêm `labId`, `labName`. `GET /api/auth/me` trả thêm `labName`, để trang "Mẫu của phòng" ghi tên phòng.
- Nhật ký: `lab_created`, `lab_renamed` (tên cũ, tên mới), `user_lab_changed`; `user_created` ghi thêm `lab_id`.
- CLI: `create-user --lab TÊN` dùng phòng có tên đó, chưa có thì tạo. Không có `--lab` thì người nộp có phòng riêng như
  migration. API thì bắt buộc chọn phòng: admin trên trang phải chọn có chủ ý.

### Giao diện

- Trang tài khoản có thêm phần "Phòng xét nghiệm" ở trên danh sách tài khoản: bảng tên, số tài khoản, số mẫu, nút đổi tên
  ngay trên dòng, và form thêm phòng.
- Bảng tài khoản có cột "Phòng", với ô chọn để chuyển phòng. Form tạo tài khoản có ô chọn phòng; vai trò người nộp thì ô
  này bắt buộc.
- "Mẫu của tôi" thành "Mẫu của phòng" kèm tên phòng, và có cột "Người nộp". Admin xem "Mọi mẫu" thì có thêm cột "Phòng".
- Câu chữ có "của bạn" ở chỗ nay là "của phòng" được sửa.

## Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| L1 | Migration `0023` lên, xuống, lên lại trên database có dữ liệu: người nộp, admin đã nộp, admin chưa nộp, mẫu GenBank, mẫu ẩn, mẫu chưa công bố. Mỗi tài khoản cần phòng có đúng một phòng tên "Phòng <id>"; mọi mẫu nộp có phòng của người nộp; GenBank không có dòng nào đổi. Quyền của từng tài khoản sau khi lên trả đúng như trước khi lên | `test_migrations.py` |
| L2 | Ràng buộc: người nộp không có phòng bị database từ chối; hai tên chỉ khác chữ hoa hay cách dựng dấu bị từ chối; không xoá được phòng còn tài khoản hay mẫu | `test_migrations.py`, `test_labs.py` |
| L3 | Hai tài khoản cùng phòng thấy mẫu của nhau ở danh sách, trang chi tiết và tip tạm `scope=mine`; phòng khác nhận 404 và không thấy tip tạm chưa công bố; mẫu ẩn không hiện với ai; admin thấy mọi mẫu | `test_labs.py` |
| L4 | Thành viên phòng sửa và công bố được mẫu của phòng; phòng khác nhận 404; admin ngoài phòng công bố được, sửa thì nhận 403 | `test_labs.py` |
| L5 | Chuỗi giống hệt: mẫu của phòng được đếm và có mã; mẫu chưa công bố của phòng khác không được đếm, cả lúc nộp lẻ lẫn nộp lô; admin không phòng chỉ thấy mẫu công khai; mẫu GenBank không bao giờ là "của phòng" | `test_labs.py` |
| L6 | Chuyển phòng: mẫu ở lại phòng cũ, tài khoản mất quyền với chúng; lần nộp song song với lần chuyển phòng (hai kết nối thật) ghi mẫu vào phòng của tài khoản lúc ghi; admin không phòng nộp thì nhận 403 `NO_LAB` | `test_labs.py` |
| L7 | Trần tip tạm theo phòng: phòng X đủ trần thì mẫu của phòng Y vẫn được gắn, ở cả `ingest_sample` và `place_pending`; mẫu chưa công bố của X chỉ chiếm chỗ của X; mẫu đã thành tip chính thức hay không còn `accepted` thì không được đếm | `test_labs.py`, `test_submissions_api.py` |
| L8 | Bản publish của cây dengue có cột `lab` mang tên phòng ở tip là mẫu nộp, trống ở tip GenBank; cây sởi và SARS-CoV-2 không có cột này; mẫu chưa công bố không làm tên phòng xuất hiện; tip tạm có `attributes.lab`; đổi tên phòng xếp publish lại đúng các build có mẫu của phòng | `test_labs.py`, `test_build_publish.py` |
| L9 | API admin cho phòng và tài khoản: chỉ admin; lỗi đúng mã; nhật ký đủ; CLI `create-user --lab` | `test_labs.py`, `test_cli.py` |
| L10 | Giao diện: phần phòng xét nghiệm, cột và ô chọn phòng, "Mẫu của phòng" có cột người nộp; ở 390 px không tràn trang | vitest, e2e, ảnh 1280/390 px |
| L11 | Test quét mọi lần dùng `submitter_id` trong `app/`: chỉ được dùng ở chỗ ghi lần nộp, ở trần nộp theo tài khoản và ở tên người nộp; mọi điều kiện so `Submission.lab_id` nằm ở `ownership.py` | `test_lab_ownership_scan.py`, mutant thêm `submitter_id == user.id` |
| L12 | e2e: hai tài khoản cùng phòng thấy mẫu chưa công bố của nhau ở "Mẫu của phòng"; tài khoản phòng khác không thấy | e2e `submission.spec.ts` (chạy trong nhóm `submission`, vì nó nộp mẫu) |
| L13 | Publish lại 12 build hiện hành của database phát triển: không có build mới, cây giữ nguyên số node, 12 hash đầu vào y hệt; 10 cây dengue có cột `lab` | script ở `do-dac/scripts/p58-quyen-lab/` |

## Kết quả

Chạy ngày 2026-11-20, trên mã cuối.

| # | Kết quả |
|---|---|
| L1 | Đạt. Migration `0023` lên, xuống, lên lại trên database có người nộp có và không có mẫu, admin đã nộp, admin chưa nộp, mẫu ẩn, mẫu chưa công bố, mẫu GenBank: ba tài khoản cần phòng có phòng "Phòng <id>", admin chưa nộp không có; mọi mẫu nộp thuộc phòng của người nộp; GenBank không có dòng `submission`; xuống thì `submitter_id` còn nguyên. Database phát triển đã lên `0023` (0 tài khoản, 0 phòng) |
| L2 | Đạt. Ràng buộc `lab_required`; tên chỉ khác chữ hoa, khoảng trắng hai đầu hay cách dựng dấu bị từ chối (`LabTaken`); tên rỗng, quá 100 ký tự, có tab hay xuống dòng bị từ chối; phòng còn tài khoản hay mẫu không xoá được; tên 100 ký tự có khoá so sánh dài nhất (300) vẫn vừa cột |
| L3 | Đạt. Hai người cùng phòng thấy mẫu của nhau ở danh sách (kèm người nộp và tên phòng), trang chi tiết và tip tạm `scope=mine`; phòng khác nhận 404 và không thấy tip; mẫu ẩn không hiện với ai; admin thấy mọi mẫu |
| L4 | Đạt. Người cùng phòng sửa và công bố được (nhật ký `by: lab`); phòng khác 404; admin ngoài phòng công bố được, sửa thì 403 |
| L5 | Đạt. Nộp lẻ và nộp lô chỉ được báo mẫu của phòng (có mã) và mẫu công khai; mẫu chưa công bố của phòng khác không được đếm; admin không phòng chỉ thấy mẫu công khai, mẫu GenBank không thành "của phòng" |
| L6 | Đạt. Chuyển phòng: mẫu ở lại phòng cũ, nhật ký `user_lab_changed`; hai kết nối thật: lần chuyển phòng chờ lần nộp đang giữ khoá; hai lần chuyển phòng cùng lúc ghi "từ" đúng phòng; lần nộp không chặn dòng nhật ký trỏ tới tài khoản; admin không phòng nộp thì 403 `NO_LAB` |
| L7 | Đạt. Phòng A đủ trần (kể cả bằng mẫu chưa công bố) thì mẫu phòng B vẫn được gắn ở `place_pending` và `ingest_sample`; mẫu đã thành tip chính thức không chiếm chỗ; các test trần cũ của Phase 34 qua với trần theo phòng |
| L8 | Đạt. Cột `lab` (vi "Phòng nộp mẫu", en "Submitting lab") ở cây dengue, trống ở tip GenBank, không có tên phòng của mẫu chưa công bố; sởi và SARS-CoV-2 không có cột; tip tạm có `attributes.lab`; đổi tên phòng xếp publish lại đúng build có mẫu của phòng |
| L9 | Đạt. API phòng chỉ cho admin (403); mã lỗi `LAB_TAKEN`, `INVALID_LAB_NAME`, `LAB_NOT_FOUND`, `LAB_REQUIRED`, `UNKNOWN_LAB`; nhật ký `lab_created`, `lab_renamed`; `GET /api/auth/me` có `labName`; CLI `create-user --lab` dùng chung phòng không kể chữ hoa, không có `--lab` thì có phòng riêng |
| L10 | Đạt. e2e `accounts.spec.ts`: thêm phòng, chọn phòng khi tạo tài khoản, đổi tên phòng; ảnh 1280/390 px ở `do-dac/results/P58-quyen-lab/anh/` (không tràn trang ở 390 px; bảng tài khoản cuộn ngang trong khung như trước, sửa ở P59) |
| L11 | Đạt. `test_lab_ownership_scan.py`: `submitter_id` chỉ ở `_store`, `hold_limits`, `describe`; phép so `Submission.lab_id` (ngoài nối sang bảng `lab`) chỉ ở `ownership.py`; mutant L02 (danh sách theo người nộp) bị bắt |
| L12 | Đạt. e2e `submission.spec.ts`: hai người cùng phòng thấy mẫu chưa công bố của nhau ở "Mẫu của phòng"; người phòng khác thấy danh sách trống và nhận 404 |
| L13 | Đạt. `python -m app.cli republish` trên database phát triển: 12 job `publish_build` thành công; vẫn 63 build; số node và tip của 12 cây không đổi; 10 cây dengue có cột `lab` (rỗng: chưa có mẫu nộp), sởi và SARS-CoV-2 giữ nguyên thư mục publish. 12 hash đầu vào tính bằng mã `main` và mã nhánh trên cùng dữ liệu: y hệt |

Kiểm chứng:

- pytest api 1.586 qua / 24 bỏ qua; worker 1.610 qua; `ruff check`, `ruff format --check` sạch.
- vitest 747; typecheck, lint sạch.
- `npm run e2e` 148 qua / 1 bỏ qua (trước các sửa sau review: chuỗi tiếng Anh, câu giới thiệu "Mẫu của phòng", số của phòng sau khi đổi tên); `npm run build && npm run e2e:web` (mã cuối) 157 qua / 1 bỏ qua. Cả hai `--workers=1`.
- Mutation 28/28 (`do-dac/scripts/mutation/mutants_p58.py`). Lượt đầu L12 (chuyển phòng không khoá dòng tài khoản) sống sót: lệnh UPDATE tự khoá dòng nên cuộc đua với lần nộp vẫn đúng; khoá còn cần để nhật ký ghi đúng phòng cũ khi hai lần chuyển chạy cùng lúc, nên thêm test đó.
- Test mới chạy trên mã cũ: `test_labs.py` không nạp được (chưa có `app.accounts.labs`); test migration hỏng (chưa có bảng `lab`); test quét thấy 10 chỗ `submitter_id` là điều kiện quyền.
- Sao lưu trước migration: `backups/db/vietstrain-truoc-p58-20261120.dump`.

## Review

Reviewer độc lập, hai pha. Pha 1 chỉ nhận yêu cầu, viết 38 điều cần kiểm (`do-dac/results/bang-chung/review-p58-pha1.txt`).
Những điều làm đổi thiết kế trước khi viết mã: tên phòng do migration tạo không lấy tên hay email người dùng (mục 3,
tên phòng là thông tin công khai); tài khoản không phòng không bao giờ so `lab_id IS NULL` (mục 11); phòng của mẫu mới
đọc sau khi khoá (mục 23); khoá dòng `lab` khi đổi tên bằng `FOR NO KEY UPDATE` (mục 24).

Pha 2 nhận patch và bằng chứng, kết luận "chấp nhận kèm sửa", không có phát hiện mức cao
(`review-p58-pha2.txt`). Mỗi phát hiện được kiểm lại trong mã:

| # | Phát hiện | Xử lý |
|---|---|---|
| 1 | Thấp. Tên 100 ký tự có thể cho khoá so sánh dài hơn 400 (ví dụ U+FDFA) | Không đúng: U+FDFA chỉ dài ra ở NFKC; quét mọi code point thì một ký tự sau NFC và casefold dài nhiều nhất 3, nên khoá dài nhiều nhất 300. Thêm test biên ("ﬃ" × 100 cho khoá 300 ký tự) |
| 2 | Thấp. Bản tiếng Anh còn "My samples", "only you and administrators" | Sửa; vitest quét mọi chuỗi hai thứ tiếng (hỏng trước khi sửa) |
| 3 | Thấp. Đặc tả ghi mã `NOT_SUBMITTER`, mã thật là `FORBIDDEN` | Sửa đặc tả; tên file e2e của L12 cũng sửa |
| 4 | Thấp, thiết kế. Viewer công khai tải tới (số phòng × 2.000) tip tạm | Ghi ở "Điều cần biết" |
| 5 | Ghi chú. Đổi tên phòng trả số tài khoản và số mẫu bằng 0 | Sửa: trả cùng số như danh sách; test hỏng trước khi sửa |

## Điều cần biết

- Tên phòng là thông tin công khai: nó hiện ở cột "Phòng nộp mẫu" của cây cùng mẫu đã công bố. Phòng do migration tạo
  tên "Phòng <id của tài khoản>"; admin nên đổi thành tên thật của đơn vị.
- Cây dengue luôn có cột "Phòng nộp mẫu", kể cả khi chưa có mẫu nộp nào (cột trống).
- Trần nộp (20 mẫu đang chờ, 200 mẫu một ngày) vẫn tính theo tài khoản, không theo phòng.
- Trần tip tạm là trần mềm theo phòng: viewer công khai có thể tải tới (số phòng × 2.000) tip tạm, và hai job gắn tạm
  chạy cùng lúc có thể vượt vài mẫu. Với vài chục phòng thì vẫn dưới quy mô đã đo (35.000 tip).
- Chuyển tài khoản sang phòng khác không mang mẫu theo; người đó mất quyền với mẫu của phòng cũ.
- Admin không có phòng xem và công bố được mọi mẫu nhưng không nộp được; muốn nộp thì chọn phòng cho chính mình.
- Không có endpoint xoá phòng; phòng còn tài khoản hay mẫu không xoá được ở database.
- Ở 390 px, bảng tài khoản (có thêm cột "Phòng") cuộn ngang trong khung như trước; sửa cùng "Mẫu của phòng" ở P59.

## Phase 68: phòng xét nghiệm, admin và câu chữ (review lần hai)

Sửa các phát hiện #7, #8, #9, #13, #14, F4, G5–G12 của review ngày 2026-11-23. Một phần nằm ở đặc tả khác:
G12 ở `SPEC-mau-nop-vao-cay.md`, #13 ở `SPEC-canh-bao-khoa-hoc.md`; tiêu chí của cả phase ở đây.

### Thiết kế

- **Tỉnh kế thừa khi nộp lô (#7).** Tên tỉnh không còn hiệu lực vào ngày lấy mẫu thì đi theo `successor_code`
  như bộ phân giải GenBank: `PlaceResolver.current_unit(code, date_max)` là cửa công khai của `_unit_valid_until`, với
  `date_max` là ngày muộn nhất của khoảng ngày lấy mẫu. Chỉ khi không tên nào khớp một tỉnh còn hiệu lực thì mới đi theo
  kế thừa; kết quả vẫn phải còn hiệu lực trong khoảng ngày, không thì vẫn là `UNIT_NOT_VALID_ON_DATE`. Nhiều tỉnh cũ
  cùng tên đi về nhiều tỉnh khác nhau thì là `AMBIGUOUS_UNIT`. Mã tỉnh thì không đổi: mã cũ ghi cho ngày sau mốc là
  một lỗi rõ ràng, như ở form một mẫu (người nộp chọn trong danh sách tỉnh còn hiệu lực).
- **Mẫu kẹt ở `failed` (#8).** Cảnh báo `submissions_failed` (mức `warning`, `count`): số mẫu nộp còn ở `received` mà
  job kiểm tra không còn chờ hay chạy, đúng điều kiện của stage `failed`. Không giới hạn thời gian như `jobs_failed`:
  mẫu không tự ra khỏi trạng thái này.
- **Chuyển phòng phải xác nhận (#9).** Đổi ô chọn phòng ở bảng tài khoản chỉ mở lời hỏi tại chỗ (kiểu của
  `JobsPanel`), nêu tên tài khoản, phòng cũ, phòng mới, và nói tài khoản sẽ thấy, sửa, công bố được mẫu chưa công bố
  của phòng mới. Chỉ nút "Chuyển phòng" mới gọi API; "Thôi" đưa ô chọn về phòng cũ.
- **Câu chữ (#14, #13, F4, G8).** Mẫu chưa công bố là của phòng: "chỉ phòng đã nộp và quản trị viên thấy", "Chỉ người
  của phòng đã nộp mẫu mới sửa được nó", "Chỉ phòng tôi và quản trị viên". Test chặn các cụm cũ ở cả hai ngôn ngữ. Cây
  gộp bốn serotype "dùng một tốc độ đồng hồ cố định chung", không "ước lượng". Câu "vị trí không chắc" viết "cứ khoảng
  năm mẫu thì có một mẫu". Lời báo đăng nhập hỏng không còn hứa "15 phút" (thời gian chờ tăng dần từ P57, và tài khoản
  có thể bị admin khoá): "đợi ít phút rồi thử lại, hoặc liên hệ quản trị viên".
- **Stage `full` (G5).** Mẫu đạt kiểm tra, chưa vào cây, chưa được gắn tạm, job đã xong êm, mà ở ít nhất một cây mẫu
  hợp, build hiện hành đã có đủ `max_placements_per_lab` mẫu tạm của phòng thì stage là `full`, không phải `accepted`
  ("chưa có cây để gắn tạm"). Câu: phòng đã đủ số mẫu tạm trên cây nên mẫu chưa được gắn tạm; mẫu được xét khi cây được dựng lại.
- **TSV đầy đủ (G6).** Thêm cột `stage`, `clade` (clade của các chỗ gắn tạm, `slug: clade`), `in_trees` (cây mà mẫu là
  tip chính thức), `not_in_tree` (`slug: lý do` của lần dựng gần nhất), `reject_code`, `hidden_reason`. File mở đầu bằng
  BOM UTF-8, để Excel đọc đúng chữ có dấu. Ô vẫn qua `spreadsheet_safe`.
- **`SAMPLE_GONE` (G7).** Trang admin có câu cho mã này: mẫu của job đã bị xoá, không chạy lại được.
- **Mẫu ẩn không có link tới cây (G9).** `describe` trả `placements` và `in_datasets` rỗng cho mẫu `hidden`: tip của
  nó đã bị gỡ khỏi bản publish, link chỉ mở một cây không có nó.
- **Lô (G10).** Gợi ý file metadata ghi đủ UTF-8, UTF-16, Windows-1258. Dòng tiêu đề không có tab mà tách bằng dấu phẩy
  hay chấm phẩy ra đủ cột thì báo `CSV_NOT_TSV` (field `metadata`), không báo "thiếu cột". Ngày nhận thêm dấu gạch:
  `15-01-2024`, `01-2024`.
- **Admin (G11).**
  - `DELETE /api/admin/labs/{id}` (204): chỉ xoá được phòng không còn tài khoản nào và chưa từng nộp mẫu; còn thì 409
    `LAB_IN_USE`; không có thì 404 `LAB_NOT_FOUND`. Khoá dòng `lab` bằng `FOR UPDATE` trước khi đếm, nên lần chuyển tài
    khoản vào phòng hay lần nộp mẫu chạy cùng lúc (khoá `KEY SHARE` của khoá ngoại) phải chờ. Lần chuyển phòng và lần
    tạo tài khoản kiểm phòng bằng `FOR KEY SHARE` thay vì `session.get`, nên sau khi phòng bị xoá chúng nhận
    `UNKNOWN_LAB` chứ không phải lỗi 500 vì khoá ngoại. Nhật ký `lab_deleted` (mã, tên).
  - `PATCH /api/admin/users/{id}` `{displayName?, email?}` (200, trả `AccountOut`): luật như lúc tạo (422
    `INVALID_EMAIL`, `INVALID_NAME`; 409 `EMAIL_TAKEN`; 404 `USER_NOT_FOUND`). Khoá dòng tài khoản `FOR NO KEY UPDATE`.
    Nhật ký `user_updated` chỉ ghi tên các trường đã đổi, không ghi email cũ hay mới. Phiên của tài khoản giữ nguyên.
  - Trang tài khoản của người đang đăng nhập hiện tên phòng.
  - Giao diện: nút "Xoá" ở dòng phòng không có tài khoản và mẫu (hỏi lại tại chỗ); nút "Sửa" ở dòng tài khoản mở form
    sửa tên và email ngay trên dòng.
- **Mẫu nộp mới nhất trước (G12).** Ở `SPEC-mau-nop-vao-cay.md`.

### Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| Q1 | Lô có tên tỉnh cũ (bộ 63) với ngày sau ngày tỉnh đó hết hiệu lực được nhận, mẫu mang mã tỉnh kế thừa; ngày trước mốc thì giữ tỉnh cũ; ngày ở khoảng trống giữa hai mốc vẫn bị từ chối; `current_unit` theo đúng luật của `_unit_valid_until` | `test_submissions_api.py`, `test_geo_resolve.py` |
| Q2 | `submissions_failed` đếm mẫu `received` có job đã dừng hay không có job, kể cả từ nhiều ngày trước; không đếm mẫu còn job chờ, chạy | `test_alerts.py`, `alerts.test.ts` |
| Q3 | Đổi ô chọn phòng không gọi API; lời hỏi nêu tên hai phòng; "Thôi" đưa ô về phòng cũ; "Chuyển phòng" gọi API | e2e `accounts.spec.ts` |
| Q4 | Không câu nào (vi, en) còn cụm của mô hình một người nộp; câu cây gộp nói "cố định"; câu vị trí không chắc nói "năm mẫu"; lời đăng nhập hỏng không nói "15 phút" và nhắc quản trị viên | `i18n.test.ts` |
| Q5 | Stage `full` khi phòng đủ trần ở một cây mẫu hợp; phòng khác đủ trần thì không; mẫu đã gắn hay đang chạy thì không | `test_submissions_api.py`, `form.test.ts` |
| Q6 | TSV có BOM, sáu cột mới đúng giá trị, ô công thức vẫn bị vô hiệu | `test_submissions_export.py` |
| Q7 | `SAMPLE_GONE` có câu riêng | `format.test.ts` |
| Q8 | Mẫu ẩn có `placements`, `inDatasets` rỗng | `test_submissions_api.py` |
| Q9 | CSV dấu phẩy, chấm phẩy nhận `CSV_NOT_TSV`; `15-01-2024`, `01-2024` đọc được; gợi ý mã ghi ba bảng mã | `test_submission_validate.py`, `batch.test.ts` |
| Q10 | Xoá phòng: chỉ admin; phòng trống xoá được, còn tài khoản hay mẫu thì 409 và không mất gì; nhật ký; xoá song song với chuyển tài khoản vào phòng (hai kết nối thật) cho một bên thắng sạch, không có 500 | `test_labs.py` |
| Q11 | Sửa tài khoản: chỉ admin; email chuẩn hoá, trùng thì 409; tên, email sai thì 422; nhật ký không chứa email; phiên còn | `test_labs.py` |
| Q12 | Trang tài khoản hiện tên phòng; nút xoá phòng và form sửa tài khoản chạy trên stack thật; 390 px không tràn | e2e, ảnh 1280/390 px |

### Kết quả (ghi ngày 2026-12-11)

| ID | Kết quả |
|---|---|
| Q1 | đạt: `test_geo_resolve.py` (`current_unit` theo đúng luật của `resolve`); `test_submissions_api.py` ("Khánh Hòa" với ngày sau mốc thành tỉnh kế thừa `vn34:`; mã `vn63:khanh-hoa` với ngày sau mốc vẫn bị từ chối; "Ha Noi" với ngày 15-08-2025 là Hà Nội của bộ mới) |
| Q2 | đạt: `test_alerts.py` (ba mẫu kẹt: không có job, job hỏng, job bị huỷ, kể cả job hỏng từ năm ngày trước; mẫu còn job chờ hay chạy không được đếm), `alerts.test.ts` |
| Q3 | đạt: e2e `accounts.spec.ts` ("Thôi" rồi tải lại trang: tài khoản vẫn ở phòng cũ; "Chuyển phòng" mới chuyển). Ảnh 01 |
| Q4 | đạt: `i18n.test.ts` (mục "what the pages say after the second review"). e2e `auth.spec.ts` và `submission.spec.ts` đọc câu mới |
| Q5 | đạt: `test_submissions_api.py` (bốn test: phòng đủ trần thì `full`; phòng khác đủ trần thì không; mẫu đang chạy hay gắn hỏng giữ stage của nó), `form.test.ts` |
| Q6 | đạt: `test_submissions_export.py` (BOM; sáu cột mới; ô công thức vẫn có dấu nháy) |
| Q7 | đạt: `format.test.ts` |
| Q8 | đạt: `test_submissions_api.py` (`test_a_hidden_sample_has_no_way_to_the_tree`) |
| Q9 | đạt: `test_submission_validate.py` (CSV phẩy, CSV chấm phẩy có BOM; file TSV có dấu phẩy trong ô vẫn là TSV; tiêu đề phẩy thiếu cột vẫn là `MISSING_COLUMN`; `15-01-2024`, `01-2024`; `15-13-2024` vẫn sai), `batch.test.ts`. Ảnh 05 |
| Q10 | đạt: `test_labs.py` (chỉ admin; phòng trống xoá được; phòng có tài khoản hay có mẫu thì 409 và không mất gì; nhật ký `lab_deleted`; ba test đua hai kết nối thật: xoá rồi chuyển, chuyển rồi xoá, xoá rồi tạo tài khoản). Ảnh 03 |
| Q11 | đạt: `test_labs.py` (sửa tên, email; email chuẩn hoá; trùng 409; sai 422 và không đổi gì; không đổi gì thì không ghi nhật ký; nhật ký chỉ có `{"fields": [...]}`; phiên còn). Ảnh 02 |
| Q12 | đạt: e2e `accounts.spec.ts` trên stack thật; ảnh 01–05 ở 1280 px và 390 px, không trang nào tràn ngang |

Kiểm chứng chung:
- pytest api 1.770 qua, 24 bỏ qua trên lượt đầy đủ (1.738 sau P66; P67 không đổi backend); test đua thêm sau review chạy riêng, qua. pytest worker 1.794 qua; `ruff check`, `ruff format --check` sạch.
- vitest 857 qua (850 trước P68); typecheck, lint sạch.
- `npm run e2e` 165 qua, 1 bỏ qua; `npm run e2e:web` 174 qua, 1 bỏ qua (P67: 164 và 173). Một lượt `npm run e2e` có `viewer.spec.ts` (rê chuột 100 tip ngẫu nhiên) hỏng một lần, lượt sau qua; P68 không đổi viewer.
- 12 hash đầu vào y hệt `main` trên cùng dữ liệu: G12 chỉ đổi thứ tự mẫu nộp được chọn, không đổi cấu hình.
- Mutation 19/20 (`do-dac/scripts/mutation/mutants_p68.py`, `mutants_p68_list.py`), một mutant tương đương (M01, xem "Review").

Ảnh chụp: `do-dac/results/P68-phong-admin/anh/`. Ảnh ở 390 px tìm ra một lỗi mà e2e chưa kiểm. Ô thao tác của bảng phòng giữ chữ trên một dòng, nên lời hỏi xoá phòng bị đẩy ra ngoài màn hình, và hai nút "Xoá", "Thôi" không thấy được. Đã sửa: lời hỏi và form đổi tên trong ô đó xuống dòng như chữ thường. Trước khi sửa, đã thêm vào e2e một bước kiểm hai nút nằm trong 390 px, và thấy bước đó hỏng. Cùng lúc, nút xác nhận đổi chữ thành "Xoá"; tên phòng chỉ còn ở nhãn cho trình đọc màn hình, không lặp "Xoá phòng Phòng …".

### Review (hai pha)

Pha 1: reviewer chỉ nhận yêu cầu (xoá phòng, sửa tài khoản, xác nhận chuyển phòng) và viết 31 điều cần kiểm. Các rủi ro chính:
- đua giữa nộp mẫu và xoá phòng;
- test đua giả;
- nút Xoá hiện ở phòng đã nộp mẫu;
- nhật ký lộ email;
- PATCH làm mất phiên hay phá bộ đếm đăng nhập.

Pha 2 nhận patch và bằng chứng. Kết luận: **chấp nhận**, không có phát hiện cao hay trung bình. Có bốn phát hiện thấp, đã kiểm lại từng cái trong mã:

1. **Thiếu test đua giữa `create_user` và xoá phòng.** Đúng: mutant M04 (bỏ `hold_lab` khi tạo tài khoản) sống sót. Đã thêm `test_creating_an_account_in_a_lab_being_deleted_gets_an_answer_not_a_crash`. Test này hỏng trên mutant (lỗi khoá ngoại thô thay cho `LabNotFound`) và qua trên mã thật.
2. **Chuyển phòng hỏng thì danh sách phòng không tải lại.** Đúng, chưa sửa. Lời báo vẫn hiện (`UNKNOWN_LAB`), tải lại trang thì đúng. Ghi ở "Điều cần biết".
3. **Sửa chính mình mà `refreshMe` hỏng sau khi PATCH đã lưu thì trang báo lỗi.** Đúng, chưa sửa. Chỉ xảy ra khi mạng đứt giữa hai request; tải lại trang thấy tên mới.
4. **PATCH với mã không có và thân sai trả 422 trước 404.** Đúng, giữ nguyên: kiểm dữ liệu gửi lên trước rồi mới tìm tài khoản. Chỉ admin gọi được, nên không lộ gì.

Mutant M01 (xoá phòng không khoá `FOR UPDATE`) sống sót, và là mutant tương đương. Khoá ngoại `app_user.lab_id`, `submission.lab_id` là RESTRICT, và lần xoá bắt `IntegrityError` trong savepoint. Vì vậy không có khoá dòng thì kết quả cho người gọi vẫn y hệt: lần chuyển, tạo hay nộp chạy cùng lúc vẫn nhận `LAB_IN_USE` hoặc `LAB_NOT_FOUND`. Khoá vẫn được giữ, để kết luận đến từ lần đếm chứ không từ lỗi của database.

### Điều cần biết

- Tên tỉnh cũ trong lô chỉ đi theo tỉnh kế thừa khi không tên nào khớp một tỉnh còn hiệu lực ở ngày đó. Mã tỉnh thì không đi theo: form nộp lẻ chỉ cho chọn tỉnh còn hiệu lực, và mã sai ngày là lỗi rõ ràng.
- `submissions_failed` dùng đúng điều kiện của stage `failed` ở "Mẫu của phòng". Cảnh báo hết khi admin chạy lại job của mẫu, hoặc khi mẫu được xoá.
- Ngày `15-01-2024` nay là ngày hợp lệ. Test cũ dùng chuỗi này làm "ngày sai" đã đổi sang `15-13-2024`.
- Thứ tự mẫu nộp (G12) đổi nhưng `include.txt` vẫn chỉ là danh sách, nên hash đầu vào không đổi. Mẫu cũ bị đẩy ra có lý do `no_room`, câu nói "mẫu công bố mới hơn được ưu tiên".
- Phòng xoá được chỉ khi chưa từng có mẫu, nên không có bản publish nào mang tên nó, và không phải publish lại.
- Lần chuyển phòng hỏng (ví dụ phòng vừa bị xoá ở tab khác) không tải lại danh sách phòng; tải lại trang thì ô chọn đúng.
- `getByLabel("Email")` của Playwright khớp theo chuỗi con, không phân biệt hoa thường, nên trên trang tài khoản nó khớp cả nút "Sửa tên, email của …". Test ở trang đó phải dùng `exact: true`.
