# Spec: cây hiển thị và thao tác như Auspice (Phase 32)

## Objective

Người dùng thấy cây của Nextstrain dễ nhìn và dễ thao tác hơn cây của viewer (2026-10-26): nhánh của viewer trông đứt đoạn, rê chuột vào nhánh không thấy nhánh nào đang được chọn, thông tin hiện ra khó đọc, và không mở được bảng chi tiết của một nhánh. Yêu cầu: phần hiển thị cây làm giống Auspice.

Nguồn đối chiếu: Auspice `v3.0.0` (`repos/core/auspice`, commit `ab4403f`):

| Phần | File của Auspice |
|---|---|
| Vẽ nhánh, tip, màu khi rê chuột | `src/components/tree/phyloTree/renderers.ts`, `layouts.ts` (`mapToScreen`), `defaultParams.ts` |
| Màu nhánh và tip | `src/util/colorHelpers.js` (`calculateStrokeColors`, `getEmphasizedColor`, `getBrighterColor`), `reactD3Interface/initialRender.ts` |
| Rê chuột, bấm | `src/components/tree/reactD3Interface/callbacks.ts` |
| Bảng khi rê chuột | `src/components/tree/infoPanels/hover.js`, `helpers.js`; kiểu ở `src/globalStyles.ts` (`infoPanelStyles`) |
| Bảng chi tiết khi bấm | `src/components/tree/infoPanels/click.js`, `MutationTable.js` |

Không đổi: bố cục, trục, phóng bằng hình học (Auspice dựng lại bố cục khi phóng vào clade; đã chấp nhận ở P28), nhãn nhánh (P31), panel bản đồ, tần suất, entropy, tip tạm và bảng của tip tạm.

## Thiết kế

### Vẽ nhánh và tip (`tree/draw.ts`)

- **Thứ tự:** mọi đoạn nối dọc (của node trong) vẽ trước, rồi mọi thân nhánh, rồi tip, như ba nhóm `branchTee`, `branchStem`, `tips` của Auspice. Trước đây đoạn nối và thân nằm chung một lớp gom theo màu, nên đoạn nối của màu vẽ sau cắt ngang thân nhánh của màu vẽ trước: đó là chỗ "đứt đoạn". Trong mỗi lớp, nét vẫn được gom theo (màu, độ dày giảm dần) và nét nằm trọn trên pixel mà nét cùng màu đã phủ thì bỏ, để cây lớn vẫn nhanh (xem Quyết định).
- **Hình dạng (bố cục chữ nhật):** thân nhánh từ `xBase − ½(độ dày của cha − độ dày của node)` tới `xTip`, đầu tròn; đoạn nối dọc ở `xTip` của node trong, từ con trên cùng tới con dưới cùng (mọi con, kể cả con bị lọc ra), đầu bằng, mang màu và độ dày của node trong. Bố cục toả tròn: thân theo tia (dời vào trong cùng lượng đó), đoạn nối là cung, như hiện nay.
- **Độ dày:** như `calcBranchThickness`: `1 + 9·√((n + 5)/(N + 5))` cho node đang hiện, 0,5 px cho node bị lọc ra (nay vẫn mang màu của nó, không còn màu xám riêng). Làm tròn tới 0,25 px để gom lệnh vẽ.
- **Màu nhánh:** `interpolateRgb(màu của node, #BBB)(0,6)`. Khi cột đang tô có `entropy` (trait suy luận, `colorByConfidence` của Auspice bật mặc định cho cột có độ tin cậy) thì tham số pha là `0,4 + 0,6·min(1, (entropy/2)^0,6)` (scale `branchOpacityFunction`). Giá trị thiếu dùng `#ADB1B3`. Không tô màu: nhánh `#AAA`.
- **Tip:** bán kính 4 px, viền 1 px màu của tip (với entropy: pha về `#BBB` theo `0,9·min(1, (entropy/2)^0,6)`), lõi `rgb(viền).brighter(0,65)` của d3 (mỗi kênh × 0,7^−0,65). Tip bị lọc ra không vẽ. Không tô màu: lõi `#CCC`, viền `#AAA`.
- **Rê chuột vào nhánh:** thân và đoạn nối của node đó vẽ lại bằng `getEmphasizedColor` (HSL: độ bão hoà × 1,8, độ sáng ÷ 1,2) của màu nhánh; khi thanh CI đang tắt và cây có CI, thanh CI của riêng node đó hiện (độ mờ 0,5).
- **Rê chuột vào tip:** tip vẽ lại với bán kính 4 + 4 px, cùng màu, không có vòng viền đen như hiện nay. Tip đang mở bảng chi tiết: như Auspice, cây lọc tạm chỉ còn tip đó (tip khác ẩn, nhánh không dẫn tới nó còn 0,5 px) cho tới khi đóng bảng; bộ lọc của trang, bản đồ, số đếm không đổi.
- **Thanh CI:** vẽ sau tip và nhãn (nhóm `confidenceIntervals` thêm sau cùng), màu của nhánh, độ mờ 0,5, cho mọi node có CI.
- **Lưới và nhãn:** đường lưới chính `#DDD` dày 2 px, chữ mốc 12 px `#333` (`majorGridStroke`, `tickLabelFill`); nhãn nhánh màu `#777`. Cách chọn mốc giữ như hiện nay; lưới phụ và cách chọn đơn vị thời gian của `grid.js` không làm ở phase này.
- **Con trỏ:** hình bàn tay khi ở trên tip hay nhánh đang hiện.
- **Vùng bắt chuột:** thêm đoạn nối dọc: rê chuột vào đoạn nối của node trong là rê vào nhánh của node đó (Auspice gắn sự kiện cho cả `branch T`).

