# Quyền riêng tư và độ bền dữ liệu (Phase 53)

## Objective

Luật R2: mẫu không ở trạng thái `accepted`, hoặc chưa công bố (`published_at` rỗng), không được xuất hiện ở bất kỳ
đường công khai nào (API mẫu, file publish, FASTA, tip tạm công khai, câu trả lời về chuỗi giống hệt). Người nộp và
admin vẫn thấy mẫu chưa công bố của mình qua đường riêng.

Lần review 2026-11-17 tìm ra các chỗ R2 chỉ được giữ nhờ kỷ luật mã, hoặc không được giữ:

| Mã | Vấn đề |
|---|---|
| Đ3 | Điều kiện `PUBLIC` được import ở bốn nơi; một đường đọc mới quên nó là lộ mẫu, không gì báo |
| B1 | Publish không đọc lại `status`: mẫu bị ẩn trong lúc workflow chạy (9–90 phút) vẫn vào bản hiện hành, kèm tên, accession, ngày |
| A4 | Ẩn một mẫu đang là tip không gỡ nó khỏi file đã publish; docstring của `hide_sample` nói sai |
| A2 | `sample.status` mặc định `accepted`, `sample.published_at` mặc định `now()`: một đường ghi quên giá trị là mẫu công khai |
| A6 | Mẫu GenBank bị rút, admin cho hiện, rồi admin ẩn lại: lần nạp sau thấy bản ghi trở lại nguồn và tự hiện nó |
| B3 | Nạp GenBank đổi địa danh, tên, ngày của mẫu đang là tip mà không publish lại: bản đồ lệch với API mẫu vô thời hạn |
| B2 | Gắn tạm đọc cây bằng `json.loads`: cây sâu khoảng 500 tầng thì `RecursionError` ở Python 3.11 (image worker) |
| B6 | `place_pending` được xếp sau khi publish đã commit: worker chết giữa hai bước thì mất tip tạm của build mới |
| B8 | Bộ phân giải địa danh đi theo đơn vị kế thừa mà không xét `valid_from` của nó |
| B10 | Nguồn có lọc trước (SARS-CoV-2) chỉ xét việc rút bản ghi trong mẫu Việt Nam; mẫu bối cảnh bị rút vẫn hiện mãi |

## Thiết kế

### Một cửa cho mọi đường đọc công khai (Đ3)

- `app/samples/queries.py` không còn xuất `PUBLIC`. Thay bằng:
  - `public_sample(*columns) -> Select`: `select(*columns)` (mặc định `Sample`) đã kèm điều kiện công khai; bên gọi
    nối thêm `join`, `where`, `order_by`. Mỗi lần gọi trả một `Select` mới.
  - `public_or(condition, *columns) -> Select`: như trên nhưng thêm mẫu thoả `condition`. Chỉ dùng cho đường có
    danh tính người hỏi (tip tạm `scope=mine`, chuỗi giống hệt). Bên gọi chịu trách nhiệm giới hạn `condition` vào mẫu
    người hỏi được thấy.
  - `is_public()`: biểu thức điều kiện, cho đường dựng build (chọn mẫu, publish), nơi truy vấn không bắt đầu từ
    `Sample`.
- **Test quét AST** (`tests/test_public_reads.py`):
  - đọc danh sách route của `app.main.app`; mọi module định nghĩa một route **không** đòi admin hay đăng nhập phải nằm
    trong danh sách module được quét, nên router công khai mới tự bị bắt;
  - trong module được quét, mọi lời gọi `select(…)` hay `session.get(…)` có nhắc tới `Sample` (kể cả qua bí danh
    import, `models.Sample`, `Sample.<cột>`) đều là lỗi, trừ hàm nằm trong danh sách cho phép ghi kèm lý do (đường
    của người nộp, đường của admin);
  - thêm một truy vấn `select(Sample)` thô vào một router công khai thì test hỏng (có mutant).

### Publish đọc lại trạng thái và cắt tip (B1, A4)

- Lúc publish (`publish_build`), mẫu của build không còn công khai bị giữ lại (`_withheld_tips`). Tip không phải mẫu
  của build vẫn là lỗi, không bị cắt lặng lẽ.
