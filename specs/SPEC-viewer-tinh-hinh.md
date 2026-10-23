# Spec: viewer, việc 2 "tình hình" (Phase 28, nhóm 2)

Trạng thái: **nhóm 2 xong** (Phase 28, 2026-10-24); chờ nhóm 3 và chốt phase. Thuộc nhóm "Viewer theo việc" của `specs/SPEC-parity.md` (V2.1–V2.5, V6.1); làm sau `specs/SPEC-viewer-cum-dich.md` (nhóm 1).

## Objective

Người xem muốn biết: những genotype, lineage nào đang lưu hành ở Việt Nam, tỉ lệ của chúng đổi ra sao theo thời gian, và mẫu của một tác giả hay một nơi nằm ở đâu trên cây. Auspice trả lời bằng tô màu theo mọi coloring (màu của workflow), bộ lọc theo mọi trait, tìm kiếm, legend và panel tần suất. Viewer của webapp hiện chỉ tô sáu cột phân loại, gộp xám "Khác" khi quá tám giá trị, lọc theo cột đang tô, tìm theo tên và accession, và không có tần suất.

## Thiết kế

### Màu (như `calcColorScale` của Auspice, `auspice/src/util/colorScale.ts`)

- **Cột có `colors`** (scale của workflow, từ `colors.tsv` và `color_schemes`): màu của giá trị lấy đúng từ đó; thứ tự trong legend là thứ tự khoá của `colors`. Giá trị có trong cây mà không có trong scale: dải xám từ `#BDC3C6` tới `#868992` (`createListOfColors`), xếp sau.
- **Cột không có `colors`:** bảng màu `colors[n]` của Auspice (`auspice/src/util/globals.js`; n là số giá trị, quá 35 giá trị thì lặp bảng cuối). Thứ tự: `clade` theo chữ cái, cột khác theo số mẫu giảm dần (`sortedDomain`).
- **Boolean:** như `booleanColorScale`.
- **Không gộp "Khác":** mọi giá trị có màu riêng. Nhánh được tô theo trait của node (cột theo node) không giới hạn số màu.
- **Ngày lấy mẫu (`num_date`):** cột ảo dựng từ ngày của cây, thang thời gian như `createTemporalScale`: mốc là ngày của gốc và 10 điểm chia đều theo thứ tự ngày của tip, màu `colors[số mốc]` nội suy tuyến tính; legend là các mốc trừ gốc, mỗi dòng là một khoảng.
- Bảng màu của Auspice là dữ liệu chép kèm ghi nguồn; bảng tám màu hiện tại của webapp được bỏ.

### Bộ lọc

- Một mục "Lọc" ở thanh bên: chọn một trait (mọi cột từ điển, cộng "Tác giả" dựng từ `tips.json`), gõ để tìm giá trị, bấm để thêm; nhiều giá trị của cùng trait là "hoặc", các trait là "và" (như `f_<key>` của Auspice). Bộ lọc đang có hiện thành huy hiệu như hiện nay, bỏ được từng cái.
- Legend vẫn là bộ lọc của cột đang tô.

### Tìm kiếm

- Tìm theo tên, accession và giá trị của mọi cột đã tải cùng tác giả; kết quả ghi trường khớp.
- Chọn một kết quả: chọn tip, cuộn (nếu cần) và phóng để tip nằm giữa khung nhìn với khoảng cách giữa các tip đủ lớn để thấy rõ.

### Legend

- Rê chuột vào một dòng: các tip mang giá trị đó vẽ to (7 px), như `tipRadiusOnLegendMatch`.

### Panel tần suất

- Diện tích xếp chồng theo các giá trị của cột đang tô, trên các `pivots` của `frequencies.json`, như `computeMatrixFromRawData` của Auspice: cộng tần suất của các tip đang hiện theo giá trị, rồi chuẩn hoá để tổng ở mỗi pivot là 100% (pivot có tổng dưới 1e-7 thì 0). Giá trị không gán được (thiếu) là "unassigned", bỏ đi nếu bằng 0.
- **Mặc định chỉ tính tip Việt Nam** (`country = Vietnam`), có công tắc "Toàn bộ"; luôn giao với bộ lọc đang có.
- Tải lười (`frequencies.json` khi panel mở lần đầu); không có file thì panel báo không có dữ liệu tần suất.
- Rê chuột vào panel: hiện pivot và phần trăm của từng giá trị.

## Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| T1 | Màu của giá trị có trong scale đúng màu của workflow; giá trị ngoài scale xám; cột không có scale dùng `colors[n]`; thứ tự legend như Auspice | test `colors.test.ts` |
| T2 | Không gộp "Khác"; nhánh tô theo `country` (90 giá trị) | test; ảnh |
| T3 | Tô theo ngày lấy mẫu với legend theo khoảng | test; e2e |
| T4 | Lọc theo mọi trait và theo tác giả, nhiều giá trị; số mẫu đang hiện khớp file cột | test `filter.test.ts`; e2e kịch bản 2 |
| T5 | Tìm theo trait; chọn kết quả thì tip nằm trong khung nhìn và được chọn | e2e kịch bản 4 |
| T6 | Rê chuột vào legend làm tip khớp vẽ to | test lệnh vẽ |
| T7 | Tần suất khớp phép tính trực tiếp từ `frequencies.json` (cả hai chế độ, có lọc), tổng mỗi pivot 100% | test `frequencies.test.ts`; e2e |
| T8 | Mutation check | `mutants_p28.py` |
| T9 | Mọi e2e hiện có qua; ảnh 1280/390 | `npm run e2e`, `npm run e2e:web` |