### Bảng khi rê chuột (`TreeTooltip`)

Theo `HoverInfoPanel`:

- **Khung:** nền `rgba(55,55,55,0.9)`, chữ trắng, bo góc 10 px, đệm 10 + 5 px, chữ 14 px, dòng cao 1; rộng 200/220/240/260/280 px theo bề rộng khung cây (< 420, < 460, < 500, < 540, còn lại). Neo ở điểm cuối của node (`xTip`, `yTip`): nửa trái khung cây thì `left = x + 10`, nửa phải thì `right = rộng − x + 10`; 55% trên thì `top = y + 40`, còn lại `bottom = cao − y + 10`. Không nhận chuột.
- **Dòng:** tên đậm 500, giá trị đậm 300, cách nhau 10 px; tiêu đề 18 px đậm 400; dòng ghi chú nghiêng, đậm 200, 14 px.
- **Tip:** tiêu đề là tên mẫu; "Thay đổi nucleotide: n (+ r trở về gốc, + g gap)"; "Thay đổi axit amin: n"; "Độ phân kỳ"; "Ngày" (hoặc "Ngày suy luận" kèm "Khoảng tin cậy của ngày" khi ngày được suy luận); giá trị của cột đang tô (cột có độ tin cậy: tối đa 4 giá trị kèm %, tip chắc chắn > 0,99 thì chỉ giá trị); "Tác giả"; ghi chú "Bấm vào tip để xem thêm".
- **Nhánh:** "Số con cháu: n" (nhánh dẫn tới một tip: "Nhánh dẫn tới <tên>"); đột biến nt "duy nhất" và "lặp lại" (tối đa 5 mỗi loại, "+ n nữa"), số "trở về gốc", gap/N/undeletion theo vùng; "Đột biến axit amin" mỗi gen một dòng, tối đa 3 đột biến mỗi gen, 7 gen ("(đã cắt bớt protein)"); độ phân kỳ; "Ngày suy luận", "Khoảng tin cậy của ngày"; giá trị của cột đang tô; ghi chú "Bấm để phóng vào clade" (hoặc "Bấm để lùi ra clade cha" ở nhánh gốc của khung đang xem) và "Shift + bấm để xem thêm".

