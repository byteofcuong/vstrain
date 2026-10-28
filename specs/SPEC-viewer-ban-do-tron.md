# Bản đồ biểu đồ tròn theo màu đang tô (Phase 47)

## Objective

Bản đồ của Auspice vẽ mỗi nơi chốn là một **biểu đồ tròn chia theo màu đang tô**, cỡ theo số mẫu. Người xem thấy ngay kiểu gen hay nhánh nào có ở đâu. Bản đồ của viewer (từ M5) chỉ tô mỗi miền, vùng, tỉnh theo **số mẫu**. Muốn biết thành phần thì phải lọc rồi đọc legend. `SPEC-parity.md` ("Rà soát lại theo mã Auspice 3.0") ghi đây là chỗ khác lớn nhất. Người dùng chọn làm mục này trước (2026-10-28).

## Theo Auspice 3.0 (`repos/core/auspice/src/components/map/`)

- **Khi nào là biểu đồ tròn** (`map.js`, `pieChart`): khi màu đang tô không liên tục. Tô theo màu liên tục (ngày) thì mỗi nơi là một hình tròn mang **màu trung bình** của các tip đang hiện ở đó (`getAverageColorFromNodes`, trung bình RGB).
- **Lát** (`mapHelpersLatLong.js`, `createOrUpdateArcs`): theo thứ tự các giá trị của legend, cộng một lát xám cuối cho tip không có giá trị. Góc của lát tỉ lệ với số tip đang hiện mang giá trị đó.
- **Bán kính** (`mapHelpers.js`):
  - `sqrt(count) × demeMultiplier`, với `demeMultiplier = 150 / sqrt(max(sqrt(visibleTips × nodeCount), 500))` (`util/globals.js`: `demeCountMultiplier` 150, `demeCountMinimum` 500);
  - `visibleTips` là số tip đang hiện của cả cây, `nodeCount` là số node;
  - bán kính tính bằng pixel trên màn hình.
- **Nét và nền:** `fill-opacity` 0,65, viền cùng màu với độ mờ 0,85.
- **Rê chuột** lên một biểu đồ: tip của nơi đó to lên trên cây (`updateTipRadii({ geoFilter })`).
- Khi màu đang tô trùng cấp địa lý của bản đồ, Auspice vẽ hình tròn một màu. Ở viewer mọi tip của một địa bàn đã mang cùng một giá trị, nên biểu đồ tròn tự thành một lát trọn vòng: không cần nhánh xử lý riêng.

## Thiết kế

- **Module thuần `map/pies.ts`.** Đầu vào: địa bàn của từng tip (`placeTips`), tip nào đang hiện, mã màu của từng tip theo cách tô (`tipCodes`, thứ tự legend, màu của từng mã), và màu của từng tip khi cách tô là liên tục. Tip tạm đang hiện được cộng vào bằng mã màu của chúng.
  - Tô theo cột: mã lấy từ `attributes` của tip tạm.
  - Tô theo ngày: khoảng của legend chứa ngày lấy mẫu.
  - Không có giá trị: lát xám.
- **Đầu ra:** mỗi địa bàn có mẫu đang hiện một hình gồm số mẫu, các lát (mã, số, màu, góc đầu, góc cuối) hoặc màu trung bình.
- **Hàm bán kính** theo công thức trên, đổi sang đơn vị của SVG bằng tỉ lệ hình đang vẽ.
- **`MapPanel.tsx`:**
  - chế độ **"Tròn"** (mặc định, như Auspice): nền địa bàn nhạt, biểu đồ đặt ở điểm `at` của địa bàn (đã có trong `vn-map.json`);
  - chế độ **"Mật độ"**: bản đồ tô theo số mẫu như trước;
  - lựa chọn "Tròn / Mật độ" nằm ở hàng công cụ của panel; URL `mapStyle=density` (mặc định không ghi);
  - lát vẽ bằng `<path>` tự tính, lát trọn vòng là `<circle>` (không có d3);
  - biểu đồ không nhận focus: địa bàn vẫn là nút bấm (lọc cây), như trước;
  - rê biểu đồ hay địa bàn: tooltip có tên, số mẫu và tối đa năm giá trị nhiều nhất; tip đang hiện của địa bàn đó to lên trên cây.
- **Chế độ "Danh sách"** thêm một dải màu nhỏ theo các lát, khi ở chế độ "Tròn".
- **Cây:**
  - cảnh vẽ (`tree/draw.ts`, `renderProtocol.ts`) có thêm mặt nạ `emphasisTips`, cạnh `emphasisCode` của legend: tip đang hiện có mặt nạ 1 được vẽ lại to như khi rê legend;
  - mặt nạ đi theo phần nặng của thông điệp, chỉ gửi khi đổi;
  - `DrawStats` thêm `tipsEmphasized`.

## Tiêu chí nghiệm thu

