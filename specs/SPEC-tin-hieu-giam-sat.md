# Tín hiệu giám sát (Phase 75)

Quyết định kiến trúc: `docs/decisions/ADR-016-tin-hieu-giam-sat-ghi-khi-xay-ra.md` (vì sao ghi khi xảy ra thay vì tính
lại khi có người hỏi, và cái giá của nó).

## Objective

Nextstrain cho xem cây, không cảnh báo gì. Người làm giám sát ở Việt Nam muốn biết ngay hai chuyện mà cây chỉ cho thấy nếu
họ tự đi tìm:

1. **Một dòng (genotype, clade) lần đầu xuất hiện ở một tỉnh.** Ví dụ DENV2 genotype Cosmopolitan lần đầu có mẫu ở Khánh
   Hòa. Có thể là du nhập mới, hay chỉ là lần đầu có người giải trình tự ở đó.
2. **Một mẫu nộp nằm trên cành dài khi gắn lên cây.** Có thể là một dòng chưa có trong cây (du nhập), hay một chuỗi lỗi.

Webapp ghi các tín hiệu này khi chúng xảy ra, mỗi tín hiệu một lần, và cho người xem cây thấy, theo đúng quyền thấy mẫu:
tín hiệu của mẫu chưa công bố chỉ phòng đã nộp mẫu (và admin) thấy.

## Thiết kế

### Hai loại tín hiệu

| Loại | Khi nào | Mỗi tín hiệu là |
|---|---|---|
| `new_lineage` | Một cặp (tỉnh, dòng) chưa từng có trong dataset xuất hiện: ở một build mới thành bản hiện hành, hay ở một mẫu nộp vừa gắn tạm lên build hiện hành | (dataset, tỉnh, dòng), kèm mẫu đầu tiên mang cặp đó |
| `long_branch` | Mẫu nộp gắn tạm lên cây với cành gắn từ ngưỡng của cây đó | (dataset, mẫu), kèm số thay thế ước lượng |

- **Dòng** là giá trị của một cột khai theo mầm bệnh: `[signals] lineage_column` trong `pathogen.toml`. Dengue dùng
  `major_lineage` (genotype, có ở cả cây genome lẫn cây gen E, và mẫu nộp có nó từ Phase 72); sởi dùng `clade` (genotype
  N450); SARS-CoV-2 dùng `clade` (clade Nextstrain). Khoá này nằm ngoài hash đầu vào của cây (`_TREE_IRRELEVANT`).
  Mầm bệnh không khai khoá này thì không có tín hiệu `new_lineage`.
- **Tỉnh** là `sample.admin_unit_code` (mã đơn vị hành chính đang dùng). Mẫu không có tỉnh không sinh `new_lineage`.
- **Ngưỡng cành dài** là `uncertain_branch_substitutions` của reference gen của cây, chính ngưỡng đã chọn bằng phép đo 1b
  phân tầng ở Phase 55 (`specs/SPEC-tin-cay-tip-tam.md`): cành từ ngưỡng đó là chỗ mà vị trí gắn không còn đáng tin, tức
  mẫu nằm xa mọi tip của cây. Số thay thế tính như `confidence.py`: `(div - attach_div) x độ dài reference`.

### Lưu trữ (migration 0026)

- `lineage_seen (dataset_id, unit_code, lineage)`: các cặp đã thấy trong bản hiện hành của dataset, kèm build đầu tiên.
  Lần publish đầu tiên (sau migration) của một dataset chưa có dòng nào ở đây chỉ ghi các cặp làm mốc, không sinh tín hiệu:
  không thì nâng cấp làm mọi cặp đang có thành "lần đầu".
- `surveillance_signal`: `id`, `dataset_id`, `kind` (`StrEnum` + `CheckConstraint` sinh từ enum), `sample_id` (xoá mẫu thì
  xoá tín hiệu), `build_id`, `unit_code`, `lineage`, `branch_substitutions`, `created_at`. Chỉ mục duy nhất từng phần:
  `long_branch` một lần mỗi (dataset, mẫu); `new_lineage` một lần mỗi (dataset, tỉnh, dòng, mẫu).

### Khi nào ghi

