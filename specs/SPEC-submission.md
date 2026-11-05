# Spec: module `submission` (mốc M5, phần nộp mẫu)

Trạng thái: **đã triển khai và đã qua review độc lập** (2026-10-13), kể cả việc sửa mẫu đã nộp (bổ sung sau mốc M7). Tiêu chí 1 ở 5.000 tip và tiêu chí 1b được đo ở mốc M7: xem `docs/KET-QUA.md`. Các câu hỏi mở dùng phương án đề xuất.

## Objective

Một phòng xét nghiệm nộp một genome và thấy nó trên cây trong vòng chưa tới một phút, không phải chờ lần build kế tiếp.

Vấn đề đã đo: với Nextstrain, thêm một mẫu là dựng lại toàn bộ (771 giây ở 2.000 chuỗi, 2.020 giây ở 5.000). Prototype A cho thấy Nextclade đặt 100 mẫu vào cây có sẵn trong 1,9 đến 4,4 giây, và hàng xóm gần nhất của mẫu trùng với cây dựng lại ở 88–91% trường hợp (trần của chính phép dựng lại là 94–97%).

## Luồng

1. Người nộp (đã đăng nhập) gửi form: file FASTA, tên mẫu, ngày lấy mẫu (biết tới ngày, tháng hoặc năm), tỉnh (chọn từ danh sách đơn vị hành chính có hiệu lực vào ngày đó) và vật chủ.
2. API kiểm tra, lưu mẫu với trạng thái `received`, xếp job `ingest_sample` đứng trước các job dựng cây.
3. Worker gióng mẫu theo reference của cả bốn serotype và giữ kết quả gần nhất (người nộp không phải khai serotype), rồi kết luận: `accepted`, hoặc `rejected` kèm lý do.
4. Worker gắn mẫu đã được nhận vào cây của build hiện hành của mọi dataset cùng serotype, bằng `nextclade run --input-tree`, và lưu chỗ gắn vào `sample_placement`.
5. Viewer lấy các tip tạm qua `GET /api/datasets/{slug}/placements` và vẽ chồng lên cây, bằng hình khác với tip của build.
6. Lần build kế tiếp chọn cả mẫu đã nộp; mẫu vào build thành tip chính thức. Sau mỗi build, job `place_pending` gắn lại các mẫu đã nộp mà cây mới chưa có.

## Thiết kế

### Dữ liệu

- `sample.status`: `received` (vừa nộp), `accepted`, `rejected`, `hidden` (admin ẩn). Chỉ mẫu `accepted` là công khai và được chọn vào build. Bản ghi GenBank mặc định là `accepted`.
- `submission`: mẫu nào do ai nộp, job kiểm tra của nó, và lý do từ chối (một mã để giao diện dịch, một câu cho người đọc log).
- `sample_placement` (khoá: mẫu, build): `parent_node` (node gần nhất phía trên mẫu mà cây của build có), `branch_node` (node mà cành dẫn tới nó bị chẻ để gắn mẫu, nếu có), `attach_div`, `div`, `private_mutations`, `clade`. Tên node chỉ có nghĩa với cây của đúng build đó.

### Kiểm tra lúc nộp (`app/submissions/validate.py`)

- File: tối đa 2 MB, đúng một bản ghi FASTA, chỉ mã nucleotide của IUPAC (không nhận dấu gạch: chuỗi nộp là chuỗi thô), U đổi thành T, dài từ 1.000 tới 11.808 nucleotide, và có ít nhất 1.000 vị trí là A, C, G hoặc T. Mốc dưới là `min_length` nhỏ nhất của các cây (cây gen E), mốc trên lấy từ reference dài nhất của các lineage dengue. (Trước Phase 54 mốc dưới là 10.000: `specs/SPEC-gen-e.md`.)
- Tên mẫu là tên hiển thị: giữ nguyên chữ người nộp gõ, sau khi chuẩn hoá NFC và bỏ khoảng trắng hai đầu (tên gõ ở dạng tổ hợp được lưu khác byte nhưng hiển thị y hệt), 1 tới 300 ký tự trên một dòng, không ký tự điều khiển hay ký tự định dạng vô hình. Nó không bao giờ tới công cụ (ADR-003): công cụ chỉ thấy mã nội bộ.
- Ngày lấy mẫu: `YYYY`, `YYYY-MM` hoặc `YYYY-MM-DD`, không ở tương lai (tính theo giờ Việt Nam), lưu thành một khoảng ngày không vượt quá hôm nay.
- Tỉnh là mã đơn vị cấp tỉnh, và phải tồn tại vào một lúc nào đó trong khoảng ngày lấy mẫu: bộ 63 tới 2025-06-30, bộ 34 từ 2025-07-01, cả hai khi chỉ biết năm 2025.
- Mọi lỗi được báo trong một lượt, mỗi lỗi có tên trường và một mã (`NOT_FASTA`, `SEQUENCE_TOO_SHORT`, `UNIT_NOT_VALID_ON_DATE`, ...). Lời báo không chép lại nội dung file.
- Một người có nhiều nhất 20 mẫu chờ kiểm tra cùng lúc (429 `TOO_MANY_PENDING`). "Chờ" là job kiểm tra còn trong hàng đợi hoặc đang chạy; mẫu có job đã hỏng không chiếm chỗ.
- Một người nộp nhiều nhất 200 mẫu trong 24 giờ (429 `TOO_MANY_TODAY`). Trần này giới hạn số mẫu tạm một tài khoản chất được lên cây giữa hai lần build; mỗi mẫu tạm là một lần chạy Nextclade sau từng build. Bản đầu của đặc tả xếp giới hạn theo thời gian vào việc chưa làm; trần này được thêm có chủ ý sau review, vì trần số mẫu đang chờ chỉ giữ nhịp chứ không giới hạn tổng số. Mọi lần nộp đều được tính, kể cả mẫu bị từ chối và mẫu có job hỏng.
- Thân của một request ghi tối đa 4 MB và phải khai độ dài (413, 411).

### API

| Endpoint | Ai | Việc |
|---|---|---|
| `POST /api/submissions` | người nộp | nộp một mẫu; 201 kèm tình trạng của mẫu |
| `POST /api/submissions/batch` | người nộp | nộp tới 20 mẫu một lần (FASTA nhiều bản ghi và TSV); 201 kèm kết quả từng dòng (Phase 36) |
| `GET /api/submissions` | người nộp | mẫu của mình, mới nhất trước; admin thêm `scope=all` để xem của mọi người |
| `GET /api/submissions/{id}` | người nộp, admin | một mẫu; mẫu của người khác trả 404 |
| `GET /api/datasets/{slug}/placements` | mọi người | tip tạm của build hiện hành, kèm chỉ số node trong `tree.json` của bản publish đang phát |
| `POST /api/admin/samples/{id}/hide`, `/unhide` | admin | ẩn hoặc hiện lại một mẫu |
| `GET /api/units` | mọi người | danh mục đơn vị hành chính kèm thời gian hiệu lực |

Tình trạng của một mẫu đã nộp (`stage`): `processing`, `failed` (job hỏng), `rejected`, `hidden`, `accepted` (đạt, chưa có cây để gắn), `placement_failed` (đạt, nhưng bước gắn bị lỗi; được gắn lại sau lần build kế tiếp), `placed` (đang là tip tạm), `in_tree` (đã là tip chính thức). Mẫu đạt kiểm tra vẫn là `processing` cho tới khi job của nó thử gắn xong.

### Worker

- `ingest_sample` chạy lại được: mẫu đã có kết luận không bị kiểm tra lần hai, mẫu đã là tip chính thức không bị gắn tạm.
- Lý do từ chối: `NOT_THIS_PATHOGEN` (không reference nào đủ gần; ngưỡng 25% vị trí khác reference) và `TOO_FEW_VALID_SITES` (sau khi gióng còn dưới 10.000 vị trí đọc được). Từ Phase 54 mã thứ hai thay bằng `NOT_GENOME_OR_E` (không đủ 5.000 A, C, G, T và gen E phủ dưới 90%).
- Bản triển khai có worker thứ hai (service `ingest`) chỉ nhận `ingest_sample`, để một mẫu nộp trong lúc worker chung đang dựng cây không phải chờ.
- Một lần gắn bị lỗi (công cụ hỏng, cây không đọc được) không chặn các lần gắn sau nó: `place_pending` thử hết mọi mẫu, `ingest_sample` thử hết mọi dataset, rồi job mới kết thúc là hỏng, kèm danh sách mẫu hoặc dataset hỏng và lý do. Job hỏng không tự chạy lại.
- Lùi migration 0009 bị từ chối khi còn mẫu chưa công khai (`received`, `rejected`, `hidden`): schema cũ không có cột `status`, nên các mẫu đó sẽ hiện ra ở API công khai.

### Viewer

- Tip tạm là hình thoi rỗng nối bằng nét đứt tới điểm nó tách khỏi cành. Hình dạng, không phải màu, phân biệt nó với tip của build.
- Trên trục thời gian tip tạm đứng ở ngày lấy mẫu do người nộp khai (giữa khoảng ngày); trên trục phân kỳ, ở độ phân kỳ Nextclade tính. Trục được nới để chứa mọi tip tạm.
- Tip tạm có tooltip, bảng chi tiết, và công tắc hiện, ẩn. Bộ lọc theo ngày áp cho ngày của chính nó; khi một bộ lọc theo thuộc tính hoặc địa bàn đang bật thì tip tạm không được hiện, vì nó không có mặt trong các cột của build.
- Trang `#/submit` (form) và `#/mine` (mẫu đã nộp; tự tải lại trong lúc còn mẫu đang được kiểm tra).