- **Thứ tự với việc ẩn** (review, phát hiện 2): publish đọc tập bị giữ lại rồi mới commit vài giây sau. Một mẫu bị
  ẩn xen giữa mà build chưa là bản hiện hành thì `queue_republish` không thấy build nào để xếp. Khoá advisory
  `VISIBILITY_LOCK` (`app/samples/queries.py`) xếp hai việc thành trước sau: publish giữ khoá dùng chung từ trước khi
  đọc tới commit (nhiều publish chạy song song được); mọi việc đổi trạng thái công khai (admin ẩn hay hiện, nạp rút
  hay hiện lại bản ghi) giữ khoá độc quyền tới commit, và lấy nó trước mọi khoá dòng của bảng mẫu để không có vòng
  chờ.
- Tip không còn công khai bị **cắt khỏi cây** trước mọi bước dựng file (`app/build/tree_prune.py`, hàm mới; plan ghi
  `build/prune.py` nhưng module đó là chỗ dọn build cũ):
  - bỏ node lá đó; node trong mất hết con thì bỏ luôn, lặp lên tới gốc;
  - node trong còn một con thì **giữ nguyên** (không gộp nhánh): `div`, ngày, đột biến của các node còn lại không
    đổi, không phải tính lại gì;
  - gốc không bao giờ bị bỏ; mọi tip đều bị cắt thì publish báo lỗi, không ghi bản publish rỗng;
  - cắt theo vòng lặp, không đệ quy (cây có thể sâu hàng nghìn tầng).
- Mọi file của bản publish dựng từ cây đã cắt, kể cả `auspice.json` (ghi lại bằng `dump_json` mới của
  `app/build/deep_json.py`, chịu được cây sâu). Không tip nào bị cắt thì `auspice.json` là đúng byte của cây gốc.
- Cây gốc của build (`b<id>/auspice.json`, không phát ra ngoài) giữ nguyên, để mẫu được hiện lại thì publish lại là
  đủ.
- `build_sample` giữ nguyên: nó ghi mẫu nào **đã vào** build, là lịch sử, không phải điều kiện công khai. Đường công
  khai đọc nó (FASTA, tip tạm) đều kèm điều kiện công khai.
- **Ẩn hay hiện lại một mẫu** (`hide_sample`, `unhide_sample`) xếp publish lại mọi build hiện hành có mẫu đó, trong
  cùng transaction với việc đổi trạng thái (`queue_republish` đã chống xếp trùng).
- **Thang màu** (review, phát hiện 5): workflow dựng `meta.colorings[].scale` từ đúng các giá trị có trong dữ liệu
  (đã kiểm trên cây DENV1 thật: 0 giá trị thừa). Khi có tip bị cắt, giá trị không còn ở node nào bị bỏ khỏi thang màu
  (`trim_scales`), để một nước hay một dòng mà chỉ mẫu bị giữ lại có không còn trong bản publish.
- **Bản publish cũ** (review, phát hiện 3): bản bị thay thế thường được giữ ít nhất một ngày (`build/prune.py`). Khi
  publish có cắt tip, mọi thư mục `p-<hash>` khác của dataset còn chứa một mẫu bị giữ lại bị xoá ngay sau commit
  (`_purge_withheld`). Bản trình duyệt đã tải và cache (immutable một năm) thì không gỡ được.
- **Tip tạm bám vào node đã bị cắt** (review, phát hiện 1): gắn tạm chạy trên cây gốc, nên nhánh hay node cha của nó
  có thể vừa bị cắt. Danh sách tip tạm treo nó thẳng vào node cha khi nhánh không còn, và lùi lên tổ tiên gần nhất
  còn trên bản publish khi node cha không còn (đọc cây gốc của build, giữ trong bộ nhớ đệm vì cây đó không đổi).
- `build.sample_count` là số tip của bản đang phát (review, phát hiện 7).
- Tần suất của tip còn lại giữ như workflow tính; tổng mỗi mốc có thể dưới 1 khi có tip bị cắt.

### Không còn mặc định công khai (A2)

- Migration `0018`: bỏ `server_default` của `sample.status` và `sample.published_at`. `status` vẫn `NOT NULL`, nên
  một câu INSERT quên nó thì hỏng; `published_at` quên thì rỗng, tức chưa công bố (hỏng về phía an toàn).
