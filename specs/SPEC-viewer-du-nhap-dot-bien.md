# Spec: viewer, việc 4–6 "du nhập, theo dõi đột biến, mẫu của tôi" (Phase 29)

Trạng thái: **xong** (Phase 29b, 2026-10-26). Thuộc nhóm "Viewer theo việc" của `specs/SPEC-parity.md` (V4.1, V5.1, V6.2); làm sau `specs/SPEC-viewer-chia-se.md` (P28).

## Objective

- **Du nhập (V4.1):** người xem muốn biết một nhánh có lẽ đến từ đâu, và chắc tới mức nào. Auspice tô nhánh theo trait suy luận (`country`, `region`) và, khi rê chuột, liệt kê tối đa bốn giá trị có xác suất cao nhất (`hover.js`). Viewer đã tô nhánh theo trait suy luận (P28) nhưng chỉ biết xác suất của giá trị được gán.
- **Theo dõi đột biến (V5.1):** panel entropy theo vị trí (nt hoặc aa, chọn gen, mặc định gen E của dengue); bấm một vị trí thì tô cây theo kiểu gen tại vị trí đó (như Auspice: `c=gt-<gen>_<vị trí>`; `gmin`, `gmax` là khoảng đang phóng của panel; `gt` là bộ lọc theo kiểu gen).
- **Mẫu của tôi (V6.2):** từ trang "Mẫu của tôi", một mẫu đã lên cây có liên kết mở thẳng cây và chọn đúng tip đó.

## Thiết kế

### Độ tin cậy của trait (V4.1)

- **Bản publish:** cột theo node có từ điển `confidence` của workflow (trait suy luận bằng `augur traits`, như `country`, `region`) thêm `alternatives`: với mỗi node, tối đa 4 cặp `[giá trị, xác suất]`, xác suất giảm dần, bỏ giá trị không hợp lệ theo `isValueValid` của Auspice (`unknown`, `?`, `nan`, `na`, `n/a`, chuỗi rỗng, `unassigned`, không phân biệt hoa thường); `null` khi node không có từ điển. Xác suất làm tròn như `confidence` hiện có. Trường thêm vào, không bỏ trường nào, nên định dạng publish vẫn là 2; viewer cũ bỏ qua nó.
- **Viewer:** khi tô theo cột có `alternatives`, tooltip của nhánh và của tip có dòng "<tên cột> (độ tin cậy): A (81%), B (12%)…", làm tròn phần trăm như Auspice (`toFixed(0)`). Tip có đúng một giá trị với xác suất > 0,99 là trạng thái đã biết, chỉ hiện giá trị (như `hover.js`).

### Cảnh báo thiên lệch lấy mẫu (Phase 35)

Khi tô theo trait địa lý suy luận (`country`, `region`, `division` có `hasConfidence`), dưới legend có một câu nói suy luận nghiêng về Việt Nam vì cây dồn mẫu vào Việt Nam, và `--sampling-bias-correction` của workflow chỉ bù một phần. Thiết kế và tiêu chí: `SPEC-viewer-chia-se.md`, mục "Nói rõ cây lệch về Việt Nam (Phase 35)".

### Panel entropy và màu theo kiểu gen (V5.1)

- **Panel** "Đa dạng theo vị trí" bật/tắt như panel tần suất (`d=…,entropy` trên URL). Thanh theo vị trí từ `entropy.json`; hai chế độ như Auspice: entropy hoặc số sự kiện đột biến. Chọn `nt` hoặc một gen có trong bản publish; mặc định gen E nếu có (dengue), không thì `nt`. Phóng vào một khoảng vị trí bằng hai ô "Từ vị trí", "Đến vị trí" (dùng được bằng bàn phím; Auspice kéo chuột); khoảng đó lên URL là `gmin`, `gmax`; nút "Cả gen" bỏ phóng.
- **Bấm một thanh** thì tô cây theo kiểu gen tại vị trí đó: `c=gt-<gen>_<vị trí>` (cú pháp của `encodeColorByGenotype` của Auspice; chỉ một vị trí). Trạng thái của mỗi node tính từ `mutations.json` và chuỗi gốc (`rootSequence`), đi từ gốc xuống: trạng thái của node là trạng thái sau đột biến cuối cùng ở vị trí đó trên đường từ gốc. Legend là các allele, nhiều mẫu nhất trước; bấm legend lọc như mọi cột (`f_gt-<gen>_<vị trí>=<allele>`; bộ lọc này chỉ áp khi cây đang tô theo đúng kiểu gen đó). Ô "Vị trí" cùng nút "Tô theo kiểu gen" làm việc của cú bấm cho người dùng bàn phím.
- URL hỏng (gen không có, vị trí ngoài gen) bị bỏ qua từng tham số, như các tham số khác của `SPEC-viewer-chia-se.md`.