## Tiêu chí nghiệm thu

| # | Tiêu chí | Ngưỡng | Kết quả |
|---|---|---|---|
| 1 | Từ lúc bấm nộp tới lúc tip tạm có trong `GET .../placements`, dataset ≤ 5.000 tip | ≤ 30 giây | **đạt ở cây 1.964 tip; chưa đo ở 5.000 tip** (để mốc M7): 20 lần nộp trên build DENV1 thật (1.964 tip), qua nginx: trung vị 1,07 giây, nhanh nhất 0,67, chậm nhất 1,18. Khi worker chung bị dừng: 5 lần, trung vị 1,13 giây. Số liệu: `do-dac/results/W7-nop-mau/` |
| 1b | Hàng xóm gần nhất của mẫu đặt tạm trùng với cây dựng lại (dùng lại `protoA_danh_gia.py`) | ≥ 85% trên 100 mẫu để dành | **đạt**: 95 trong 100 ở mốc M7 (cây dựng bằng đường build cũ); 96 trong 100 khi đo lại ngày 2026-10-27 trên cây dựng bằng workflow của Nextstrain, trần của chỉ số 99 trong 99. Cách đo và số liệu: `docs/KET-QUA.md`, mục "Đo lại sau khi sửa viewer và tip tạm" |
| 5 | Mẫu tên "Hà_Nội/01/2024" đi trọn luồng nộp, đặt tạm và build | Qua | **đạt**: `tests/test_ingest.py` (công cụ thật: nộp, tip tạm, build kế tiếp có mẫu, tên nằm trong bản publish, không file nào của job chứa tên) và `frontend/e2e/submission.spec.ts` (qua giao diện, tên có cả `; touch pwned`) |
| S1 | File không phải FASTA, chuỗi quá ngắn, sai ký tự, quá lớn | Từ chối với lỗi 422 nói rõ lý do, không tạo job | **đạt**: 19 trường hợp trong `tests/test_submissions_api.py`. File trên 2 MB nhận 422 `FASTA_TOO_LARGE`. Khác chữ của tiêu chí ở một chỗ, có chủ ý: request trên 4 MB nhận 413 `BODY_TOO_LARGE`, vì nó bị chặn trước khi thân được đọc vào bộ nhớ |
| S2 | Genome khác serotype của dataset | Được gán đúng serotype hoặc bị từ chối có lý do | **đạt**: genome DENV2 được nhận là `denv2`; chuỗi ngẫu nhiên bị từ chối `NOT_THIS_PATHOGEN` |
| S3 | Người nộp chỉ thấy và sửa được mẫu của mình | Có test | **đạt**; phần "sửa" ở mục "Sửa mẫu đã nộp" |

## Sửa mẫu đã nộp (bổ sung sau mốc M7)

Trạng thái: **đã triển khai** (2026-10-13).

Người nộp gõ nhầm ngày hoặc chọn nhầm tỉnh là chuyện thường. Trước phần này, cách duy nhất để sửa là nhờ admin ẩn mẫu rồi nộp lại, tức là một mẫu mới, một mã mới và một lần kiểm tra mới cho cùng một chuỗi.

### Thiết kế

- `PATCH /api/submissions/{internalId}` với đủ bốn trường `displayName`, `collectionDate`, `unitCode`, `host`. Chuỗi không sửa được: chuỗi khác là mẫu khác, phải nộp mới.
- **Chỉ người đã nộp mẫu đó sửa được.** Người nộp khác nhận 404, như khi xem. Admin xem được mọi mẫu nhưng không sửa hộ: nhận 403. Việc của admin vẫn là ẩn mẫu.
- **Chỉ mẫu đã được nhận** (`accepted`) và không có việc kiểm tra nào đang chờ hoặc đang chạy mới sửa được. Mẫu đang được kiểm tra nhận 409 `SAMPLE_BEING_CHECKED`; mẫu bị từ chối, bị ẩn, hoặc có việc kiểm tra đã hỏng nhận 409 `SAMPLE_NOT_EDITABLE`.
- Bốn trường qua đúng các phép kiểm tra của lúc nộp, với cùng mã lỗi cho từng trường, và mọi lỗi được báo trong một lượt. Tỉnh phải tồn tại trong khoảng ngày lấy mẫu mới.
- Gửi lại đúng các giá trị đang có thì không có gì được ghi: không nhật ký, không việc nền.
- Mỗi lần sửa có một dòng nhật ký `sample_edited` ghi các trường đã đổi (tên trường, không ghi giá trị).

### Sửa xong thì cây đổi thế nào

| Mẫu đang là | Tên, tỉnh, vật chủ, ngày hiển thị | Vị trí trên trục thời gian |
|---|---|---|
| Tip tạm | Đổi ngay: API tip tạm đọc thẳng từ database | Đổi ngay: tip tạm đứng ở ngày người nộp khai |
| Tip chính thức của một cây đang phát | Đổi sau một việc `publish_build` (viết lại các cột từ database, cây không bị dựng lại), như khi sửa địa danh | Đổi ở lần dựng cây kế tiếp. Ngày nằm trong hash đầu vào, nên lịch thấy tập đầu vào đã đổi và xếp một lần dựng khi tới hạn |

### Giao diện

- Trang `#/mine`: mẫu sửa được có liên kết "Sửa", chỉ ở danh sách mẫu của chính mình.
- Trang `#/mine/<mã>/edit`: bốn trường của form nộp, điền sẵn giá trị đang có; nút lưu và liên kết quay lại. Lưu xong quay về `#/mine` kèm lời báo. Lỗi của từng trường hiện cạnh trường đó, như ở form nộp.

### Tiêu chí nghiệm thu

| # | Tiêu chí | Ngưỡng | Kết quả |
|---|---|---|---|
| S3 | Người nộp sửa được mẫu của mình; người nộp khác và admin không sửa được | Có test: 200, 404, 403; mẫu của người khác không đổi | **đạt**; thêm 401 cho khách và 403 khi thiếu header chống CSRF |
| S4 | Giá trị sai bị từ chối với đúng mã lỗi của lúc nộp, và không có gì được ghi | Có test cho từng trường và cho tỉnh không tồn tại vào ngày mới | **đạt**: 11 trường hợp, gồm một lần sai cả bốn trường được báo trong một lượt |
| S5 | Mẫu chưa được nhận, đang được kiểm tra, bị từ chối hoặc bị ẩn không sửa được | Có test cho từng trạng thái | **đạt**: 5 trạng thái, hai mã lỗi 409 |
| S6 | Sửa một tip chính thức: bản publish mới mang giá trị mới, `tree.json` giữ nguyên từng byte, không việc dựng cây nào được xếp | Có test | **đạt**; cây không chứa mẫu thì không bị publish lại |
| S7 | Sửa ngày của một tip chính thức làm lịch dựng lại cây khi tới hạn; sửa tên thì không | Có test | **đạt**, kiểm ở mức hash đầu vào: sửa tên và vật chủ giữ nguyên hash, sửa ngày làm hash đổi |
| S8 | Sửa qua giao diện trên stack thật: tip tạm mang tên và tỉnh mới | Test đầu-cuối | **đạt**: `frontend/e2e/submission.spec.ts`, hai test (người nộp sửa; admin không sửa được) |

Các test backend nằm ở cuối `tests/test_submissions_api.py`. Kiểm chứng lúc xong (2026-10-13): backend `pytest` trong image api 631 passed, 17 skipped, trong image worker 648 passed; frontend 282 passed; `npm run e2e` 48 passed; `npm run e2e:web` 54 passed. Mutation check riêng cho phần này: 19 chỗ sửa thử, cả 19 bị test bắt. Ảnh chụp trên stack thật ở `do-dac/results/W10-sua-mau/anh/`.

Điều cần biết:
- Hai lần sửa gửi cùng lúc thì lần ghi sau thắng; không có khoá hay kiểm tra phiên bản. Chỉ một tài khoản sửa được một mẫu, nên đây là một người tự ghi đè lên chính mình.
- Mẫu đang là tip chính thức mà bị sửa ngày: ngày hiển thị đổi sau việc publish lại, còn vị trí trên trục thời gian vẫn là của cây đã dựng cho tới lần dựng kế tiếp. Trong khoảng đó hai thứ không khớp nhau.
- Mỗi lần sửa một tip chính thức xếp một việc publish lại (khoảng 0,2 giây ở cây 2.000 tip); không có trần riêng cho số lần sửa.
- Admin không sửa hộ được. Muốn sửa dữ liệu của một phòng xét nghiệm thì phòng đó tự sửa, hoặc admin ẩn mẫu.

## Báo chuỗi giống hệt khi nộp (bổ sung sau mốc M7)

Trạng thái: **đã triển khai và đã qua review độc lập** (2026-10-15).

