# Các chức năng Auspice nhỏ còn thiếu (Phase 48)

## Objective

Làm năm mục nhỏ mà `SPEC-parity.md` (mục "Rà soát lại theo mã Auspice 3.0") ghi là viewer còn thiếu. Mỗi mục theo đúng mã của Auspice 3.0 (`repos/core/auspice/src/`).

## Các mục

### N1. "Show all labels" cho nhãn nhánh

**Auspice:**
- `components/controls/choose-branch-labelling.js`: công tắc "Show all labels", hiện khi nhãn nhánh khác "none";
- URL `showBranchLabels=all` (`middleware/changeURL.js`, `recomputeReduxState.js`);
- `phyloTree/labels.js` (`createBranchLabelVisibility`): khi bật, mọi node đang hiện có nhãn đều hiện nhãn, không xét ngưỡng 3% số tip.

**Viewer:**
- ô chọn "Hiện mọi nhãn" dưới "Nhãn nhánh" ở thanh bên;
- khi bật, bỏ cả ngưỡng 3% lẫn bước bỏ nhãn đè nhau của P31, như Auspice;
- nhãn nằm ngoài khung nhìn vẫn không vẽ.

### N2. Mục "Genotype" trong ô tô màu

**Auspice** (`components/controls/color-by.js`):
- ô tô màu có mục "Genotype";
- chọn mục đó thì hiện ô chọn gen (CDS) và ô gõ vị trí, với gợi ý "`<gen>` position (1–`<độ dài>`)…";
- đủ gen và vị trí hợp lệ thì đổi `colorBy` thành `gt-<gen>_<vị trí>` sau 400 ms (`debounce`);
- vị trí gõ được dạng `160` hay `160,161` (`decodePositions` của `util/getGenotype.js`).

**Viewer:**
- mục "Kiểu gen…" trong ô "Tô màu theo" khi dataset có đột biến;
- ô chọn gen theo các gen của panel đa dạng; ô vị trí nhận số nguyên dương, cách nhau bằng dấu phẩy, mỗi số trong khoảng 1 tới độ dài của gen khi biết độ dài;
- vị trí không hợp lệ thì không đổi cách tô, và báo bằng chữ dưới ô;
- khoá vẫn là `gt-<gen>_<vị trí>` (P39).

### N3. Tải "Genetic diversity data (TSV)"

**Auspice** (`components/download/helperFunctions.js`, `entropyTSV`): file `<tiền tố>_diversity.tsv`. Cột:
- `base` rồi `entropy` hay `events` khi đang xem cả genome;
- `gene`, `position` rồi `entropy` hay `events` khi xem một gen.

Mỗi dòng là một thanh của panel, theo mẫu đang hiện. Không có dấu nháy; xuống dòng `\n`, dòng cuối không có `\n` (`papaparse.unparse`).

**Viewer:** một mục trong bảng "Tải về", hiện khi panel đa dạng đang mở và có số liệu. File `vstrain_<slug>_<ngày>_diversity.tsv`.

### N4. Bố cục panel `p=full` và `p=grid`

**Auspice** (`recomputeReduxState.js`, `changeURL.js`):
- `p=full`: mỗi panel chiếm cả chiều ngang, xếp dọc;
- `p=grid`: hai cột.

**Viewer:**
- bố cục "Lai" (P39) vẫn là mặc định và không lên URL;
- lựa chọn "Bố cục panel: Lai / Đầy đủ / Lưới" ở thanh bên;
- "Đầy đủ": mỗi panel một hàng cả chiều ngang, trang cuộn;
- "Lưới": hai cột bằng nhau (cây và bản đồ, rồi tần suất và đa dạng);
- URL `p=full`, `p=grid`.

### N5. Thanh trượt ngày bắt đầu từ ngày của gốc

**Auspice** (`getMinCalDateViaTree`): mốc đầu của thanh trượt là ngày của gốc trừ 0,01 năm.

