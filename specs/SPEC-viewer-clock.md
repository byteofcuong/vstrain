# Viewer: bố cục clock (Phase 41)

Plan: `do-dac/bao-cao/PLAN-P38-P42-TINH-NANG.md`, mục P41.

## Objective

Người xem đặt mỗi node ở (ngày, độ phân kỳ) để thấy virus tích luỹ đột biến đều theo thời gian hay không, và mẫu nào lệch khỏi đồng hồ phân tử (có thể do ngày khai sai hay do nhiễm bẩn). Như bố cục "Clock" của Auspice: trục ngang là ngày, trục dọc là độ phân kỳ, nhánh là đoạn thẳng từ cha tới con, kèm đường hồi quy đi qua gốc và nhãn tốc độ ước lượng.

## Thiết kế

### Toạ độ (theo `auspice/src/components/tree/phyloTree/layouts.ts`, `scatterplotLayout`, `mapToScreen`)

- `Layout = "rect" | "radial" | "clock"`. Bố cục clock không dùng trục đã chọn ở thanh bên: `x = (ngày − min) / (max − min)`, `y = 1 − (div − yMin) / (yMax − yMin)` (độ phân kỳ cao ở trên, như Auspice đảo miền của trục y). `Positions.axis` là `"time"`.
- `Positions` thêm `yMin`, `yMax`: khoảng độ phân kỳ ở bố cục clock, bằng `min`, `max` ở hai bố cục kia. Cả hai khoảng được nới để chứa tip tạm (ngày khai và độ phân kỳ khi gắn), như trục của bố cục chữ nhật.
- Node không có ngày đứng ở ngày của cha (như ở bố cục chữ nhật).
- Khung nhìn: như bố cục chữ nhật (không ép tỉ lệ vuông), nhưng phóng đều hai chiều như bố cục toả tròn; giới hạn phóng 60 lần mỗi chiều.

### Nhánh

- Mỗi node (trừ gốc) là một đoạn thẳng từ điểm của cha tới điểm của nó (`d.branch` của Auspice cho clock); không có đoạn nối dọc, không có thanh CI, không có nhãn nhánh.
- Độ dày, màu, nhánh đậm khi rê chuột, nhánh mờ của tip bị lọc: như bố cục chữ nhật.
- "Nhánh: Ẩn" (`branches=hide` của Auspice) bỏ hết đoạn nhánh, chỉ còn tip; khi đó rê hay bấm vào chỗ của nhánh không chọn được gì.
- Tìm nhánh dưới con trỏ: lưới nhánh ghi đoạn chéo cha → con; khoảng cách điểm–đoạn thẳng có sẵn ở `nearestBranch`, nên rê, bấm (phóng vào clade), shift + bấm (bảng chi tiết) dùng được như bố cục chữ nhật.

### Hồi quy (theo `phyloTree/regression.ts`, `renderers.ts:drawRegression`)

- Hồi quy đi qua gốc (`calculateRegressionThroughRoot`) trên **tip đang hiện**: `offset` = ngày của gốc, `slope = Σ div·(ngày − offset) / Σ (ngày − offset)²`, `intercept = −offset · slope`. Tip không có ngày bị bỏ (Auspice cho ra NaN). Không có tip nào dùng được, gốc không có ngày, hay mẫu số bằng 0: không có hồi quy.
- Vẽ một đoạn thẳng dày 6 px màu `#333` (`regressionWidth`, `regressionStroke`) ngang hết vùng vẽ, đè lên tip; nhãn cỡ 20 px (`tickLabelSize + 8`) màu `#333`:
  - độ phân kỳ lớn nhất của cây ≤ 5 (`guessAreMutationsPerSite`): "Tốc độ ước lượng: 1.66e-3 thay thế/vị trí/năm" (`toExponential(2)`);
  - lớn hơn 5: "Tốc độ ước lượng: N thay thế/năm" (`formatDivergence`).
- "Đường hồi quy: Ẩn" (`regression=hide`) bỏ cả đường và nhãn.

### Lưới hai trục (theo `phyloTree/grid.js`)

- Trục ngang: mốc chính và mốc phụ theo ngày (`computeTemporalGridPoints`, đã có ở `tree/timeTicks.ts`); đường mốc chính `#DDD` 2 px (`majorGridStroke`, `majorGridWidth`), mốc phụ `#EEE` 1 px (`minorGridStroke`, `minorGridWidth`).
- Trục dọc: mốc theo `computeNumericGridPoints` với một mốc phụ (tức không có mốc phụ): bước `10^⌊log10(khoảng)⌋`, chia 5 nếu khoảng nhỏ hơn 2 bước, chia 2 nếu nhỏ hơn 5 bước; nhãn `toFixed(max(0, −⌊log10(bước)⌋))`. Đường ngang `#DDD` 2 px.
- Nhãn trục ngang ở dải đáy (như bố cục chữ nhật); nhãn trục dọc ở một dải trái rộng 52 px, căn phải. Hai dải vẽ sau cùng để cây phóng to không đè lên chữ.