Vấn đề: hai lần nộp cùng một chuỗi thành hai mẫu, hai tip tạm chồng lên nhau, và lần dựng cây sau có hai tip cho một ca bệnh. Nhưng chuỗi giống hệt không có nghĩa là nộp trùng: hai ca bệnh trong cùng một ổ dịch có thể mang genome y hệt. Trong 59.551 bản ghi GenBank của dengue chỉ có 46.446 chuỗi khác nhau; 3.965 chuỗi xuất hiện ở hơn một bản ghi. Vì vậy hệ thống **báo và hỏi lại**, không cấm.

### Thiết kế

- So bằng SHA-256 của chuỗi đã qua bước kiểm tra (chữ hoa, U đổi thành T, bỏ xuống dòng và dòng tiêu đề), với cột `sample_sequence.sha256` đã có. Bản ghi GenBank được lưu theo cùng quy tắc (đã kiểm: mọi chuỗi chỉ gồm chữ hoa IUPAC, và hash lưu khớp với hash tính lại bằng SQL). Migration 0012 thêm index cho cột này.
- Chỉ so với những mẫu người nộp **được phép biết**: mẫu do chính tài khoản đó nộp (mọi tình trạng), và mẫu công khai (`accepted`: bản ghi GenBank và mẫu đã đạt của phòng khác). Mẫu chưa công khai của phòng khác (đang chờ, bị từ chối, bị ẩn) không bao giờ được nhắc tới: báo "giống hệt một mẫu" là để lộ rằng mẫu đó tồn tại.
- Có mẫu giống hệt và request không mang `allowIdentical: true` thì trả 409 `IDENTICAL_SEQUENCE`; không gì được ghi, và lần đó không bị tính vào hai trần số mẫu. Lỗi này mang thêm hai trường ngoài `code` và `message`: `matches` (nhiều nhất 5 mẫu: của chính mình trước, rồi mới nhất trước) và `matchCount` (tổng số). Mỗi mẫu có `displayName`, `source` (`genbank` hoặc `submission`), `mine`, `internalId` (chỉ với mẫu của chính mình) và `accession` (chỉ với bản ghi GenBank).
- Gửi lại với `allowIdentical: true` thì mẫu được nhận như mọi lần nộp khác; nhật ký `sample_submitted` ghi số mẫu giống hệt lúc đó (`identical_to`), để admin thấy mẫu nào được nộp dù đã có cảnh báo.
- Thứ tự kiểm tra không đổi, chỉ thêm bước cuối: trần số mẫu (429), rồi nội dung (422), rồi chuỗi giống hệt (409). File sai không bao giờ nhận cảnh báo giống hệt.
- Sửa mẫu không đổi chuỗi nên không qua bước này.

### Giao diện

- Form nộp nhận 409 thì hiện lời báo ngay trên nút gửi: danh sách mẫu giống hệt (tên; "mẫu bạn đã nộp" kèm mã, "GenBank" kèm accession, hoặc "mẫu một phòng xét nghiệm khác đã nộp"), một câu giải thích rằng hai ca bệnh vẫn có thể có chuỗi giống hệt, và nút "Vẫn nộp".
- Sửa bất kỳ trường nào hay chọn file khác thì lời báo biến mất: lời đồng ý chỉ áp cho đúng nội dung vừa được báo.

### Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| D1 | Nộp lại đúng chuỗi mình đã nộp: 409 `IDENTICAL_SEQUENCE` nêu mẫu cũ; không mẫu, job hay dòng nhật ký nào được thêm, và lần đó không bị tính vào trần mỗi ngày | `test_submissions_api.py` |
| D2 | Gửi lại với `allowIdentical: true`: 201, mẫu mới được xếp kiểm tra; nhật ký ghi số mẫu giống hệt | cùng file |
| D3 | Chuỗi giống hệt một bản ghi GenBank: 409 nêu accession, không nêu mã nội bộ | cùng file |
| D4 | Chuỗi giống hệt một mẫu chưa công khai của phòng khác (đang chờ, bị từ chối, bị ẩn): 201, không nhắc gì tới mẫu đó. Giống hệt mẫu đã đạt của phòng khác: 409 nêu tên, không nêu mã nội bộ | cùng file |
| D5 | So sau khi chuẩn hoá: chữ thường, U, xuống dòng và dòng tiêu đề khác nhau vẫn là giống hệt; khác một nucleotide là khác | cùng file |
| D6 | Nhiều nhất 5 mẫu được nêu, của mình trước, kèm tổng số | cùng file |
| D7 | File sai vẫn nhận 422 dù chuỗi giống hệt; vượt trần vẫn nhận 429 | cùng file |
| D8 | Migration 0012 lên, xuống, lên lại; trên database phát triển (59.551 chuỗi) câu tìm dùng index | `test_migrations.py`; `EXPLAIN ANALYZE` |
| D9 | Form: lời báo nêu mẫu giống hệt, "Vẫn nộp" nộp được, sửa một trường thì lời báo biến mất | `frontend/e2e/submission.spec.ts` trên stack thật; unit test cho phần đọc lỗi |

### Kết quả (2026-10-15)

| # | Kết quả | Kiểm bằng |
|---|---|---|
| D1 | Đạt | `test_submissions_api.py`: 409 nêu mẫu cũ kèm mã; số mẫu, lần nộp, job không đổi; nhật ký chỉ có lần nộp đầu; với trần mỗi ngày là 2, một mẫu nữa vẫn được nhận sau lần bị hỏi lại |
| D2 | Đạt | Cùng file: 201, nhật ký `[{}, {"identical_to": 1}]`; không có mẫu giống hệt thì `allowIdentical` không đổi gì |
| D3 | Đạt | Cùng file: accession có, mã nội bộ là `null` |
| D4 | Đạt | Cùng file: mẫu đang chờ, bị từ chối, bị ẩn của phòng khác không được nêu và không được đếm, kể cả khi đứng cạnh một bản ghi công khai (`matchCount` là 1); mẫu đã đạt của phòng khác được nêu tên, không có mã nội bộ |
| D5 | Đạt | Cùng file: chữ thường, U, xuống dòng kiểu Windows và dòng tiêu đề khác vẫn là giống hệt; khác một nucleotide là khác |
| D6 | Đạt | Cùng file: 7 mẫu giống hệt, nêu 5, mẫu của mình trước dù bản ghi GenBank mới hơn |
| D7 | Đạt | Cùng file |
| D8 | Đạt | `test_migrations.py` (lên, xuống, lên lại; model khớp schema kể cả index). Database phát triển: `docker compose run --rm init` (0011 → 0012); `EXPLAIN ANALYZE` câu tìm trên 59.551 chuỗi: quét cả bảng 17,9 ms trước khi có index, `Index Scan using ix_sample_sequence_sha256` 0,25 ms sau |
| D9 | Đạt | `frontend/e2e/submission.spec.ts`, cả qua nginx: genome GenBank thật bị hỏi lại, lời hỏi nêu bản ghi GenBank và nhận con trỏ, chưa có gì được lưu; đổi tỉnh thì lời hỏi biến mất; "Vẫn nộp" nhận mẫu và mẫu thành tip tạm trong 30 giây. Ảnh: `do-dac/results/W13-nop-trung/anh/` (1280 px, 390 px, tiếng Anh; không tràn ngang, không lỗi trang) |

Thêm: hai lần nộp cùng một chuỗi cùng lúc từ một tài khoản (hai luồng, session thật) cho một 201 và một 409 (`test_submissions_commit.py`).

Lệnh và kết quả (Git Bash): `pytest` trong image api → 766 passed, 17 skipped; trong image worker → 783 passed; `ruff` sạch. Frontend: `npm run test` → 298 passed; `typecheck`, `lint` sạch; `npm run e2e` → 54 passed; `npm run e2e:web` → 61 passed. Mutation check: 19 chỗ sửa thử ở backend, 18 bị bắt; chỗ còn lại (trả accession cho cả mẫu nộp) là điều kiện thừa vì mẫu nộp không có accession. 7 chỗ ở frontend, cả 7 bị bắt (một chỗ bằng test đầu-cuối). Một chỗ ở backend sống sót lúc đầu (không xếp mẫu của mình trước): test tạo bản ghi GenBank trước mẫu của mình, nên "mới nhất trước" cho cùng thứ tự; test được đổi thứ tự tạo và bắt được nó.

Về cách làm: test được viết trước mã; trên mã cũ 8 test backend và 5 test frontend hỏng. Các test cũ từng nộp cùng một chuỗi nhiều lần nay dùng mỗi lần một chuỗi. Ba script đo đạc ngoài repo cố ý nộp lại genome GenBank (`do-dac/scripts/w7-nop-mau/do_thoi_gian_nop.mjs`, `thu_serotype.mjs`, `w10-sua-mau/chup_man_hinh.mjs`) nay gửi `allowIdentical: true`; chưa chạy lại.

### Review độc lập (2026-10-15)

Một reviewer không viết mã này làm hai bước: viết danh sách 14 điều cần kiểm từ yêu cầu, rồi mới đọc diff và bằng chứng. Kết quả: 13 điều đạt, 1 điều chỉ kiểm được một phần (các script ngoài repo), không điều nào không đạt; kết luận chấp nhận.

