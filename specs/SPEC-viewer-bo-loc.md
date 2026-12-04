# Bộ lọc của viewer: mẫu ngoài nước nhà, mẫu không rõ tỉnh, kiểu gen, một mẫu lẻ (Phase 77)

Đặc tả này nối tiếp `SPEC-viewer-ban-do-tron.md` (bản đồ biểu đồ tròn, Phase 47), `SPEC-viewer-cum-dich.md` (bộ lọc
theo cột) và `SPEC-viewer-du-nhap-dot-bien.md` (tô theo kiểu gen). Nó sửa ba chỗ mà review lần ba chỉ ra: mẫu không
xếp được vào tỉnh biến mất khỏi bản đồ mà không nói rõ (#10), bộ lọc theo kiểu gen chết lặng khi đổi cách tô màu
(#11), và nút "Chỉ giữ mẫu này" ở kết quả tìm chỉ nhảy tới mẫu chứ không lọc.

## Objective

Mọi mẫu đang hiện trên cây đều đếm được ở đâu đó trên bảng bản đồ, và mọi bộ lọc người xem đặt được đều có tác dụng
thật, giữ được trên URL và bỏ được.

## Thiết kế

### 1. Hai nhóm mẫu không nằm trên bản đồ (#10)

`placeTips` (`map/placement.ts`) trả `-1` cho mọi tip không xếp được vào địa bàn ở cấp đang xem, nên `makePies` và
`countAreas` bỏ qua chúng. Hai nhóm rất khác nhau bị trộn vào mã `-1` đó:

| Nhóm | Là gì | Trước Phase 77 |
|---|---|---|
| Ngoài Việt Nam | mẫu **biết chắc** của một nước khác (phần lớn cây là mẫu như vậy) | không đếm ở đâu trên bảng bản đồ |
| Không rõ nơi | mẫu của nước nhà chỉ phân giải tới vùng hay không phân giải được, **cộng** mẫu không có giá trị ở cột quốc gia | chỉ một câu trong hộp ⓘ, không bấm được |

Phân biệt hai nhóm bằng `foreignMask` (cột quốc gia so với `homeCountry` của dataset), anh em với `homeMask` mà
`coverage` đã dùng: `homeMask` hỏi "có phải nước nhà không", `foreignMask` hỏi "có **chắc** là nước khác không", nên
mẫu không có giá trị ở cột quốc gia không bị khẳng định là mẫu nước ngoài. Vì vậy dải thứ hai tên là **"Không rõ
nơi"** chứ không phải "Không rõ tỉnh": nó gồm cả mẫu không biết nước. Panel bản đồ có thêm **hai dải** dưới hình
(hiện ở cả chế độ "Bản đồ" và "Danh sách"):

- **Ngoài Việt Nam** (`t("mapOutside")`): một biểu đồ tròn theo đúng cách tô đang dùng, dựng bằng `makePies` với một
  "địa bàn ảo" thêm vào, nên lát và màu trung bình (cột số) tính cùng một đường với các tỉnh.
- **Không rõ nơi** (`t("mapNoPlace")`): số mẫu còn lại không xếp được vào cấp đang xem.

Dải nào không có mẫu nào thì không hiện (cây sởi, cây SARS-CoV-2 toàn cầu không có cột địa bàn thì cả panel không
có).

Cả hai **bấm để lọc**, bấm lại để bỏ, như một địa bàn.

Bộ lọc mới `Filters.place` (`"foreign" | "unplaced" | null`) chứ không phải một `MapArea` giả: `placeTips` chỉ biết mã
địa bàn, còn hai nhóm này được định nghĩa bằng cột quốc gia và bằng việc *không* xếp được, nên mặt nạ của chúng tính ở
`map/placement.ts` (`placeMask`) rồi giao với mặt nạ của `tipMask`, đúng đường mà `Filters.area` đã đi.

`place` và `area` **loại nhau**: chọn một dải thì bỏ địa bàn đang chọn, và ngược lại. Giao của hai bộ lọc này luôn
rỗng (một tip xếp được vào một tỉnh thì không phải là "không rõ tỉnh" hay "ngoài nước nhà"), nên giữ cả hai chỉ cho ra
cây trống.

URL: `place=<nhóm>:<cấp>` (`place=foreign:macro`, `place=unplaced:vn63`), cùng khuôn với `area=<cấp>:<mã>,…`
(`state/view.ts`). Cấp được ghi cả với `foreign` vì một dải chỉ có nghĩa ở một cấp ("không rõ nơi" ở cấp miền là một
tập khác ở cấp tỉnh), nên `applyRequest` mở lại bản đồ ở đúng cấp ấy (`setMapGrain`, `setProvinceSet`).

Số cộng lại: Σ (mẫu của các địa bàn) + (ngoài Việt Nam) + (không rõ nơi) = số tip đang hiện, kể cả tip tạm (M1).

### 2. Bộ lọc theo kiểu gen không chết lặng (#11)

Cột kiểu gen (`gt-<gen>_<vị trí>`) không có trong bản publish: nó được dựng từ đột biến của cây
(`tree/genotype.ts`), và `useDatasetColumns` chỉ dựng cột của **khoá đang tô màu**. Khi người xem lọc theo kiểu gen
rồi đổi cách tô, cột rời khỏi `columns`, nên `tipMask` bỏ qua bộ lọc đó (`filter.ts`: `if (!column) continue`) và
`viewOfStore` bỏ nó khỏi URL — bộ lọc còn trong store, còn hiện ở chip, mà không lọc gì.

Chọn **giữ cột kiểu gen đang bị lọc dù không tô theo nó**, như Auspice (ở Auspice, genotype là một "coloring" dựng
sẵn và bộ lọc của nó không phụ thuộc màu đang tô). Cách còn lại — xoá bộ lọc khi đổi màu — làm mất trạng thái người
xem vừa đặt và làm link có `f_gt-…` không tái lập được.

Cụ thể: `useDatasetColumns` dựng cột cho **hợp** của khoá đang tô và các khoá lọc đọc được thành kiểu gen; cần đột
biến của cây nên URL có `f_gt-…` cũng xin `mutations` như khi tô theo kiểu gen. Gen hay vị trí cây không có thì bộ lọc
đó bị bỏ (như cách tô về mặc định, `useRestoreView`).

### 3. "Chỉ giữ mẫu này" ở kết quả tìm

Nút hiện có ở `components/Search.tsx` chỉ gọi `focusTip` (chọn và phóng tới mẫu). Thêm nút **"Chỉ giữ mẫu này"** đặt
bộ lọc `Filters.names`: danh sách **mã nội bộ** (`tree.tipNames`), vì mã nội bộ là thứ ổn định giữa các bản publish
và đã nằm trên URL ở `/t/S…` của mẫu đang chọn. Bấm nhiều mẫu thì cộng vào danh sách (mỗi mẫu một chip bỏ được).

`tipMask` lọc theo danh sách này như một cột: bảng tra `Set` tên, một vòng lặp trên `tree.tipNames`. URL: `only=<mã>`
(nhiều mã cách nhau bằng dấu phẩy, mã hoá như các danh sách khác).

Mã nội bộ không có trong cây đang mở (bản publish mới, dataset khác) thì bỏ mã đó; không mã nào còn thì bỏ cả bộ lọc,
để link cũ không cho cây trống.

## Tiêu chí nghiệm thu

| # | Tiêu chí |
|---|---|
| M1 | Σ mẫu của các địa bàn + "Ngoài Việt Nam" + "Không rõ nơi" = số tip đang hiện (cả tip tạm), ở mọi cấp bản đồ |
| M2 | Bấm "Không rõ nơi" và "Ngoài Việt Nam" lọc đúng tập mẫu, bấm lại bỏ lọc; chọn dải thì bỏ địa bàn đang chọn và ngược lại; link mở lại bản đồ ở đúng cấp |
| M3 | Lọc theo kiểu gen vẫn lọc sau khi đổi cách tô màu, vẫn nằm trên URL, và round-trip URL có test |
| M4 | "Chỉ giữ mẫu này" lọc đúng một mẫu, ghi vào URL, round-trip được; mã không có trong cây thì bị bỏ |
| M5 | Ảnh 1280 px và 390 px cho cả ba (bản đồ có hai dải, chip lọc kiểu gen khi đang tô theo cột khác, chip một mẫu) |
| M6 | Không panel nào chậm thêm quá 10% ở DENV1 (dải thêm hai nhóm vào mỗi lần dựng biểu đồ) |

## Quyết định khi làm

| Chỗ | Chọn | Vì sao |
|---|---|---|
| Tên dải thứ hai | "Không rõ nơi" (không phải "Không rõ tỉnh") | nó gồm cả mẫu không có giá trị ở cột quốc gia, không chỉ mẫu Việt Nam thiếu tỉnh |
| Mẫu không biết nước | vào "Không rõ nơi" | không biết thì không khẳng định là mẫu nước ngoài |
| `place` và `area` | loại nhau, đặt cái này thì bỏ cái kia | giao của hai bộ lọc luôn rỗng, giữ cả hai chỉ cho cây trống |
| Cấp trên URL | `place=<nhóm>:<cấp>`, và link mở lại bản đồ ở cấp ấy | không thì bảng bản đồ và cây đang lọc nói hai chuyện khác nhau |
| #11 | giữ cột kiểu gen đang bị lọc, không xoá bộ lọc khi đổi màu | như Auspice; link có `f_gt-…` tái lập được |
| Khoá kiểu gen của URL | cột kiểu gen dựng từ **hợp** của khoá đang tô và khoá lọc của store **và của URL** | lúc mở trang store còn rỗng: không đọc khoá của URL thì cột và bộ lọc chờ nhau, link không bao giờ áp được |
| "Chỉ giữ mẫu này" | lọc theo **mã nội bộ** (`tree.tipNames`), URL `only=` | mã nội bộ ổn định giữa các bản publish, đã dùng ở `/t/S…` |
| Mã không có trong cây | bỏ mã đó; không còn mã nào thì bỏ cả bộ lọc | link cũ không cho cây trống |

## Kết quả

Đo trên stack phát triển, cây DENV1 thật (`/dengue/denv1/genome`, 1.703 tip, 1.494 mẫu Việt Nam).

| # | Tiêu chí | Kết quả |
|---|---|---|
| M1 | Σ địa bàn + hai dải = tip đang hiện | **Đạt.** Ở cấp miền: 857 + 209 + 637 = 1.703; ở cấp tỉnh (bộ 63): 173 + 209 + 1.321 = 1.703. e2e kiểm cả bốn cấp (miền, vùng, bộ 34, bộ 63) |
| M2 | Dải lọc đúng, bỏ được, loại nhau với địa bàn | **Đạt.** `place=foreign:macro` còn 209 tip, `place=unplaced:vn63` còn 1.321; bấm lại về 1.703; chọn địa bàn thì chip dải mất và `place=` rời URL; link `place=unplaced:vn63` mở bản đồ ở bộ 63 |
| M3 | Lọc kiểu gen còn tác dụng sau khi đổi cách tô | **Đạt.** `gt-E_160=I` giữ 2 tip khi tô theo kiểu gen và vẫn 2 tip sau khi đổi sang `country`; URL thành `?c=country&f_gt-E_160=I` và mở lại cho đúng 2 tip |
| M4 | "Chỉ giữ mẫu này" | **Đạt.** Một mẫu (`only=S0022160`, chip "Mẫu: DENV1/VIETNAM/2008/BID-V1937"); mở lại link cho đúng mẫu đó; bỏ chip về 1.703; `only=S0000000` (mã cây không có) bị bỏ, cây không trống |
| M5 | Ảnh 1280 px và 390 px | **Đạt.** `do-dac/results/P77-bo-loc/anh/` (6 cảnh × 2 bề rộng); tràn ngang 0 ở cả hai bề rộng, `pageerror` rỗng |
| M6 | Panel không chậm thêm quá 10% | **Đạt.** Phần thêm của hai dải (cùng dữ liệu, cùng tiến trình, 2.000 tip, 63 địa bàn, trung vị 400 lượt): đổi màu hay đổi bộ lọc **+0,010 ms** (0,032 → 0,042), đổi cấp bản đồ **+0,181 ms** (dựng lại mặt nạ nước và mảng dải). Trong trình duyệt, một lần cập nhật panel trên DENV1 là 19,1 ms (đổi màu), 29,5 ms (đổi cấp), 47,7 ms (bấm dải, lọc cả cây), không long task nào — phần thêm là **0,05%** và **0,6%** |

Kiểm chứng (Git Bash và PowerShell, Node 24 portable):

- `vitest` **922 passed** (75 file); `tsc --noEmit`, ESLint, Prettier sạch; backend không đổi nên không chạy pytest.
- `npm run e2e` **186 passed / 1 skipped**; `npm run e2e:web` **195 passed / 1 skipped** (`--workers=1`).
- Mutation **29/29 bị bắt** (`do-dac/scripts/mutation/mutants_p77.py`, `mutants_p77_list.py`); `git diff` sau đó chỉ còn thay đổi của phase này.
- Ảnh và số đo: `do-dac/results/P77-bo-loc/` (`anh/ket-qua.json`, `m6.json`, `m6-panel.json`).

## Điều cần biết

- **Hai dải dùng chỉ số ngay sau các địa bàn** (`bandIndex`), nên `countAreas` và `makePies` dùng được nguyên vẹn;
  đổi `bandCount` mà quên `bandOfTip` thì dải thứ hai rơi ra ngoài mảng và biến mất im lặng (mutant P22).
- **Mặt nạ của dải không tính trong `tipMask`**: nó cần hình học của bản đồ, nên tính ở `map/placement.ts` rồi giao
  vào `tipVisible` (`components/useTipVisible.ts`, tách khỏi `OpenDataset.tsx` vì file ấy chạm trần 600 dòng của
  `size.test.ts`).
- **Cột kiểu gen phải dựng từ cả khoá lọc của URL**: `OpenDataset` truyền `filterKeys` gồm `filters.values` *và*
  `request.filters`. Bỏ phần URL đi thì link có `f_gt-…` treo mãi (cột chờ bộ lọc, bộ lọc chờ cột).
- **Dải và địa bàn loại nhau ở store**, không ở giao diện: `togglePlace`/`setPlace` xoá `area`, `toggleArea`/`setArea`
  xoá `place`. Thêm một đường đặt bộ lọc mới thì phải giữ luật này.
- Nút "Chỉ giữ mẫu này" có ở **cả hai danh sách kết quả tìm** (theo tên và theo giá trị cột); e2e kiểm cả hai, vì
  mẫu đầu danh sách đôi khi trùng mẫu đang bấm nên một mutant lệch chỉ số mới lộ ra.
