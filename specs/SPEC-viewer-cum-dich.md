# Spec: viewer, việc 1 "cụm dịch" (Phase 28, nhóm 1)

Trạng thái: **xong** (Phase 28, 2026-10-24). Thuộc nhóm "Viewer theo việc" của `specs/SPEC-parity.md` (V1.1–V1.7); dữ liệu từ publish định dạng 2 (`specs/SPEC-publish-v2.md`).

## Objective

Người xem mở cây để trả lời: mẫu Việt Nam nằm trong cụm nào, cụm đó có từ bao giờ (ngày và khoảng tin cậy của tổ tiên), khác cụm bên cạnh ở đột biến nào. Auspice trả lời được bằng tooltip của nhánh, nhãn nhánh, thanh CI và bảng đột biến của tip; viewer của webapp hiện chỉ có tooltip của tip, tip khoảng 1 px ở 2.000 tip, và nhánh không bấm được.

Đo theo việc, không theo nút: mỗi chức năng dưới đây ứng với một dòng V1.x của `SPEC-parity.md`. Chức năng của Auspice không phục vụ việc này (ví dụ đổi gốc cây khi bấm nhánh) thì ghi rõ là không làm và vì sao.

## Thiết kế

### Dữ liệu (tải và tính một lần)

- `tree.json`: đọc thêm `descendants` (số tip dưới mỗi node trong toàn cây) và `branchLabels` (`clade`, `aa`: cặp `[node, nhãn]`).
- `col.<key>.json`: đọc thêm `confidence` (theo node, của giá trị được gán) khi có.
- `mutations.json` **tải lười**: lần đầu rê chuột vào nhánh hay mở bảng chi tiết của tip. Từ đó tính một lần:
  - số lần mỗi đột biến (`gen:A123G`) xuất hiện trên cây, để biết đột biến nào là homoplasy;
  - đột biến của từng node, theo gen.
- Phân loại như Auspice (`categoriseMutations`, `categoriseSeqChanges` trong `auspice/src/util/treeMiscHelpers.js`):
  - **đột biến trên nhánh**, theo thứ tự ưu tiên: undeletion (`-` → base), gap (→ `-`), N (nt, → `N`), homoplasy (xuất hiện hơn một lần trên cây), duy nhất; cộng thêm cờ "trở về gốc" (vị trí mà đường từ gốc tới node có trạng thái cuối bằng trạng thái ở gốc);
  - **thay đổi từ gốc tới tip** (bảng của tip): gom mọi đột biến trên đường từ gốc, trạng thái đầu là trạng thái ở gốc, trạng thái cuối là trạng thái ở tip; xếp vào gap, N, trở về gốc (đầu = cuối), thay đổi. Đột biến aa kết thúc bằng `X` không hiện.
- Duyệt từ node lên gốc bằng mảng `parent`, không đệ quy.

### Vẽ

- **Tip:** bán kính 4 px; 7 px khi đang được rê chuột, được chọn, hoặc khớp dòng legend đang được rê chuột (dòng legend: nhóm 2). Tip chồng nhau trong cùng ô 2 × 2 pixel và cùng màu chỉ vẽ một lần (giữ cách gom hiện có, đổi ngưỡng).
- **Nhánh:** độ dày như Auspice: `1 + 9 × sqrt((n + 5) / (N + 5))` pixel, `n` là số tip **đang hiện** dưới node, `N` là số tip đang hiện của cả cây; nhánh không dẫn tới tip nào đang hiện dày 0,5 px (màu mờ như hiện nay). Độ dày làm tròn tới 0,5 px để gom lệnh vẽ theo (màu, độ dày); việc bỏ đoạn trùng pixel chỉ so trong cùng một nhóm.
- **Thanh CI** (công tắc `ci`, chỉ ở trục thời gian, bố cục chữ nhật): đoạn ngang từ `numDateLower` tới `numDateUpper` ở hàng của node, màu của nhánh, độ mờ 0,5; dày như `calcConfidenceWidth` của Auspice (`phyloTree/confidence.js`): nhánh dày 1 px thì không vẽ, dày hơn 6 px thì cộng 6, còn lại gấp đôi. Node không có CI thì không vẽ. Bố cục toả tròn: không vẽ (Auspice cũng chỉ vẽ ở chữ nhật).
- **Nhãn nhánh** (`clade` / `aa` / tắt; mặc định `clade` nếu dataset có, như `display_defaults.branch_label` của Auspice). Như `createBranchLabelVisibility` của Auspice (`phyloTree/labels.js`): nhãn hiện khi node đang hiện và số tip đang hiện dưới nó lớn hơn 3% số tip đang hiện nằm trong khung nhìn; nhãn `clade` ở gốc cây luôn hiện. Chữ căn phải, kết thúc cách đầu cuối của nhánh 5 px về bên trái và 5 px phía trên; `clade` 14 px đậm 700, `aa` 10 px đậm 500. Bố cục toả tròn: không vẽ nhãn.
- **Nhãn tip** (`tl`, mặc định tên hiển thị; chọn được mọi cột từ điển). Như `updateTipLabels` của Auspice: hiện khi số tip đang hiện nằm trong khung nhìn dưới 75; cỡ chữ theo số tip nằm trong khung nhìn (dưới 25: 12 px, dưới 50: 10 px, còn lại 8 px); cách tip 8 px sang phải. Bố cục toả tròn: cùng quy tắc, chữ đặt theo hướng của tia.