## Quyết định khi làm

- **Panel tần suất nằm ở cột bên phải**, dưới bản đồ, bật bằng công tắc "Tần suất" ở thanh bên (mặc định ẩn để `frequencies.json` chỉ tải khi cần). Công tắc "Tính trên: Mẫu Việt Nam / Toàn bộ" chỉ hiện khi build có cột `country`; luôn giao với bộ lọc đang có.
- **Chú thích của panel luôn hiện**, ở pivot cuối khi không trỏ vào đâu. Bản đầu chỉ hiện chú thích khi rê chuột, và khi chuột rời hình thì panel co lại, cột cuộn dịch đi, cú bấm vào "Toàn bộ" trượt khỏi nút (lộ ra lúc chụp ảnh).
- **Đọc theo bàn phím:** vùng hình là một `slider` (mũi tên, Home, End; `aria-valuetext` là ngày của pivot), để người dùng bàn phím đọc được từng mốc và e2e chọn đúng pivot mà không phải tính toạ độ.
- **Tô theo ngày cũng có tần suất:** tip xếp vào các khoảng của legend như `assignCategory` của Auspice (`legendCodes`); nhãn là khoảng ngày, chung hàm với legend (`rangeLabel`).
- **Tìm theo trait** không liệt kê lại tip đã khớp theo tên hay accession (kết quả theo tên đứng trước).
- Giá trị `unassigned` trong cột clade là giá trị thật của workflow, khác dòng "Chưa gán" (tip không có giá trị).

## Kết quả (2026-10-24)

| # | Kết quả |
|---|---|
| T1 | đạt: `colors.test.ts` (8 test) |
| T2 | đạt: tô theo `country`, mọi giá trị một màu, nhánh có màu (ảnh `10-to-theo-quoc-gia-*`) |
| T3 | đạt: `temporal.test.ts` (5 test); e2e "coloring by date …" (các khoảng nối tiếp, hai đầu mở) |
| T4 | đạt: e2e "filtering by two authors …" (số mẫu và đúng từng tip) |
| T5 | đạt: e2e "searching for a trait value …" (tìm theo tác giả, tip được chọn và nằm trong khung nhìn) |
| T6 | đạt: `draw.parity.test.ts` |
| T7 | đạt: `frequencies.test.ts` (9 test), `load.test.ts` (3 test cho `loadFrequencies`); e2e so phần trăm hiện ra với phép tính thẳng từ `frequencies.json` ở pivot đông nhất, cho mẫu Việt Nam, toàn bộ, và toàn bộ khi lọc theo một quốc gia; phạm vi Việt Nam khi lọc theo nước khác báo không có mẫu |
| T8 | đạt: 29 mutant nhóm 2, tất cả bị bắt (xem dưới) |
| T9 | đạt: `npm run e2e` 63 passed; ảnh `do-dac/results/P28-viewer/anh-nhom2/` (1280 và 390 px, không lỗi trên trang). `npm run e2e:web` chạy khi chốt P28 |

Mutation (`do-dac/scripts/mutation/mutants_p28.py`, tiền tố K, T, F, L, S, H, P): lượt đầu 23 mutant đơn vị, 21 bị bắt.
- T04 (biên thuộc khoảng trên) là mutant tương đương: `findIndex` lấy dòng đầu khớp, nên phép kiểm `from` thừa. Đã bỏ khỏi mã; mutant mới (`<` thay `≤` ở `to`) bị bắt.
- F02 (pivot có tổng rất nhỏ vẫn chia) sống vì test chỉ có tổng bằng 0. Thêm test tổng 5e-8.

Sáu mutant giao diện chạy bằng e2e. Lượt đầu P01 và P06 "bị bắt" vì build hỏng: mã sau `return`, kiểu bị thu hẹp, import không dùng. Đã viết lại để vẫn biên dịch được, và cả hai bị bắt bởi test. Bằng chứng: `do-dac/results/bang-chung/evidence-p28-mutation-nhom2-{1,2,3,4}.txt`.

Điều cần biết:
- Ở DENV1, mẫu Việt Nam đều thuộc genotype I, nên panel theo genotype với phạm vi Việt Nam là một dải 100%; tô theo `vn_region`, theo ngày, hay xem toàn bộ thì mới thấy nhiều dải.
- Pivot của `frequencies.json` bắt đầu từ 1980 trong khi gốc cây ở khoảng 1910: workflow chỉ ước lượng tần suất trong cửa sổ thời gian của nó.