### Bấm (`TreeCanvas`)

- Bấm nhánh: phóng vào clade; nhánh là gốc của khung đang xem (clade đang phóng tới) thì lùi ra clade cha, bỏ qua các bậc đa phân không có độ dài (`getParentBeyondPolytomy`).
- Shift + bấm nhánh: mở bảng chi tiết của nhánh, không phóng.
- Bấm tip: mở bảng chi tiết của tip (thay cho bảng "Mẫu" ở cột phải hiện nay).

### Bảng chi tiết (`NodeDetail`, theo `NodeClickedPanel`)

- **Khung:** lớp phủ toàn khung cây `rgba(80,80,80,0.2)`; giữa là bảng nền `rgba(55,55,55,0.9)`, chữ trắng 18 px đậm 300, đệm 5%, bo 5 px, tối đa rộng 80%, cao 70%, cuộn dọc. Bấm ra ngoài bảng hoặc Esc thì đóng. Có `role="dialog"`, tiêu đề là tên của bảng.
- **Tiêu đề** (24 px đậm 400): tên mẫu; nhánh trong: "Nhánh trong"; nhánh tận cùng (shift + bấm): "Nhánh dẫn tới <tên>".
- **Bảng thông tin** (mỗi dòng `th`/`td`, đệm trên dưới 4 px, cột tên rộng ít nhất 130 px): nhánh trong có "Số tip"; ngày ("Ngày lấy mẫu", hoặc "Ngày suy luận" + "Khoảng tin cậy của ngày", và "Ngày đã khai" khi ngày khai không trọn vẹn); tip có "Tác giả", "Cơ sở"; mọi cột của build (trait) có giá trị ở node, kèm % độ tin cậy khi được suy luận; tip có mã accession với liên kết GenBank. Thêm các dòng chỉ webapp có (Auspice không có): đơn vị hành chính, nơi lấy mẫu, độ dài chuỗi, mã nội bộ, nguồn — lấy từ `GET /api/samples/{id}` như bảng "Mẫu" hiện nay.
- **Bảng đột biến** ("Đột biến trên nhánh" / "Thay đổi so với gốc"; không có thì "Không có đột biến trên nhánh" / "Không có thay đổi so với gốc"): mỗi gen một dòng (`Nt` trước), mỗi loại một dòng con "Loại (n): ..."; nhánh: Duy nhất, Lặp lại, Trở về gốc, Undeletion, Gap, N; tip: Thay đổi, Trở về gốc, Gap, N. Gap, N, undeletion gom thành vùng ("a..b (n bp)"). Đột biến là nút: bấm thì tô cây theo kiểu gen ở vị trí đó (`gt-<gen>_<vị trí>`, như panel entropy). Nút "Sao chép mọi đột biến dạng TSV" (`gen⇥loại⇥danh sách`).
- **Ghi chú cuối:** "Bấm ra ngoài bảng này để quay lại cây".
- URL `s=<mã mẫu>` (P28) mở bảng chi tiết của tip đó.

## Quyết định khi làm