### Tương tác

- **Tìm thứ dưới con trỏ:** tip trước (bán kính 8 px như hiện nay), không có tip thì nhánh: thân nhánh gần nhất trong 6 px. Lưới cho thân nhánh như lưới của tip (`tree/grid.ts`): mỗi thân nhánh được ghi vào mọi ô nó đi qua; dựng lại khi đổi bố cục hay trục.
- **Tooltip của nhánh:** số tip đang hiện dưới nhánh (và tổng nếu khác); ngày suy luận + CI (95%, `numDateLower`–`numDateUpper`) ở trục thời gian, độ phân kỳ ở trục phân kỳ; giá trị màu của node, kèm độ tin cậy nếu là trait; đột biến nt (tối đa 5 mỗi loại: duy nhất, homoplasy; số trở về gốc; gap, N, undeletion thành số vùng và số base) và aa (tối đa 7 gen, 3 đột biến mỗi gen). Khi `mutations.json` đang tải: "Đang tải đột biến…".
- **Tooltip của tip** (thêm vào phần hiện có, như `TipMutations`, `AttributionInfo` của Auspice): số thay đổi nt và aa so với gốc cây (kèm số trở về gốc, gap, N), tác giả của bản ghi GenBank. Khi `mutations.json` chưa tải xong thì bỏ dòng đột biến.
- **Bấm nhánh:** phóng vào clade của nhánh đó: vừa khít các tip dưới nó (chiều dọc) và từ vị trí của cha tới tip xa nhất (chiều ngang). Mỗi lần phóng vào clade đẩy khung nhìn trước vào một ngăn xếp; **Esc** quay lại khung nhìn trước (ngăn xếp rỗng thì Esc bỏ chọn tip như hiện nay); "Về gốc" (nút hiện có, đổi tên) về khung nhìn cả cây và xoá ngăn xếp.
  - Không làm như Auspice ở chỗ đổi gốc cây (ẩn phần ngoài clade): ở đây phóng là đổi khung nhìn, phần ngoài clade vẫn ở đó khi kéo. Lý do: giữ mọi tính toán theo cả cây (lọc, tần suất, bản đồ) không đổi theo phóng; việc "khoanh vùng cụm" đã có bộ lọc.
- **"Phóng vào phần đang lọc":** nút mới, phóng tới clade nhỏ nhất chứa mọi tip đang hiện (tổ tiên chung gần nhất). Không có bộ lọc thì nút tắt.
- **Bố cục toả tròn:** bấm nhánh và "phóng vào phần đang lọc" phóng tới hộp bao của các tip và node trong clade.

### Bảng của tip (`SamplePanel`)

Thêm mục "Đột biến so với gốc cây": theo gen, nt trước rồi aa theo thứ tự gen trong `mutations.json`; mỗi loại (thay đổi, trở về gốc, gap, N) một dòng, liệt kê tối đa 50 đột biến rồi "+ n nữa". Thêm mục "Ghi công" (tác giả, cơ sở) cho bản ghi GenBank từ `tips.json`.

### Thanh bên

Nhóm "Hiển thị cây" có thêm: nhãn nhánh (clade / aa / tắt), nhãn tip (cột), công tắc CI (chỉ khi trục thời gian). Trạng thái nằm trong store; đưa lên URL là việc của nhóm 3.

### Quyết định khi làm

