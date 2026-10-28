# Các chức năng Auspice lớn còn thiếu (Phase 49)

## Objective

Làm ba mục còn lại mà `SPEC-parity.md` (mục "Rà soát lại theo mã Auspice 3.0") ghi là viewer còn thiếu: Focus on selected, Explode tree by, và kéo thả file metadata. Mỗi mục theo mã của Auspice 3.0 (`repos/core/auspice/src/`).

## Các mục

### X1. Focus on selected (`focus=selected`)

**Auspice:**
- `components/controls/toggle-focus.tsx`: công tắc "Focus on selected", chỉ dùng được với bố cục chữ nhật và toả tròn;
- `phyloTree/helpers.ts` (`setDisplayOrder`):
  - tip đang hiện chiếm phần lớn chiều dọc. Tỉ lệ `p` = 0,8, nhưng không quá `số tip hiện / 5` và không dưới `số tip hiện / tổng số tip`;
  - mỗi tip đang hiện, và tip ngay sau một tip đang hiện, cách tip trước `p × N / n` hàng. Tip khác cách `(1 − p) × N / (N − n)` hàng;
- `phyloTree/layouts.ts` (`mapToScreen`): khung nhìn theo hai chiều chỉ bao các node đang hiện (`getFocusedNodes`);
- URL `focus=selected`. Đổi bộ lọc, khoảng ngày hay clade đang phóng thì tính lại (`reactD3Interface/change.ts`).

**Viewer:**
- ô chọn "Tập trung vào mẫu đang hiện" ở thanh bên, dưới "Bố cục";
- với bố cục clock thì ô bị tắt, kèm chữ "không dùng với bố cục clock";
- thứ tự dọc tính theo công thức trên;
- khung nhìn vừa với các node đang hiện nằm trong clade đang phóng (cả cây khi không phóng);
- URL `focus=selected`.

### X2. Explode tree by (`ex=<cột>`)

**Auspice** (`actions/tree.ts`, `explodeTree`; `components/controls/choose-explode-attr.js`):
- ô "Explode Tree By" liệt kê các coloring không liên tục, trừ genotype;
- node nào có giá trị khác giá trị của cha thì bị cắt khỏi cha và thành gốc của một cây con riêng;
- các cây con xếp theo thứ tự legend của cột; giữa hai cây con có khoảng trống `số tip / 20` hàng (khi có hơn một cây con và từ 10 tip trở lên; `_getSpaceBetweenSubtrees`);
- thân nhánh của gốc cây con vẫn bắt đầu ở vị trí của cha cũ (`stemParent`), nhưng không có đoạn nối dọc tới cha;
- tách xong thì phóng ra cả cây;
- không node nào bị cắt thì báo "Cannot explode tree on this trait - is it defined on internal nodes?".

**Viewer:**
- ô chọn "Tách cây theo" ở thanh bên, liệt kê các cột có giá trị ở cả node trong (`scope: "node"`), trừ kiểu gen;
- Auspice liệt kê cả cột chỉ có ở tip. Với cột như vậy, cách cắt của Auspice tách mỗi tip thành một cây con, nên viewer không đưa chúng vào danh sách;
- độ dày nhánh và đoạn nối dọc theo cây đã tách, như Auspice tính lại số tip sau khi tách;
- node trong mà mọi con đều bị cắt không chiếm hàng riêng (số tip bằng 0, như Auspice). Viewer vẫn vẽ nhánh của nó, ở hàng đang tới lúc gặp nó; Auspice thì không vẽ;
- phóng vào một clade của cây đã tách chỉ bao các node của cây con chứa clade đó;
- URL `ex=<cột>`. Auspice không ghi Explode lên URL; viewer ghi, để link chia sẻ giữ góc nhìn;
- không node nào bị cắt thì giữ cây nguyên và báo dưới ô chọn.

Focus và Explode dùng chung một hàm sắp thứ tự dọc (`tree/arrange.ts`), như `setDisplayOrder` của Auspice dùng chung cho hai việc.

### X3. Kéo thả CSV/TSV metadata

**Auspice** (`actions/filesDropped/`, `parseCsv.ts`):
- thả file vào trang thì đọc file;
- cột đầu là tên mẫu; mỗi cột còn lại thành một coloring dạng `categorical`;
- các cột sau bị bỏ qua: `name`, `div`, `vaccine`, `labels`, `hidden`, `mutations`, `url`, `authors`, `accession`, `traits`, `children`, `num_date`, `year`, `month`, `date`;
- cột `<tên>__colour` (hay `__color`) cho màu của giá trị, nhiều màu cho một giá trị thì lấy trung bình;
- thêm một coloring mang tên file, giá trị "Strains in <file>", cho các mẫu có trong file;
- ô trống thì bỏ qua; không dòng nào khớp thì báo lỗi.

**Viewer:**
- nhận file `.csv` và `.tsv` (dấu phân cách theo đuôi file, không thì theo dòng đầu), thả vào bất cứ đâu trên trang dataset, hoặc chọn bằng nút "Thêm metadata từ file…" ở thanh bên;
- file chỉ được đọc trong trình duyệt, không gửi lên server;
- tên mẫu ở cột đầu được so với:
  - tên hiển thị;
  - accession;
  - mã nội bộ;