- Font: Auspice dùng Lato từ Google Fonts; webapp chạy offline, giữ font hệ thống.
- Trong một lớp, nét gom theo (màu, độ dày) thay vì vẽ từng node theo thứ tự duyệt như Auspice: kết quả chỉ khác khi hai nét khác màu chồng lên nhau trong cùng một lớp (nét của màu nào vẽ sau thì nằm trên). Vẽ từng node làm cây 35.000 tip chậm đi nhiều lần.
- Tiêu đề loại N trong bảng đột biến là "Ns", không chép dấu cách thừa của `mutCategoryLookup` (`"Ns "`).
- Bảng chi tiết không có dòng "Node name": `tree.json` của bản publish không mang tên node trong.
- Bảng chi tiết của tip lọc tạm cây chỉ trong khung cây; Auspice thêm bộ lọc `strain` cho cả trang. Bản đồ, tần suất, số đếm không đổi để đóng bảng là về đúng trạng thái trước.
- Hàng nút của khung cây (phóng, chép liên kết, tải về) không bị lớp phủ của bảng chi tiết che: lớp phủ bắt đầu ở đáy hàng nút (khung hẹp thì hàng nút cao hơn), và hàng nút nằm trên lớp phủ. Nhờ vậy link chép lúc bảng của một mẫu đang mở mang theo `s=`. Ở Auspice nút chia sẻ nằm ngoài khung cây nên không có chuyện này.
- Bảng đột biến: bấm thường đổi cách tô (như Auspice); shift + bấm (thêm vị trí vào cách tô) và Cmd/Win + bấm (lọc theo kiểu gen) chưa làm. Biểu tượng (i) giải thích các loại đột biến thay bằng một dòng ghi chú dưới bảng. Nút đột biến dùng màu chữ của bảng (trắng); Auspice để màu mặc định của `button`.
- Esc của bảng chi tiết được bắt ở `window` (pha capture) và không tới canvas, nên không lùi khung nhìn đang phóng; tiêu điểm vào bảng khi mở và trả về chỗ cũ khi đóng.
- Tip trong một lần `stroke` được tô lõi rồi viền theo từng nhóm liền nhau cùng màu; SVG của Auspice tô lõi rồi viền từng tip. Hai tip cùng màu chồng nhau thì viền của tip dưới có thể hiện trên lõi của tip trên; khác biệt dưới 1 px.

## Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| A1 | Lớp: mọi đoạn nối trước mọi thân nhánh, thân nhánh trước tip; trong lớp theo thứ tự node | test `draw.auspice.test.ts` (thứ tự lệnh vẽ) |
| A2 | Thân nhánh bắt đầu ở `xBase − ½(dày cha − dày node)`, đầu tròn; đoạn nối đầu bằng, phủ mọi con | test |
| A3 | Màu nhánh = pha 60% với `#BBB`; có entropy thì theo `branchOpacityFunction`; tip viền màu gốc, lõi `brighter(0,65)`; giá trị thiếu `#ADB1B3`; khớp số với d3 trên các màu mẫu | test `colors` |
| A4 | Node bị lọc ra: 0,5 px, giữ màu; tip bị lọc ra không vẽ | test |
| A5 | Rê chuột vào nhánh: thân và đoạn nối vẽ lại bằng màu nhấn (`getEmphasizedColor`); CI của node hiện khi thanh CI tắt; rê vào đoạn nối cũng là rê vào nhánh | test + e2e |
| A6 | Rê chuột vào tip: bán kính 8 px, không vòng viền | test |
| A7 | Bảng khi rê chuột: nội dung và thứ tự dòng như `hover.js` cho tip và nhánh; vị trí neo theo 4 góc phần tư; độ rộng theo khung | test component thuần (hàm dựng dòng) + e2e |
| A8 | Bấm nhánh phóng vào clade; bấm nhánh gốc của khung đang xem lùi ra clade cha; shift + bấm mở bảng chi tiết | e2e |
| A9 | Bấm tip mở bảng chi tiết (dialog) với tiêu đề, bảng thông tin, bảng đột biến; Esc hoặc bấm ra ngoài thì đóng; khi mở, cây chỉ còn tip đó | e2e |
| A10 | Bấm một đột biến trong bảng chi tiết tô cây theo kiểu gen ở vị trí đó; nút sao chép ghi TSV | e2e |
| A11 | URL `s=` mở bảng chi tiết; đóng bảng thì bỏ `s` | e2e `share.spec.ts` |
| A12 | Không chậm đi quá mức: khung hình DENV1 dưới 16 ms; cây 35.000 tip vẫn mở và phóng được (đo lại harness W5) | `__vietstrain.drawMilliseconds`; harness |
| A13 | Ảnh so sánh 1280/390 px: SARS-CoV-2, DENV1; rê chuột vào nhánh; bảng chi tiết của tip và của nhánh | ảnh `do-dac/results/P32-hien-thi-auspice/` |
| A14 | Mutation check; mọi bộ test và e2e qua | `do-dac/scripts/mutation/`; `npm test`, `npm run e2e`, `npm run e2e:web` |