- Downgrade đặt lại hai mặc định như sau `0016`; không đụng dữ liệu.
- Mọi đường ghi ghi rõ: bộ nhập GenBank (`status = accepted`, `published_at = now()` khi chèn mới; khi cập nhật thì
  **không** ghi đè hai cột này, để mẫu đã ẩn vẫn ẩn), nộp mẫu (đã ghi rõ từ P38), fixture test, e2e
  (`createUnresolvedSample`). `deploy/backup/test-backup.sh` tạo bảng `sample` riêng của nó nên không cần sửa.

### Rút và hiện lại bản ghi (A6, B10)

- **A6:** admin ẩn một mẫu thì xoá dấu `withdrawn_at` của nó: quyết định của admin thay cho việc rút tự động, nên lần
  nạp sau không tự hiện lại. `restore_returned` chỉ hiện lại mẫu đang `hidden` **và** còn dấu rút.
- **B10:** với nguồn có lọc trước, ngoài các mẫu nước nhà, job nạp hỏi thêm **bản nguồn đầy đủ** (file nén đã tải) xem
  các accession bối cảnh đã có trong database còn không (`csvtk grep` theo cột accession, một lượt đọc file nén). Mẫu
  bối cảnh không còn trong bản đầy đủ là bị rút; còn trong bản đầy đủ nhưng không nằm trong tập bối cảnh của lần này thì
  **không** bị rút. Ngưỡng 5% tính trên toàn bộ bản ghi của nguồn.
- Mẫu bị rút, hiện lại, hay đổi thông tin hiển thị ở một lần nạp (B3) được gom lại và xếp publish lại một lần cho mỗi
  build hiện hành có chúng.

### Nạp đổi thông tin của tip (B3)

- Bộ nhập đọc giá trị cũ của các trường đi vào bản publish (`display_name`, `collection_date_raw`, `admin_unit_code`,
  `region_code`, và `authors`, `institution`, `url` trong `meta`) trước khi ghi mỗi lô, và ghi lại mã của mẫu có trường
  đổi. Mẫu mới chèn không tính (chưa là tip của build nào).
- Đổi ngày lấy mẫu còn ảnh hưởng ngày suy luận trên cây; việc đó thuộc lịch dựng lại (`inputs_hash`), không thuộc
  phase này.

### Gắn tạm đọc cây sâu (B2) và xếp gắn tạm cùng lúc publish (B6)

- `placement.py` đọc `auspice.json` của build và `placed.json` của Nextclade bằng `deep_json.load_json`.
- `publish_build(…, queue_placement=True)` xếp `place_pending` của dataset **trước** commit, trong cùng transaction
  với việc đổi con trỏ bản hiện hành, và chỉ khi build vừa thành bản hiện hành. `build_dataset` gọi với cờ đó; handler
  `build_then_place` (xếp sau commit) bị bỏ, job `build_dataset` chạy thẳng `build_dataset`.

### Đơn vị kế thừa (B8)

- `_unit_valid_until` chỉ đi sang đơn vị kế thừa khi biết ngày muộn nhất của mẫu nằm từ `valid_from` của đơn vị đó
  trở đi (hoặc không biết ngày, như cũ); có chặn vòng (A → B → A) để không lặp vô hạn.

## Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| R1 | Mọi route công khai đọc mẫu qua `public_sample`/`public_or`; một truy vấn thô mới trong module công khai làm test hỏng | `test_public_reads.py`, mutant |
| R2 | Mẫu bị ẩn sau khi build chọn mẫu không có trong **bất kỳ** file nào của bản publish (tên, accession, mã nội bộ) | `test_publish.py`: grep cả thư mục |
| R3 | Cắt tip: node trong rỗng bị bỏ, node một con giữ nguyên, cây 5.000 tầng không lỗi, không cắt gì thì `auspice.json` đúng byte | `test_tree_prune.py`, `test_deep_json.py` |
| R4 | Ẩn / hiện lại một tip xếp đúng một job publish lại cho mỗi build hiện hành có nó, cùng transaction; mẫu không là tip thì không xếp | `test_submissions_api.py` |
| R5 | Sau migration `0018`, INSERT không có `status` thì hỏng, không có `published_at` thì mẫu không công khai; downgrade rồi upgrade giữ dữ liệu | `test_migrations.py` |
| R6 | Bộ nhập chèn mới ghi `accepted` + `published_at`; cập nhật không làm hiện lại mẫu đã ẩn | `test_samples_importer.py` |
| R7 | Admin ẩn một mẫu từng bị rút thì lần nạp sau (bản ghi trở lại) không hiện nó; mẫu bị rút mà chưa ai đụng vẫn được hiện lại | `test_genbank_source.py` |
| R8 | Mẫu bối cảnh không còn trong bản nguồn đầy đủ bị rút; còn trong bản đầy đủ mà không trong tập bối cảnh thì không | `test_genbank_source.py` |
| R9 | Nạp đổi địa danh / tên của một tip thì xếp publish lại; nạp lại y hệt thì không | `test_genbank_source.py` |
| R10 | Gắn tạm chạy được trên cây sâu hơn giới hạn của `json.loads` | `test_placement.py` |
| R11 | Build mới thành bản hiện hành thì job `place_pending` có trong cùng commit; lỗi trước commit thì không có cả hai | `test_build_pipeline.py` |
| R12 | Mẫu lấy trước `valid_from` của đơn vị kế thừa giữ đơn vị cũ; vòng kế thừa không treo | `test_geo_resolve.py` |
| R13 | Tập mẫu được chọn của 12 dataset không đổi (`hash_dau_vao.py` trước và sau, cùng dữ liệu) | bằng chứng |
| R14 | Ẩn chờ publish đang chạy và ngược lại; hai publish không chờ nhau; publish lấy khoá trước khi đọc | `test_visibility_lock.py` |
| R15 | Publish có cắt tip xoá ngay bản publish khác của dataset còn chứa mẫu bị giữ lại, giữ bản không chứa | `test_publish.py` |
| R16 | Tip tạm bám vào nhánh hay node đã bị cắt vẫn có trên cây, ở tổ tiên gần nhất còn lại | `test_submissions_api.py` |
| R17 | Thang màu không còn giá trị mà chỉ mẫu bị giữ lại có | `test_publish.py` |

## Kết quả (2026-11-19)

| # | Kết quả |
|---|---|
| R1 | Đạt. `PUBLIC` không còn được xuất; `test_public_reads.py` quét mọi module có route không đòi đăng nhập (lấy từ danh sách route, kể cả router gắn vào) và module chúng import. Bộ dò bắt `select` (cả bí danh và `sa.select`), `join`, `session.get`, `session.query`, `text()` SQL thô, `Sample` import ở bất kỳ đâu. Danh sách cho phép: `_set_visibility` (admin) và hai hàm của chính cửa công khai |
| R2 | Đạt. Mẫu bị ẩn và mẫu chưa công bố không có trong file nào của bản publish (grep cả thư mục) |
| R3 | Đạt. Cây 5.000 tầng; `dump_json` ra đúng byte của `json.dumps` trên 50 tài liệu ngẫu nhiên và cây 50.000 tầng |
| R4 | Đạt. Một job publish lại cho mỗi build hiện hành có mẫu (genome và gen E); mẫu ngoài build không xếp gì |
| R5 | Đạt. Database phát triển lên `0018`: mẫu công khai 97.703/97.715 trước và sau; hai cột không còn mặc định |
| R6–R12 | Đạt |
| R13 | Đạt. `hash_dau_vao.py` cho 12 hash y hệt trước và sau, cùng dữ liệu |
| R14–R17 | Đạt (thêm sau review pha 2) |

Kiểm chứng:
- pytest api 1.362 qua / 16 bỏ qua; worker 1.378 qua; `ruff check`, `ruff format --check` sạch.
- vitest 717; typecheck, lint sạch (frontend chỉ đổi một câu SQL trong `e2e/operations.mjs`).
- `npm run e2e` 140 passed / 1 skipped; `npm run build && npm run e2e:web` 149 passed / 1 skipped (cả hai `--workers=1`).
- Mutation 45/46 (`mutants_p53.py`). Mutant sống sót P36 (`restore_returned` không xoá dấu rút) là tương đương: bản ghi trở lại nguồn luôn được nạp lại ngay sau đó, và bộ nhập ghi đè cả `meta`.
- Test mới chạy trên mã cũ đều hỏng (bốn module không nạp được vì hàm mới chưa có; `test_placement_deep` hỏng lần đầu vì lỗi của chính test, sau đó được xác nhận bằng mutant P23, P24).