- cột mới dùng được để tô màu, lọc và tìm kiếm như cột của bản publish;
- cột trùng khoá với cột của bản publish thì mang thêm tên file trong ngoặc, không ghi đè cột cũ. Auspice thì ghi đè;
- thả lại cùng một file thì thay các cột đã thêm;
- `latitude`, `longitude` bị bỏ qua và được báo: bản đồ của viewer theo tỉnh, không theo toạ độ;
- không nhận Excel, vì cần thêm thư viện;
- sau mỗi file có một bảng báo:
  - số cột đã thêm;
  - số dòng khớp và số dòng không khớp, kèm tối đa 10 tên không khớp;
  - các cột bị bỏ qua;
- có nút gỡ các cột đã thêm;
- cột đã thêm không lên URL: link chia sẻ mở ra không có file. Auspice cũng vậy.

## Tiêu chí nghiệm thu

| ID | Tiêu chí | Kiểm |
|---|---|---|
| X1 | Bật "Tập trung vào mẫu đang hiện" khi lọc còn một phần tip: khoảng cách giữa hai tip đang hiện liền nhau gấp `yPerFocused / yPerUnfocused` khoảng cách giữa hai tip ẩn liền nhau; khung nhìn chỉ bao các node đang hiện; tắt thì về thứ tự cũ; `focus=selected` đi và về qua URL; bố cục clock thì ô bị tắt | vitest `arrange`, `view` + e2e |
| X2 | "Tách cây theo: country" trên DENV1: mỗi node có country khác cha thành gốc cây con, cây con xếp theo legend, có khoảng trống giữa các cây con; gốc cây con không có đoạn nối dọc; cột không đổi giá trị trên cây thì giữ cây nguyên và báo; `ex=country` đi và về qua URL | vitest `arrange`, `draw` + e2e |
| X3 | Thả một TSV có cột đầu là tên hiển thị: cột mới có trong ô tô màu và lọc được, cột mang tên file đếm đúng số mẫu khớp, bảng báo đúng số dòng khớp và không khớp, màu `__colour` được dùng; file không có dòng nào khớp thì báo lỗi; gỡ thì cột biến mất | vitest `dropped` + e2e |
| X4 | Mọi e2e cũ qua; mutation đủ; ảnh 1280 và 390 px | lệnh |

## Kết quả (2026-10-28)

| ID | Kết quả |
|---|---|
| X1 | đạt: lọc DENV1 theo clade DENV1/III (21 tip), bật "Tập trung vào mẫu đang hiện" thì 21 tip trải từ 8 px lên 627 px theo chiều dọc ở 1280 × 800 (`do-dac/results/P49-auspice-lon/anh/ket-qua.json`); e2e kiểm chúng trải ít nhất 95% khoảng của cả cây khi không focus; `focus=selected` đi và về qua URL; bố cục clock thì ô bị tắt |
| X2 | đạt: "Tách cây theo: Clade" trên DENV1 cho mỗi clade một khối liền theo chiều dọc (4 khối cho 4 giá trị, cây nguyên có 5 khối); country cắt 129 node, thành 130 cây con; `serotype_genbank` không đổi giá trị ở node nào nên có lời báo và cây giữ nguyên; `ex=clade` đi và về qua URL |
| X3 | đạt: TSV 4 dòng (3 tên hiển thị, 1 tên không có trên cây) thêm 2 cột, báo "3 dòng khớp, 1 dòng không khớp", tên không khớp, cột `latitude` bị bỏ qua; lọc theo cột mang tên file còn đúng 3 tip; gỡ thì cột, cách tô và bộ lọc theo nó biến mất; file thả vào không khớp dòng nào thì báo lỗi |
| X4 | `npm test` 711 passed; typecheck, lint sạch; `npm run e2e` 137 passed; `npm run e2e:web` 146 passed; mutation 32/32 (`do-dac/scripts/mutation/mutants_p49.py`); ảnh `do-dac/results/P49-auspice-lon/anh/` |

Lỗi tìm ra khi xem ảnh: bật Focus trên cây đã tách thì khung nhìn chỉ bao cây con chứa gốc (ở 390 px cây gần như trống). Phóng vào gốc của cây đã tách nay bao mọi cây con; có test hỏng trước (`clade.test.ts`) và e2e "focus on selected on an exploded tree".

Mutant ban đầu sống và test đã siết: e2e của Focus chưa kiểm khung nhìn (chỉ riêng thứ tự dọc đã cho tip đang hiện khoảng 80% chiều cao); e2e của file thả vào chưa kiểm rằng tô theo cột từ file không làm worker báo lỗi tải cột.

## Điều cần biết

- Focus và Explode chỉ đổi thứ tự dọc (`tree/arrange.ts`) và mảng `owner` trong `Positions`; chỉ số node, cột, đột biến không đổi. Đoạn nối dọc, độ dày nhánh, lưới tìm nhánh và hộp phóng clade đọc `owner`.
- Khi Focus bật, thứ tự dọc và lưới tìm tip, tìm nhánh được tính lại ở mỗi lần đổi bộ lọc (Auspice cũng tính lại). Chưa đo ở 35 nghìn tip.
- Animation chạy khi Focus bật thì khung nhìn được đặt lại ở mỗi nhịp, như Auspice tính lại focus khi khoảng ngày đổi.
- Tách cây hay gộp lại thì phóng ra cả cây (như Auspice); link có cả `ex=` và `label=clade:` thì clade có thể bị bỏ khi cột tách tải xong sau.
- Cột từ file có `source: "drop"` trong danh sách cột của trang; `DatasetView` không xin worker những cột đó.
- e2e đưa file vào bằng `textFile` của `e2e/accounts.mjs` (file `.mjs` dùng được `Buffer`; dự án không có `@types/node`).