- **Cuối bước publish**, trong cùng transaction đang giữ `lock_for_publish`, và chỉ khi build thành bản hiện hành (publish
  lại một build cũ không sinh gì). Các tip của bản publish đều là mẫu công khai (mẫu bị giữ đã cắt khỏi cây). Các cặp
  (tỉnh, dòng) của bản publish được ghi vào `lineage_seen` bằng `INSERT … ON CONFLICT DO NOTHING RETURNING`: chỉ cặp vừa
  ghi được là mới, nên hai publish song song (khoá publish là khoá chia sẻ) không cùng sinh một tín hiệu. Với mỗi cặp mới,
  nếu chưa có tín hiệu nào của cặp mà mẫu của nó **đang công khai**, thì sinh một tín hiệu cho mẫu mang cặp đó có ngày lấy
  mẫu sớm nhất (`date_min`, ngày rỗng xếp sau, hoà thì mã nội bộ nhỏ hơn). Tín hiệu của mẫu chưa công bố không chặn tín
  hiệu công khai: phòng khác không được vì thế mà mất tín hiệu.
- **Mốc:** lần publish thành bản hiện hành đầu tiên mà dataset chưa có cặp nào trong `lineage_seen` chỉ ghi mốc. Một bản
  hiện hành không có cặp nào (không mẫu nào có tỉnh và dòng) không ghi gì, nên bản sau nó là mốc; như vậy một dataset mới
  không bao giờ sinh hàng loạt tín hiệu. `lineage_seen` là tích luỹ: cặp của mẫu sau này bị ẩn hay rút vẫn là đã thấy.
- **Khi gắn tạm** một mẫu nộp lên build hiện hành (`place_on_build`), cùng transaction với dòng `sample_placement`: cành từ
  ngưỡng thì sinh `long_branch`; cặp (tỉnh, dòng) của mẫu chưa có trong `lineage_seen` thì sinh `new_lineage` cho mẫu đó.
  Dòng của mẫu nộp lấy từ `sample.meta` (cột genotype của Phase 72); khi cột dòng là `clade` thì lấy clade Nextclade của
  lần gắn. Lần gắn tạm không ghi vào `lineage_seen`: mẫu chưa công bố không được làm mất tín hiệu công khai của người khác.
  Khi mẫu đó vào một build hiện hành, publish thấy đã có tín hiệu công khai của cặp và không sinh thêm. Ghi bằng
  `ON CONFLICT DO NOTHING` theo hai chỉ mục duy nhất, nên gắn lại cùng mẫu không sinh thêm và không làm hỏng lần gắn. Hai
  phòng cùng gắn một cặp mới thì mỗi phòng có tín hiệu "lần đầu" của mẫu mình: mỗi phòng chỉ thấy mẫu của mình.
- **Khi công bố một mẫu nộp** (`drop_shadowed_new_lineage`): mẫu vừa thành công khai, nên tín hiệu "lần đầu" của nó bị xoá
  nếu cặp của nó đã có mốc trong `lineage_seen`, hay đã có tín hiệu của một mẫu khác đang công khai. Tín hiệu của mẫu chưa
  công bố cố ý không chặn tín hiệu của người khác, nên tới lúc công bố phải xét lại: không thì hai phòng cùng gắn một cặp
  rồi cùng công bố sẽ cho hai câu "lần đầu" cho cùng một cặp, và một cặp đã vào cây từ trước vẫn được gọi là lần đầu. Tín
  hiệu `long_branch` là chuyện của riêng mẫu, không bị xét.
- **Giá trị dòng dài hơn 60 ký tự** (độ dài cột) bị bỏ qua: không ghi mốc, không sinh tín hiệu. Tín hiệu là phần thêm, nên
  một nhãn dòng lạ của workflow không được làm hỏng bước publish hay lần gắn tạm.
- Chỉ dengue nhận mẫu nộp. Dòng của mẫu nộp dengue (`major_lineage`) do cùng dataset Nextclade với ingest gán (Phase 72,
  khớp 400/400), nên cùng tập nhãn với cột của cây; tín hiệu giả vì lệch nhãn chỉ có thể xảy ra khi dataset của ingest đổi.
- Mã tỉnh là mã đã phân giải lúc nạp (tỉnh cũ theo tỉnh kế thừa, Phase 68). Tên trả về là tên của mã đó.

### Ai thấy gì

`GET /api/datasets/{slug}/signals?scope=public|mine` (khuôn của `placements`):

- `scope=public` (không cần đăng nhập): tín hiệu mà mẫu của nó công khai (`public_or` của `samples/queries.py`).
- `scope=mine` (cần phiên): thêm tín hiệu của mẫu chưa công bố mà người hỏi được thấy: mẫu của phòng mình; admin thấy mọi
  mẫu chưa công bố. Mẫu bị ẩn hay bị từ chối không hiện với ai, kể cả phòng đã nộp nó (như `_also_visible`).
