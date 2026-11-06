# Công cụ cho người nộp (Phase 59)

## Objective

Lần review 2026-11-17 thấy phòng xét nghiệm thiếu những việc thường ngày (G5, G9–G11, C5):

- **G5:** không xoá được mẫu nộp nhầm, không tải được danh sách mẫu của mình.
- **G9:** nộp lô từ Excel hay hỏng: file không phải UTF-8, ngày ghi dd/mm/yyyy, tên tỉnh phải đúng dấu.
- **G10:** "Mẫu của phòng" chỉ tải 200 dòng, không phân trang, không tìm được.
- **G11:** metadata mỏng cho dịch tễ: không có quận/huyện, mã mẫu của phòng, đơn vị gửi mẫu.
- **C5:** tải TSV ở viewer không chặn công thức bảng tính (ô bắt đầu bằng `=`, `+`, `-`, `@`).
- Admin ẩn mẫu mà phòng không biết vì sao.
- Bảng "Mẫu của phòng" và bảng tài khoản cuộn ngang ở màn hình 390 px.

## Thiết kế

### Xoá mẫu

- `DELETE /api/submissions/{id}` (204). Người của phòng đã nộp mẫu, hoặc admin.
- Chỉ xoá được mẫu nộp **chưa từng vào build nào**: không có dòng `build_sample` ở bất kỳ build nào, kể cả build cũ. Mẫu đã
  vào một build nằm trong file bất biến của build đó (ADR-009); muốn bỏ nó khỏi cây công khai thì admin ẩn.
- Từ chối:
  - mẫu không có, mẫu GenBank, mẫu của phòng khác: 404 như mẫu không tồn tại;
  - mẫu đang được kiểm tra (job còn chờ hay đang chạy): 409 `SAMPLE_BEING_CHECKED`;
  - mẫu đã vào một build: 409 `SAMPLE_IN_A_BUILD`.
- Xoá thật khỏi database. Khoá ngoại kéo theo chuỗi, kết quả gióng, chỗ gắn tạm, lần nộp, ghi chú lý do bị loại. Job kiểm
  tra của mẫu ở lại (`submission.job_id` là `SET NULL`) để nhật ký của worker còn đọc được.
- Nhật ký `sample_deleted`, subject `sample:<mã nội bộ>`, ghi `by` (`lab` hay `admin`) và mã phòng. Không ghi tên mẫu hay
  metadata.
- **Đồng thời.** Xoá lấy khoá advisory `VISIBILITY_LOCK` loại trừ (như ẩn, hiện), rồi khoá dòng mẫu, rồi mới xét
  `build_sample` và job. Bước chọn mẫu của job dựng cây (`choose`, rồi `start_build`) lấy cùng khoá ở chế độ chia sẻ cho
  tới khi ghi xong `build_sample` và commit:
  - chọn mẫu trước: lần xoá chờ, rồi thấy mẫu đã vào build và từ chối;
  - xoá trước: lần chọn mẫu không còn thấy mẫu.
  Không có lúc nào job dựng cây hỏng vì khoá ngoại tới một mẫu vừa bị xoá. Lượt xét lịch (`select_samples`) chỉ tính hash
  nên không lấy khoá: nó chọn mẫu cho mọi dataset trong một transaction.
- Job còn chờ "nói tới mẫu" khi `params` chứa `{"sample_id": <id>}` (phép chứa của jsonb, không ép kiểu: job xếp tay có
  `sample_id` là chuỗi không làm hỏng lần xoá).
- Job gắn tạm (`place_pending`) và job tính bù độ phủ (`gene_coverage`) không khoá dòng mẫu suốt lần chạy Nextclade: mẫu
  bị xoá trong lúc đó thì job bỏ qua nó (`gone`), không hỏng. Lần xoá không phải chờ chúng.
- Mẫu đang là tip tạm thì biến mất khỏi cây ngay (tip tạm đọc trực tiếp từ database); không cần publish lại.

### Tải danh sách mẫu (TSV)

- `GET /api/submissions/export` trả `text/tab-separated-values; charset=utf-8`, `Content-Disposition: attachment`,
  `Cache-Control: no-store`. Cùng phạm vi và ô tìm với danh sách: `scope=mine` (mặc định, mẫu của phòng) hay `scope=all`
  (chỉ admin), `q`.