## Review

Reviewer hai pha. Pha 1 chỉ nhận yêu cầu, viết 26 điều cần kiểm. Pha 2 nhận patch và bằng chứng, chưa chấp nhận ở lần đầu,
với các phát hiện sau. Mỗi phát hiện được kiểm lại trong mã và có test hỏng trước khi sửa:

| # | Mức | Phát hiện | Xử lý |
|---|---|---|---|
| 1 | trung bình | Tip tạm bám vào tip bị ẩn (hay node trong chỉ dẫn tới nó) biến mất khỏi danh sách mà không báo | Lùi lên tổ tiên gần nhất còn trên bản publish (R16) |
| 2 | trung bình | Ẩn xen giữa lúc publish đọc và lúc commit: build mới thành bản hiện hành vẫn chứa mẫu | Khoá advisory `VISIBILITY_LOCK` (R14) |
| 3 | trung bình | Bản publish cũ chứa mẫu đã ẩn còn phát ở URL cũ ít nhất một ngày | Xoá ngay khi publish có cắt tip (R15) |
| 4 | thấp–TB | Bộ dò AST bỏ lọt `sa.select`, `select as q`, import trong hàm | Bộ dò nhận các cách viết đó, có ca test |
| 5 | thấp | Thang màu còn giá trị mà chỉ mẫu bị giữ lại có (đã xác nhận trên cây DENV1 thật) | `trim_scales` (R17) |
| 6 | thấp | Tần suất không chuẩn hoá lại; node một con | Ghi ở "Điều cần biết" |
| 7 | thấp | `build.sample_count` lớn hơn số tip đang phát | Lấy theo bản publish |
| 8 | thấp | `tip_names` viết hai lần | Gộp vào `tree_prune.py` |
| 9 | thấp | Tài liệu cũ còn nhắc `PUBLIC`, `build_then_place` | Đã sửa `SPEC-submission.md`, ADR-012 |

Reviewer còn đề nghị 11 mutant; đã thêm cả 11 (P29–P40), cùng mutant cho các phần sửa sau review (P41–P46). Hai mutant
(đổi lời ghi công, vòng kế thừa ba bậc) chắc chắn sống sót với test lúc đó, nên hai test mới được thêm trước khi chạy.

## Điều cần biết

- `build_sample` ghi mẫu nào **đã vào** build, không phải điều kiện công khai: mẫu bị ẩn vẫn ở đó. Mọi đường công khai
  đọc nó đều kèm điều kiện công khai.
- Cây gốc của build (`b<id>/auspice.json`) không bao giờ bị cắt; gắn tạm vẫn chạy trên cây đó, nên chỗ gắn có thể trỏ
  tới node đã bị cắt khỏi bản publish và được lùi lên tổ tiên lúc trả danh sách. Vị trí vẽ (`attachDiv`) giữ như lúc
  gắn.
- Node trong còn một con được giữ nguyên, không gộp nhánh. Node trong vẫn mang giá trị suy luận (nước, ngày, độ tin
  cậy) đã tính cả từ mẫu bị cắt; thứ bị cắt là tên, accession, ngày và nơi lấy của chính mẫu đó.
- Tần suất của tip còn lại giữ như workflow tính; tổng mỗi mốc có thể dưới 1 khi có tip bị cắt.
- Bản publish trình duyệt đã tải (cache immutable một năm) không gỡ được. Mẫu chỉ có trong build cũ không phải bản
  hiện hành thì không được xếp publish lại, nên bản publish của build đó chỉ mất ở lần dọn build cũ.
- Khoá `VISIBILITY_LOCK` làm việc ẩn chờ một publish đang chạy (vài giây). Việc nạp GenBank giữ khoá độc quyền trong
  bước hiện lại và bước rút, nên publish lại chờ hai bước đó.
- Lệnh `import-genbank` (CLI) cũng xếp publish lại khi đổi thông tin của tip, như job nạp.
- Viết test giữ ẩn mẫu: nhớ rằng `queue.claim` lấy job ưu tiên cao trước, nên job publish lại vừa được xếp có thể bị
  lấy thay job đang thử (dùng `kinds`).
