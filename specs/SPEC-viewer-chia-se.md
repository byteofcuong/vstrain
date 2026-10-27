# Spec: viewer, việc 3 "chia sẻ" (Phase 28, nhóm 3)

Trạng thái: **xong** (Phase 28, 2026-10-24). Thuộc nhóm "Viewer theo việc" của `specs/SPEC-parity.md` (V3.1–V3.6); làm sau `specs/SPEC-viewer-tinh-hinh.md` (nhóm 2).

## Objective

Người xem muốn gửi cho đồng nghiệp đúng góc nhìn mình đang xem, đưa hình cây vào báo cáo, và lấy dữ liệu của phần đang lọc (cây, metadata, ghi công, chuỗi) để phân tích tiếp. Auspice làm việc này bằng trạng thái trên URL, hộp "Download data" và khung trang có byline, footer ghi công. Viewer của webapp hiện không lưu gì trên URL ngoài slug, không xuất ảnh, không tải được gì, và không có byline.

## Thiết kế

### Trạng thái trên URL (V3.1)

- Đặt sau route hash: `#/d/<slug>?c=…&f_country=Vietnam,Laos`. Từ Phase 44 là query string của đường dẫn cây: `/dengue/denv1/genome?c=…` (`SPEC-duong-dan.md`); link `#/d/…` cũ được chuyển, giữ nguyên phần sau `?`. Dùng tên tham số của Auspice khi có tương ứng (`auspice/src/actions/recomputeReduxState.js`, `middleware/changeURL.js`):

  | Tham số | Nghĩa | Giá trị |
  |---|---|---|
  | `c` | cách tô màu | khoá cột, hoặc `num_date` |
  | `f_<key>` | lọc theo giá trị | các giá trị (chuỗi `values` của cột, không phải nhãn), cách nhau bằng dấu phẩy; mỗi giá trị được mã hoá URL nên dấu phẩy trong giá trị thành `%2C`. `f_authors` là cột tác giả |
  | `dmin`, `dmax` | khoảng ngày | `YYYY-MM-DD` |
  | `l` | bố cục | `rect` (mặc định, bỏ khỏi URL), `radial` |
  | `m` | trục | `num_date` (mặc định), `div` |
  | `branchLabel` | nhãn nhánh | `clade` (mặc định), `aa`, `none` |
  | `tl` | nhãn tip | khoá cột, hoặc `none`; tên mẫu là mặc định |
  | `ci` | khoảng tin cậy của ngày | có mặt là bật (như Auspice) |
  | `d` | các panel | `tree`, `map`, `frequencies`, cách nhau bằng dấu phẩy (như `d` của Auspice; `p` của Auspice là bố cục full/grid, viewer không có) |
  | `label` | đang phóng vào một clade | `clade:<nhãn>` |
  | `s` | mẫu đang chọn | mã nội bộ của tip. Auspice dùng `s` cho bộ lọc theo tên mẫu; viewer dùng cho mẫu đang chọn, vì tên mẫu không phải khoá ổn định |
  | `area` | địa bàn chọn trên bản đồ | `<cấp>:<mã>,<mã>` (không có ở Auspice) |

- Giá trị trùng mặc định thì không ghi (như Auspice). URL được cập nhật bằng `history.replaceState` mỗi khi trạng thái đổi, nên nút "Sao chép liên kết" chỉ cần chép địa chỉ hiện tại; nút Back của trình duyệt không bị lấp đầy.
- **Mở link:** mọi tham số được kiểm theo manifest và cây. Khoá cột không có, giá trị không có trong cột, ngày sai dạng, nhãn clade không có, mã mẫu không có thì **bỏ qua đúng tham số đó** (không báo lỗi, không làm hỏng trang). Bộ lọc của một cột được áp khi cột đó tải xong. Tham số lạ bị bỏ qua.
- Đường `/t/<mã mẫu>` cho tip tạm giữ nguyên.

### Tải về (V3.2, V3.3)

Một nút "Tải về" ở thanh công cụ của cây mở hộp liệt kê:

| Mục | Nội dung | Phạm vi |
|---|---|---|
| Newick, thời gian | cây với độ dài nhánh tính bằng năm | phần đang lọc |
| Newick, độ phân kỳ | độ dài nhánh tính bằng số thay thế trên vị trí | phần đang lọc |
| Nexus | cây thời gian, mỗi node có chú thích `[&key=value,…]`: `num_date` và `num_date_CI={…}`, mọi cột đã publish, `div`; như `treeToNexus` (trait suy luận không có khoảng hai đầu nên không có `_CI`, như Auspice). Node trong không có tên | phần đang lọc |
| Metadata (TSV) | `strain`, `date` (kèm khoảng tin cậy nếu có), mọi cột, `author`, `accession`, `accession__url`, như `strainTSV` | phần đang lọc |
| Tác giả (TSV) | `Author`, `n (strains)`, `strains`, như `authorTSV` (bản ghi GenBank không có tiêu đề bài báo, nên bỏ ba cột đó) | phần đang lọc |
| Ghi công (TSV) | `strain`, `genbank_accession`, `author`, `institution`, như `acknowledgmentsTSV` | phần đang lọc |
| Auspice JSON | file `auspice.json` của bản publish, nguyên vẹn | cả cây |
| FASTA | chuỗi của các mẫu đang hiện, qua endpoint dưới đây | phần đang lọc |
| SVG, PNG | hình cây đang xem cùng legend, tiêu đề, dòng ghi nguồn | khung nhìn hiện tại |

- **Phần đang lọc** là các tip mà bộ lọc giữ lại; khác Auspice, không cắt theo khung nhìn đang phóng (khung nhìn của viewer là một hình chữ nhật, không phải một cây con). Cây xuất ra là cây con từ tổ tiên chung của các tip đó, bỏ nhánh không còn tip nào; node trong chỉ còn một con thì giữ (như `treeToNewick` của Auspice).
- **Tên tip** trong mọi file là tên hiển thị của mẫu (như `strain` trong Nextstrain). Tên có ký tự đặc biệt của Newick (khoảng trắng, `(),:;[]'`) được đặt trong nháy đơn, nháy đơn bên trong nhân đôi.
- Tên file: `vietstrain_<slug>_<ngày publish>_<loại>.<đuôi>`.
- Metadata, Nexus cần mọi cột: bấm tải thì các cột chưa tải được tải trước; cột tải không được thì báo lỗi, không ghi file thiếu cột.
- **SVG** dựng bằng chính bộ vẽ của cây (`drawTree`) trên một bề mặt ghi SVG thay cho canvas, nên hình xuất ra khớp hình trên màn hình. **PNG** là SVG đó vẽ lên canvas ở tỉ lệ 2.

### FASTA của phần đang lọc (V3.4)

`POST /api/datasets/{slug}/sequences`, thân `{"samples": ["S0000001", …]}`, không cần đăng nhập (cây vốn công khai).

- Chỉ trả mẫu **nằm trong build hiện hành của đúng dataset đó** và có trạng thái `accepted`. Mẫu ẩn, bị từ chối, mẫu tạm chưa vào build, mẫu của dataset khác: không trả, dù gửi đúng mã.
- Mã phải đúng dạng `S` + 7–18 chữ số; danh sách không rỗng, tối đa `VS_FASTA_MAX_SAMPLES` (mặc định 5.000) mã. Sai thì 422. Mã trùng chỉ tính một lần.
- Thứ tự trong file theo thứ tự gửi lên. Dòng tiêu đề là `>` + tên hiển thị (ký tự điều khiển thay bằng khoảng trắng); chuỗi xuống dòng mỗi 60 ký tự.
- Tổng dung lượng chuỗi vượt `VS_FASTA_MAX_BYTES` (mặc định 64 MB) thì 413, không trả một phần.
- Header `X-Samples-Returned` ghi số mẫu trả về; viewer so với số mẫu đã gửi và báo nếu thiếu.
- Dataset không có build hiện hành: 409; slug không có: 404.
- Đọc chuỗi theo lô, không nạp hết vào một danh sách Python trước khi viết.

### Khung trang (V3.5, V3.6)

- **Byline** trên cây: "Workflow `nextstrain/dengue` của Nextstrain · dựng lúc <ngày giờ build> · dữ liệu GenBank cập nhật <ngày>", lấy từ `meta.json` và manifest; commit workflow khi có.
- **Tóm tắt:** số mẫu trên cây, số mẫu Việt Nam, khoảng ngày lấy mẫu.
- **Footer ghi công:** câu cảm ơn người tạo dữ liệu theo `meta.description` của workflow (rút gọn), số nhóm tác giả, liên kết tải bảng ghi công.
- **Banner `meta.warning`** khi có.
- **Trục độ phân kỳ** ghi đơn vị "thay thế/vị trí".
- **Thanh bên thu gọn được** (nút ở đầu thanh bên; trạng thái lưu theo trình duyệt).
- **Chọn dataset ngay trong viewer:** ô chọn ở đầu thanh bên, đổi dataset giữ cách tô màu nếu dataset mới có cột đó.
- **Hướng dẫn thao tác** hiện trên màn hình: mục "Cách dùng" trong hàng nút của cây, bấm để mở (rê chuột, bấm, Esc, cuộn để phóng), thay cho đoạn `visually-hidden`.

## Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| S1 | Mọi tham số ở bảng trên được ghi khi đổi trạng thái và khôi phục khi mở link; giá trị mặc định không ghi | test `view.test.ts`; e2e: lọc + tô + panel → mở link ở trang mới → cùng số mẫu đang hiện, cùng cách tô, cùng panel |
| S2 | Tham số hỏng hay không có bị bỏ qua từng cái, trang vẫn mở | test; e2e mở link có tham số rác |
| S3 | Newick (hai loại), Nexus: số tip bằng số tip đang hiện; độ dài nhánh khớp cây; đọc lại được bằng bộ đọc Newick của test | test `export.test.ts`; e2e |
| S4 | Metadata, tác giả, ghi công TSV: một dòng mỗi tip đang hiện, giá trị khớp file cột | test; e2e |
| S5 | FASTA: đúng các mẫu đang hiện, đúng chuỗi trong database | test API; e2e |
| S6 | Endpoint FASTA không trả mẫu ẩn, bị từ chối, mẫu tạm, mẫu của dataset khác; giới hạn số mã và dung lượng | test API; reviewer hai pha |
| S7 | SVG có cây, legend, tiêu đề; PNG mở được, kích thước gấp đôi khung | test bề mặt SVG; e2e |
| S8 | Byline, tóm tắt, footer, banner, đơn vị trục, thanh bên thu gọn, chọn dataset, hướng dẫn | e2e; ảnh |
| S9 | Mutation check | `mutants_p28.py` |
| S10 | Mọi e2e hiện có qua; ảnh 1280/390 | `npm run e2e`, `npm run e2e:web` |

## Quyết định khi làm

- **Đọc URL lúc mở, ghi URL khi đổi.** `state/view.ts` gồm hai hàm thuần: `parseViewQuery` kiểm dạng, còn đối chiếu với dữ liệu là việc của nơi áp. Bộ lọc của một cột được áp khi cột đó về. Cột cho bộ lọc chờ chỉ được xin sau khi cây đã có, vì worker dựng cột cần cây. Lần đầu tôi xin cột ngay khi có manifest, worker trả lỗi "No dataset is open", và bộ lọc bị bỏ. e2e chia sẻ bắt được lỗi này.
- **Mở link khác của cùng dataset thì dựng lại trang** (khoá của `DatasetView` gồm cả phần `?…`). `replaceState` do trang tự ghi không phát `hashchange`, nên không gây dựng lại.
- **Panel và thói quen.** Link có trạng thái xem nhưng không có `d` nghĩa là panel mặc định. Link trần `#/d/<slug>` giữ thói quen mở hay đóng bản đồ của người xem.
- **Route:** `#/d/<slug>?…` không còn bị đưa về trang danh sách. Slug vẫn kiểm chặt như cũ; phần sau `?` không đi thẳng vào URL nào của API.
- **Hàng nút của cây** (`.tree__bar`) gom nút phóng và nút chia sẻ vào một hàng biết xuống dòng. Bản đầu đặt hai nhóm ở hai góc, và khi khung cây hẹp (390 px, hay 1280 px lúc bản đồ đang mở) thì chúng đè lên nhau. Lỗi lộ ra lúc chụp ảnh.
- **CSP** thêm `img-src 'self' blob:`. Xuất PNG vẽ SVG (một blob do trang tạo) lên canvas, và CSP cũ chặn việc đó. Qua `vite preview` không có CSP nên không thấy; `e2e:web` bắt được.
- **FASTA.** File được viết trọn vào `SpooledTemporaryFile` rồi mới trả, nên 413 không bao giờ thành một file cụt, và `X-Samples-Returned` là số bản ghi thật. Kiểm trước dung lượng dùng cột `length` lưu sẵn. nginx giới hạn 6 lần/phút mỗi địa chỉ (burst 10, 429 `TOO_MANY_DOWNLOADS`).

## Kết quả (2026-10-24)