- Cột: `internal_id`, `lab_code`, `name`, `collection_date`, `province_code`, `province`, `district`, `sent_by`, `host`,
  `status`, `published`, `lineage`, `kind`, `submitted_at`, `submitted_by`, `lab` (thêm `lab` chỉ khi `scope=all` thì
  phức tạp hơn mà không có ích: luôn có cột `lab`).
- Tối đa 10.000 dòng (đủ cho mọi phòng hiện nay); hơn thế thì 422 `TOO_MANY_ROWS` và lời báo dùng ô tìm để thu hẹp.
- **Chống công thức bảng tính** (OWASP CSV injection): ô bắt đầu bằng `=`, `+`, `-`, `@`, tab hay CR được thêm dấu nháy
  đơn ở đầu, trừ khi ô là một số (`-0.5` vẫn là số). Tab, xuống dòng trong ô thành dấu cách. Ô có nháy kép được đặt
  trong nháy kép, nháy bên trong viết đôi (bảng tính coi `"` ở đầu ô là mở một ô có nháy). Cùng luật cho hàm `tsv` của
  viewer (`frontend/src/tree/export.ts`, C5), nơi ô có tab, xuống dòng cũng được đặt trong nháy kép như cũ.

### Tìm và phân trang

- `GET /api/submissions` nhận thêm `q`: tìm không phân biệt hoa thường, không phân biệt dấu tiếng Việt, theo chuỗi con
  trong tên mẫu, mã nội bộ, mã mẫu của phòng. `%` và `_` trong `q` là chữ thường, không phải ký tự đại diện. `q` dài tối
  đa 100 ký tự.
- Trang "Mẫu của phòng" có ô tìm (tìm sau khi ngừng gõ 300 ms), 50 mẫu một trang, nút "Trang trước"/"Trang sau" và dòng
  "51–100 trong 230". Nút "Tải TSV" tải đúng những mẫu khớp ô tìm. Trang gắn với phạm vi và chuỗi tìm của nó: đổi một
  trong hai thì lần tải đầu đã là trang đầu. Xoá mẫu cuối của trang cuối thì về trang cuối còn mẫu.

### Nộp lô từ Excel

- **Ngày** (cả nộp lẻ và lô): ngoài `YYYY`, `YYYY-MM`, `YYYY-MM-DD`, nhận thêm `D/M/YYYY`, `DD/MM/YYYY`, `MM/YYYY` với dấu
  `/` hay `.` (ngày đứng trước tháng, như cách viết của Việt Nam). Lưu như cũ (ISO). Lời báo ngày sai nêu đủ các dạng.
- **Tỉnh:** ngoài tên đúng dấu và mã, nhận tên không dấu ("Ha Noi", "khanh hoa"), có hay không có tiền tố "Tỉnh", "Thành
  phố", "TP", "TP." ("TP Hồ Chí Minh"). Tên không dấu khớp hai tỉnh cùng hiệu lực thì báo `AMBIGUOUS_UNIT` như trước.
- **Bảng mã của file** (giao diện): file có BOM UTF-8, UTF-16LE, UTF-16BE thì đọc theo BOM; không BOM thì thử UTF-8, hỏng
  thì đọc theo Windows-1258 (bảng mã tiếng Việt của Excel trên Windows). Server vẫn chỉ nhận văn bản.
- **File mẫu** có thêm ba cột mới (`district`, `lab_code`, `sent_by`) và một dòng ví dụ ngày dd/mm/yyyy.

### Ba trường mới

| Trường (API, cột lô) | Tiếng Việt | Giới hạn |
|---|---|---|
| `district`, `district` | Quận, huyện | 1–100 ký tự in được |
| `labCode`, `lab_code` | Mã mẫu của phòng | 1–60 ký tự in được |
| `sentBy`, `sent_by` | Đơn vị gửi mẫu | 1–200 ký tự in được |

- Không bắt buộc; ô trống là không có. Chuẩn hoá NFC, cắt khoảng trắng hai đầu.
- Lưu ở bảng `submission` (migration `0024`), không ở `sample`: chỉ phòng đã nộp và admin thấy (người dùng chọn
  2026-11-21: quận/huyện **không công khai**). Không vào bản publish, không vào file metadata của workflow, nên không vào
  hash đầu vào.