## Kết quả nghiệm thu (2026-10-26)

| # | Kết quả |
|---|---|
| A1–A4, A6 | đạt: `draw.auspice.test.ts`, `paint.test.ts` (màu khớp d3 từng giá trị), `draw.test.ts`, `draw.radial.test.ts` |
| A5 | đạt: test bộ vẽ; e2e `auspice.spec.ts` đọc pixel của canvas ở thân và đoạn nối trước và khi rê chuột |
| A7 | đạt: `hoverInfo.test.ts` (chữ en đối chiếu `hover.js`); e2e vị trí neo; `parity.spec.ts`, `introduction.spec.ts` |
| A8–A10 | đạt: e2e `auspice.spec.ts`; `viewer.spec.ts` (100 tip ngẫu nhiên, mỗi tip mở bảng chi tiết rồi Esc) |
| A11 | đạt: `share.spec.ts` (link có `s=` mở bảng; Esc đóng bảng, URL bỏ `s`) |
| A12 | đạt theo tiêu chí: DENV1 lần vẽ lớn nhất 14 ms; 35.000 tip mở trong 707 ms và phóng được. Cây lớn chậm đi rõ (lọc, đổi màu ở 35k bận 113–252 ms so với 33–73 ms ở P29), xem `do-dac/results/P32-hien-thi-auspice/README.md`; chưa tối ưu theo quyết định ngày 2026-10-21 |
| A13 | đạt: `do-dac/results/P32-hien-thi-auspice/anh/` (16 ảnh, không lỗi trang) |
| A14 | đạt: vitest 519, `npm run e2e` 85, `npm run e2e:web` 93; mutation 50/50 (`mutants_p32.py`) |

Không mời reviewer: chỉ giao diện, không đụng dữ liệu, quyền hay backend.

### Điều cần biết

- Chỗ "đứt đoạn" là do đoạn nối và thân nhánh nằm chung một lớp gom theo màu. Tách lớp là đủ sửa.
- Esc của bảng chi tiết phải bắt ở pha capture của `window`: khi tiêu điểm nằm trong bảng thì pha nào cũng được, nhưng người dùng bàn phím Tab về canvas rồi Esc thì canvas sẽ vừa lùi khung nhìn (test A9 đi đúng đường này).
- Clipboard của Windows trả về dòng kết thúc bằng CRLF: test đọc TSV tách theo `\r?\n`.
- Mutant "không xin mọi cột khi mở bảng" chỉ bị bắt khi test kiểm một trait mà bản đồ và cách tô mặc định không tải sẵn (`region`; `country` thì bản đồ đã tải).

## Tốc độ ở quy mô lớn (Phase 33)

Trạng thái: **xong** (2026-10-26).

### Objective

Sau P32, ở cây 35.000 tip, lọc và đổi màu làm main thread bận 113–252 ms, vượt ngưỡng 100 ms của tiêu chí 3 "Lợi thế phải giữ" (`SPEC-parity.md`). Phase này đưa các thao tác đó về dưới ngưỡng mà không đổi hình vẽ của P32.

### Số đo đầu vào

CPU profile và trace của Chromium trên cây 35.000 tip, bản dựng không nén tên hàm, cùng thao tác của harness W5 (`do-dac/results/P33-toc-do/`):