| ID | Tiêu chí | Kiểm |
|---|---|---|
| M1 | Lát và số đếm đúng: thứ tự legend, lát xám cho tip không có giá trị, chỉ tip đang hiện, cộng tip tạm đang hiện; góc các lát cộng lại đúng một vòng | vitest `map/pies.test.ts` |
| M2 | Bán kính theo công thức của Auspice (số đo trên một ví dụ tính tay); cỡ trên màn hình không đổi khi khung bản đồ co giãn | vitest + e2e |
| M3 | Lọc cây thì biểu đồ đổi theo (số mẫu, lát) | e2e `map.spec.ts` |
| M4 | Đổi cách tô thì lát đổi màu và đổi số lát | e2e |
| M5 | Tô theo ngày: mỗi địa bàn là một hình tròn một màu (màu trung bình) | vitest + e2e |
| M6 | Rê biểu đồ: tip của địa bàn to lên trên cây (`tipsEmphasized` bằng số tip đang hiện của địa bàn trong khung nhìn); rời chuột thì hết | vitest `draw` + e2e |
| M7 | `mapStyle=density` cho bản đồ cũ; chuyển chế độ ghi lên URL; mọi test bản đồ cũ qua ở chế độ "Mật độ" hoặc không phụ thuộc chế độ | e2e |
| M8 | Ở 35 nghìn tip, lọc và đổi màu vẫn bận main thread ≤ 100 ms (harness P42) | `do_viewer_p42.mjs` |
| M9 | Ảnh 1280 và 390 px: biểu đồ tròn theo kiểu gen (genotype), theo nước, theo ngày | ảnh |

## Kết quả (2026-10-28)

| ID | Kết quả |
|---|---|
| M1 | đạt: `map/pies.test.ts`; e2e `map-pies.spec.ts` so lát của từng tỉnh (cấp 63 tỉnh) với các file cột của bản publish; hình lớn vẽ trước, hình nhỏ nằm trên |
| M2 | đạt: công thức của Auspice tính tay (205 mẫu, 1.700 tip, 3.399 node ra 43,8 px); e2e đo bán kính trên màn hình ở hai cỡ cửa sổ |
| M3 | đạt (lọc theo genotype) |
| M4 | đạt (theo nước rồi theo genotype) |
| M5 | đạt: tô theo ngày cho mỗi tỉnh một hình tròn màu trung bình |
| M6 | đạt: rê biểu đồ Khánh Hòa thì `tipsEmphasized` = 169, đúng số mẫu đang hiện của nó; rời chuột thì về 0 |
| M7 | đạt: `mapStyle=density`; mọi test bản đồ cũ (`map.spec.ts`) qua ở chế độ mặc định mới |
| M8 | xem dưới |
| M9 | ảnh `do-dac/results/P47-bieu-do-tron/anh/` (genotype theo miền và theo tỉnh, nước theo vùng, ngày theo tỉnh, rê chuột, mật độ, 390 px) |

**M8.** Dataset tổng hợp 35 nghìn tip không có cột địa danh, nên trên nó bản đồ không hiện và phép đo không chạm tới biểu đồ tròn. Vì vậy đo trên DENV1 (1.705 tip, có bản đồ, mặc định ở chế độ tròn) bằng harness P42 qua nginx, 5 lần, rồi so với P42:

| Thao tác | P42 | P47 |
|---|---:|---:|
| Đổi cột màu, bận main thread trung vị | 15,6 ms | 16,9 ms |
| Lọc theo giá trị | 15,7 ms | 15,0 ms |
| Lọc theo ngày | 9,1 ms | 9,2 ms |
| Animation, tổng bận trong 3 giây | 318,8 ms | 498,4 ms |
| Animation, task dài nhất | 6,5 ms | 17,9 ms |

Trong animation, mỗi nhịp tính và vẽ lại các biểu đồ tròn, nên một nhịp bận khoảng 8,3 ms thay vì 5,3 ms. Ngưỡng A5 là 30 ms mỗi nhịp, nên vẫn đạt. Số liệu: `do-dac/results/P47-bieu-do-tron/do/`.

Kiểm chứng (mã cuối): `npm test` 671 passed; typecheck, lint sạch; `npm run e2e` 128 passed; `npm run e2e:web` 137 passed (cả hai với `--workers=1`). Backend không đổi. Mutation: 14/14 bị bắt (`do-dac/scripts/mutation/mutants_p47.py`; bản đầu của P08 bị bắt giả vì mã mutant không biên dịch, đã viết lại). Không mời reviewer (chỉ giao diện).

## Điều cần biết

- Bán kính tính bằng pixel trên màn hình như Auspice, nên trên điện thoại (bản đồ hẹp) hình tròn trông lớn so với bản đồ, và ở cấp miền hình Miền Nam (685 mẫu DENV1) phủ ra ngoài mép đất liền. Đây là cách Auspice vẽ; M2 kiểm đúng điều đó.
- Hầu hết mẫu Việt Nam của DENV1 thuộc DENV1/I, nên biểu đồ theo genotype thường chỉ một màu; tô theo nước hay theo ngày cho thấy rõ hơn.
- Biểu đồ không nhận focus và mang `aria-hidden`: địa bàn bên dưới vẫn là nút bấm với tên và số mẫu, như trước, nên đọc bằng bàn phím và trình đọc màn hình không đổi.
- Tip tạm tô theo genotype nhiều vị trí (`gt-…`) không có giá trị trong `attributes`, nên vào lát xám.