- Nhập ở form nộp lẻ, cột của lô, và sửa được ở trang sửa mẫu (cùng luật "đang kiểm tra thì chưa sửa được").
- Danh sách và trang chi tiết của mẫu trả ba trường; "Mẫu của phòng" hiện mã mẫu của phòng dưới tên mẫu và quận/huyện cạnh
  tỉnh.

### Ẩn mẫu kèm lý do

- `POST /api/admin/samples/{id}/hide` nhận thân `{"reason": "…"}` không bắt buộc (tối đa 500 ký tự in được, có thể nhiều
  dòng). Lý do lưu ở cột mới `sample.hidden_reason`, xoá khi hiện lại; nhật ký `sample_hidden` ghi lý do.
- "Mẫu của phòng" hiện "Quản trị viên đã ẩn mẫu này: <lý do>". Lý do không đi ra ở đường công khai nào.
- Nút "Ẩn mẫu này" của admin hỏi lý do (hộp nhập); lý do dài quá 500 ký tự thì giao diện báo ngay, không gửi.

### Màn hình hẹp

- Ở chiều rộng ≤ 760 px, bảng "Mẫu của phòng" và bảng tài khoản thành các thẻ: mỗi dòng một khối, mỗi ô một dòng có nhãn
  của cột (`data-label`). Trang không cuộn ngang, và không phần nào của bảng phải cuộn ngang mới thấy.

## Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| C1 | Người của phòng và admin xoá được mẫu nộp chưa vào build nào: mẫu, chuỗi, kết quả gióng, chỗ gắn tạm, lần nộp, ghi chú bị loại đều mất, job còn; nhật ký `sample_deleted` | `test_sample_delete.py` |
| C2 | Từ chối: phòng khác, mẫu GenBank, mẫu không có (404); đang kiểm tra (409); đã vào một build, kể cả build cũ (409); không đăng nhập (401); thiếu header chống CSRF (403); không gì bị xoá | `test_sample_delete.py` |
| C3 | Hai kết nối thật: xoá trong lúc bước chọn mẫu đang giữ khoá thì chờ rồi từ chối; xoá trước thì bước chọn mẫu không thấy mẫu và build không hỏng | `test_sample_delete.py` |
| C4 | Tải TSV: đúng cột, chỉ mẫu của phòng (admin `scope=all` mọi phòng), theo `q`; ô có công thức được vô hiệu, số âm giữ nguyên; `no-store`; trần 10.000 dòng | `test_submissions_export.py` |
| C5 | Viewer: `tsv()` vô hiệu ô công thức, giữ số âm | vitest `export.test.ts` |
| C6 | Tìm theo tên (không dấu, không hoa thường), mã nội bộ, mã của phòng; `%`, `_` là chữ; phân trang đúng `total` | `test_submissions_export.py`, vitest, e2e |
| C7 | Ngày `15/01/2024`, `5/1/2024`, `01/2024`, `15.01.2024` được nhận như `2024-01-15`, `2024-01-05`, `2024-01`, `2024-01-15`; `31/02/2024`, `13/2024` bị từ chối | `test_submission_validate.py` |
| C8 | Tỉnh "Ha Noi", "khanh hoa", "TP Hồ Chí Minh", "Tỉnh Khánh Hòa" khớp đúng tỉnh; tên không khớp vẫn `UNKNOWN_UNIT` | `test_submissions_api.py` |
| C9 | Giao diện đọc file UTF-8 có và không có BOM, UTF-16LE/BE có BOM, Windows-1258 không BOM, ra cùng văn bản | vitest `encoding.test.ts` |
| C10 | Ba trường mới: nhận ở nộp lẻ, nộp lô, sửa; ô trống là `null`; quá dài, ký tự điều khiển bị từ chối với mã riêng; không có ở API công khai, bản publish, file metadata của workflow; 12 hash đầu vào y hệt | pytest, `hash_dau_vao.py` |
| C11 | Ẩn kèm lý do: lý do lưu, phòng thấy ở danh sách, công khai không thấy, hiện lại thì xoá lý do | pytest, e2e |
| C12 | Ở 390 px, trang "Mẫu của phòng" và trang tài khoản không có phần tử nào rộng hơn màn hình | e2e, ảnh 1280/390 px |
| C13 | e2e: nộp, tìm, tải TSV, xoá một mẫu chưa vào build; nộp lô với ngày dd/mm/yyyy và tên tỉnh không dấu | e2e `submission.spec.ts` |