| Phát hiện | Xử lý |
|---|---|
| `SPEC.md` vẫn mô tả dạng lỗi chỉ có `code`, `message`, `details` | Sửa: ghi rằng một vài mã mang thêm trường |
| Mục đặc tả này còn ghi "đang làm", chưa có cột kết quả | Sửa |
| Chưa có test trộn một mẫu được phép biết với mẫu chưa công khai của phòng khác để xem `matchCount` không đếm mẫu sau | Sửa: thêm test; nó bắt được chỗ sửa thử "so với mọi mẫu" |
| Form nhận ra file đổi qua tên, cỡ và thời điểm sửa, không qua nội dung: thay file khác nội dung mà cùng ba thứ đó thì lời đồng ý vẫn còn | Không đổi: rất khó xảy ra, và đọc nội dung file ở mỗi lần vẽ lại form là quá đắt |

Reviewer không chạy lệnh nào (chỉ đọc mã, patch và file bằng chứng), và không mở hai script đo đạc còn lại (`w9-danh-gia/thu_request_qua_lon.mjs`, `w7-nop-mau/chup_man_hinh.mjs`); hai script này gửi request quá cỡ hoặc file sai, nên không tới bước so chuỗi.

### Điều cần biết

- Hai phòng xét nghiệm nộp cùng một chuỗi thì cả hai đều được nhận mà không ai được hỏi, chừng nào mẫu của phòng trước chưa được công khai: không phòng nào được biết về mẫu chưa công khai của phòng kia.
- Lần bị hỏi lại không được ghi nhật ký và không bị tính vào trần nào. Một tài khoản có thể dùng nó để hỏi một chuỗi đã có trong dữ liệu công khai hay chưa, điều vốn đã tra được trên GenBank.

## Tip tạm qua bộ lọc và trên bản đồ (Phase 34)

Trạng thái: **xong** (2026-10-26). Plan: `do-dac/bao-cao/PLAN-P33-P37-THIET-KE.md`.

### Objective

Tới P33, hễ có một bộ lọc theo thuộc tính hay theo địa bàn là mọi tip tạm bị ẩn, và bản đồ chỉ đếm tip của build. Người nộp lọc đúng tỉnh của mình thì mẫu của mình biến mất. Phase này cho tip tạm đi qua bộ lọc như tip của build ở mọi cột mà hệ thống biết giá trị, đưa tip tạm lên bản đồ, và nói rõ với người nộp mẫu đang nằm ở cây nào. Không đổi cách gắn tạm, cách chọn mẫu hay workflow.

### Thiết kế

**Giá trị của tip tạm trong các cột.** Tip tạm phải lọc đúng như nó sẽ lọc khi đã thành tip chính thức ở lần dựng sau. Vì vậy giá trị lấy từ đúng nguồn mà bản publish dùng, không lấy thẳng từ form:

- Cột của webapp (`unit`, `vn_region`, `role`): mã tỉnh, mã vùng của mẫu trong database; `role` là `home`.
- Cột của workflow lấy từ metadata: đúng các ô mà build sẽ ghi cho mẫu (`app/build/metadata.py`, cùng hàm với file đầu vào của workflow). Với mẫu nộp: `country` là nước nhà, `region` là "Asia", `serotype_genbank` là serotype xác định lúc nộp; các ô khác để trống. Vật chủ người nộp gõ không vào file, nên ở tip chính thức `host` là thiếu, và ở tip tạm cũng vậy.
- `clade`: clade mà Nextclade gán lúc gắn tạm. Nextclade gán theo `clade_membership` của chính cây được gắn vào.
- Cột khác, như cột do workflow tính trên cây, không có giá trị: hệ thống không biết tip tạm sẽ mang giá trị gì ở đó.

`GET /api/datasets/{slug}/placements` thêm cho mỗi tip `regionCode` và `attributes`: khoá là tên cột như trong manifest, giá trị là chuỗi, hoặc `null` cho "thiếu". Cột không có khoá nghĩa là "không biết".

**Lọc** (`provisionalMask`). Bộ lọc ngày như cũ. Với mỗi bộ lọc theo cột đang bật:
- cột có trong `attributes`: áp như `tipMask`, `null` là mã "thiếu", giá trị không có trong cột thì không khớp giá trị nào;
- cột không có trong `attributes`: ẩn tip tạm.

Bộ lọc địa bàn xếp tip tạm vào địa bàn từ mã tỉnh, mã vùng, theo cùng luật với tip của build (tỉnh trước, vùng sau). Thanh bên nêu tên các cột làm tip tạm bị ẩn, thay cho câu chung hiện nay.

**Bản đồ.** Số mẫu của mỗi địa bàn gồm cả tip tạm đang hiện; nhãn của địa bàn có tip tạm ghi thêm "trong đó M tạm"; màu tô theo tổng. Câu tóm tắt ("N trong M mẫu Việt Nam đang hiện xếp được") cũng đếm cả tip tạm; tip tạm là mẫu Việt Nam khi cột `country` của nó là nước nhà, như tip của build. Bấm một địa bàn lọc cả tip tạm.

**Phân trang và trần.** `GET .../placements` theo quy ước của mọi endpoint danh sách (`items`, `total`, `limit` tối đa 500, `offset`), giữ thêm `buildId`; viewer tải hết các trang. Một build nhận nhiều nhất `VS_MAX_PLACEMENTS_PER_BUILD` mẫu tạm (mặc định 2.000), ở cả hai đường gắn. (Từ Phase 58 trần tính theo phòng xét nghiệm: `VS_MAX_PLACEMENTS_PER_LAB`, `specs/SPEC-quyen-lab.md`.) Sau mỗi lần dựng, `place_pending` gắn mẫu mới nhất trước cho tới đủ trần (giám sát cần mẫu mới). Lúc nộp, build đã đủ trần thì `ingest_sample` không gắn mẫu vào build đó: gắn được thì phải bỏ chỗ của một mẫu khác. Mẫu không được gắn vẫn vào lần dựng kế tiếp như thường. Kết quả job ghi số mẫu bị bỏ (`place_pending`: `skipped`) hay các dataset đã đủ trần (`ingest_sample`: `full`).

**Trang "Mẫu của tôi".** Mẫu đang là tip tạm ghi rõ nó chỉ nằm trên cây genome cùng serotype, và các cây khác của dengue sẽ có nó sau lần dựng kế tiếp nếu nó được chọn. Mẫu có ghi chú `droppedFrom` thêm lý do thường gặp: bước lọc theo đồng hồ phân tử của workflow loại mẫu lệch xa đường thời gian của cây; mẫu vẫn là tip tạm và được xét lại ở lần dựng sau. Không đổi logic `droppedFrom`. (Từ Phase 52, mỗi mục `droppedFrom` có lý do cụ thể của lần dựng đó và các câu không còn hứa "lần dựng kế tiếp": `specs/SPEC-mau-nop-vao-cay.md`.)

### Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| T1 | `attributes` của tip tạm khớp đúng các ô metadata mà build ghi cho mẫu và các cột của webapp; vật chủ người nộp gõ không có mặt | pytest |
| T2 | Phân trang: `total`, `limit` tối đa 500, `offset`, `buildId`; tham số sai trả 422 | pytest |
| T3 | Trần theo build ở cả hai đường gắn; quá trần thì mẫu mới nhất trước; kết quả job ghi số mẫu bị bỏ | pytest |
| T4 | `provisionalMask` theo từng cột: cột biết giá trị lọc như `tipMask` (kể cả "thiếu" và giá trị lạ); cột không biết thì ẩn; bộ lọc địa bàn | vitest |
| T5 | Bản đồ đếm cả tip tạm; nhãn ghi "trong đó M tạm"; viewer tải đủ mọi trang | vitest |
| T6 | Thanh bên nêu đúng tên các cột làm tip tạm bị ẩn | vitest |
| T7 | Trên stack thật: nộp mẫu ở tỉnh X; lọc tỉnh X thì tip tạm vẫn hiện, lọc tỉnh khác thì ẩn; bộ lọc địa bàn (tham số `area`, như bấm tỉnh trên bản đồ) cũng vậy; lọc theo vật chủ thì ẩn vì vật chủ của nó là "thiếu", như ở tip chính thức; bản đồ đếm tip tạm và ghi "mẫu tạm"; trang "Mẫu của tôi" có câu về cây. Mọi cột của cây DENV1 là cột tip tạm biết giá trị, nên nhánh "cột không biết" chỉ kiểm bằng vitest (T4, T6) | e2e `submission.spec.ts` |
| T8 | Mutation check; ảnh 1280/390 px; mọi bộ test qua | `mutants_p34.py`; `do-dac/results/P34-tip-tam/` |

### Kết quả (2026-10-26)

| # | Kết quả |
|---|---|
| T1 | Đạt. `attributes` khớp từng ô của dòng metadata mà build ghi cho mẫu (so bằng chính `input_rows`, `table`); `host` là thiếu; `role` là `context` ở dataset của nước khác |
| T2 | Đạt. `total`, `limit`, `offset`, `buildId`; `limit` 0 hay 501, `offset` âm trả 422 |
| T3 | Đạt. Trần ở cả `ingest_sample` (`full`) và `place_pending` (mới nhất trước, `skipped`); trần đếm đúng tập API trả về: không đếm mẫu bị ẩn, không đếm mẫu đã là tip của build |
| T4–T6 | Đạt (vitest) |
| T7 | Đạt trên stack thật, cả qua vite preview và qua nginx |
| T8 | Mutation 33/33 bị bắt; ảnh ở `do-dac/results/P34-tip-tam/anh/`, không tràn ngang ở 390 px |