### Tip tạm

- Ở (ngày khai, độ phân kỳ khi gắn); không khai ngày thì đứng ở ngày của điểm tách. Nét đứt nối thẳng từ điểm tách trên đoạn cha → node bị chẻ cành tới tip.

### URL, thanh bên

- `l=clock`. `branches=hide`, `regression=hide` chỉ ghi khi bố cục là clock và người xem đã tắt (như Auspice); đọc được cả `show`. Ở bố cục khác hai tham số này bị bỏ khi ghi URL nhưng vẫn được nhớ.
- Lựa chọn "Bố cục" có thêm "Đồng hồ". Khi chọn: ẩn lựa chọn "Trục", "Nhãn nhánh", "Khoảng tin cậy của ngày"; hiện "Nhánh" (Hiện/Ẩn) và "Đường hồi quy" (Hiện/Ẩn).
- Tải về SVG vẽ đúng bố cục clock (bề mặt SVG ghi lại cùng các lệnh vẽ).

## Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| K1 | x = ngày, y = độ phân kỳ (cao hơn ở trên); nhánh thẳng cha → con; không đoạn nối, không CI, không nhãn nhánh | vitest, e2e |
| K2 | Hồi quy qua gốc trên tip đang hiện, đúng công thức; nhãn tốc độ; `regression=hide`, `branches=hide` | vitest, e2e |
| K3 | Lưới hai trục có nhãn; mốc chính `#DDD` 2 px, mốc phụ `#EEE` 1 px | vitest, ảnh |
| K4 | Rê, bấm, shift + bấm nhánh và tip; tip tạm ở (ngày khai, độ phân kỳ khi gắn) | vitest, e2e |
| K5 | `l=clock` đi và về; lựa chọn trục ẩn; xuất SVG đúng | vitest, e2e |
| K6 | Mutation check; ảnh 1280 và 390 px | script |

## Quyết định khi làm

- **Nhãn tốc độ ở góc trên bên trái của vùng vẽ, căn trái** (Auspice: bắt đầu ở giữa trừ 75 px, cách mép trên 50 px). Ảnh đầu tiên cho thấy đường hồi quy, vốn đi lên về bên phải, cắt ngang nhãn đặt giữa; ở 390 px nhãn còn bị cắt cả hai đầu. Nhãn rộng hơn chỗ trống thì thu nhỏ tới 12 px.
- **Tên hai trục ghi bằng một dòng chữ HTML dưới cây** ("Trục ngang: ngày lấy mẫu. Trục dọc: độ phân kỳ.", như dòng đơn vị của trục phân kỳ ở bố cục chữ nhật), thay cho chữ "Date" và chữ xoay dọc "Divergence" của Auspice: bề mặt vẽ (canvas và SVG xuất ra) không có phép xoay.
- **Tip không có ngày bị bỏ khỏi hồi quy.** Auspice cộng cả chúng nên ra NaN và không vẽ đường nào.
- **Nhánh chéo không được gom theo pixel** như thân nhánh và đoạn nối của hai bố cục kia. Đo ở P42: lần vẽ ở cây 35 nghìn tip 10 ms (bố cục chữ nhật 14 ms), nên không cần gom.
- **Phóng đều hai chiều, giới hạn 60 lần mỗi chiều**, không ép tỉ lệ vuông.
- **Tip bị lọc không được vẽ**, như ở bố cục chữ nhật của webapp.
- **Không có e2e cho tip tạm ở bố cục clock:** database phát triển không có mẫu nộp nào. Vị trí và nét nối có vitest (`provisional.test.ts`).

## Kết quả (2026-10-27)

