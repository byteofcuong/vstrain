# Viewer: bố cục "Lai", panel tần suất và đa dạng theo Auspice (Phase 39)

Trạng thái: **đặc tả** (2026-10-27). Plan: `do-dac/bao-cao/PLAN-P38-P42-TINH-NANG.md`. Không đổi dữ liệu publish, không đổi khoa học.

## Objective

Tới P38, bản đồ, tần suất và đa dạng xếp chồng trong một cột phải rộng `min(29rem, 44%)`; hình tần suất cao 200 đơn vị, hình đa dạng 140 px, nên chúng nhỏ so với cây và khó đọc. Hai panel đó cũng chỉ làm một phần những gì panel cùng tên của Auspice làm. Người dùng chốt ngày 2026-10-27:

- **Bố cục "Lai"** ở màn rộng: cây (khoảng 60%) và bản đồ (khoảng 40%) cạnh nhau ở trên; tần suất và đa dạng cạnh nhau ở hàng dưới, mỗi cái một nửa; trang không cuộn.
- **Hai panel phụ vẽ và thao tác giống Auspice** (`auspice/src/components/frequencies/`, `auspice/src/components/entropy/`).
- **Panel đa dạng tính lại theo bộ lọc** như Auspice: entropy và số sự kiện trên các tip đang hiện.

## Thiết kế

### Bố cục

- `.stage` thành lưới. Cột: `3fr` (cây) và `2fr` (cột phải); hàng: cây chiếm phần còn lại, hàng dưới `clamp(220px, 36%, 440px)` (Auspice: tần suất và entropy cao 36% chiều cao).
- Cột phải (`.context`) chỉ còn bảng tip tạm đang chọn và bản đồ; không có cái nào thì cây chiếm cả chiều ngang. Chỉ có bảng tip tạm thì cột phải hẹp như trước (`min(22rem, 45%)`).
- Hàng dưới (`.bottom`) chỉ có khi tần suất hoặc đa dạng đang mở; cả hai thì mỗi cái một nửa, một thì chiếm cả hàng. Mỗi panel cuộn bên trong nó, trang không cuộn.
- Màn hẹp (≤ 760 px): như trước, cây ở trên, các panel xếp chồng bên dưới.
- `TreeCanvas` đo khung bằng `ResizeObserver` sẵn có, nên vẽ lại đúng cỡ khi panel mở hay đóng.

### Panel tần suất

- **Kích thước theo khung:** SVG rộng và cao đúng bằng khung đo được (`useSize`), không co giãn `viewBox`, nên chữ trên hình giữ cỡ. Lề như Auspice: trái 40, phải 10, trên 10, dưới 20.
- **Dải:** xếp chồng từ 0 (như Auspice làm tay, không `d3.stack`), **theo thứ tự legend đảo**: giá trị đầu của legend nằm trên cùng; dải "chưa gán" (`#ADB1B3`, tip có giá trị ngoài legend) ở trên cùng, như `getOrderedCategories` của Auspice. Độ mờ 0,85, rê vào thì 1.
- **Nhãn trên dải:** chữ trắng 14 px, ở mốc i đầu tiên mà dải dày hơn 15% giá trị lớn nhất ở cả mốc i và mốc i + 3, đặt tại mốc i + 1, giữa hai trung điểm của dải ở hai mốc đó (`frequencies/functions.js`).
- **Trục:** y 5 mốc dạng phần trăm; x theo lưới thời gian của Auspice (`computeTemporalGridPoints`): khoảng cách giữa hai mốc ít nhất 130 px, đơn vị năm, tháng hoặc ngày; nhãn `2021`, `2021-Mar`, `2021-Mar-15`.
- **Rê chuột:** mốc gần nhất; một đường dọc 4 px `rgba(55,55,55,0.9)` từ đỉnh tới đáy của dải đang rê; một ô chú thích nền `rgba(55,55,55,0.9)`, chữ trắng: "<cách tô>: <giá trị>", "Thời điểm: YYYY-MM-DD", "Tần suất: N%" (dưới 1% thì "<1%"). Ô neo theo nửa trái hay phải, nửa trên hay dưới của hình.
- **Chuẩn hoá:** lựa chọn "Chuẩn hoá tần suất" (mặc định bật) ở thanh bên. Tắt thì giá trị là phần của mọi tip đang tính, không chia lại cho 100% ở mỗi mốc. Như Auspice, không ghi lên URL.
- **Giữ của riêng webapp:** phạm vi "mẫu Việt Nam / mọi mẫu", danh sách số đọc được (`role=status`) và phím mũi tên, Home, End.
- **Tính lại theo tip đang hiện** sau 500 ms không đổi (Auspice: `updateFrequencyDataDebounced`).

