# Spec: viewer, việc 2 "tình hình" (Phase 28, nhóm 2)

Trạng thái: **xong** (Phase 28, 2026-10-24). Thuộc nhóm "Viewer theo việc" của `specs/SPEC-parity.md` (V2.1–V2.5, V6.1); làm sau `specs/SPEC-viewer-cum-dich.md` (nhóm 1).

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

## Phase 73: thang màu liên tục và ba lỗi nhỏ của viewer (review lần ba, #2, #12)

### Objective

Backend publish cột số (`continuous`) dưới dạng mảng `numbers`, nhưng viewer bỏ chúng ngay khi tải manifest. Vì vậy cây
SARS-CoV-2 mất bảy coloring của workflow (`S1_mutations`, `mlr_lineage_fitness`, `QC_overall_score`…), trong khi
`SPEC-parity.md` V2.1 ghi là đạt. Phase này làm thật phần đó. Kèm ba lỗi nhỏ mà review thấy trên ảnh: nhãn tip đè nhau và
tràn mép phải, nhãn trục của panel đa dạng bị cắt, ô ngày hiện `mm/dd/yyyy` trong giao diện tiếng Việt.

### Thiết kế

- **Thang như `createContinuousScale` của Auspice** (`src/util/colorScale.ts`). Gồm 10 mốc chia đều từ min tới max của
  các giá trị trong cột (`genericDomain`), màu `colors[9]` nội suy tuyến tính. Mốc legend làm tròn 2 chữ số thập phân
  khi khoảng giá trị lớn hơn 5, còn không thì 3 chữ số; mốc trùng nhau thì bỏ. Mỗi dòng legend là một khoảng: điểm giữa
  hai mốc kề nhau là biên, hai đầu mở (`createLegendBounds`). Không đọc điểm neo màu của workflow, vì backend không
  publish chúng.
- **Cột số là cột có khoảng.** Lúc tải (`tree/continuous.ts`), mỗi node hay tip được xếp vào dòng legend chứa giá trị
  của nó: giá trị của cột là các mốc, mã của tip là chỉ số dòng, thiếu số là -1. Nhờ vậy bộ lọc theo giá trị, legend
  bấm để lọc, `f_<cột>=<mốc>` trên URL, panel tần suất, biểu đồ tròn và ảnh tải về dùng lại đúng đường của cột phân
  loại. Cột còn giữ số thật (`numbers`), để màu nhánh và màu tip nội suy theo đúng số đó (128 mức, như thang ngày), và
  để bảng rê chuột, bảng chi tiết hiện số thật.
- **Legend** của cột số ghi khoảng ("≤ 0,46", "0,46 – 0,67", "> 0,89"), số định dạng theo ngôn ngữ; một số nằm đúng trên biên
  thuộc dòng dưới, như khoảng `(a, b]` của Auspice. Bấm vào một
  dòng thì lọc theo khoảng đó, bấm lại thì bỏ lọc. Thang ngày (`num_date`) giữ legend tĩnh như trước.
- **Bản đồ:** cột số vẽ hình tròn màu trung bình của nhóm, như thang ngày (`meanColor`); `mapStyle=density` không đổi.
- Cột số không dùng để tách cây (`ex=`): tách theo khoảng của thang thì không có nghĩa sinh học.
- **Nhãn tip:** đo bề rộng chữ, bỏ nhãn đè lên nhãn đã vẽ (dùng chung `LabelBox` và `keepBranchLabels` với nhãn nhánh,
  P31), và dời vào trong nhãn tràn mép phải. Phần nhãn tách khỏi `draw.ts` sang `tree/labels.ts`.
- **Trục panel đa dạng:** mốc sát mép neo về phía trong (`end` ở mép phải, `start` ở mép trái), như
  `FrequencyPanel.tsx`.
- **Ô ngày:** ô chữ nhận `dd/mm/yyyy` ở giao diện tiếng Việt và `yyyy-mm-dd` ở cả hai ngôn ngữ (bộ đọc ngày của trang
  nộp mẫu). Ô chỉ ghi vào bộ lọc khi ngày đọc được, rồi hiện lại theo định dạng của ngôn ngữ đang dùng. Hai nhãn
  ngày dưới thanh trượt cũng theo định dạng đó (`aria-valuetext` của thanh trượt giữ ISO).

### Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| C1 | Tô theo một cột số: thang liên tục, legend theo khoảng như Auspice; bấm một khoảng thì lọc đúng tập tip, bấm lại thì bỏ lọc | `continuous.test.ts`, `colors`, e2e `continuous.spec.ts` (cột số tổng hợp trên cây DENV1 của stack e2e) |
| C2 | Bản đồ tô theo cột số bằng màu trung bình của nhóm; `mapStyle=density` không đổi hành vi | e2e `continuous.spec.ts` (mỗi tỉnh một hình tròn, không lát) |
| C3 | Round-trip URL cho `c=<cột số>` và bộ lọc theo khoảng | e2e `continuous.spec.ts` (URL có `c=`, `f_<cột>=<mốc>`, tải lại trang giữ lọc) |
| C4 | Ảnh 1280 px và 390 px: không nhãn tip nào bị cắt hay đè nhau; nhãn trục của panel đa dạng đủ chữ | `labels.test.ts`, `draw.parity.test.ts`, `axis.test.ts`, e2e `entropy.spec.ts`, ảnh |
| C5 | Ô ngày hiện `dd/mm/yyyy` ở giao diện tiếng Việt, vẫn nhận ISO | `dates.test.ts`, e2e `viewer.spec.ts` |
| C6 | V2.1 của `SPEC-parity.md` và mục "Giới hạn" của README khớp mã | đọc lại |

