# Viewer: giao diện gọn (Phase 43)

Yêu cầu ngày 2026-10-27: bản đồ vừa khung (không cuộn trong vùng bản đồ), bỏ các dòng chú thích trên giao diện, nhìn chung giống một ứng dụng làm việc chuyên nghiệp hơn. Không đổi chức năng, không đổi trạng thái trên URL, không thêm dependency.

## Objective

Ở màn hình máy tính (1280 × 800 trở lên), khi mở đủ cây, bản đồ, tần suất và đa dạng, mọi panel nằm trọn trong khung của nó: không panel nào có thanh cuộn, bản đồ thấy cả nước. Chữ giải thích không còn chiếm chỗ thường trực; ai cần thì mở nút ⓘ cạnh tiêu đề, như các nút ⓘ của Auspice. Thông báo trạng thái (lỗi, đang tải, tip tạm bị bộ lọc che, cảnh báo của workflow) vẫn hiện như cũ.

## Thiết kế

### Khung chung

- Thanh trên cùng một dòng, cao ≤ 48 px ở 1280 px và ở 390 px: tên ứng dụng, đường dẫn "Bộ dữ liệu" khi đang xem cây, bên phải là tài khoản và nút ngôn ngữ (VI, EN). Khẩu hiệu của ứng dụng bỏ khỏi thanh trên, chỉ còn ở tiêu đề tab và trang danh sách.
- Panel nào cũng có một dòng đầu cao như nhau (tiêu đề, điều khiển của panel, nút ⓘ), phần thân lấp phần còn lại.

### Nút ⓘ (`components/InfoTip.tsx`)

- Một nút nhỏ có tên "Giải thích: <tiêu đề>" (`aria-expanded`, `aria-controls`); bấm thì mở một hộp chữ neo dưới nút, bấm lần nữa, bấm ra ngoài hay Esc thì đóng. Mở một hộp thì hộp khác đang mở đóng lại.
- Chữ chuyển vào các nút ⓘ (trước đây là đoạn văn thường trực):

| Chỗ | Chữ |
|---|---|
| Thanh bên, dưới tên dataset | byline (workflow, người duy trì, ngày dựng, nguồn dữ liệu), ghi chú cây dồn mẫu vào Việt Nam, lời cảm ơn và số nhóm tác giả |
| "Tô màu theo" | "Bấm vào một giá trị để chỉ xem…" |
| Cảnh báo nơi chốn suy luận | còn một dòng ngắn luôn hiện; câu đầy đủ trong ⓘ |
| Tip tạm (thanh bên) | ghi chú hình thoi rỗng, nét đứt |
| Bản đồ | câu số mẫu xếp được theo địa bàn, ghi chú "màu theo số trình tự", ghi chú bộ 34 hay 63 đơn vị, cách bấm để lọc |
| Tần suất | "Ước lượng của workflow…" |
| Đa dạng | "Bấm một thanh để tô…", hay "Đang tính trên mọi mẫu…" |
| Cây | hướng dẫn thao tác (nút "Cách dùng" cũ) |

- Thanh bên dưới tên dataset chỉ còn một dòng tóm tắt: số mẫu trên cây, số và tỉ lệ mẫu Việt Nam, khoảng năm lấy mẫu; cộng dòng "Đang hiện N trong M mẫu" như cũ.

### Cây

- Hàng nút của cây là một dải nút biểu tượng (phóng to, thu nhỏ, xem cả cây, phóng vào phần đang lọc, cách dùng; chép liên kết, tải về), mỗi nút giữ tên cũ ở `aria-label` và `title`. Ở 1280 px, hàng nút nằm trên một dòng.

### Bản đồ

- Thân panel là một khung `flex: 1; min-height: 0`; SVG lấp khung theo cả hai chiều và giữ tỉ lệ (`preserveAspectRatio="xMidYMid meet"`), nên thấy cả nước dù panel thấp.
- Thang màu nằm đè ở góc dưới trái của khung, ghi công đường biên một dòng chữ nhỏ ở góc dưới phải (giấy phép CC BY-IGO cần ghi công).
- Dòng đầu: tiêu đề, cấp địa bàn (Miền, Vùng, Tỉnh), khi xem theo tỉnh thì chọn bộ 34 hay 63 đơn vị, nút "Bản đồ / Danh sách", nút ⓘ. Danh sách địa bàn có mẫu (bấm để lọc) thay chỗ của bản đồ khi chọn "Danh sách"; danh sách dài thì chỉ danh sách cuộn.
- Câu tóm tắt số mẫu xếp được theo địa bàn rút thành một dòng ngắn ở đáy khung ("858 / 1.495 mẫu Việt Nam có địa bàn"), vẫn `aria-live`.

### Tần suất và đa dạng

- Chữ chú thích dưới biểu đồ chuyển vào ⓘ. Biểu đồ lấp phần còn lại của panel.
- Panel đa dạng: ba ô "Từ vị trí", "Đến vị trí", "Vị trí" (cho người dùng bàn phím) nằm trong mục "Nhập vị trí" thu gọn; mở ra thì đè lên biểu đồ, không đẩy panel dài ra.

### Trang danh sách dataset