### Panel đa dạng

- **Ba dải trong một SVG** đo theo khung:
  1. Thanh: trục y 4 mốc; thanh `#333`, vị trí đang chọn đỏ; rộng = số px của một nucleotide (×3 với amino acid) × 0,9, ít nhất 1,5 px.
  2. Gen (CDS) theo `meta.genomeAnnotations` của bản publish, màu xoay vòng `#60AA9E, #D9AD3D, #5097BA, #E67030, #8EBC66, #E59637, #AABD52, #DF4327, #C4B945, #75B681`, tên trắng khi đủ chỗ. Bản publish thiếu chú thích gen thì không có dải này.
  3. Dải điều hướng cả genome với vùng chọn kéo được: kéo chỗ trống để chọn vùng mới, kéo tay cầm để đổi một đầu, kéo trong vùng để dời; vùng chọn `#777` mờ 0,3. Thả tay thì ghi `gmin`, `gmax` lên URL (bỏ khi chọn cả genome).
- **Gen:** bấm một gen ở dải 2 hay 3 thì panel chuyển sang amino acid của gen đó và phóng vừa gen; nút "Về cả genome" trở lại nucleotide. Ô chọn gen giữ lại cho bàn phím.
- **Entropy hay số sự kiện:** hai nút dạng thẻ.
- **Rê chuột vào thanh:** ô chú thích như Auspice: nucleotide "Vị trí N" kèm bảng gen phủ vị trí đó (vị trí trong gen, codon), giá trị, "Bấm để tô cây theo kiểu gen; Shift + bấm để thêm hoặc bớt vị trí"; amino acid "Codon C của gen G" kèm các vị trí nucleotide. Rê vào gen: tên, độ dài, toạ độ.
- **Bấm thanh:** tô cây theo kiểu gen ở vị trí đó. **Shift + bấm:** thêm hoặc bớt vị trí vào cách tô hiện có, chỉ khi cùng gen (khác gen thì thay); khoá màu `gt-<gen>_<a,b,…>`, vị trí sắp tăng dần; giá trị kiểu gen ghép các allele bằng " / " (`setGenotype.js` của Auspice). Chọn vị trí ở nucleotide thì tự phóng tới `[nhỏ nhất − lề, lớn nhất + lề]`, lề 5% genome và không quá 1.000 nt, trừ khi vùng đang xem đã chứa chúng.
- **Tính lại theo tip đang hiện, trong worker tải dữ liệu.** Worker giữ đột biến và mảng `parent` của cây; với một gen và mặt nạ tip đang hiện:
  - số sự kiện = số đột biến hợp lệ ở vị trí đó trên các nhánh có ít nhất một tip đang hiện bên dưới;
  - entropy = Shannon (log tự nhiên) của phân bố trạng thái trên các tip đang hiện; tip không có đột biến nào ở vị trí đó mang trạng thái tổ tiên (trạng thái trước của đột biến hợp lệ đầu tiên theo thứ tự duyệt trước); đột biến từ hay tới N hoặc `-` (nucleotide), X (amino acid) bị bỏ. Đúng thuật toán của `columnar.entropy_table` ở backend, nên khi không lọc gì kết quả trùng `entropy.json`.
  - Tính lại sau 500 ms không đổi bộ lọc; kết quả cũ hơn yêu cầu mới nhất thì bỏ.
- `entropy.json` chỉ dùng cho khung hình đầu, trước khi đột biến tải xong, hay khi tải đột biến hỏng; khi đó panel ghi "trên mọi tip".

### Kiểu gen nhiều vị trí

- `genotypeKey(gene, positions)`, `parseGenotypeKey` trả `{gene, positions}`; một vị trí vẫn là `gt-E_123`, nên mọi link cũ vẫn đúng.
- `state/view.ts` nhận khoá màu và khoá lọc dạng `gt-<gen>_<vị trí,…>`; khoá hỏng bị bỏ như trước.

## Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| L1 | 1280 px: cây khoảng 60%, bản đồ khoảng 40%; hàng dưới chỉ có khi tần suất hoặc đa dạng mở; một panel thì chiếm cả hàng | e2e |
| L2 | 1280 px: trang không cuộn khi mọi panel mở; ≤ 760 px xếp chồng như trước | e2e, ảnh |
| L3 | Cây vẽ lại đúng cỡ sau khi mở và đóng panel | e2e |
| F1 | Dải theo thứ tự legend đảo, "chưa gán" trên cùng; nhãn trên dải theo luật 15% | vitest, e2e |
| F2 | Rê chuột: đường 4 px trên đúng dải, ô chú thích ba dòng; phím vẫn dùng được | e2e |
| F3 | Tắt chuẩn hoá thì tổng ở một mốc dưới 100% khi đang lọc; không có trên URL | vitest, e2e |
| F4 | Trục x theo khoảng cách 130 px; số tính lại theo tip đang hiện | vitest, e2e |
| E1 | Entropy và số sự kiện tính từ tip đang hiện; không lọc thì trùng `entropy.json` | vitest, e2e |
| E2 | Ba dải; kéo vùng ở dải điều hướng ghi `gmin`, `gmax`; bấm gen thì sang amino acid và phóng vừa gen; "Về cả genome" | e2e |
| E3 | Bấm, Shift + bấm cho `gt-<gen>_<a,b>`; link mở lại đúng | vitest, e2e |
| E4 | Tính trong worker: main thread không bận quá 50 ms khi lọc ở cây 35 nghìn tip | đo ở P42 |
| E5 | Mutation check; ảnh 1280 và 390 px | script |

## Quyết định khi làm

- **Dải điều hướng chỉ để kéo vùng, dải gen chỉ để bấm gen.** Plan cho bấm gen ở cả hai dải; Auspice cũng vẽ gen ở dải điều hướng, nhưng một cú bấm ở đó dễ lẫn với lúc bắt đầu kéo vùng, nên bấm gen chỉ ở dải gen (mỗi gen là một nút có nhãn "Xem gen X", dùng được bằng bàn phím).
- **Ở amino acid, dải điều hướng phủ đúng gen đang xem, theo codon**, không phải cả genome: kéo vùng ở đó cho `gmin`, `gmax` theo codon, cùng đơn vị với hai ô "Từ/Đến vị trí". Muốn về cả genome thì bấm "Về cả genome".
- **"Chưa gán" nằm trên cùng của biểu đồ tần suất**, như Auspice (`util/processFrequencies.js` thêm `unassigned` vào cuối ma trận, nên nó là lớp xếp sau cùng, tức trên cùng); plan ghi "dưới cùng" là nhầm.
- **Dòng số liệu dạng chữ của biểu đồ tần suất vẫn giữ, nhưng ẩn khỏi mắt** (chỉ hiện khi thanh trượt có focus) vì ô chú thích khi rê chuột đã nói đủ; trình đọc màn hình và phím mũi tên vẫn dùng nó như trước.
- **Chuẩn hoá tần suất không lên URL**, như Auspice.
- **Phần đầu của hai panel dưới gọn trên một dòng** (tiêu đề cỡ chữ thường, ô chọn gen và nút "Về cả genome" cạnh tiêu đề, chữ "Tính trên" chỉ còn cho trình đọc màn hình): ở 1280 × 800 hàng dưới chỉ cao 271 px, và bản đầu để phần đầu chiếm gần nửa, dải điều hướng bị đẩy khỏi khung.
- **Màn hình hẹp (≤ 760 px) không còn ép mọi panel vào một khung 80vh**: trang vốn cuộn, nên cây cao 70vh, rồi bản đồ, tần suất, đa dạng nối nhau theo chiều cao tự nhiên, mỗi biểu đồ cao ít nhất 220 px. Với khung 80vh cũ, panel đa dạng ở 390 px bị đẩy ra ngoài và đè lên thanh bên (thấy khi xem ảnh).
- **Panel đa dạng chờ cả đột biến**: khi `mutations.json` chưa về hay tải hỏng thì dùng `entropy.json` (tính trên mọi tip) và ghi rõ; danh sách gen lấy từ đột biến, không có thì từ `entropy.json`.

## Kết quả (2026-10-27)