| Thao tác | Main thread bận | JavaScript | Raster canvas |
|---|---:|---:|---:|
| Đổi cột màu | 131–172 ms | 63–74 ms | 52–63 ms |
| Lọc theo giá trị | 53–397 ms | 32–118 ms | 9–221 ms |
| Bỏ lọc | 120–349 ms | 28–96 ms | 63–201 ms |
| Lọc theo ngày | 118–387 ms | 29–97 ms | 64–222 ms |

Khoảng rộng là do máy phát triển còn chạy ứng dụng khác; phép đo nghiệm thu dùng trung vị của 5 lần.

- **Raster canvas là khối lớn nhất.** `Canvas2DResourceProviderSharedImage::ProduceCanvasResource` chạy trên main thread vì canvas thuộc main thread; harness chạy Chromium headless, raster bằng phần mềm. Style và layout của DOM dưới 2 ms.
- **`prepareGroups` chỉ 7–18 ms**, không phải nguyên nhân chính như giả thuyết ở README của P32. Bỏ đầu tròn của thân nhánh chỉ bớt khoảng 10 ms raster.
- Độ dày nhánh chỉ phụ thuộc `tipVisible`, nên phóng to không dựng lại nhóm nét; không cần sửa gì ở đó.

Vì vậy tối ưu bộ vẽ trên main thread không đủ. Việc vẽ phải rời main thread.

### Thiết kế

**Worker vẽ cây trên `OffscreenCanvas`.** `TreeCanvas` chuyển canvas cho một Web Worker bằng `transferControlToOffscreen()` một lần. Worker giữ cảnh hiện tại và gọi đúng các hàm vẽ đang có (`drawTree`, `drawProvisional`), nên cả JavaScript vẽ lẫn raster chạy ngoài main thread. Main thread giữ mọi thứ phục vụ tương tác như cũ: vị trí, lưới tìm tip và nhánh, hover, bấm, xuất SVG.

- **Một hàm vẽ khung hình dùng chung** (`tree/frame.ts`): thân của hàm `draw` hiện nay (vẽ cây, tip tạm, đo thời gian), dùng cho cả worker lẫn đường dự phòng trên main thread.
- **Gửi cảnh theo phần thay đổi** (`tree/renderProtocol.ts`): phần nặng (cây, vị trí, mặt nạ tip và node, mã tô, màu, nhãn nhánh, nhãn tip, vị trí và mặt nạ của tip tạm) chỉ gửi khi đối tượng đổi; phần nhẹ (khung nhìn, kích thước, tỉ lệ pixel, hover, mốc trục, các công tắc) gửi mỗi lần. Main thread vẫn gom mọi thay đổi trong một khung hình thành một thông điệp.
- **Màu gửi dạng bảng màu và chỉ số**: `paint` là ba mảng chuỗi (140 nghìn chuỗi ở cây 35.000 tip); structured clone chừng đó chuỗi tốn thời gian của main thread. Mã hoá thành danh sách màu khác nhau cùng mảng chỉ số, worker giải lại.
- **Worker gom các thông điệp tới trong lúc nó đang vẽ** và chỉ vẽ cảnh mới nhất, bằng `requestAnimationFrame` của worker (không có thì `setTimeout`).
- **Dự phòng:** trình duyệt không có `transferControlToOffscreen` hay không tạo được worker thì vẽ trên main thread như trước, cùng hàm vẽ.
- **Hook debug giữ nguyên ý nghĩa.** `frames`, `stats`, `drawMilliseconds`, `provisionalDrawn` lấy từ thông điệp worker gửi về sau mỗi lần vẽ. `lastDrawAt` đổi sang đồng hồ của main thread (qua `performance.timeOrigin`). Mốc `vietstrain:first-frame` đặt trên main thread khi nhận thông điệp đầu tiên. Thêm `pixelAt(x, y)` (trả lời qua worker) thay cho việc đọc pixel bằng `getContext`, vì canvas đã chuyển cho worker thì main thread không đọc được nữa.