### Mẫu của tôi (V6.2)

Đã có liên kết `#/d/<dataset>/t/<mã nội bộ>` từ trang "Mẫu của tôi" (từ Phase 44: `/<pathogen>/<serotype>/<gene>/t/<mã nội bộ>`, `SPEC-duong-dan.md`). Chỉ thêm e2e: mẫu đã lên cây mở đúng cây và chọn đúng tip.

## Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| D1 | Rê chuột vào nhánh khi tô theo trait suy luận: tối đa 4 giá trị, xác suất giảm dần, như `hover.js` | test + e2e |
| D2 | Panel entropy khớp `entropy.json`; chọn gen; bấm vị trí tô theo kiểu gen, legend là các allele | test + e2e |
| D3 | `c=gt-…`, `gmin`, `gmax` trên URL, mở link ra đúng | test + e2e |
| D4 | "Mẫu của tôi" có liên kết tới tip cho mẫu đã lên cây | e2e |
| D5 | Mutation check; ảnh 1280/390 | `mutants_p29.py` |

## Kết quả (2026-10-26)

| # | Kết quả | Bằng chứng |
|---|---|---|
| D1 | Đạt. Cột trait có `alternatives` (tối đa 4, bỏ giá trị không hợp lệ, giảm dần); tooltip nhánh và tip: "Country (độ tin cậy): Thailand (95%), Vietnam (1%), …"; tip có một giá trị trên 0,99 chỉ hiện giá trị | `tests/test_columnar.py`, `src/tree/columns.test.ts`, `e2e/introduction.spec.ts`; round-trip kiểm `alternatives` với `confidence` gốc |
| D2 | Đạt. Panel khớp `entropy.json` (số thanh = số vị trí có đột biến), chọn gen (mặc định E với dengue), entropy hay số sự kiện; bấm thanh tô theo kiểu gen, legend là các allele với số tip đúng như tính độc lập từ `mutations.json` | `src/tree/{genotype,entropy}.test.ts`, `e2e/entropy.spec.ts` |
| D3 | Đạt. `c=gt-…`, `d=…,entropy`, `gmin`, `gmax`, `f_gt-…` đi và về qua URL; khoá kiểu gen sai về cách tô mặc định | `src/state/view.test.ts`, `e2e/entropy.spec.ts` |
| D4 | Đạt. Liên kết "Xem trên cây" của mẫu đã vào cây chính thức mở đúng cây và chọn đúng tip (danh sách mẫu giả lập bằng một tip thật) | `e2e/mine.spec.ts` |
| D5 | Đạt. Mutation 17/17 (1 sống ở lượt đầu, đã thêm test vị trí lặp); ảnh 1280/390 px | `mutants_p29b.py`, `do-dac/results/P29-mam-benh/anh-viewer-4-6/` |

### Điều cần biết

- Tooltip liệt kê cả giá trị 0% khi nó nằm trong bốn giá trị đầu, như Auspice (ví dụ "China (0%), Réunion (0%)").
- Ở màn hẹp, cột bên phải (chi tiết mẫu, bản đồ, tần suất, đa dạng) cao tối đa 45% màn hình và cuộn bên trong; ảnh chụp cả trang chỉ thấy phần đầu của nó.
- Ví dụ trên cây thật: SARS-CoV-2 vị trí S339 tách G / D (Omicron G339D) / H; DENV1 vị trí E312 tách V / L theo hai nhánh lớn.

