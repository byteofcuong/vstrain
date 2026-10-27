# Viewer: animation theo thời gian (Phase 40)

Plan: `do-dac/bao-cao/PLAN-P38-P42-TINH-NANG.md`, mục P40.

## Objective

Người xem cho một cửa sổ thời gian trượt qua dữ liệu để thấy virus lan ra theo thời gian, trên cây, bản đồ và legend cùng lúc, như nút "Play" của Auspice. Kèm một thanh trượt ngày để chọn khoảng ngày bằng chuột thay vì chỉ gõ hai ô ngày.

## Thiết kế

### Công thức (theo `auspice/src/components/framework/animationController.js`)

- Nhịp 50 ms (`animationTick`). Mỗi nhịp, cửa sổ `[trái, phải]` được áp làm khoảng ngày của bộ lọc, rồi cả hai đầu dời một bước `bước = 50 × (max − min) / thời lượng`, với `[min, max]` là khoảng ngày của mọi tip trên cây (không phải khoảng đang chọn). Tích luỹ thì đầu trái đứng yên.
- Cửa sổ rộng `0,075 × (max − min)` (`animationWindowWidth`), bắt đầu ở đầu khoảng đang chọn.
- Điểm đầu và điểm cuối của lượt chạy: khoảng đang chọn. Nếu khoảng đang chọn hẹp hơn `1,3 ×` cửa sổ (tức là animation vừa bị dừng giữa chừng), chạy tiếp tới điểm cuối cũ; chưa có điểm cuối cũ thì tới `max`.
- Đầu phải chạm hay vượt điểm cuối: có lặp thì về cửa sổ đầu; không lặp thì dừng, trả khoảng ngày về `[điểm đầu, điểm cuối]` và quên hai điểm đó.
- Ba tốc độ: chậm 60 s, vừa 30 s (mặc định), nhanh 15 s. Đổi tốc độ khi đang chạy không có tác dụng, như Auspice (nút bị khoá).
- "Đặt lại": dừng và bỏ khoảng ngày.

### Trạng thái và URL

- Store: `animation: {playing, loop, cumulative, duration}` và `animationBounds` (điểm đầu, điểm cuối của lượt đang chạy hay vừa dừng).
- Vòng nhịp nằm ở hook `useAnimation` của `DatasetView` (`setInterval`, dọn khi dừng, khi rời trang hay đổi dataset); phép tính là hàm thuần ở `state/animation.ts`.
- URL khi đang chạy: `animate=<đầu>,<cuối>,<lặp 0|1>,<tích luỹ 0|1>,<ms>` (định dạng của Auspice) và **không** có `dmin`, `dmax`. Chuỗi này không đổi giữa các nhịp, nên địa chỉ không bị ghi lại mỗi nhịp. Dừng thì `animate` biến mất và `dmin`, `dmax` trở lại.
- Mở link có `animate`: đặt khoảng ngày, cờ lặp, tích luỹ, thời lượng, rồi tự chạy. Thiếu trường, ngày hỏng hay đầu không trước cuối thì bỏ cả tham số. Thời lượng không phải số nguyên dương thì dùng 30 s.
- Cây không có ngày (không tip nào có `numDate`) thì không có điều khiển animation và thanh trượt.

### Khi đang chạy

- Biểu đồ tần suất giữ hình cuối và panel đa dạng không tính lại (cả hai chờ tới khi dừng), như Auspice không vẽ lại các panel đó theo từng nhịp.
- Cây, legend, bản đồ cập nhật theo từng nhịp.

### Giao diện (thanh bên, mục "Khoảng ngày lấy mẫu")

- Thanh trượt hai đầu (hai `<input type="range">` chồng nhau, bước một ngày) trên khoảng ngày của cây, ghi hai ngày đang chọn; kéo thì dừng animation rồi đặt khoảng ngày. Hai ô ngày giữ nguyên bên dưới để gõ.
- Nút "Chạy"/"Dừng", "Đặt lại"; lựa chọn tốc độ "Chậm/Vừa/Nhanh"; hai ô chọn "Lặp lại", "Tích luỹ".

## Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| A1 | Chạy, dừng, đặt lại; ba tốc độ; lặp; tích luỹ; cửa sổ và bước đúng công thức của Auspice; hết lượt không lặp thì trả khoảng ngày cũ | vitest, e2e |
| A2 | URL có `animate=` đúng định dạng và không có `dmin`, `dmax` khi chạy; mở link có `animate` thì tự chạy; tham số hỏng bị bỏ | vitest, e2e |
| A3 | Địa chỉ không bị ghi lại mỗi nhịp; tần suất và đa dạng không tính lại khi chạy, cập nhật sau khi dừng | e2e |
| A4 | Kéo thanh trượt thì dừng animation và đặt khoảng ngày; cây không có ngày thì không có điều khiển | vitest, e2e |
| A5 | Main thread bận mỗi nhịp không quá 30 ms ở cây 35 nghìn tip | đo ở P42 |
| A6 | Mutation check; ảnh 1280 và 390 px khi đang chạy | script |