## Kết quả

Đo 2026-11-21 trên mã cuối của nhánh `feature/p59-cong-cu-nguoi-nop`.

| # | Kết quả |
|---|---|
| C1 | Đạt. Phòng và admin xoá được; mọi bảng có khoá ngoại tới `sample.id` (đọc từ metadata, nên bảng mới sau này cũng được đếm) về 0 dòng; job còn; nhật ký chỉ có `by`, `lab_id` |
| C2 | Đạt. 404 cho phòng khác và mẫu GenBank (kể cả admin), 409 khi đang kiểm tra hay còn job nói tới mẫu, 409 khi đã vào build hiện hành hay build cũ, 401, 403 |
| C3 | Đạt. Bốn test hai kết nối: xoá chờ bước chọn mẫu rồi từ chối; chọn mẫu sau lần xoá không thấy mẫu; hai lần xoá cùng lúc ra một xoá và một 404; xoá không chờ job gắn tạm đang chạy Nextclade, job bỏ qua mẫu đã xoá |
| C4 | Đạt. 16 cột, phạm vi và `q`, `no-store`, trần 10.000 dòng (422 `TOO_MANY_ROWS`), ô công thức có `'`, số âm giữ nguyên, ô có nháy kép đặt trong nháy |
| C5 | Đạt (vitest `export.test.ts`) |
| C6 | Đạt. Tìm "ha noi" ra "Hà Nội", tìm theo `S…` và mã của phòng; `%`, `_` là chữ; phân trang phủ mọi mẫu đúng một lần |
| C7 | Đạt (`test_submission_validate.py`) |
| C8 | Đạt, kể cả khi bảng tên thay thế không có dòng của tỉnh |
| C9 | Đạt (vitest `encoding.test.ts`, byte thật) |
| C10 | Đạt. 12 hash đầu vào y hệt giữa mã `main` và mã nhánh trên cùng dữ liệu |
| C11 | Đạt. Hiện lại thì cột `hidden_reason` về rỗng; ẩn lại không lý do thì lý do cũ không hiện lại |
| C12 | Đạt. Trang nộp, "Mẫu của phòng" và trang tài khoản: `scrollWidth − innerWidth` = 0 ở 390 px; ảnh 1280/390 px |
| C13 | Đạt (e2e `submission.spec.ts`) |

Kiểm chứng:

- pytest api 1.660 passed / 24 skipped, worker 1.683 passed; ruff sạch. Hai test chung của migration (lên, xuống, lên lại;
  model khớp schema) phủ 0024.
- vitest 766; `tsc`, ESLint, Prettier sạch; `npm run e2e` 149 passed / 1 skipped; `npm run e2e:web` 158 passed / 1
  skipped.
- Mutation 37/37 bị bắt (D20 và D25 sống sót ở lần chạy đầu; thêm hai test rồi bắt được).

## Review

Reviewer độc lập hai pha (phần xoá mẫu và trường riêng). Pha 1 viết 40 điều cần kiểm từ yêu cầu; pha 2 đọc patch và bằng
chứng, không có phát hiện mức cao. Mỗi phát hiện đã sửa đều có test hỏng trước.