Kiểm chứng (Git Bash): pytest api 1.169 passed / 15 skipped, worker 1.184 passed; `ruff check`, `ruff format --check` sạch; `npm test` 555 passed; `npm run typecheck`, `npm run lint` sạch; `npm run e2e` 87 passed; `npm run e2e:web` 95 passed. Mutation: `do-dac/scripts/mutation/mutants_p34.py` (kiểm biên dịch mutant giao diện: `kiem_bien_dich_p34.py`), kết quả `do-dac/results/bang-chung/evidence-p34-mutation-cuoi.txt`.

### Điều cần biết

- Lượt mutation đầu còn ba mutant sống: viewer không đọc lại từ đầu khi build đổi giữa hai trang (máy chủ giả của test trả cùng mã mẫu cho mọi build), `role` luôn là `home` (test chỉ có mẫu Việt Nam), trần đếm cả mẫu đã là tip của build. Cả ba nay có test và bị bắt.
- Câu tóm tắt của bản đồ lúc đầu chưa đếm tip tạm, nên ghi "4 trong 4" khi Miền Bắc ghi 5. Phát hiện khi xem ảnh, sửa sau khi có test hỏng trước.
- T7 mở lại trang bằng `about:blank` trước mỗi lần đổi bộ lọc, rồi chờ nhóm "Mẫu tạm" ở thanh bên và bản đồ: đổi mỗi phần sau `#` thì trình duyệt không tải lại trang, và `provisionalPoint` trả `null` cả khi tip tạm chưa tải, nên không chờ thì bước "ẩn" qua mà không kiểm gì.
- Hai test của `test_ingest.py` (chỉ chạy ở image worker) so nguyên kết quả job, nên phải thêm `full` và `skipped`; chạy pytest ở image api không thấy chúng.
- Dòng "Đang hiện N trong M mẫu" ở thanh bên vẫn chỉ đếm tip của build; tip tạm có dòng riêng ở mục "Mẫu tạm".

## Nộp nhiều chuỗi một lần (Phase 36)

Trạng thái: **xong** (2026-10-27). Plan: `do-dac/bao-cao/PLAN-P33-P37-THIET-KE.md`. Có reviewer hai pha: phase đụng luồng nộp mẫu và thêm một endpoint ghi.

### Objective

Một phòng xét nghiệm có một đợt giải trình tự hai chục mẫu phải nộp từng mẫu một qua form. Phase này cho nộp một file FASTA nhiều bản ghi kèm một file TSV metadata. Mỗi chuỗi thành một mẫu với một job kiểm tra riêng, đúng như nộp lẻ: cùng quy tắc kiểm tra, cùng trần, cùng cách báo chuỗi giống hệt, cùng job `ingest_sample`. Không đổi cách kiểm tra, cách gắn tạm hay workflow.

### Thiết kế

**Đầu vào.** `POST /api/submissions/batch`, thân JSON như đường nộp lẻ (không dùng multipart):

| Trường | Ý nghĩa |
|---|---|
| `fasta` | nội dung file FASTA, tối đa 2 MB như nộp lẻ, 1 tới 20 bản ghi |
| `metadata` | nội dung file TSV, tối đa 256 KB, UTF-8 |
| `allowIdentical` | danh sách tên mà người nộp đã được báo là giống hệt một mẫu đã có và xác nhận là mẫu khác; mặc định rỗng |

File TSV có dòng tiêu đề. Cột bắt buộc: `name`, `collection_date`, `province`; cột tuỳ chọn: `host`. Cột khác bị bỏ qua; thứ tự cột tuỳ ý; tên cột không phân biệt hoa thường và bỏ khoảng trắng hai đầu. Dòng trống bị bỏ qua.

- `name` là tên của bản ghi FASTA (chữ đầu tiên sau `>`, tới khoảng trắng đầu tiên) và cũng là tên hiển thị của mẫu. Nó qua cùng phép kiểm tra tên như nộp lẻ (NFC, 1–300 ký tự, không ký tự điều khiển). Công cụ vẫn chỉ thấy mã nội bộ (ADR-003).
- `collection_date`, `host`: như nộp lẻ.
- `province`: mã đơn vị cấp tỉnh (`vn63:ha-noi`), hoặc tên tiếng Việt của tỉnh đúng như trong danh mục (so sau NFC, không phân biệt hoa thường). Tỉnh phải còn hiệu lực trong khoảng ngày lấy mẫu như nộp lẻ. Tên khớp nhiều tỉnh còn hiệu lực (năm 2025 có cả bộ 63 và bộ 34) thì báo `AMBIGUOUS_UNIT` và người nộp ghi mã.

**Ghép.** Mỗi bản ghi FASTA ghép với dòng TSV cùng `name`. Tên lặp lại trong FASTA hay trong TSV (`DUPLICATE_NAME`), bản ghi không có dòng (`MISSING_METADATA`), dòng không có bản ghi (`MISSING_SEQUENCE`) là lỗi của chính các dòng đó.

**Lỗi của cả lô** (422 `VALIDATION_ERROR`, không mẫu nào được lưu): file FASTA không đọc được (`NOT_FASTA`, `FASTA_TOO_LARGE`), quá 20 bản ghi (`TOO_MANY_SEQUENCES`), TSV quá cỡ (`METADATA_TOO_LARGE`), thiếu dòng tiêu đề hay thiếu cột bắt buộc (`MISSING_COLUMN`), không có dòng nào (`EMPTY_METADATA`). Mỗi lỗi có trường (`fasta` hay `metadata`), mã, và câu tiếng Anh không chép nội dung file.

**Trần.** Lô được xét như một khối trước khi kiểm tra từng dòng, dưới khoá dòng tài khoản như nộp lẻ: số mẫu đang chờ cộng số bản ghi của lô không vượt 20 (429 `TOO_MANY_PENDING`), số mẫu đã nộp trong 24 giờ cộng số bản ghi không vượt 200 (429 `TOO_MANY_TODAY`). Plan ghi trần lô 50 chuỗi; trần đang chờ 20 làm lô lớn hơn 20 không bao giờ qua được, nên trần lô là 20. Bị 429 thì không mẫu nào được lưu.

**Từng dòng.** Mỗi dòng qua đúng các phép kiểm tra của nộp lẻ (`check_submission`, `_unit_of`), rồi phép so chuỗi giống hệt (`identical_samples`, kể cả với các dòng trước của cùng lô). Dòng đạt thì được lưu và xếp job như nộp lẻ; dòng không đạt thì không lưu gì cho nó, và các dòng khác vẫn được lưu. Chuỗi giống hệt mà tên không có trong `allowIdentical` là dòng `identical`, kèm các mẫu giống hệt ở mức người nộp được phép biết (như 409 của nộp lẻ).

**Kết quả** (201, kể cả khi không dòng nào đạt):

```
{ "items": [ { "name": "...", "status": "submitted" | "invalid" | "identical",
               "submission": <như POST /api/submissions> | null,
               "problems": [ { "field", "code", "message" } ],
               "matches": [...], "matchCount": 0 } ],
  "submitted": 18, "refused": 2 }
```

`items` theo thứ tự bản ghi FASTA, rồi tới các dòng TSV không có bản ghi. `field` của lỗi từng dòng là tên cột TSV (`name`, `collection_date`, `province`, `host`) hoặc `sequence`. Nhật ký ghi `sample_submitted` cho từng mẫu như nộp lẻ, và một dòng `batch_submitted` với số đạt và số bị từ chối.

**Giao diện** (`#/submit`). Một công tắc "Một mẫu" / "Nhiều mẫu". Chế độ nhiều mẫu có hai ô chọn file (FASTA, TSV), một liên kết tải file TSV mẫu (tạo trên trình duyệt), và lời giải thích các cột. Sau khi gửi, trang liệt kê từng dòng: đã nộp (liên kết tới "Mẫu của tôi"), bị từ chối (lý do theo mã, như form lẻ), hay giống hệt (các mẫu giống hệt, và một nút nộp lại riêng những dòng đó với `allowIdentical` là đúng các tên ấy). Nộp lại chỉ gửi bản ghi FASTA và dòng TSV của các tên đó, nên các mẫu đã lưu không bị nộp lần hai.

### Quyết định cho các chỗ đặc tả còn bỏ ngỏ

Chốt sau pha 1 của reviewer (`do-dac/results/bang-chung/review-p36-pha1.txt`, mục 5, 6, 17, 21, 22, 53):