- Mẫu bị xoá thì tín hiệu của nó bị xoá theo (khoá ngoại `ON DELETE CASCADE`); mẫu bị ẩn hay rút thì tín hiệu biến khỏi
  mọi đường đọc vì điều kiện thấy được tính lúc đọc.
- Mỗi tín hiệu trả: loại, thời điểm, mã tỉnh, dòng, số thay thế, mã nội bộ và tên hiển thị của mẫu, ngày lấy mẫu, mẫu
  đã công bố chưa, và mẫu đó có phải tip chính thức của bản hiện hành không. Câu trả lời mang **mã** tỉnh, không mang
  tên: viewer tra tên trong danh mục theo ngôn ngữ đang đọc (API không phụ thuộc ngôn ngữ).

### Giao diện

Thanh bên của viewer có mục "Tín hiệu giám sát" (chỉ khi có tín hiệu), mới nhất trước, mỗi dòng một câu:
"<dòng> lần đầu ở <tỉnh> (mẫu <ngày lấy mẫu>)" hay "<mẫu> nằm trên cành dài (<n> thay thế)", kèm ngày ghi tín hiệu; bấm
vào thì mở mẫu đó trên cây (`/t/<mẫu>`, như kết quả tìm). Ngày lấy mẫu đi kèm vì "lần đầu" là lần đầu **trong bản hiện
hành của cây**: một mẫu cũ mới được chọn vào cây cũng sinh tín hiệu, và người đọc phải thấy được điều đó. Mẫu không phải
tip của bản hiện hành (`inTree` rỗng: đã ra khỏi cây, hay bị cắt) thì dòng đó không bấm được. Người đã đăng nhập xem
`scope=mine`.

## Quyết định khi làm

| Chỗ | Quyết định | Vì sao |
|---|---|---|
| Ngưỡng cành dài | dùng lại `uncertain_branch_substitutions` (genome 60, gen E 8), không đặt ngưỡng riêng | Phase 55 đã đo phân tầng cho chính ngưỡng này: cành từ đó là chỗ vị trí gắn không còn đáng tin, tức mẫu xa mọi tip của cây. Một ngưỡng thứ hai sẽ là số đoán (S4). Phép tính tách ra `confidence.long_branch` để nhãn "vị trí không chắc" và tín hiệu dùng chung một công thức |
| Mốc `lineage_seen` | lần publish đầu tiên của mỗi dataset chỉ ghi mốc | không thì phiên bản mới làm mọi cặp đang có thành "lần đầu" (12 cây, hàng nghìn cặp) |
| Lần gắn tạm không ghi `lineage_seen` | chỉ ghi tín hiệu | mẫu chưa công bố của một phòng không được làm mất tín hiệu công khai của phòng khác; đổi lại, hai phòng cùng gắn một cặp mới thì mỗi phòng có tín hiệu của mẫu mình (mỗi phòng chỉ thấy mẫu của mình) |
| Tên tỉnh | API trả mã, viewer tra tên | câu trả lời của API không phụ thuộc ngôn ngữ; viewer đã có danh mục tỉnh (`useProvinces`) và tra theo `vi`/`en` |
| Mục tín hiệu hỏng | không có tín hiệu, đang tải, hay hỏi không được thì mục không hiện gì (lỗi vào console) | tín hiệu là phần thêm của trang cây; một băng lỗi nữa ở thanh bên không giúp người xem cây làm gì, và cây vẫn xem được như trước phase (e2e kiểm) |
| Số tín hiệu đọc | một trang 50, mới nhất trước; nhiều hơn thì một dòng "còn N tín hiệu cũ hơn" | thanh bên không phải trang quản lý; trang báo cáo của Phase 76 đọc cùng cửa này |
| Cặp đã biết lúc công bố mẫu | xoá tín hiệu "lần đầu" của mẫu vừa công bố, không giữ lại dưới dạng riêng | câu "lần đầu" sai với người đọc thì không đáng giữ; phòng nộp mẫu vẫn thấy mẫu của mình ở "Mẫu của tôi" và trên cây (phát hiện của reviewer pha 2, mức trung bình) |
| Dòng dài hơn cột | bỏ cặp đó, không cắt ngắn | nhãn bị cắt là nhãn sai, và tín hiệu là phần thêm: nó không được làm hỏng publish (phát hiện của reviewer pha 2, mức thấp) |
| Ngày lấy mẫu trong câu | hiện kèm, chỉ cho `new_lineage` | "lần đầu" tính trên bản hiện hành, nên một mẫu cũ rotate vào cây cũng sinh tín hiệu; ngày lấy mẫu để người đọc phân biệt sự kiện mới với mẫu cũ (phát hiện của reviewer pha 2, mức trung bình) |

## Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| S1 | (tỉnh, dòng) chưa từng có trong bản hiện hành nào trước sinh đúng một tín hiệu; lần publish sau, publish lại và lần publish đầu tiên của dataset (mốc) không sinh thêm | pytest |
| S2 | Tín hiệu của mẫu chưa công bố: phòng nộp và admin thấy; phòng khác, người chưa đăng nhập và `scope=public` đều **không** thấy | pytest hai phòng, e2e |
| S3 | Mẫu bị ẩn, rút hay xoá thì tín hiệu của nó biến khỏi mọi đường đọc | pytest |
| S4 | Ngưỡng cành dài là ngưỡng đã có số đo phân tầng (Phase 55), không phải số đoán | đặc tả, test dùng `uncertain_branch_substitutions` |
| S5 | Tín hiệu không làm bước publish chậm quá 10% so với publish của mã trước phase, cùng build DENV1 thật | đo, ghi số |
| S6 | `upgrade → downgrade → upgrade` sạch; `compare_metadata` không lệch; ràng buộc kiểm sinh từ enum | `test_migrations.py` |
| S7 | Viewer hiện tín hiệu, bấm thì mở mẫu; ảnh 1280 px và 390 px | vitest, e2e, ảnh |

## Kết quả

| # | Kết quả |
|---|---|
| S1 | Đạt. `test_signals.py`: cặp mới sinh đúng một tín hiệu; publish lại, build cũ và lần publish đầu (mốc) không sinh thêm; hai publish song song của một build cho một tín hiệu (`test_signals_race.py`) |
| S2 | Đạt. Phòng nộp và admin thấy tín hiệu của mẫu chưa công bố; phòng khác, khách và `scope=public` không thấy; `scope=mine` không có phiên là 401 kèm `Cache-Control: no-store` (pytest hai phòng, e2e trên endpoint thật) |
| S3 | Đạt. Ẩn, rút hay xoá mẫu thì tín hiệu biến khỏi mọi đường đọc (xoá mẫu: khoá ngoại cascade; ẩn và rút: điều kiện thấy được tính lúc đọc) |
| S4 | Đạt. Ngưỡng là `uncertain_branch_substitutions` (genome 60, gen E 8) đã đo phân tầng ở Phase 55; `confidence.long_branch` là phép tính dùng chung với nhãn "vị trí không chắc", có test |
| S5 | Đạt. Publish build DENV1 thật (1.703 tip), 7 lượt mỗi mã: `main` trung vị **0,369 s**, P75 **0,381 s** → **+3,3%** (ngưỡng 10%). `do-dac/results/P75-tin-hieu/` |
| S6 | Đạt. `test_migrations.py` chạy `upgrade → downgrade → upgrade` và `compare_metadata` cho `0026`; ràng buộc kiểm sinh từ `SignalKind` |
| S7 | Đạt. Viewer hiện tín hiệu, bấm thì mở mẫu đó trên cây; ảnh 1280 px và 390 px ở `do-dac/results/P75-tin-hieu/anh/` |

Kiểm chứng: pytest api 1.835 passed / 26 skipped, worker 1.861; vitest 897; e2e 173/1 skipped, e2e:web 182/1 skipped; mutation 37/38 (một mutant
tương đương: nhánh "người không phải admin mà không có phòng" không tới được vì ràng buộc `lab_required`); 12 hash đầu
vào y hệt; ruff, tsc, ESLint, Prettier sạch.

## Review

Reviewer hai pha (thay đổi đụng quyền riêng tư và có migration). Pha 1 chỉ nhận yêu cầu và viết 13 điều cần kiểm; pha 2
nhận patch, danh sách bằng chứng và checklist pha 1. **Không có phát hiện mức cao**; pha 2 ghi rõ đã kiểm và thấy đúng:
cửa đọc đi qua `public_or`, payload không có trường riêng của phòng, `Cache-Control: no-store` cho `scope=mine`, tín
hiệu chỉ ghi khi build thành bản hiện hành, lần gắn tạm không ghi mốc, migration khớp model. Mỗi phát hiện dưới đây
được kiểm lại trong mã và có test hỏng trước khi sửa:

| # | Mức | Phát hiện | Xử lý |
|---|---|---|---|
| 1 | trung bình | "Lần đầu" tính trên tip của bản publish, nên một mẫu cũ mới được chọn vào cây cũng thành "lần đầu" hôm nay, mà thanh bên chỉ hiện ngày ghi tín hiệu | Câu có thêm ngày lấy mẫu (`signalNewLineageDated`); đặc tả nói rõ "lần đầu trong bản hiện hành" |
| 2 | trung bình | Hai phòng cùng gắn một cặp mới, rồi cùng công bố, cho hai tín hiệu "lần đầu" công khai cho cùng một cặp; cặp đã vào cây từ trước vẫn được gọi là lần đầu | `drop_shadowed_new_lineage` ở bước công bố mẫu: cặp đã có mốc hay đã có tín hiệu công khai khác thì tín hiệu của mẫu vừa công bố bị xoá |
| 3 | thấp | `lineage` là `String(60)` và không kiểm độ dài: một nhãn dài hơn làm `DataError`, hỏng cả bước publish hay lần gắn tạm | `MAX_LINEAGE`: giá trị dài hơn bị bỏ ở cả hai đường, có test khớp độ dài cột |
| 4 | thấp | API trả `inTree` nhưng giao diện luôn tạo link `/t/<mẫu>`, nên tín hiệu của mẫu không còn trên cây dẫn tới chỗ trống | Dòng của mẫu không phải tip của bản hiện hành không bấm được (vitest, e2e, ảnh) |
| 5 | thấp | `tip_lineages` đọc lại `tree.json` bằng `json.loads` ngay sau khi bước publish vừa sinh ra nó | Nhận thẳng các mảng của `_files`; S5 từ +9,9% xuống +3,3% |
| 6 | thấp | Gắn lại một mẫu lên build mới không cập nhật tín hiệu cũ: `long_branch` cũ còn, `build_id` trỏ build đầu | Giữ nguyên, ghi ở "Điều cần biết" |
| 7 | thấp | Mệnh đề `IN` theo mã nội bộ là một tham số mỗi tip (psycopg giới hạn 65.535) | Giữ nguyên: trần tip của mọi cây là 2.000–25.000; ghi ở "Điều cần biết" |
| 8 | thấp | Khoá ngoại tới `admin_unit.code` không có `ON DELETE` | Giữ nguyên: trong `app/` không có đường nào xoá đơn vị hành chính; ghi ở "Điều cần biết" |

## Điều cần biết

- **"Lần đầu" là lần đầu trong bản hiện hành của cây**, không phải lần đầu trong database. Phần Việt Nam của cây bị cắt
  theo trần (tối đa 75%), nên một mẫu cũ có thể lọt vào cây muộn và sinh tín hiệu hôm nay; câu hiện kèm ngày lấy mẫu để
  người đọc phân biệt. Tín hiệu là chỗ để xem lại, không phải kết luận dịch tễ.
- **Hai phòng công bố cùng lúc** (hai transaction chồng nhau) vẫn có thể để lại hai tín hiệu cho cùng một cặp: ở
  READ COMMITTED, mỗi bên chưa thấy `published_at` của bên kia. Hai lần công bố nối tiếp nhau thì chỉ còn một.
- **Gắn lại một mẫu nộp** lên build mới không sửa tín hiệu cũ của nó (chỉ mục duy nhất, `ON CONFLICT DO NOTHING`): một
  `long_branch` cũ vẫn còn dù lần gắn sau không còn cành dài, và `build_id` trỏ build đầu tiên.
- **Cây rất lớn:** `record_publish` truyền mã nội bộ của từng tip vào một mệnh đề `IN` (một tham số mỗi tip). Trần của
  psycopg là 65.535 tham số; trần tip của các cây hiện nay là 2.000 (dengue, sởi) và 25.000 (SARS-CoV-2).
- **Xoá hay gộp đơn vị hành chính** sẽ bị khoá ngoại của `lineage_seen` và `surveillance_signal` chặn (không có
  `ON DELETE`). Hiện không có đường nào trong `app/` xoá đơn vị hành chính.
- `lineage_seen` là **tích luỹ**: cặp của mẫu sau này bị ẩn hay rút vẫn là "đã thấy", nên không sinh lại tín hiệu.
- Mục tín hiệu nằm trong thanh bên của trang cây; chưa có trang danh sách đầy đủ. Trang báo cáo của Phase 76 đọc cùng
  cửa này (`scope=public|mine`).