**Sắp xếp đếm trong `prepareGroups`.** Khoá nhóm là số nguyên nhỏ (mã màu × độ dày), nên thay `sort` có hàm so sánh bằng đếm theo khoá rồi rải. Thứ tự trong cùng khoá giữ theo chỉ số node như cũ. Việc này làm worker nhanh hơn, không đổi hình.

**Không làm:** làm tròn độ dày thô hơn (đổi hình, lợi ích không rõ), đổi đầu tròn thành đầu bằng (đổi hình của A2, chỉ bớt khoảng 10 ms).

**Harness W5.** Harness tính "main thread" là mọi luồng có callback `requestAnimationFrame`; worker vẽ cũng có, nên con số sẽ trộn hai luồng. Sửa: main thread là luồng `CrRendererMain` của trang; thời gian bận của luồng worker báo riêng. `input_to_draw_ms` (từ input tới lúc worker vẽ xong) giữ nguyên ý nghĩa và vẫn được báo, để thấy độ trễ người dùng chờ chứ không chỉ độ rảnh của main thread.

### Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| S1 | Sắp xếp đếm cho đúng các nhóm như cách cũ (thứ tự node, màu, độ dày, cờ màu mới) trên cây giả nhiều màu và nhiều độ dày | vitest |
| S2 | Giải mã màu sau khi mã hoá ra đúng `paint` ban đầu; bảng màu không lặp | vitest |
| S3 | Thông điệp chỉ mang phần nặng khi đối tượng đổi; phần nhẹ luôn có; áp liên tiếp các thông điệp ở worker cho đúng cảnh như cảnh gốc | vitest |
| S4 | Hàm vẽ khung hình dùng chung cho ra đúng các lệnh vẽ như trước khi tách | vitest (bề mặt ghi lệnh) |
| S5 | Không có `transferControlToOffscreen` thì dùng đường vẽ trên main thread | vitest |
| S6 | Hook debug: e2e hiện có qua không sửa ý nghĩa; `auspice.spec.ts` đọc pixel bằng `pixelAt` | `npm run e2e`, `npm run e2e:web` |
| S7 | Cây 35.000 tip: main thread bận ≤ 100 ms (trung vị) khi đổi cột màu, lọc theo giá trị, bỏ lọc, lọc theo ngày; ≤ 200 ms khi đổi sang toả tròn (ngưỡng mới). DENV1: mọi lần vẽ dưới 16 ms. Báo kèm thời gian bận của worker và `input_to_draw_ms` | harness W5 đã sửa, 5 lần, qua nginx |
| S8 | Hình vẽ không đổi so với P32 | ảnh 1280/390 px so với `do-dac/results/P32-hien-thi-auspice/anh/` |
| S9 | Mutation check; mọi bộ test và e2e qua | `do-dac/scripts/mutation/mutants_p33.py` |

### Kết quả (2026-10-26)