- **Gom lệnh vẽ nhánh:** theo màu trước (thứ tự mã như trước), trong mỗi màu từ nét dày tới nét mảnh, và các độ dày của một màu dùng chung bảng pixel: đoạn mảnh nằm trọn trên pixel mà một đoạn dày hơn cùng màu đã phủ thì không thấy được và được bỏ. Giữ được cách bỏ đoạn trùng pixel của viewer (số lệnh vẽ bị chặn theo số pixel) khi nhánh có nhiều độ dày.
- **Tip:** luôn vẽ thành hình tròn bán kính 4 px, mỗi ô 2 × 2 pixel nhiều nhất một tip (tip đầu tiên của ô, ở đúng vị trí của nó). Cách vẽ tip nhỏ thành dải hình chữ nhật trước đây bị bỏ, vì tip không còn nhỏ.
- **Nhãn nhánh:** chỉ một phép so "số tip đang hiện dưới nhánh > 3% số tip đang hiện trong khung nhìn". Ngoại lệ "nhãn clade ở gốc luôn hiện" của Auspice không cần riêng: gốc chứa mọi tip đang hiện nên luôn qua; nhánh bị lọc ra có 0 tip đang hiện nên không bao giờ qua. Không có tip nào trong khung nhìn thì ngưỡng là 0 và mọi nhãn của nhánh đang hiện đều hiện, như Auspice.
- **Tooltip:** đặt sau khi đo kích thước thật: bên phải tip, không vừa thì bên trái, không vừa cả hai (khung cây hẹp khi bản đồ mở) thì sát mép phải; theo chiều dọc kẹp vào trong khung. Tooltip của nhánh cao tới khoảng 12 dòng nên căn giữa con trỏ như trước sẽ bị cắt ở mép trên.
- **Tip trước nhánh:** điểm giữa thân của một nhánh có thể trùng một tip của nhánh khác; khi đó rê chuột trúng tip (như thiết kế). Cửa nhìn e2e `branchPoint` trả điểm giữa thân nhánh; test chọn clade đủ lớn.

## Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| C1 | Tip 4 px, 7 px khi rê chuột hay được chọn; độ dày nhánh đúng công thức ở gốc, tip, nhánh ẩn; đổi theo bộ lọc | test `draw.test.ts`; ảnh 1280/390 |
| C2 | Phân loại đột biến khớp Auspice trên cây tính tay: homoplasy, duy nhất, gap, N, undeletion, trở về gốc; thay đổi từ gốc tới tip gom đúng chuỗi đột biến nhiều bước | test đơn vị (`tree/mutations.test.ts`) |
| C3 | Rê chuột vào nhánh hiện số tip, ngày + CI, giá trị màu + độ tin cậy, đột biến; tip được ưu tiên hơn nhánh | test lưới nhánh; e2e kịch bản 1 |
| C4 | Bấm nhánh phóng vào clade (mọi tip của clade nằm trong khung nhìn); Esc lùi đúng một bước; "Về gốc" về khung nhìn cả cây | test `view`; e2e kịch bản 1 |
| C5 | "Phóng vào phần đang lọc" đưa mọi tip đang hiện vào khung nhìn | test; e2e |
| C6 | Nhãn nhánh clade/aa/tắt; nhãn tip chỉ hiện khi đủ chỗ; thanh CI chỉ ở trục thời gian | test lệnh vẽ; ảnh |
| C7 | Bảng của tip có đột biến so với gốc và ghi công | e2e kịch bản 4 (phần bảng) |
| C8 | `mutations.json` chỉ được tải khi cần, và một lần | test đơn vị (fetch giả); e2e đếm request |
| C9 | Không chậm đi rõ rệt: vẽ một khung hình DENV1 (≈2.000 tip) dưới 16 ms trên máy phát triển; cây tổng hợp 35.000 tip vẫn mở và phóng được | `__vietstrain.drawMilliseconds`; harness W5 |
| C10 | Mutation check | `do-dac/scripts/mutation/` (runner `.mjs`) |
| C11 | Mọi e2e hiện có qua | `npm run e2e`, `npm run e2e:web` |

## C9 ở quy mô lớn (đo ở P29, 2026-10-26)

Đạt. Harness W5 qua nginx, 5 lần: mọi lần vẽ của DENV1 dưới 16 ms (lớn nhất 7,5 ms); cây tổng hợp 35.000 tip mở được (khung hình đầu 671 ms) và phóng được (8,8 ms từ input tới vẽ); 100.000 tip mở được (1.399 ms). So với lần đo ở M7 (định dạng publish 1), khung hình đầu ở 35k chậm đi từ 418 lên 671 ms và có long task lúc tải; chưa tối ưu theo quyết định "ngang Nextstrain trước, tốc độ sau". Số đo và phân tích: `do-dac/results/P29-quy-mo/README.md`.

## Nhãn nhánh không chồng nhau (sau P30, 2026-10-26)

Ảnh cây SARS-CoV-2 ở P29 (`do-dac/results/P29-mam-benh/anh/02-sars-cov-2-genotype-rong.png`) có nhãn clade đè lên nhau khi chưa phóng ("21A (Delta)" với "21I (Delta)", "22B (BA.5)" với "21L (BA.2)", ba nhãn quanh 2023) và nhãn gần gốc bị cắt ở mép trái của canvas. Auspice (`createBranchLabelVisibility`) cũng không tránh chồng; đây là chỗ viewer làm hơn Auspice một chút, không đổi quy tắc 3%.