## Quyết định khi làm

- **Nhãn tip không bị ẩn khi chạy** (plan định ẩn): nhãn tip chỉ hiện khi đã phóng đủ lớn và cây vẽ trong worker (P33), nên chưa thấy lý do; số đo ở P42 sẽ cho biết có cần không.
- **Biểu đồ tần suất và panel đa dạng "giữ hình" bằng `hold` của `useDebounced`.** Nhịp 50 ms ngắn hơn khoảng chờ 500 ms, nên riêng khoảng chờ cũng đã không cho hai panel tính lại khi đang chạy; `hold` ghi rõ ý đó. Vì vậy mutant "bỏ `hold`" là mutant tương đương, không đưa vào danh sách.
- **Bản đồ và legend vẫn đếm theo từng nhịp**, như Auspice; số đo ở P42 (A5).
- **Link có `animate` mà ngày nằm ngoài khoảng của cây vẫn chạy** (cửa sổ chỉ không có mẫu nào); Auspice bỏ tham số đó. Ngày hỏng hay đầu không trước cuối thì bỏ, như Auspice.
- **Lặp và tích luỹ đổi được giữa chừng** (như Auspice đọc lại chúng ở mỗi nhịp); tốc độ thì bị khoá khi đang chạy.
- Thanh trượt nằm trong mục "Khoảng ngày lấy mẫu" của thanh bên, trên hai ô ngày; nút "Chạy theo thời gian" thay cho "Play".

## Kết quả (2026-10-27)

| # | Kết quả |
|---|---|
| A1 | Đạt: vitest `state/animation.test.ts` (cửa sổ 7,5%, bước theo cả khoảng ngày của cây và thời lượng, ba tốc độ, tích luỹ, chạy tiếp tới điểm cuối cũ, lặp, hết lượt); e2e `animation.spec.ts` (chạy, dừng, đặt lại; lượt không lặp tự hết và trả `dmin=2018-01-01`) |
| A2 | Đạt: vitest `view.test.ts` (`animate=…` đi và về, không có `dmin`, `dmax` khi chạy, năm dạng hỏng bị bỏ, thời lượng hỏng thành 30 s); e2e (URL khi chạy; link có `animate` tự chạy với đúng lặp, tích luỹ, tốc độ) |
| A3 | Đạt: e2e (trong 2 giây, tức 40 nhịp, `history.replaceState` được gọi không quá 2 lần; địa chỉ không đổi giữa các nhịp; biểu đồ tần suất `aria-busy` khi chạy và tính lại sau khi dừng) |
| A4 | Đạt: e2e (kéo thanh trượt hay gõ ngày thì dừng; hai đầu không vượt qua nhau; thanh trượt và ô ngày cùng một ngày); vitest `dates.test.ts` (`dateExtent` là `null` khi không có ngày nào hay mọi tip cùng một ngày, và khi đó không có điều khiển) |
| A5 | Đạt (P42): một nhịp ở cây 35 nghìn tip bận main thread 6,4 ms (nhiều nhất 6,9), 100 nghìn tip 8,1 ms, DENV1 5,4 ms; `do-dac/results/P42-do-lai/README.md`. Nhãn tip và bản đồ vẫn cập nhật mỗi nhịp, không cần bỏ |
| A6 | Đạt: mutation 17/17 (`do-dac/scripts/mutation/mutants_p40.py`, danh sách `mutants_p40_list.py`, mọi mutant biên dịch được, `kiem_bien_dich_p40.py`); ảnh 1280 và 390 px ở `do-dac/results/P40-animation/anh/` |

Lượt mutation đầu có một mutant sống sót: ghi cửa sổ hiện tại vào `animate` (U03). Test link dùng chế độ tích luỹ, nên đầu trái đứng yên và địa chỉ không đổi. Đã thêm kiểm "địa chỉ không đổi giữa các nhịp" vào test không tích luỹ; lượt sau bắt được.

Bộ test: vitest 611; typecheck, lint sạch; `npm run e2e` 101 passed; `npm run e2e:web` 109 passed (cả hai với `--workers=1`). Backend không đổi.

## Điều cần biết

- **Link có `animate` bật chạy trước khi cây tải xong.** Bản đầu dừng ngay vì lúc đó chưa có khoảng ngày; nay hook chờ tới khi có cây. Test "link có `animate` tự chạy" hỏng trước khi sửa.
- **Nhãn của thanh trượt không được chứa "Từ ngày", "Đến ngày":** Playwright khớp nhãn theo chuỗi con, nên bốn test cũ dùng `getByLabel("Từ ngày")` khớp cả thanh trượt. Nhãn nay là "Kéo ngày bắt đầu", "Kéo ngày kết thúc".
- **Số nhịp của một lượt có thể lệch một do sai số dấu phẩy động** khi điểm cuối rơi đúng vào một nhịp; test chọn điểm cuối không tròn.