| # | Mức | Phát hiện | Xử lý |
|---|---|---|---|
| 1 | Trung bình | Khoá chọn mẫu nằm trong `choose`, nên lượt xét lịch (chọn mẫu cho mọi dataset trong một transaction) giữ nó cả lượt; ẩn, hiện, xoá mẫu phải chờ | `choose(..., lock=True)` cho job dựng cây; `select_samples` (lịch, phép đo) không lấy khoá. Test đếm khoá advisory của phiên |
| 2 | Trung bình | `place_pending` giữ khoá KEY SHARE dòng mẫu suốt lần chạy Nextclade; lần xoá (và ẩn, hiện) chờ theo | Không khoá; mẫu bị xoá giữa chừng làm lần ghi chỗ gắn hỏng vì khoá ngoại, job kiểm lại và đếm vào `gone`. Test hai kết nối có `lock_timeout` |
| 3 | Trung bình | `params->>'sample_id'` ép sang số trên mọi dòng job: một job xếp tay có `sample_id` là chuỗi làm mọi lần xoá ra 500 | Phép chứa của jsonb (`params @> {"sample_id": id}`). Test với job có `sample_id` chuỗi và số thực |
| 4 | Thấp | Job tính bù độ phủ (`gene_coverage`) không nói tới mẫu nào trong `params`; mẫu bị xoá lúc nó chạy làm cả job hỏng | Bỏ qua mẫu đã bị xoá ở cả hai chỗ. Test |
| 5 | Thấp | Ô TSV mở đầu bằng `"` bị bảng tính coi là ô có nháy, nuốt cả các ô sau | Ô có nháy kép đặt trong nháy. Test đọc bằng `csv.DictReader` |
| 6 | Thấp | Xoá mẫu cuối của trang cuối để lại trang trống ("51–50 trong 50") | Về trang cuối còn mẫu (`lastPageOffset`). vitest |
| 7 | Thấp | Đổi ô tìm khi đang ở trang 2 thì tải trang 2 của chuỗi tìm mới trước | Trang gắn với phạm vi và chuỗi tìm (`pagingKey`, `offsetOf`). vitest |
| 8 | Thấp | Hộp nhập lý do ẩn không chặn độ dài; quá 500 ký tự thì chỉ có lời báo chung | Giao diện báo ngay, không gửi. vitest |
| 9 | Thấp | `lab_code` không duy nhất | Giữ: mã do phòng tự đặt, trùng thì tìm ra cả hai (ghi ở dưới) |
| 10 | Thấp | Tên thay thế của bộ phân giải địa danh cho lô khớp cả tên thành phố ("Nha Trang") | Giữ, có chủ ý (ghi ở dưới) |

Mục 22 của checklist (TSV không có BOM) và các mục "không kiểm được" lúc review (e2e, ảnh, mutation, migration) đã có bằng
chứng ở mục Kết quả.

## Điều cần biết

- Quận/huyện, mã mẫu của phòng, đơn vị gửi mẫu **không công khai** (người dùng chọn 2026-11-21): chỉ phòng sở hữu mẫu và
  admin thấy. Muốn đưa quận/huyện lên cây thì phải chuyển nó sang `sample`, thêm vào bản publish và chấp nhận hash đổi.
- Xoá là xoá thật, không có thùng rác. Mẫu đã vào một build (kể cả build cũ) không xoá được: admin ẩn nó.
- Một lần xoá đợi bước chọn mẫu của job dựng cây đang chạy (tới lúc `build_sample` được commit, thường dưới một giây), không
  đợi lượt xét lịch hay job gắn tạm.
- TSV tải về không có BOM. Excel trên Windows mở file đúp chuột có thể hiện sai chữ tiếng Việt; dùng "Data → From
  Text/CSV" và chọn UTF-8, hoặc mở bằng LibreOffice. Ô bị đánh dấu `'` (ô mở đầu bằng `=`, `+`, `-`, `@`, kể cả một dấu
  `-` đứng một mình) mang thêm ký tự đó khi đọc bằng chương trình.
- Ngày viết `03/04/2024` luôn là 3 tháng 4 (ngày trước tháng); không có cách ghi tháng trước ngày.
- Tên tỉnh trong lô đi qua cùng bộ phân giải địa danh với GenBank: tên không dấu, có tiền tố, và mọi tên thay thế của bảng
  `place_alias` (kể cả tên thành phố như "Nha Trang" → Khánh Hòa, và tên admin đã thêm).
- `lab_code` không duy nhất trong phòng; tìm theo mã trùng thì ra mọi mẫu mang mã đó.
- Job xếp tay muốn chặn việc xoá một mẫu phải ghi `sample_id` là số nguyên đúng như `sample.id`.
- Ở ≤ 760 px, thanh trên cùng vẫn cuộn ngang trong chính nó (có từ P43, ngoài phạm vi phase này).