| # | Kết quả |
|---|---|
| L1 | Đạt: e2e `layout.spec.ts` (cây 55–65% chiều ngang khi bản đồ mở, hàng dưới chỉ có khi một trong hai biểu đồ mở, hai biểu đồ mỗi cái một nửa, một biểu đồ thì cả hàng, hàng dưới cao 36% trong khoảng 220–440 px) |
| L2 | Đạt: cùng spec, trang không cuộn ở 1280 px với mọi panel mở; 390 px xếp chồng, không tràn ngang, hai biểu đồ nối nhau dưới bản đồ, panel đa dạng không tràn khỏi hàng dưới, biểu đồ cao ít nhất 200 px |
| L3 | Đạt: canvas của cây thấp lại theo vùng cây và được vẽ lại sau khi mở hàng dưới |
| F1 | Đạt: vitest `frequencies.test.ts` (thứ tự đảo, "chưa gán" trên cùng, luật nhãn 15% và nhìn trước 3 mốc); e2e F1–F3 (thứ tự dải theo legend đảo, nhãn chữ trắng) |
| F2 | Đạt: e2e F1–F3 (đường 4 px, ô chú thích có "Thời điểm" và "Tần suất"); phím mũi tên của thanh trượt dùng trong cùng test |
| F3 | Đạt: vitest (không chuẩn hoá thì tổng dưới 1 khi lọc); e2e (tắt chuẩn hoá khi lọc thì có mốc tổng dưới 100%, URL không có lựa chọn này) |
| F4 | Đạt: vitest `timeTicks.test.ts` (130 px, 180 px từ 1.000 px, nhãn `2021`, `2021-Mar`, mốc phụ, trục rộng 0 px không treo); e2e F3 đọc số sau khi `aria-busy` hết |
| E1 | Đạt: vitest `diversity.test.ts` (số tính tay, lọc một nhánh, bỏ N và X, so với cách tính ngây thơ trên cây ngẫu nhiên 400 tip); e2e E1 (lọc Việt Nam, số sự kiện khớp phép tính độc lập từ `mutations.json`); e2e D2 (không lọc thì khớp `entropy.json`) |
| E2 | Đạt: e2e E2 (kéo ở dải điều hướng ghi `gmin`, `gmax`; bấm gen E ở dải gen thì sang amino acid của E; "Về cả genome"; bấm một vị trí ở cả genome thì tự phóng, lề không quá 1.000 nt); vitest `brush.test.ts` |
| E3 | Đạt: vitest `genotype.test.ts`, `view.test.ts`; e2e E3 (bấm rồi Shift + bấm cho `c=gt-E_a,b`, hai thanh được chọn, legend ghép " / ", mở lại link đúng) |
| E4 | Đạt (P42): lọc lúc panel đa dạng mở ở cây 35 nghìn tip bận main thread 31 ms (nhiều nhất 33), task dài nhất 14 ms; panel đổi 518 ms sau khi bấm (500 ms chờ, worker 4–6 ms); `do-dac/results/P42-do-lai/README.md` |
| E5 | Đạt: mutation 34/34 (`do-dac/scripts/mutation/mutants_p39.py`, danh sách `mutants_p39_list.py`; mọi mutant giao diện biên dịch được, `kiem_bien_dich_p39.py`); ảnh 1280 và 390 px ở `do-dac/results/P39-bo-cuc-lai/anh/` |

Lượt mutation đầu có ba mutant sống sót, mỗi cái chỉ ra một chỗ test chưa kiểm: nhãn trên dải không nhìn trước ba mốc (Q05), trục rộng từ 1.000 px vẫn dùng 130 px (T02; ca 1.000 px trong test cho cùng kết quả với cả hai khoảng), hàng dưới không giới hạn chiều cao (C03). Đã thêm kiểm cho cả ba; lượt sau bắt được cả ba. Hai mutant C04, C05 thêm sau khi sửa bố cục màn hình hẹp, cùng kiểm mới của L2.

Bộ test: vitest 595; typecheck, lint sạch; `npm run e2e` 96 passed; `npm run e2e:web` 104 passed (cả hai với `--workers=1`). Backend không đổi.

## Điều cần biết

- **Tên nút trong Playwright khớp theo chuỗi con, không phân biệt hoa thường:** "Cả gen" khớp cả "Về cả genome", "Gen" khớp mọi gen ở dải gen (nhãn "Xem gen X"). Locator trong e2e của panel đa dạng dùng `exact: true`.
- **Hàng dưới có chiều cao bằng 0 lúc đầu:** biểu đồ đo kích thước bằng ResizeObserver, nên khung hình đầu chưa có dải nào; e2e chờ số dải thay vì đếm ngay. Hook `useSize` phải dùng callback ref: ref gắn một lần lúc mount không thấy phần tử khi panel mở sau.
- **Thứ tự luật CSS:** `.entropy { height: 100% }` nằm sau media query của màn hình hẹp trong `styles.css`, nên luật `height: auto` cùng độ ưu tiên trong media query bị đè; luật đó dùng `.bottom > :is(.frequencies, .entropy)`.
- **`timeTicks` với trục rộng 0 px** (panel đang mở dở) chia cho 0 và vòng lặp không dừng; nay coi là một khoảng.
- **Tính đa dạng cần cả đột biến:** worker giữ đột biến đã gom theo gen và vị trí sau lần tải đầu, nên mỗi lần lọc chỉ tốn một lượt qua các node và các đột biến của gen đang xem.