**Thiết kế** (`drawBranchLabels` trong `tree/draw.ts`, dùng chung cho canvas và file SVG xuất ra):

- Các nhãn qua quy tắc 3% và nằm trong khung nhìn được xét theo thứ tự: nhánh có nhiều tip đang hiện hơn trước; bằng nhau thì node gần gốc hơn (chỉ số nhỏ hơn, cha đứng trước con).
- Hộp của một nhãn: rộng bằng `measureText` của chữ, cao bằng cỡ chữ (14 px clade, 10 px aa), kết thúc ở điểm neo cũ (5 px trái, 5 px trên đầu cuối nhánh). Nhãn có hộp giao (kể cả khoảng cách dưới 2 px) với hộp của một nhãn đã vẽ thì không vẽ. Phóng to làm các nhánh xa nhau ra, nên nhãn bị ẩn hiện lại.
- Nhãn có điểm neo trong canvas nhưng chữ tràn qua mép trái được dời sang phải cho mép trái của chữ cách mép canvas 2 px.
- Hàng nút của cây (`.tree__bar`) nằm đè lên canvas, và lề trên của cây cố định 52 px chỉ đủ cho một dòng nút: ở 390 px nút xuống ba dòng và che khoảng một phần tư phía trên của cây, gồm cả nhãn gốc "19A" của cây SARS-CoV-2. `TreeCanvas` đo đáy hàng nút bằng `ResizeObserver` (cùng observer với khung cây) và đặt lề trên là max(lề cũ, đáy hàng nút + 20 px), cho cả hai bố cục.
- `Surface` có thêm `measureText`. `SvgSurface` đo bằng `OffscreenCanvas` khi có (trình duyệt), không có thì ước lượng 0,6 × cỡ chữ mỗi ký tự.

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| L1 | Hai nhãn có hộp giao nhau: chỉ nhãn của nhánh nhiều tip đang hiện hơn được vẽ, không phụ thuộc thứ tự trong `branchLabels` | test `draw.parity.test.ts` |
| L2 | Nhãn không giao nhau vẫn được vẽ đủ; phóng to cho hai nhãn rời nhau thì cả hai hiện | test |
| L3 | Chữ tràn mép trái được dời vào, mép trái cách canvas 2 px; điểm neo ngoài canvas vẫn không vẽ như trước | test |
| L4 | `SvgSurface.measureText` ước lượng theo cỡ chữ khi không có canvas | test `svg.test.ts` |
| L5 | Hàng nút của cây không che cây: khi nó xuống nhiều dòng (390 px; 1280 px khi bản đồ mở), lề trên của cây là đáy hàng nút + 20 px, nên tip cao nhất cách đáy hàng nút ít nhất 19 px (chỗ cho nhãn clade) | e2e `viewer.spec.ts` ở 390 và 1280 px |
| L6 | Ảnh cây SARS-CoV-2 và DENV1 ở 1280/390 px không còn nhãn đè nhau | ảnh `do-dac/results/P31-nhan-nhanh/` |
| L7 | Mutation check; mọi bộ test và e2e hiện có qua | `do-dac/scripts/mutation/`; `npm test`, `npm run e2e`, `npm run e2e:web` |

**Kết quả (2026-10-26): đạt.** L1–L4: test bộ vẽ và `SvgSurface` (461 test đơn vị qua). L5: e2e ở 390, 1280, 640 px và sau khi đổi sang tiếng Anh ở 640 px. L6: ảnh ở `do-dac/results/P31-nhan-nhanh/anh/` (script `do-dac/scripts/p31-nhan-nhanh/chup_nhan_nhanh.mjs`): không còn nhãn đè nhau; nhãn gốc "19A" của cây SARS-CoV-2 hiện ra dưới hàng nút. L7: mutation 18/18 (`do-dac/scripts/mutation/mutants_p31.py`, `do-dac/results/bang-chung/evidence-p31-mutation.txt`); `npm run e2e` 80, `npm run e2e:web` 88.

**Điều cần biết:** khi chỉ lề trên đổi (hàng nút xuống dòng), vùng đang xem phải đo theo lề cũ; đo theo lề mới thì phần trên của cây bị cắt khỏi khung. Nhãn bị bỏ chỉ là nhãn trên canvas; legend và bộ lọc vẫn liệt kê mọi clade. Nhãn aa dài vẫn có thể tràn qua mép phải của canvas, như Auspice.