| # | Kết quả |
|---|---|
| S1 | đạt: `view.test.ts` (9 test), `route.test.ts`; e2e `share.spec.ts`: lọc hai genotype + khoảng ngày + tô theo quốc gia + toả tròn + nhãn aa + CI + đóng bản đồ + mở tần suất + chọn mẫu → sao chép liên kết → trang mới cùng số mẫu đang hiện, cùng lựa chọn, cùng địa chỉ; phóng vào clade → `label=clade:…` → link mở ra đã phóng |
| S2 | đạt: test tham số hỏng; e2e link có tham số rác mở bình thường và địa chỉ được ghi lại sạch |
| S3 | đạt: `export.test.ts`; e2e `download.spec.ts`: lọc tỉnh nhiều mẫu nhất, tên lá của hai Newick bằng đúng tên các mẫu đang hiện |
| S4 | đạt: metadata một dòng mỗi mẫu, giá trị `country` khớp file cột; tác giả, ghi công đủ dòng |
| S5 | đạt: tiêu đề FASTA bằng đúng tên các mẫu đang hiện; chạy thật cả cây DENV1: 1.969 bản ghi, 21 MB, 0,4 s |
| S6 | đạt: `tests/test_sequences_api.py` (24 test); reviewer hai pha |
| S7 | đạt: `svg.test.ts` (5 test); e2e: SVG đọc được bằng `DOMParser`, PNG có chữ ký PNG và kích thước gấp đôi SVG (qua nginx, sau khi sửa CSP) |
| S8 | đạt: e2e `frame.spec.ts` (5 kịch bản); ảnh `do-dac/results/P28-viewer/anh-nhom3/` |
| S9 | đạt: 31 mutant nhóm 3 (B01–B15 backend, X01–X16 giao diện), tất cả bị bắt |
| S10 | đạt: `npm run e2e` 73 passed; `npm run build && npm run e2e:web` 81 passed; pytest api 1.116/14 skipped, worker 1.130 |

Review hai pha cho endpoint FASTA (`do-dac/results/bang-chung/review-p28-fasta-pha{1,2}.txt`): ACCEPT, không có phát hiện mức cao.

| # | Mức | Phát hiện | Xử lý |
|---|---|---|---|
| F1 | trung bình | Đường công khai không giới hạn tần suất; kiểm trước giải nén mọi chuỗi | zone `fasta` của nginx, e2e:web thấy đỏ trước; kiểm trước theo cột `length` |
| F2 | thấp | File tạm đóng trễ khi người tải ngắt giữa chừng | `read_and_close` (try/finally), test thấy đỏ trước |
| F3 | thấp | Kiểm trước theo chuỗi gốc, lúc viết theo chuỗi đã bỏ khoảng trắng | kiểm trước chỉ chặt hơn; dữ liệu không có khoảng trắng (đã đếm) |
| F4 | thấp | Lỗi giữa lúc trả và lúc gửi thì file tạm không đóng ngay | ghi nhận: tự đóng khi bị thu gom |
| N1 | thấp | Location regex không thừa hưởng `client_max_body_size 5m` | thêm; chạy thật thân 1,1 MB nhận JSON 422 |
| N2 | thấp | Docker Desktop: mọi request chung một IP | ghi dưới đây |

Điều cần biết:
- Trên Docker Desktop mọi request tới nginx mang chung một địa chỉ, nên giới hạn tải FASTA (như giới hạn đăng nhập) là chung cho mọi người dùng ở máy phát triển.
- Mutation "bỏ bước kiểm trước dung lượng" là mutant tương đương (lúc viết vẫn đếm lại), nên không đưa vào.
- Test của `read_and_close` gọi hàm trực tiếp; việc handler dùng hàm đó không có test riêng (reviewer ghi chú).
- Hàng nút thứ hai (khi khung cây hẹp) nằm đè lên đầu cây; lề trên của cây vẫn chỉ chừa một hàng.

## Nói rõ cây lệch về Việt Nam (Phase 35)

Trạng thái: **xong** (2026-10-27). Plan: `do-dac/bao-cao/PLAN-P33-P37-THIET-KE.md`.

### Objective

Cây cố ý dồn mẫu vào Việt Nam (kiểu build "focal" của `nextstrain/ncov`): mỗi lần dựng, Việt Nam được tối đa `max_samples × (1 − min_context_share)` mẫu (DENV1: 1.500 trong 2.000), phần còn lại của trần là mẫu nước khác (`app/build/selection.py`). Người xem chưa được cho biết điều đó, nên dễ đọc tỉ lệ trên cây như tỉ lệ virus lưu hành, và đọc nước, vùng suy luận của tổ tiên như sự thật. Phase này chỉ nói ra; **không đổi cách chọn mẫu, không đổi `sampling_bias_correction`, không đổi workflow.**

### Thiết kế

**Byline** (`Byline` ở `components/DatasetFrame.tsx`). Thêm một đoạn dưới dòng tóm tắt, khi cột `role` đã tải:

> Cây cố ý dồn mẫu vào Việt Nam: 88% mẫu trên cây là mẫu Việt Nam, 210 mẫu còn lại là bối cảnh của nước khác. Mỗi lần dựng chọn tối đa 1.500 mẫu Việt Nam trong trần 2.000 mẫu, nên tỉ lệ trên cây không phản ánh nơi virus lưu hành.