**Viewer:**
- mốc đầu của thanh trượt là ngày của gốc cây (trừ 0,01 năm) thay vì ngày của tip sớm nhất;
- mốc cuối giữ là ngày của tip muộn nhất;
- lọc ra cùng tập tip như trước;
- **animation vẫn chạy trong khoảng ngày của các tip** (P40). Khác Auspice, có chủ ý: gốc của DENV1 sớm hơn tip đầu tiên vài chục năm, chạy từ gốc thì gần nửa lượt chạy cây không có tip nào. e2e `animation.spec.ts` (A1) bắt được điều này khi thử chạy từ gốc.

## Tiêu chí nghiệm thu

| ID | Tiêu chí | Kiểm |
|---|---|---|
| N1 | Bật "Hiện mọi nhãn": mọi node đang hiện có nhãn và nằm trong khung nhìn được vẽ nhãn, kể cả nhãn đè nhau; tắt thì như P31; `showBranchLabels=all` đi và về qua URL | vitest `draw`, `view` + e2e |
| N2 | Chọn "Kiểu gen…", chọn gen E, gõ `160` thì cây tô theo `gt-E_160`; gõ `0`, `abc` hay quá độ dài thì không đổi và có lời báo; mở link `c=gt-E_160,161` thì ô hiện sẵn gen và vị trí | vitest + e2e |
| N3 | File TSV có đúng cột và số dòng bằng số thanh của panel đang xem, giá trị bằng số của panel | vitest + e2e |
| N4 | `p=full`: các panel xếp dọc, mỗi panel rộng bằng vùng làm việc; `p=grid`: hai cột bằng nhau; mặc định không ghi `p` | vitest `view` + e2e |
| N5 | Mốc đầu của thanh trượt bằng ngày của gốc trừ 0,01 năm; kéo về đầu thì không tip nào bị lọc | vitest + e2e |
| N6 | Mọi e2e cũ qua; mutation đủ; ảnh 1280 và 390 px | lệnh |

## Kết quả (2026-10-28)

| ID | Kết quả |
|---|---|
| N1 | đạt: nhãn aa của DENV1 từ 24 lên 1.498 khi bật (`do-dac/results/P48-auspice-nho/anh/ket-qua.json`); `DrawStats.branchLabelsDrawn` mới cho e2e |
| N2 | đạt: "Kiểu gen…", gen E, `160` thì tô theo `gt-E_160`; `0` thì báo "Vị trí là số nguyên từ 1 tới 495…" và giữ cách tô; link `c=gt-E_160,161` điền sẵn hai ô |
| N3 | đạt: file `vstrain_dengue-denv1_<ngày>_diversity.tsv`, cột `gene`, `position`, `entropy`, số dòng bằng số thanh của panel |
| N4 | đạt (`p=full`, `p=grid`) |
| N5 | đạt cho thanh trượt (DENV1: mốc đầu 1926-01-29 thay vì 1974-12-31); animation giữ khoảng của tip, xem trên |
| N6 | `npm test` 681 passed; typecheck, lint sạch; `npm run e2e` 133 passed; `npm run e2e:web` 142 passed; mutation 14/14 (`do-dac/scripts/mutation/mutants_p48.py`); ảnh `do-dac/results/P48-auspice-nho/anh/` |

Test cũ phải sửa: `viewer.spec.ts` (V2) liệt kê các tuỳ chọn của ô tô màu, nay có thêm "Kiểu gen…".

## Điều cần biết

- Các file TSV của viewer kết thúc bằng `\n`. Auspice (`papaparse.unparse`) thì không. Giữ như các file TSV khác của viewer.
- Chế độ "entropy / số lần đổi" của panel đa dạng nay ở store (`entropyMode`), để file tải về theo đúng cái đang xem; đổi dataset thì về "entropy".
- Mục "Kiểu gen…" dựa vào chú thích genome của bản publish (như Auspice), nên có cả khi file đột biến chưa tải. Độ dài lấy từ chuỗi gốc khi đã tải, không thì từ chú thích (số nucleotide với `nuc`, số codon với một gen).
- Hook mới đặt trước lệnh `return` sớm của `OpenDataset` (bẫy của P38: lint không bắt được hook đặt sau `return`).