| # | Kết quả |
|---|---|
| K1 | Đạt: vitest `layout.test.ts` (x là ngày, y là độ phân kỳ đảo chiều, node không ngày ở ngày của cha, trục đã chọn bị bỏ qua), `draw.clock.test.ts` (mỗi node một đoạn thẳng từ cha, không có đoạn nối, không CI, không nhãn nhánh, nhánh đang rê vẽ lại cùng đoạn); e2e `clock.spec.ts` (chọn "Đồng hồ", nút phóng phóng cả hai chiều) |
| K2 | Đạt: vitest `regression.test.ts` (công thức qua gốc tính tay trên cây nhỏ; chỉ tip đang hiện; tip không ngày bị bỏ; `null` khi không khớp được; nhãn như `makeRegressionText`); e2e (độ dốc trên DENV1 khớp tính độc lập từ `tree.json` tới 1e-5, tính lại khi lọc từ 2010; `branches=hide`, `regression=hide`) |
| K3 | Đạt: vitest `axis.test.ts` (mốc ngày như `computeTemporalGridPoints`, mốc độ phân kỳ như `computeNumericGridPoints`, chỉ mốc đang thấy khi phóng), `draw.clock.test.ts` (mốc phụ `#EEE` 1 px, mốc chính `#DDD` 2 px, hai dải nhãn vẽ sau tip); ảnh |
| K4 | Đạt: vitest `grid.test.ts` (đoạn chéo bắt được, không có đoạn nối), `clade.test.ts` (phóng vào clade chứa cả cha), `provisional.test.ts` (tip tạm ở ngày khai và độ phân kỳ khi gắn, điểm tách trên đoạn chéo, nét nối thẳng); e2e (rê nhánh chéo ra bảng của nhánh, bấm phóng vào clade, shift + bấm mở bảng chi tiết; ẩn nhánh thì không chọn được nhánh) |
| K5 | Đạt: vitest `view.test.ts` (`l=clock`, hai tham số chỉ ghi ở clock, đọc cả `show`, bỏ giá trị lạ), `svg.test.ts` (xuất SVG có đường hồi quy, nhãn, nhãn trục dọc); e2e (lựa chọn "Trục" ẩn ở clock; link mang hai tham số mở đúng) |
| K6 | Đạt: mutation 27/27 (`do-dac/scripts/mutation/mutants_p41.py`, danh sách `mutants_p41_list.py`; mọi mutant biên dịch được, `kiem_bien_dich_p41.py`); ảnh 1280 và 390 px ở `do-dac/results/P41-clock/anh/` |

DENV1 (build 79): tốc độ ước lượng 6,52e-4 thay thế/vị trí/năm trên 1.705 tip; 6,54e-4 khi lọc từ 2010.

Bộ test: vitest 641; typecheck, lint sạch; `npm run e2e` 105 passed (cả bộ; chạy trước khi thêm test phóng hai chiều và kiểm "ẩn nhánh thì không chọn được nhánh", sau đó `clock.spec.ts` 5 passed); `npm run e2e:web` 114 passed (cả hai với `--workers=1`). Backend không đổi.

## Điều cần biết

- **Xem ảnh tìm ra lỗi mà test chưa kiểm:** nhãn tốc độ đặt giữa như Auspice bị đường hồi quy cắt ngang, và bị cắt hai đầu ở 390 px. Đã chuyển nhãn sang góc trái, thu nhỏ khi hẹp, có test hỏng trước (D05). Ở 390 px đuôi nhãn vẫn có thể chạm đường hồi quy.
- **e2e của clock được viết sau mã**, nên không có lượt "đỏ trước"; mutation (R05, T01, T02, S01) cho thấy từng kiểm bắt được lỗi nó nhắm tới.
- **Nhánh chéo cắt nhau:** điểm giữa của một nhánh có thể nằm trên nhánh khác, nên e2e chọn nhánh bằng cách rê thử và đọc bảng.
- **Độ phân kỳ lưu dạng Float32:** so độ dốc tới khoảng tám chữ số; mốc ở đúng mép vùng vẽ lệch một phần nhỏ của pixel.
- **Lượt `npm run e2e:web` đầu tiên hỏng một test bản đồ ở `page.goto` với `net::ERR_NO_BUFFER_SPACE`** (Windows cạn bộ đệm socket khi máy thiếu tài nguyên; 20 test sau đó không chạy). Chạy lại cả bộ: 114 passed.
- Mutant viết `false && …` trước một phép thu hẹp kiểu (`guides.kind === "grid"`) làm `tsc` báo lỗi ở dòng sau; viết điều kiện luôn sai ở cuối (`&& width < 0`).

## Đo ở Phase 42

Harness W5 cộng ba phép đo mới (`do-dac/results/P42-do-lai/README.md`), qua nginx, 5 lần mỗi cây:

| | 35 nghìn tip | 100 nghìn tip | DENV1 |
|---|---:|---:|---:|
| Đổi sang clock, main thread bận (nhiều nhất) | 57 ms (63) | 168 ms (169) | 13 ms (16) |
| Lọc theo ngày ở clock | 11 ms (12) | 14 ms (18) | 8 ms (10) |
| Lần vẽ của clock | 10 ms | 17 ms | 4 ms |

Lượt đo đầu cho đổi sang clock ở 100 nghìn tip bận 306 ms: lưới tìm nhánh ghi mỗi nhánh chéo vào mọi ô của hộp bao của nó (14,7 triệu mục, dựng mất 142–212 ms). Sửa ở P42 (`tree/grid.ts`): đoạn chéo được ghi vào đúng các ô nó đi qua, theo từng cột (3,2 triệu mục, 96–111 ms); đoạn ngang hay dọc vẫn như cũ. Test viết trước (số mục không quá số ô các đoạn đi qua; tìm nhánh khớp phép tìm vét cạn ở bố cục clock và toả tròn), mutation 4/4 (`do-dac/scripts/mutation/mutants_p42.py`). Bố cục toả tròn cũng nhanh lên (100 nghìn tip: 195 thành 96 ms) vì thân nhánh của nó cũng chéo.