- **Thứ tự xét:** đọc cả lô (422) → khoá dòng tài khoản và hai trần (429) → từng dòng. Trần cần số bản ghi, nên phải đọc FASTA trước. Trong một dòng: lỗi dữ liệu trước, chuỗi giống hệt sau (như nộp lẻ); dòng vừa sai vừa giống hệt là `invalid`, không kèm mẫu giống hệt.
- **Lỗi database giữa chừng** (không phải lỗi dữ liệu): cả request bị huỷ (500), không dòng nào được lưu. Mọi dòng được kiểm tra xong mới ghi, nên lỗi dữ liệu không bao giờ để lại dòng ghi dở.
- **Giới hạn cỡ** tính bằng ký tự như nộp lẻ (`MAX_FASTA_CHARS`), và được xét trước mọi việc đọc, băm hay truy vấn. Thân request vẫn chịu trần 4 MB chung của mọi request ghi.
- **Tên:** so sau NFC và bỏ khoảng trắng hai đầu, phân biệt hoa thường (hai tên khác hoa thường là hai mẫu). Tên trống, ở FASTA hay ở TSV, là lỗi `INVALID_NAME` của dòng đó và không bao giờ được ghép. Tên lặp: mọi bản sao bị `DUPLICATE_NAME`, không bản nào được lưu.
- **Cột lặp lại** trong dòng tiêu đề TSV: lỗi của cả lô `DUPLICATE_COLUMN`. Không đọc dấu nháy kiểu CSV; CR đứng một mình cũng là xuống dòng.
- **`allowIdentical`:** tối đa 20 tên, mỗi tên tối đa 300 ký tự; tên không có trong lô bị bỏ qua. Dòng giống hệt một dòng trước của cùng lô thì `matches` nêu mẫu vừa lưu của dòng đó (mẫu của chính mình, có mã nội bộ).
- **Trần theo ngày** tính mọi bản ghi của lô lúc xét; dòng bị từ chối không được lưu nên không bị đếm về sau.
- **nginx:** không thêm vùng giới hạn riêng; như `POST /api/submissions`, giới hạn nằm ở ứng dụng (hai trần, khoá dòng).

### Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| B1 | Đọc FASTA nhiều bản ghi và TSV: tên bản ghi, cột theo tiêu đề (hoa thường, khoảng trắng, thứ tự, cột thừa), dòng trống; lỗi của cả lô có mã | pytest (hàm thuần) |
| B2 | Ghép theo tên; tên lặp, bản ghi không dòng, dòng không bản ghi là lỗi của dòng | pytest |
| B3 | Tỉnh theo mã hoặc tên; tên không khớp, khớp nhiều tỉnh, tỉnh hết hiệu lực vào ngày lấy mẫu | pytest |
| B4 | Lô có dòng hỏng: dòng đạt được lưu kèm job, dòng hỏng không để lại gì (mẫu, chuỗi, job, nhật ký); kết quả đúng thứ tự | pytest |
| B5 | Trần: đang chờ + lô > 20 hay 24 giờ + lô > 200 thì 429 và không lưu gì; lô 21 bản ghi bị 422 | pytest |
| B6 | Chuỗi giống hệt: với mẫu đã có và giữa hai dòng của cùng lô; `allowIdentical` chỉ cho đúng các tên được nêu; chỉ lộ mẫu người nộp được phép biết | pytest |
| B7 | Cần đăng nhập, `X-Requested-With` như mọi request ghi; mẫu lưu đúng người nộp | pytest |
| B8 | Giao diện: đọc kết quả, dựng lại FASTA và TSV cho riêng các dòng giống hệt, lời báo theo mã | vitest |
| B9 | Trên stack thật: nộp lô ba chuỗi (một hỏng) thấy hai mẫu ở "Mẫu của tôi" và lý do của dòng hỏng; nộp lại cả lô thì hai dòng giống hệt, xác nhận thì chỉ hai dòng đó được nộp | e2e `submission.spec.ts` |
| B10 | Mutation check; ảnh 1280/390 px; reviewer hai pha; mọi bộ test qua | `mutants_p36.py`; `do-dac/results/P36-nop-nhieu/`; `review-p36-pha{1,2}.txt` |

### Kết quả (2026-10-27)

| # | Kết quả |
|---|---|
| B1–B3 | Đạt (pytest: `test_submission_validate.py` phần Phase 36, `test_submissions_api.py`) |
| B4–B7 | Đạt (pytest), kể cả hai lô gửi cùng lúc qua session thật (`test_submissions_commit.py`): đúng một 201 và một 429 |
| B8 | Đạt (`src/submit/batch.test.ts`) |
| B9 | Đạt trên stack thật, qua vite preview và qua nginx: lô ba dòng (một hỏng) cho hai mẫu; gửi lại cả lô thì hai dòng giống hệt, không mẫu nào thêm; xác nhận thì đúng hai mẫu nữa (tổng 4); bấm đúp chỉ gửi một lô |
| B10 | Mutation 28/28 bị bắt; ảnh ở `do-dac/results/P36-nop-nhieu/anh/`, không tràn ngang ở 390 px; reviewer hai pha chấp nhận, không có phát hiện mức cao hay trung bình |

Kiểm chứng (Git Bash): pytest api 1.209 passed / 15 skipped, worker 1.224 passed; `ruff check`, `ruff format --check` sạch; `npm test` 570 passed; `npm run typecheck`, `npm run lint` sạch; `npm run e2e` 89 passed; `npm run e2e:web` 97 passed. Mutation: `do-dac/scripts/mutation/mutants_p36.py` (danh sách `mutants_p36_list.py`, kiểm biên dịch `kiem_bien_dich_p36.py`), kết quả `do-dac/results/bang-chung/evidence-p36-mutation-cuoi.txt`.

### Review độc lập (2026-10-27)

Pha 1 (`review-p36-pha1.txt`) viết 53 điểm cần kiểm khi chỉ có đặc tả. Các chỗ đặc tả còn bỏ ngỏ được chốt ở mục "Quyết định" phía trên trước khi viết mã. Pha 2 (`review-p36-pha2.txt`) đối chiếu patch với danh sách đó: 45 điểm đạt, 0 hỏng, 8 cần chạy thật để xác định (đã chạy: e2e, ảnh, mutation). Bốn phát hiện mức thấp:

1. Bấm đúp nút nộp gửi hai lô (đọc file chạy trước khi nút bị khoá). Có test e2e hỏng trước (2 request), đã sửa: nút khoá ngay khi bấm, cộng khoá bằng `ref`.
2. Lô toàn dòng hỏng không tốn lượt nào của hai trần; nộp lẻ cũng vậy. Không sửa ở phase này, ghi vào "Chưa làm".
3. Định nghĩa khoảng trắng của JS và Python khác nhau ở vài ký tự điều khiển. Tên chứa chúng đã bị phép kiểm tên từ chối, nên không sửa.
4. Ngày sai thì không xét tỉnh. Thêm test ghim hành vi này; không đổi mã.

Thiếu bằng chứng đã bổ sung: mutant L06 cho thấy test hai lô cùng lúc tự bắt được việc bỏ khoá dòng tài khoản.

### Điều cần biết

- Trần đếm mọi bản ghi của lô lúc xét, kể cả bản ghi sẽ bị từ chối. Mutant "đếm dòng metadata thay bản ghi" chỉ bị bắt sau khi test có một lô với số bản ghi khác số dòng metadata.
- Phép so chuỗi giống hệt giữa các dòng của cùng lô có được là nhờ autoflush: dòng vừa lưu được flush trước truy vấn của dòng sau. Không có mutant một dòng cho việc này; test `sinh-doi-2` kiểm hành vi.
- Lỗi database giữa chừng huỷ cả request (một transaction, commit sau vòng lặp). Không có test riêng; reviewer xác nhận bằng cách đọc mã.
- Phía trình duyệt dựng lại file cho lần nộp lại bằng `\S`, `trim` của JS; server dùng của Python. Hai định nghĩa khác nhau ở U+0085, U+001C–U+001F, U+FEFF, nhưng tên có các ký tự này đã bị từ chối.
- Khi viết test: công cụ ghi file đã đổi chuỗi escape `\uXXXX` thành ký tự thật (BOM, dấu tổ hợp, U+202E). Các file của phase đã được kiểm và đổi lại thành escape.

## Mẫu chưa công bố (Phase 38)

Trạng thái: **xong** (2026-10-27). Plan: `do-dac/bao-cao/PLAN-P38-P42-TINH-NANG.md`. Có reviewer hai pha (lộ dữ liệu chưa công bố là lỗi đắt). Quyết định: ADR-012.

### Objective

Tới P37, mẫu nộp đạt kiểm tra là công khai ngay: ai mở cây cũng thấy tip tạm, tên, ngày, tỉnh của nó, và nó vào lần dựng cây kế tiếp. Phòng xét nghiệm thường phải giữ kết quả cho tới khi được phép công bố. Phase này làm mẫu nộp **mặc định chưa công bố**: vẫn được kiểm tra và gắn tạm như cũ, nhưng chỉ người nộp (đã đăng nhập) và admin thấy nó; người nộp hoặc admin bấm "Công bố" khi sẵn sàng. Không tự công bố, không rút công bố. Người dùng chốt ba quyết định này ngày 2026-10-27.

### Thiết kế