| # | Kết quả |
|---|---|
| S1 | đạt: `order.test.ts` so với `sort` cũ trên sáu bộ khoá, tới 70.000 node và 12.300 khoá |
| S2 | đạt: `renderProtocol.test.ts` |
| S3 | đạt: `renderProtocol.test.ts` (phần nặng chỉ gửi khi đổi; thông điệp đánh số; worker dựng lại đúng cảnh qua bốn bước, kể cả đổi màu và bật, tắt tip tạm) |
| S4 | đạt: `frame.test.ts` (cùng chuỗi lời gọi vẽ như trước, có và không có tip tạm) |
| S5 | đạt: `renderProtocol.test.ts`; đường dự phòng dùng cùng `renderFrame` |
| S6 | đạt: `npm run e2e` 86, `npm run e2e:web` 94 (thêm test S6: đọc pixel ngay sau một thay đổi, trong cùng một tác vụ của trang); `auspice.spec.ts` đọc pixel qua `pixelAt` |
| S7 | đạt: ở 35.000 tip, main thread bận (trung vị) khi đổi cột màu 66 ms, lọc theo giá trị 18, bỏ lọc 13, lọc theo ngày 12 (P32: 148, 113, 252, 213); lớn nhất của 5 lần 72 ms; đổi sang toả tròn 47 ms (P32: 517). Thời gian từ input tới lúc cây mới hiện cũng giảm (lọc theo giá trị 23 ms, P32: 72). DENV1: lần vẽ lớn nhất 8,7 ms trên 75 lần. `do-dac/results/P33-toc-do/` |
| S8 | đạt, có một khác biệt ghi rõ: 16 ảnh chụp lại bằng script của P32 trùng từng pixel ở nhánh, đoạn nối, tip, màu và mọi phần giao diện ngoài canvas. Chữ vẽ trên canvas (mốc trục, nhãn clade) cùng font, cùng vị trí nhưng khác ở pixel mép chữ (0,05–0,22% số pixel mỗi ảnh): Chromium khử răng cưa chữ trên `OffscreenCanvas` hơi khác |
| S9 | đạt: mutation 26/27 (`evidence-p33-mutation-cuoi.txt`); vitest 548; typecheck, lint sạch |

Mutant còn sống: E01, chỗ `TreeCanvas` truyền lần vẽ đang chờ vào `countsAsDrawn`. Nó chỉ sai khi một khung hình cũ báo về đúng lúc main thread còn lần vẽ chờ gửi, thứ e2e không tái hiện chắc chắn được; logic của hàm do test vitest kiểm (mutant R03, R04 bị bắt). Bản đầu của mutant O02 là mutant tương đương (số đếm ghi ở ô `khoá + 1` nên `next[0]` luôn bằng 0), đã thay bằng mutant khác.

Không mời reviewer: chỉ giao diện, không đụng dữ liệu, quyền hay backend.

### Điều cần biết

- **Vẽ không đồng bộ cần đánh số cảnh.** Hai lỗi chỉ lộ ra khi chạy e2e, mỗi lỗi có test hỏng trước khi sửa. Một: worker trả lời yêu cầu đọc pixel trước khi vẽ cảnh đang chờ. Hai: một khung hình đang vẽ dở báo về sau khi đã có thay đổi mới, làm `frames` tăng dù thay đổi chưa lên canvas. Sửa: mỗi thông điệp có số thứ tự; worker vẽ cảnh đang chờ trước khi đọc pixel; main thread chỉ đếm khung hình vẽ cảnh mới nhất và khi không còn lần vẽ chờ gửi (`countsAsDrawn`); `pixelAt` vẽ ngay lần vẽ đang chờ ở main thread trước khi hỏi worker.
- Test A5, A7 nay chờ chú giải màu hiện ra trước khi đọc màu "thường" của nhánh. Trước P33 nó ngầm dựa vào việc cột màu mặc định tải xong trước lần đọc đầu; vẽ qua worker làm khoảng hở đó lộ ra.
- **`StrictMode` gắn effect, gỡ ra rồi gắn lại** trên cùng một canvas, mà canvas đã chuyển sang worker thì không chuyển lại được. `acquireRenderer` giữ một renderer cho mỗi phần tử canvas; lần gỡ chỉ hẹn giải phóng sau một nhịp.
- Khung hình đầu chậm hơn một chút (35.000 tip: 787 ms, P32: 707; DENV1: 268, P32: 241) vì phải nạp worker và chuyển canvas.
- Harness W5 đo main thread là luồng `CrRendererMain`; cách cũ ("mọi luồng có callback khung hình") nay trộn cả worker vẽ.
- `npm run e2e` tự dựng lại `dist` từ mã hiện tại (webServer của Playwright chạy `npm run build`), nên sau một lượt mutation có mutant e2e phải dựng lại `dist` từ mã sạch trước khi chạy `npm run e2e:web` hay đo qua nginx.