- Hai số đầu đếm theo cột `role` của bản publish (`home`, `context`), trên mọi tip của cây; phần trăm làm tròn tới số nguyên.
- Trần lấy từ `maxSamples` của `GET /api/datasets/{slug}`; mức của Việt Nam lấy từ trường mới `minContextShare` của cùng endpoint, tính như `selection.py` (`floor(maxSamples × (1 − minContextShare))`). Trường thêm vào, không đổi trường nào. Đây là cấu hình hiện tại của dataset: đổi cấu hình thì câu theo cấu hình mới cho tới lần dựng sau.
- Mẫu "luôn vào cây" (gốc của workflow `ncov`) nằm ngoài trần và có `role` là `context`: chúng được đếm vào mẫu bối cảnh.
- Bản publish không có cột `role` thì không có đoạn này.

**Cảnh báo khi tô theo trait địa lý suy luận** (dưới legend ở thanh bên). Khi cột đang tô là cột địa lý (`country`, `region`, `division`) có `hasConfidence` (trait suy luận bằng `augur traits`):

> Country ở các nhánh trong (tổ tiên) là suy luận từ cây. Cây dồn mẫu vào Việt Nam, nên suy luận nghiêng về Việt Nam hơn thực tế; bước hiệu chỉnh thiên lệch lấy mẫu của workflow chỉ bù một phần.

Câu mở đầu dùng tên cột như legend (tên của workflow). Câu cuối theo đúng chú thích của rule `traits` trong workflow upstream ("to partially account for sampling bias"). Trait suy luận không phải địa lý (`serotype_genbank` của cây gộp bốn serotype) không có câu này: thiên lệch về nơi lấy mẫu không làm lệch nó theo cùng cách.

Song ngữ qua `i18n.ts`.

### Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| L1 | Đếm `home`, `context`, phần trăm, mức của Việt Nam từ cột `role` và cấu hình; cột thiếu thì không có câu | vitest |
| L2 | `GET /api/datasets`, `GET /api/datasets/{slug}` có `minContextShare` đúng cấu hình | pytest |
| L3 | Cảnh báo hiện khi tô theo `country`, `region` có độ tin cậy; không hiện khi tô theo `clade` hay `serotype_genbank` | vitest |
| L4 | Trên stack thật: số trong byline khớp cột `role` của bản publish và trần của API; tô theo `country` thì có cảnh báo, theo clade thì không | e2e `frame.spec.ts` |
| L5 | Mutation check; ảnh 1280/390 px; mọi bộ test qua | `mutants_p35.py`; `do-dac/results/P35-lech-viet-nam/` |

### Kết quả (2026-10-27)

| # | Kết quả |
|---|---|
| L1 | Đạt (`src/tree/sampling.test.ts`) |
| L2 | Đạt (`tests/test_datasets_api.py`: 0,25 mặc định, 0,4 khi cấu hình khác) |
| L3 | Đạt (vitest) |
| L4 | Đạt trên stack thật (`frame.spec.ts`); DENV1: 88% mẫu Việt Nam, 210 mẫu bối cảnh, tối đa 1.500 trong 2.000; SARS-CoV-2: 76%, 696, tối đa 2.250 trong 3.000 |
| L5 | Mutation 11/11 bị bắt; ảnh ở `do-dac/results/P35-lech-viet-nam/anh/`, không tràn ngang ở 390 px |

Kiểm chứng (Git Bash): pytest api 1.169 passed / 15 skipped, worker 1.184 passed; `ruff` sạch; `npm test` 562 passed; `npm run typecheck`, `npm run lint` sạch; `npm run e2e` 88 passed; `npm run e2e:web` 96 passed. Mutation: `do-dac/scripts/mutation/mutants_p35.py` (kiểm biên dịch: `kiem_bien_dich_p35.py`), kết quả `do-dac/results/bang-chung/evidence-p35-mutation-cuoi.txt`.

### Điều cần biết

- `inputs_hash` không đổi: phase chỉ đọc cấu hình và cột `role` đã có, không đụng cách chọn mẫu hay workflow.
- Câu ở byline dùng cấu hình hiện tại của dataset. Đổi `max_samples` hay `min_context_share` thì câu đổi ngay, còn cây chỉ đổi ở lần dựng sau.
- Tỉ lệ trên cây có thể vượt mức của Việt Nam (DENV1: 88% so với 75%), vì cây có ít mẫu bối cảnh hơn phần trần dành cho nước khác (DENV1: 210 so với 500). Câu nêu cả hai số.