- Bỏ đoạn giới thiệu; mỗi nhóm mầm bệnh là một bảng: tên dataset (link), số mẫu, ngày dựng. Cả dòng bấm được.

### Màn hình hẹp (≤ 760 px)

- Giữ xếp chồng như cũ; trang không cuộn ngang; thanh trên cùng một dòng.

## Tiêu chí nghiệm thu

| ID | Tiêu chí | Kiểm |
|---|---|---|
| G1 | 1280 × 800 và 1440 × 900, mở cây, bản đồ, tần suất, đa dạng: `.context` và mỗi panel ở `.bottom` có `scrollHeight ≤ clientHeight + 1`; hình bản đồ nằm trọn trong khung `.map__frame`; mở hai biểu đồ hay thu nhỏ cửa sổ sau khi bản đồ đã vẽ thì hình co theo | e2e `compact.spec.ts` |
| G2 | Không đoạn chú thích tĩnh nào hiện khi mới mở viewer; bấm ⓘ thì thấy chữ, Esc hay bấm ra ngoài thì đóng; mở hộp khác (cả bằng bàn phím) thì hộp cũ đóng | e2e `compact.spec.ts` (dự án không có jsdom nên không có test component) |
| G3 | Hàng nút của cây trên một dòng ở 1280 px; mọi nút giữ tên cũ | e2e |
| G4 | Thanh trên cùng cao ≤ 48 px ở 1280 và 390 px; không cuộn ngang ở 390 px | e2e |
| G5 | Danh sách địa bàn: chọn "Danh sách" thì thấy, bấm một dòng thì lọc như trước | e2e `map.spec.ts` |
| G6 | Trang danh sách: bảng theo mầm bệnh, không đoạn giới thiệu | e2e `viewer.spec.ts` |
| G7 | Mọi e2e cũ qua (chỉ đổi cách tìm phần tử, không đổi điều được kiểm); URL không đổi | `npm run e2e`, `e2e:web` |
| G8 | Mutation đủ; ảnh 1280, 1440, 390 px | script |

## Kết quả (2026-10-27)

| ID | Kết quả |
|---|---|
| G1 | đạt: 1280 × 800 và 1440 × 900 không panel nào cuộn, hình bản đồ trong khung; cột co lại thì hình co theo |
| G2 | đạt |
| G3 | đạt: bảy nút biểu tượng trên một dòng |
| G4 | đạt: thanh trên cao 44 px ở 1280 và 390 px; không cuộn ngang |
| G5 | đạt (`map.spec.ts` B2, B8 đi qua chế độ "Danh sách") |
| G6 | đạt |
| G7 | đạt: `npm run e2e` 114 passed, `npm run e2e:web` 122 passed (106 và 114 test cũ cộng 8 test mới của `compact.spec.ts`) |
| G8 | mutation 13/13 mutant có hiệu lực bị bắt (`do-dac/scripts/mutation/mutants_p43.py`); ảnh `do-dac/results/P43-giao-dien/anh/` |

Test cũ phải sửa (chỉ cách tìm phần tử, không đổi điều được kiểm): byline, ghi chú chọn mẫu, cảnh báo nơi chốn suy luận, ghi chú tip tạm và hướng dẫn của cây nay mở từ nút ⓘ (`frame.spec.ts`, `submission.spec.ts`); câu tóm tắt của bản đồ đổi sang dạng ngắn, câu đầy đủ trong ⓘ (`map.spec.ts`, `submission.spec.ts`); danh sách địa bàn ở chế độ "Danh sách" (`map.spec.ts`); hàng nút biểu tượng không còn cao lên khi đổi sang tiếng Anh (`viewer.spec.ts`).

## Điều cần biết

- Nút ⓘ có tên "Giải thích" cho trình đọc màn hình, còn "Giải thích: <tiêu đề>" nằm ở `title`. Ghi tiêu đề vào `aria-label` thì `getByLabel("Tô màu theo")` của Playwright khớp cả ô chọn lẫn nút (khớp chuỗi con) và nhiều test cũ hỏng; test tìm nút ⓘ bằng `getByTitle`.
- Hộp ⓘ gắn vào `body` (portal, `position: fixed`): panel có `overflow: hidden` không cắt được nó.
- Hộp ⓘ đi theo nút khi trang hay thanh bên cuộn, chỉ đóng khi nút ra khỏi màn hình. Bản đầu đóng hộp ở mọi lần cuộn: trình duyệt (và Playwright) cuộn để đưa nút vào tầm nhìn, sự kiện cuộn tới ngay sau cú bấm và hộp đóng ngay khi vừa mở; e2e `submission.spec.ts` hỏng chập chờn vì vậy.
- Bấm chuột vào nút ⓘ thứ hai đã tính là "bấm ra ngoài" hộp thứ nhất, nên quy tắc một hộp một lúc chỉ thấy được khi mở bằng bàn phím; test G2 mở hộp thứ hai bằng Enter.
- Test "hình nằm trong khung" phải so với `.map__frame`, không phải với cả cột: mutant phóng hình theo chiều lớn hơn làm hình tràn 41 px (bị cắt) mà vẫn nằm trong cột.
- `min-height: 0` trên `.map__frame` là thừa: phần tử flex có overflow khác `visible` có cỡ tối thiểu tự động bằng 0.