### Kết quả

| # | Kết quả |
|---|---|
| C1 | Đạt. `continuous.test.ts` (16 test: mốc, làm tròn, biên `(a, b]`, màu ngoại suy như d3, cột theo tip và theo node, số thiếu, chữ theo ngôn ngữ); e2e `continuous.spec.ts`: legend 11 dòng, bấm một dòng lọc đúng tập tip, bấm lại bỏ lọc. Trên cây SARS-CoV-2 thật (build 297): `QC_overall_score` 10 dòng (≤ 28,09 … > 477,9), `S1_mutations` theo node; bấm dòng thứ hai của `S1_mutations` còn 1.029/2.804 tip, URL `f_S1_mutations=7.1` |
| C2 | Đạt. e2e: mỗi tỉnh một hình tròn màu trung bình, không lát; `mapStyle=density` không đổi (các test bản đồ cũ qua). Cây SARS-CoV-2 thật chỉ có 6 mẫu Việt Nam xếp được theo tỉnh, nên ảnh có một hình tròn |
| C3 | Đạt. e2e: `c=<cột số>` và `f_<cột>=<mốc>` lên URL, tải lại trang giữ cách tô và bộ lọc |
| C4 | Đạt. `labels.test.ts` (5), `draw.parity.test.ts` (2 test nhãn tip), `axis.test.ts`; e2e `entropy.spec.ts` kiểm mọi nhãn trục nằm trong khung ở 1280 và 390 px, cả khi phóng tới khoảng có mốc `10.000` ở mép phải. Ảnh: lọc còn 48 tip (`f_pango_lineage=GY.5&focus=selected`) vẽ 48 nhãn ở 1280 px, 24 ở 390 px (nhãn đè nhau bị bỏ), không nhãn nào ra ngoài canvas; trục khi phóng 20.000–25.000 không nhãn nào ra ngoài |
| C5 | Đạt. `dates.test.ts` (3 test); e2e: gõ `05/03/2015` lọc từ 5 tháng 3, `31/02/2015` không đổi bộ lọc, nhãn thanh trượt `05/03/2015`, hai ô và thanh trượt nằm trong thanh bên ở 1280 và 390 px. Ảnh: `05/03/2021`, `31/12/2023`, placeholder là ngày đầu và cuối của cây |
| C6 | Đạt. `SPEC-parity.md` V2.1 nói cột số đọc từ P73, cột `temporal` chưa đọc (bản publish chưa có); README thêm câu về điểm neo màu của workflow |

Kiểm chứng (2026-12-12, mã cuối): vitest 72 file, 888 test (PowerShell); `tsc`, ESLint, Prettier sạch; `npm run e2e` 168
passed / 1 skipped (trước khi sửa nhãn thanh trượt; bốn spec bị ảnh hưởng chạy lại 32 passed); `npm run e2e:web` 178
passed / 1 skipped. Mutation 31/31 bị bắt (`do-dac/scripts/mutation/mutants_p73.py`). Backend không đổi, nên không chạy
lại pytest và hash đầu vào không đổi. Không mời reviewer (chỉ giao diện). Ảnh `do-dac/results/P73-thang-mau/anh/`.

### Điều cần biết

- Ảnh tìm ra một lỗi do chính phase này gây ra mà e2e chưa kiểm: ô ngày dạng chữ không có `width: 100%`, bề rộng tự nhiên
  khoảng 20 ký tự đẩy lưới của khối ngày rộng hơn thanh bên, nên nhãn ngày bên phải của thanh trượt bị cắt. Nay e2e kiểm
  hai ô và thanh trượt nằm trong khối ngày. Nhãn thanh trượt cũng đổi sang dd/mm/yyyy luôn; `aria-valuetext` giữ ISO.
- Panel đa dạng nhận `gmin`/`gmax` vượt độ dài gen đang xem (ví dụ `gmin=9000` khi panel mở ở gen E dài 495) và hiện
  "vị trí 9.000–495" với không thanh nào. Lỗi này có từ trước, chưa sửa. Lần chạy đầu của mutant C25 bị "bắt giả" chính vì
  vậy; test nay mở `gene=nuc`.
- Legend cột số hiện cả dòng không có tip nào, như Auspice. Mốc của legend tính trên mọi giá trị của cột, không theo bộ lọc.
- Nhãn tip đặt sang trái thì có thể đè lên nhánh của cây, như Auspice; chỉ nhãn đè nhãn mới bị bỏ.
- Điểm neo màu mà workflow khai (`colors` của `auspice_config`) không được publish, nên thang luôn tính từ min, max của
  cột (README, mục Giới hạn).
