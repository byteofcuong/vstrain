# Báo cáo theo tỉnh và theo tuần (Phase 76)

## Objective

Nextstrain trả lời câu hỏi phả hệ ("mẫu này gần mẫu nào"), không trả lời câu hỏi của một báo cáo giám sát tuần ("tuần
rồi tỉnh nào có bao nhiêu mẫu, genotype nào đang lưu hành"). Người làm giám sát ở Việt Nam phải tự đếm, và cây thì chỉ
có số mẫu đã được chọn vào cây — trần của một cây là 2.000 mẫu, nên đếm trên cây là đếm sai.

Phase 76 thêm một trang báo cáo đọc thẳng từ database: **số mẫu theo tỉnh × tuần ISO**, **genotype đang lưu hành**, và
**tín hiệu giám sát** của Phase 75. Trang **in được** ra A4 và **tải xuống được dạng TSV**, vì báo cáo tuần ở Việt Nam
đi kèm chữ ký và file gửi qua email, không phải một đường link.

Phạm vi dữ liệu là **mẫu công khai cộng mẫu của phòng đang đăng nhập**, cùng cửa đọc với Phase 75.

## Thiết kế

### Mẫu nào vào báo cáo

Báo cáo của một dataset gồm mẫu thoả tất cả:

| Điều kiện | Vì sao |
|---|---|
| `sample.pathogen` = mầm bệnh của dataset | báo cáo của một mầm bệnh |
| `sample.country` = `dataset.home_country` ("Vietnam") | báo cáo giám sát trong nước; mẫu bối cảnh thế giới không phải ca ở Việt Nam |
| serotype của mẫu = `dataset.serotype`, khi dataset chỉ một serotype | `dengue-denv1` là báo cáo của DENV1; `dengue-all` nhận mọi serotype |
| mẫu công khai, **hoặc** mẫu chưa công bố mà người hỏi được thấy | cùng cửa `public_or` với Phase 75 |

Serotype của mẫu đọc như lúc chọn mẫu cho cây (`app/build/selection.py`): mẫu nộp lấy `sample_alignment.lineage`, bản
ghi GenBank lấy `sample.meta[<workflow.lineage_column>]` (dengue: `serotype_genbank`). Mầm bệnh không khai cột đó
(sởi, SARS-CoV-2) thì không lọc theo serotype.

**Báo cáo không giới hạn ở mẫu có trong cây.** Cây có trần `max_samples` và dành một phần cho bối cảnh thế giới, nên
một tỉnh có thể có nhiều mẫu hơn số tip của tỉnh đó. Đây là chỗ báo cáo trả lời được câu mà cây không trả lời được, và
trang nói rõ điều đó.

### Cửa sổ thời gian và tuần ISO

- Một tuần là **tuần ISO 8601**: tuần bắt đầu thứ Hai, tuần 1 là tuần chứa thứ Năm đầu tiên của năm, nên một tuần
  thuộc "năm ISO" có thể khác năm dương lịch (29/12/2025 thuộc `2026-W01`). Nhãn của tuần là `<năm ISO>-W<tuần>`
  (`2024-W18`), tính trong PostgreSQL bằng `isoyear` và `week` của `date_min`.
- Cửa sổ là `weeks` tuần liên tiếp (mặc định 12, nhiều nhất 104), **kết thúc ở tuần của mẫu mới nhất mà người hỏi
  thấy**, không phải tuần hiện tại: dữ liệu công khai của GenBank trễ hàng tháng tới hàng năm, một cửa sổ neo vào hôm
  nay thì trang nào cũng trống. Không mẫu nào thì cửa sổ kết thúc ở tuần hôm nay.
- Mọi tuần trong cửa sổ đều có cột, kể cả tuần không mẫu: một tuần 0 mẫu là thông tin của giám sát, không phải chỗ
  trống để bỏ đi.

### Ngày không đủ và tỉnh không rõ

Một báo cáo mà các số không cộng lại thành tổng là một báo cáo sai. Ba nhóm được đếm riêng và hiện trên trang:

| Nhóm | Là gì |
|---|---|
| ô theo (tỉnh, tuần) | mẫu có ngày lấy mẫu **chính xác tới ngày** (`date_min` = `date_max`) trong cửa sổ, và có tỉnh |
| "không rõ tỉnh" | mẫu như trên nhưng `admin_unit_code` rỗng (chỉ phân giải được tới vùng, hay không phân giải được) |
| "ngày không đủ" | mẫu chỉ biết tháng hay năm (`date_min` ≠ `date_max`) mà khoảng ngày của nó giao với cửa sổ: không đặt được vào tuần nào |

Σ ô + "không rõ tỉnh" = tổng mẫu đặt được vào tuần của cửa sổ. "Ngày không đủ" nằm ngoài tổng đó và được ghi thành
một dòng riêng.

Mẫu không có ngày nào (`date_min` rỗng) không thuộc nhóm nào: nó không có khoảng ngày để giao với cửa sổ, nên nó ở
ngoài báo cáo của mọi cửa sổ, như một mẫu lấy năm 2010 ở ngoài cửa sổ của năm nay.

### Tỉnh đổi tên

Mã tỉnh của một mẫu là mã lúc phân giải. Tỉnh đã gộp hay đổi tên (bộ 63 tỉnh → bộ 34 đơn vị từ 2025-07-01) được đưa về
**đơn vị đang hiệu lực vào ngày lấy mẫu** bằng `PlaceResolver.current_unit(code, date_max)`, đúng luật của luồng nộp lô
(Phase 68). Nên một tỉnh cũ và tỉnh kế thừa nó không thành hai dòng. Mã lạ (không còn trong danh mục) giữ nguyên, để
một dòng dữ liệu không bị mất.

API trả **mã** đơn vị; tên tỉnh do giao diện tra trong danh mục, nên câu trả lời không phụ thuộc ngôn ngữ (như Phase
75).

### Genotype đang lưu hành

Đếm theo cột dòng của Phase 75 (`[signals] lineage_column`: dengue `major_lineage`, sởi và SARS-CoV-2 `clade`), trên
chính các mẫu đặt được vào tuần của cửa sổ. Mỗi dòng có số mẫu và **tuần gần nhất** thấy dòng đó; mẫu không có giá trị
cột đó được đếm thành một số riêng ("chưa có genotype"). Mầm bệnh không khai cột dòng thì phần này rỗng.

"Đang lưu hành" ở đây nghĩa là "có mẫu trong cửa sổ của báo cáo", không phải tỉ lệ lưu hành trong dân số: trang nói
rõ, cùng cách nói với ghi chú của biểu đồ tần suất (Phase 62b).

### Đường đọc

`GET /api/datasets/{slug}/report?scope=public|mine&weeks=<1..104>`

- `scope=public` (mặc định): chỉ mẫu công khai, không cần đăng nhập.
- `scope=mine`: thêm mẫu chưa công bố mà người hỏi được thấy — phòng của người hỏi, hay mọi phòng nếu là admin. Không
  có phiên thì 401. Cùng hàm `_also_visible` về nghĩa với `app/signals/api.py`, và câu trả lời không được lưu
  (`main.py`).
- Truy vấn mẫu đi qua `public_or` (`tests/test_public_reads.py`).

Tín hiệu giám sát trên trang dùng lại `GET /api/datasets/{slug}/signals` của Phase 75, không có đường đọc mới.

### Trang `/report`

- Địa chỉ `/report`, thêm vào `RESERVED_SEGMENTS` (backend) và `RESERVED` (`route.ts`) nên không mầm bệnh nào chiếm
  được đoạn đầu đó; nginx phát `index.html` cho nó như các trang khác.
- Trạng thái trên URL: `?d=<slug>&weeks=<n>` — một báo cáo gửi được bằng link, và tải lại trang cho đúng bảng đó.
  Trang chỉ nhận 4, 12, 26 hay 52 tuần (giá trị khác trên URL về mặc định 12); API nhận 1–104.
- Người chưa đăng nhập xem được trang (dữ liệu công khai). Người đã đăng nhập hỏi `scope=mine`, nên thấy thêm mẫu
  của phòng mình, và trang nói rõ bảng đang gồm mẫu chưa công bố của phòng.
- Bảng tỉnh × tuần: tỉnh theo tổng giảm dần rồi theo tên; cột cuối là tổng của tỉnh; dòng cuối là tổng của tuần.
- **In** (`@media print` trong `styles.css`): thanh trên, thanh chọn và các nút biến mất; bảng không bị cắt giữa một
  dòng (`break-inside: avoid`); đầu bảng lặp lại ở trang sau (`thead { display: table-header-group }`); nền và viền
  vẫn in được. Không thêm thư viện sinh PDF: "In" là lệnh in của trình duyệt, người dùng chọn "Lưu thành PDF".
- **TSV**: dựng ở trình duyệt từ chính dữ liệu đang hiện, bằng `tsv` và `spreadsheetSafe` của `tree/export.ts` (cùng
  luật chặn công thức với server, Phase 59), có BOM như file TSV của trang "Mẫu của tôi" (Phase 68). Ba khối trong một
  file: bảng tỉnh × tuần, bảng genotype, và các số đếm riêng.

## Quyết định khi làm

- **Cửa sổ neo vào mẫu mới nhất, không vào hôm nay.** Xem trên; đổi lại thì mọi báo cáo dengue hiện tại đều trống.
  Cái giá: một mẫu lẻ có ngày rất mới đẩy cửa sổ ra xa phần dữ liệu dày, nên bảng gần như trống. Trang luôn ghi rõ cửa
  sổ đang xem (`tuần <từ> đến <đến>`) và cho chọn 4, 12, 26 hay 52 tuần, nên người xem thấy ngay và nới ra được.
- **Báo cáo theo dataset, không theo mầm bệnh.** Một dataset đã là một lát cắt (mầm bệnh × serotype) có tín hiệu riêng
  của Phase 75; `dengue-denv1` và `dengue-denv1-e` cho cùng số vì cùng tập mẫu, và đó là đúng.
- **Tuần lấy từ `date_min`,** không phải ngày nhận mẫu: báo cáo giám sát đếm theo ngày lấy mẫu.
- **Mẫu chỉ biết tháng không bị rải đều vào các tuần của tháng.** Rải là tạo ra số không có trong dữ liệu; chúng được
  đếm riêng.
- **Không có đường đọc TSV ở server.** File dựng ở trình duyệt từ dữ liệu đã tải, nên không có thêm route công khai
  nào đọc mẫu, và không có hai đường đếm có thể lệch nhau.
- **Tín hiệu trên trang chỉ là `limit` tín hiệu mới nhất** của dataset (như thanh bên của viewer), không phân trang:
  trang báo cáo là bản in một trang, không phải sổ tra cứu.

## Tiêu chí nghiệm thu

| # | Tiêu chí |
|---|---|
| B1 | In A4 (print emulation): không mất cột, không cắt bảng giữa dòng, đầu bảng lặp ở trang sau; ảnh 1280 px và 390 px kèm theo |
| B2 | TSV có BOM, chặn công thức (`spreadsheetSafe`), và mọi số trong file khớp số trên trang |
| B3 | Người chưa đăng nhập chỉ thấy phần công khai; mẫu của phòng khác không làm đổi bất kỳ ô nào, kể cả tổng và cửa sổ |
| B4 | Tuần theo ISO (tuần vắt qua năm thuộc năm ISO của nó); tỉnh đã gộp hiện ở đơn vị đang hiệu lực vào ngày lấy mẫu |
| B5 | Σ ô + "không rõ tỉnh" = tổng mẫu đặt được vào tuần; mẫu ngày không đủ đếm riêng, không lẫn vào tổng đó |
| B6 | Genotype đang lưu hành đếm trong cửa sổ, kèm tuần gần nhất; mẫu chưa có genotype đếm riêng; mầm bệnh không khai cột dòng thì phần này rỗng |

## Kết quả

| # | Đạt | Bằng chứng |
|---|---|---|
| B1 | có | `frontend/e2e/report.spec.ts` ("prints on A4…", `emulateMedia({ media: "print" })`): thanh trên và hàng điều khiển không in, `thead` có `display: table-header-group`, mọi `tr` của `tbody`/`tfoot` có `break-inside: avoid`, bảng không tràn khung in. Ảnh 1280 px, 390 px và bản PDF A4 ở `do-dac/results/P76-bao-cao/anh/` |
| B2 | có | `src/report/table.test.ts` (8 test: BOM, hai khối sau bảng, ô mở đầu `=`/`@` được vô hiệu, tuần thiếu ô thành 0) và e2e đọc file tải về so với từng ô của bảng |
| B3 | có | `tests/test_reports.py::test_who_sees_a_number_is_who_sees_the_sample` (hai phòng, admin, người chưa đăng nhập; cả cửa sổ và tổng), `test_a_hidden_or_unpublished_sample_is_in_no_number_of_the_public_report`; e2e kiểm trang đã đăng nhập hỏi `scope=mine`, `scope=mine` không phiên trả 401 kèm `no-store` |
| B4 | có | `tests/test_reports.py` (nhãn ISO vắt qua năm; `test_a_province_that_was_merged_is_reported_under_the_unit_in_force_on_the_collection_day` và test tỉnh giữ mã cũ cho mẫu trước ngày gộp); `src/route.test.ts` cho `/report?d=…&weeks=…` |
| B5 | có | `tests/test_reports.py::test_samples_without_a_province_and_samples_without_an_exact_day_are_counted_apart`; `columnTotals` trong `table.test.ts`; e2e cộng lại cả hai chiều trên trang thật |
| B6 | có | `tests/test_reports.py::test_the_circulating_genotypes_are_counted_in_the_window_with_the_week_last_seen`, `test_a_pathogen_without_a_lineage_column_reports_no_genotypes`; e2e đọc bảng genotype của cây sởi |

**Kiểm chứng (2026-12-12):** pytest api 1.852 passed / 26 skipped, worker 1.877 / 0 (lượt worker chạy trước bốn test
thêm ở bước mutation; `tests/test_reports.py` 17/17 trong cả hai image), `ruff check`/`format` sạch; vitest 906;
`tsc --noEmit`, ESLint, Prettier sạch; `npm run e2e` 180 passed / 1 skipped, `npm run e2e:web` 189 / 1;
mutation 38/38 (`do-dac/scripts/mutation/mutants_p76.py`). Không migration, không đổi `inputs_hash` của cây nào
(báo cáo không đọc bản publish và không thêm trường nào vào `pathogen.toml`).

**Điều cần biết**

- Cửa sổ của DENV1 trên dữ liệu phát triển chỉ có dòng "không rõ tỉnh": mẫu Việt Nam có ngày chính xác mới nhất
  (2023-12-06) không có tỉnh, còn Khánh Hòa dừng ở 2019. Đây là dữ liệu, không phải lỗi; ảnh `b1-it-du-lieu-1280.png`
  giữ lại cảnh đó.
- Mẫu dengue có ngày không đủ đều dừng ở `date_max = 2022-12-31`, nên `undated` bằng 0 với mọi cửa sổ 4–52 tuần hiện
  tại; ca khác 0 được phủ bằng test.
- Mẫu nộp không có cột serotype của GenBank: serotype của nó đọc từ kết quả gióng (`SampleAlignment.lineage`), đúng
  như bước chọn mẫu cho cây. Mẫu nộp chưa gióng xong vì vậy không vào báo cáo của cây theo serotype.
- Bảng ở 390 px cuộn ngang trong khung của nó (`.report__frame`), trang không tràn; bản in dùng cả chiều ngang A4.