- **Dữ liệu:** cột mới `sample.published_at` (`timestamptz`, có thể rỗng), migration `0016`. Rỗng là chưa công bố. Mặc định của cột là `now()`, nên mọi dòng đã có (GenBank và mẫu nộp trước P38) và mọi bản ghi GenBank nạp sau vẫn công khai mà không phải sửa bộ nạp. Chỉ luồng nộp ghi rỗng.
- **Vì sao không thêm giá trị `status`:** `status` là kết quả kiểm tra (`received`, `accepted`, `rejected`) cộng lệnh ẩn của admin (`hidden`). "Chưa công bố" trực giao với cả hai: mẫu chưa công bố vẫn `accepted`, vẫn bị admin ẩn được, vẫn sửa được. Thêm một trạng thái thì phép gắn tạm, việc ẩn, việc sửa và `stage` đều phải rẽ nhánh; thêm cột thì chúng giữ nguyên `== accepted`, chỉ các chỗ **công khai** thêm một điều kiện.
- **Một điều kiện công khai duy nhất** `status = 'accepted' AND published_at IS NOT NULL` (`app/samples/queries.py`), dùng ở mọi chỗ người khác có thể thấy mẫu. Từ Phase 53 nó là `is_public()`, và mọi đường đọc công khai đi qua `public_sample()` hay `public_or()`, có test đọc mã chặn truy vấn thô (`specs/SPEC-rieng-tu.md`):
  - `GET /api/samples`, `GET /api/samples/{id}`;
  - `GET /api/datasets/{slug}/placements` (phạm vi `public`);
  - FASTA (`POST /api/datasets/{slug}/sequences`);
  - chọn mẫu cho build (`_eligible`): mẫu chưa công bố không bao giờ vào cây, nên không bao giờ vào file publish;
  - luật chuỗi giống hệt: người nộp được biết mẫu của mình (mọi tình trạng) và mẫu công khai.
- **Không đổi:** kiểm tra và gắn tạm (`ingest_sample`, `place_sample`, `place_pending`) vẫn chạy cho mẫu chưa công bố, và mẫu đó vẫn chiếm chỗ trong trần `max_placements_per_build`; ẩn và bỏ ẩn vẫn theo `status`; sửa mẫu vẫn chỉ cần `accepted`.
- **Nộp:** `POST /api/submissions` và `POST /api/submissions/batch` nhận thêm `publish` (mặc định `false`). Với lô, một cờ cho cả lô (một lần tải lên là một quyết định; file TSV không đổi). Nhật ký `sample_submitted` ghi `publish`.
- **Công bố:** `POST /api/submissions/{internal_id}/publish` → 204, ghi `published_at = now()` và nhật ký `sample_published` (`by`: `submitter` hay `admin`). Chỉ người đã nộp mẫu hoặc admin; người nộp khác nhận 404 như mẫu không tồn tại. Mẫu đã công bố nhận 409 `ALREADY_PUBLISHED`; mẫu `rejected` hoặc đang chờ kiểm tra nhận 409 `INVALID_STATE`. Mẫu chưa công bố đã có chỗ gắn thì tip tạm công khai ngay, và mẫu vào lần dựng cây kế tiếp. Lịch dựng lại cây thấy tập mẫu đổi qua `inputs_hash` như mọi mẫu mới.
- **Không rút công bố:** mẫu đã vào một build nằm trong file bất biến của build đó tới lần dựng kế tiếp (ADR-009), nên hệ thống không hứa được việc rút lại. Khi khẩn cấp, admin ẩn mẫu (`hidden`) như trước.
- **Tip tạm cho người nộp:** `GET /api/datasets/{slug}/placements?scope=mine` cần đăng nhập (401 nếu không). Người nộp nhận tip công khai cộng tip chưa công bố của chính mình (từ Phase 58: của phòng mình, `specs/SPEC-quyen-lab.md`); admin nhận tip công khai cộng mọi tip chưa công bố. Mỗi tip thêm trường `published`. Phạm vi `public` (mặc định) giữ nguyên câu trả lời cũ, cộng trường `published` luôn là `true`. Câu trả lời `scope=mine` có `Cache-Control: no-store`.
- `SubmissionOut` thêm `publishedAt` (rỗng khi chưa công bố); tập giá trị của `stage` không đổi.

### Giao diện

- Form nộp lẻ và form lô: ô "Công bố ngay khi mẫu đạt kiểm tra" bỏ trống mặc định, kèm một câu giải thích ai sẽ thấy mẫu.
- "Mẫu của tôi": nhãn "Chưa công bố" cạnh tình trạng; nút "Công bố" cho mẫu chưa công bố không bị từ chối (người nộp; admin ở chế độ xem mọi mẫu). Bấm thì hỏi xác nhận, vì không rút lại được.
- Viewer: khi có phiên, viewer hỏi `scope=mine`. Tip chưa công bố vẽ bằng hình thoi viền đứt (tip tạm đã công bố là hình thoi viền liền); bảng rê chuột và bảng chi tiết ghi "Chưa công bố: chỉ bạn và quản trị viên thấy"; bảng chi tiết có nút "Công bố". Dòng tóm tắt tip tạm ở thanh bên thêm số tip chưa công bố.

### Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| U1 | Nộp lẻ và lô mặc định chưa công bố; `publish: true` thì công bố ngay | pytest |
| U2 | Mẫu chưa công bố vẫn được kiểm tra, có chỗ gắn, stage `placed` | pytest, e2e |
| U3 | Khách và người nộp khác không thấy mẫu chưa công bố ở `/api/samples`, `placements`, FASTA, build, và câu trả lời chuỗi giống hệt | pytest, e2e |
| U4 | Người nộp và admin thấy tip chưa công bố qua `scope=mine`, có `published: false`; `scope=mine` cần đăng nhập | pytest, e2e |
| U5 | Công bố: 204, tip công khai ngay, có nhật ký; chỉ người nộp hoặc admin; 409 khi lặp, khi `rejected` hay đang chờ kiểm tra; không có đường rút công bố | pytest, e2e |
| U6 | Migration 0016 lên, xuống, lên; dữ liệu cũ vẫn công khai; xuống bị từ chối khi còn mẫu chưa công bố; `inputs_hash` của dữ liệu có sẵn không đổi | pytest; so hash 12 dataset trước và sau |
| U7 | Sửa mẫu, ẩn và bỏ ẩn vẫn chạy với mẫu chưa công bố như trước | pytest |
| U8 | Mutation check; ảnh 1280 và 390 px; reviewer hai pha | script |

### Kết quả (2026-10-27)

| # | Kết quả |
|---|---|
| U1 | Đạt: `test_a_submission_is_unpublished_unless_the_lab_asks_to_publish_it` (kể cả chữ `"false"` là không), `test_a_batch_takes_one_publish_flag_for_every_row` |
| U2 | Đạt: `test_an_unpublished_sample_is_checked_and_placed_but_only_its_lab_and_an_admin_see_it` (stage `placed`); e2e: mẫu nộp qua form có nhãn "chưa công bố", phòng nộp mở được bảng chi tiết trên cây |
| U3 | Đạt: cùng test đó (khách, phòng khác, `/api/samples`, `/api/submissions/{id}`); `test_a_submitted_sample_that_is_not_published_is_not_public` (API mẫu); `test_a_sample_that_is_not_published_is_never_returned_even_from_the_current_build` (FASTA); `test_a_sample_that_is_not_published_is_never_chosen` (chọn mẫu); `test_an_unpublished_sample_of_another_lab_is_never_named_as_identical`; e2e: khách không thấy tip và không bao giờ gửi `scope=mine` |
| U4 | Đạt: `scope=mine` của phòng nộp và của admin có tip với `published: false`, của phòng khác thì không; `test_the_tips_of_scope_mine_need_a_login_and_are_never_stored` (401, `no-store` cả với 401); e2e: admin và phòng nộp thấy tip, bảng rê chuột ghi "Chưa công bố" |
| U5 | Đạt: `test_publishing_makes_the_provisional_tip_public_at_once_and_is_logged`, `test_only_the_lab_that_submitted_a_sample_or_an_admin_can_publish_it`, `test_a_sample_is_published_once_and_only_after_it_passed_the_check`, `test_a_sample_published_twice_at_the_same_moment_is_published_once` (session thật, hai luồng); e2e: phòng nộp bấm "Công bố", xác nhận, mẫu thành tip công khai |
| U6 | Đạt: `test_every_sample_already_stored_stays_public_and_unpublished_ones_hold_the_schema_back`; database phát triển: 95.792 mẫu, 0 mẫu rỗng `published_at` sau migration; hash đầu vào của 12 dataset với điều kiện mới và cũ y hệt trên cùng dữ liệu (`do-dac/scripts/p38-chua-cong-bo/hash_hai_dieu_kien.py`) |
| U7 | Đạt: `test_an_unpublished_sample_can_still_be_corrected_hidden_and_unhidden_without_becoming_public`, `test_a_hidden_sample_can_be_published_and_stays_hidden` |
| U8 | Đạt: mutation 26/26 (`do-dac/scripts/mutation/mutants_p38.py`); ảnh 1280 và 390 px ở `do-dac/results/P38-chua-cong-bo/anh/`; reviewer hai pha (mục dưới) |

Bộ test: pytest api 1.231 passed / 15 skipped, worker 1.246 passed; `ruff` sạch; vitest 576; typecheck, lint sạch; `npm run e2e` 90 passed; `npm run e2e:web` 98 passed (cả hai với `--workers=1`).

### Review độc lập (2026-10-27)

Reviewer hai pha: pha 1 chỉ nhận yêu cầu và viết 26 điều cần kiểm (`do-dac/results/bang-chung/review-p38-pha1.txt`); pha 2 nhận patch và bằng chứng (`review-p38-pha2.txt`). Kết luận: **chấp nhận**, không có phát hiện mức cao hay trung bình; 26/26 điều đạt.

| # | Phát hiện | Xử lý |
|---|---|---|
| 1 (thấp) | Docstring của `place_sample` nói mẫu bị bỏ vì build đầy "vẫn vào lần dựng kế tiếp", sai với mẫu chưa công bố | Sửa docstring (người dùng không thấy câu này) |
| 2 (thấp) | Thanh bên ghi "{count} mẫu chưa công bố, chỉ bạn thấy", sai với admin (số gồm mẫu của phòng khác) | Kiểm tra e2e hỏng trước (`evidence-p38-do-truoc-review.txt`), rồi sửa câu thành "chỉ người nộp và quản trị viên thấy" |
| 3 (thấp) | Test vitest viết sau mã; ESLint không có plugin `react-hooks` | Đã ghi ở mục dưới; thêm plugin là thêm dependency, chưa làm |

### Điều cần biết

- **`None` không phải là rỗng ở lúc INSERT.** Cột có mặc định phía server, và SQLAlchemy bỏ cột khỏi câu INSERT khi giá trị là `None`, nên mẫu "chưa công bố" lại nhận `now()`. Luồng nộp ghi `null()` tường minh; test dựng dữ liệu đặt rỗng bằng UPDATE sau khi tạo. Test mặc định chưa công bố bắt được lỗi này ngay lần chạy đầu.
- **Hash đầu vào của P36b không so trực tiếp được:** lần nạp GenBank lúc 20:02 UTC ngày 2026-10-26 thêm 359 bản ghi dengue, nên hai dataset đổi hash vì dữ liệu mới. Bằng chứng đúng là phép so hai điều kiện trên cùng dữ liệu (`evidence-p38-hash-hai-dieu-kien.txt`).
- **Trần mẫu tạm:** mẫu chưa công bố vẫn chiếm chỗ trong trần 2.000 mẫu tạm của một build. Một phòng khác chỉ biết khi build đã đầy, và khi đó chỉ biết là có ít nhất từng ấy mẫu tạm.
- **Hai phòng cùng một chuỗi:** phòng sau không được hỏi lại khi mẫu của phòng trước chưa công bố, như trước đây với mẫu chưa kiểm tra xong.
- **Phiên hết hạn trong viewer:** `scope=mine` trả 401 thì viewer tải tip công khai như khách và hỏi lại phiên. Bản đầu chỉ hỏi lại phiên và để cây đứng ở "Đang tải cây…" khi phiên giả lập vẫn còn; test D4 của `mine.spec.ts` bắt được.
- **Thứ tự hook của React:** bản đầu đặt `useState` của nút "Công bố" sau các lệnh `return` sớm của trang "Mẫu của tôi", và trang hỏng khi phiên vừa tải xong. ESLint của dự án không có plugin `react-hooks` nên lint không bắt; e2e bắt.
- **Ô radio của `Choice` tràn trang ở 390 px:** ô radio ẩn dùng `position: absolute` mà không có khối chứa, nên khi nhãn xuống dòng ("Công bố ngay khi đạt kiểm tra") nó trôi ra ngoài trang (tràn ngang 289 px). Nay nhãn là khối chứa. Lỗi có từ trước (mọi `Choice` có nhãn dài), lộ ra khi đo trang này.
- Test giao diện (vitest) của phase này viết sau mã; độ nhạy của chúng dựa vào mutation check (F01–F04, E01–E04 đều bị bắt).
- Tip tạm vốn đã là hình thoi rỗng (nền trắng), nên mẫu chưa công bố được phân biệt bằng viền đứt nét, không phải bằng "rỗng" như bản đặc tả đầu.

## Chưa làm

- ~~Nộp nhiều chuỗi một lần.~~ *Làm ở Phase 36.*
- Giới hạn tần suất cho request ghi bị từ chối: lần nộp (lẻ hay theo lô) có mọi dòng hỏng, hay bị hỏi lại vì chuỗi giống hệt, không tốn lượt nào của hai trần. Một lô thử được 20 hash với dữ liệu công khai mỗi request (review P36, phát hiện 2). Bị chặn bởi trần thân 4 MB và trần 20 bản ghi.
- ~~Tip tạm trên bản đồ: bản đồ chỉ đếm tip của build.~~ *Làm ở Phase 34.*
- ~~Lọc tip tạm theo thuộc tính (tỉnh, vật chủ, genotype).~~ *Làm ở Phase 34, cho mọi cột hệ thống biết giá trị.*
- Phát hiện nộp trùng: hai lần nộp cùng một chuỗi thành hai mẫu. *Sau mốc M7: hệ thống báo chuỗi giống hệt và hỏi lại, xem mục "Báo chuỗi giống hệt khi nộp".*
- Xếp lại job kiểm tra đã hỏng. Mẫu của nó hiện "Việc kiểm tra bị lỗi" và ở lại trạng thái `received`; hiện chỉ có cách nộp lại. Thuộc trang theo dõi job của mốc M6.
- ~~Trần tổng số mẫu tạm của một dataset, và phân trang cho `GET .../placements`. Hiện số mẫu tạm chỉ bị chặn qua trần 200 mẫu mỗi tài khoản mỗi ngày.~~ *Làm ở Phase 34.*
- Test cho hai job của cùng một mẫu chạy đồng thời. Phân tích tĩnh không thấy cuộc đua gây sai (chỗ gắn được ghi đè theo khoá chính), nhưng chưa có test.
- Lùi migration 0009 trên database thật có dữ liệu nộp: mới thử trên database của test.

## Review độc lập (2026-10-13)

Một reviewer không viết mã này làm hai bước: trước tiên chỉ đọc yêu cầu và viết ra 23 điều sẽ kiểm, sau đó mới đọc mã backend và bằng chứng. Kết quả: 18 điều đạt, 2 không đạt, 3 không xác định được; không tìm thấy lỗ rò dữ liệu hay đường chèn lệnh. Mỗi phát hiện được đối chiếu với mã trước khi sửa.

| Phát hiện | Xử lý |
|---|---|
| Trần 20 mẫu đang chờ đếm cả mẫu có job đã hỏng. Job hỏng không tự chạy lại, nên sau 20 sự cố một phòng xét nghiệm nhận 429 vĩnh viễn | Đã sửa: đếm job còn chờ hoặc đang chạy |
| `place_pending` và `place_sample` dừng ở lần gắn lỗi đầu tiên: một mẫu "độc" chặn mọi mẫu đứng sau nó, sau mỗi lần build | Đã sửa: mỗi lần gắn được thử riêng; job vẫn kết thúc là hỏng sau khi đã thử hết |
| Mẫu đạt kiểm tra mà bước gắn hỏng hiện "chưa có cây để gắn" | Đã sửa: tình trạng riêng `placement_failed` |
| Số mẫu tạm không có trần (mức nghi ngờ): một tài khoản nộp liên tục, mỗi mẫu được kiểm tra trong một giây rồi không còn bị tính | Đã chặn bằng trần 200 mẫu mỗi tài khoản trong 24 giờ; trần theo dataset và phân trang chưa làm |
| Lùi migration 0009 làm mẫu chưa công khai thành công khai | Đã sửa: migration từ chối lùi khi còn mẫu như vậy |
| Tiêu chí 1 mới đo ở 1.964 tip, tiêu chí viết "≤ 5.000 tip" | Không sửa được bằng mã; ghi rõ ở bảng tiêu chí, đo ở mốc M7 |
| S1 viết 422 nhưng request trên 4 MB nhận 413 | Giữ nguyên, ghi rõ ở bảng tiêu chí |
| Tên mẫu được chuẩn hoá NFC, không phải "nguyên văn" từng byte | Giữ nguyên, ghi rõ ở mục kiểm tra lúc nộp |

Reviewer đọc lại bản sửa (commit `7082874`) và chấp nhận: năm phát hiện có sửa mã đều đã được xử lý, không có lỗi mới ở mức chặn. Nó lưu ý hai điều đã biết: `except Exception` quanh mỗi lần gắn bắt cả lỗi mất kết nối database (khi đó mọi lần gắn sau cũng hỏng và job vẫn kết thúc là hỏng), và việc giữ nguyên độ ưu tiên của `place_pending` cùng endpoint tip tạm không phân trang chỉ ổn ở quy mô vài chục tài khoản.

Reviewer không đọc frontend. Phần đó dựa vào test đầu-cuối trên stack thật, mutation check, và một lần rà: mã frontend không dùng `innerHTML` hay `dangerouslySetInnerHTML`, nên tên mẫu luôn được React thoát ký tự khi hiển thị.

## Quyết định cho các câu hỏi mở

1. ~~Mẫu nộp hiện công khai ngay khi đạt kiểm tra chất lượng, gắn nhãn "tạm"; admin có nút ẩn.~~ *Từ Phase 38: mẫu nộp mặc định chưa công bố, chỉ người nộp và admin thấy, người nộp hoặc admin công bố tay; admin vẫn có nút ẩn. Xem mục "Mẫu chưa công bố (Phase 38)".*
2. Mỗi lần nộp một chuỗi.
3. Dữ liệu nộp trong đồ án là dữ liệu công khai dùng để thử. Khi có dữ liệu thật của phòng xét nghiệm thì cần thoả thuận chia sẻ dữ liệu; nằm ngoài phạm vi kỹ thuật này.
