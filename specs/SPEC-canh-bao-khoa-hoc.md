# Cảnh báo khoa học trong viewer (Phase 62b)

Plan: `PLAN-P51-P65-CAI-TIEN.md`, P62b (review 2026-11-17, mục S3, S4, S5, S8, D2). Số đo dùng ở đây: `SPEC-parity.md`, mục "Đối chứng cách chọn mẫu (K10)" (P62a).

## Objective

Viewer trình bày một số kết quả của workflow như thể chúng chắc chắn hơn thực tế:

- **S4, D2.** Ngày của nút trong hiện kèm khoảng tin cậy, nhưng khoảng đó chỉ tính trên **một** cây đã dựng. P62a dựng cây DENV1 năm lần trên cùng đầu vào: ngày gốc lệch nhau trung vị 2,6 năm, cặp lệch nhiều nhất 6,6 năm. Đó là độ bất định mà thanh khoảng tin cậy không cho thấy. P62a cũng đo được cái giá của build focal: suy luận ở nút sâu yếu đi. Vì vậy cây không dùng để kết luận nguồn gốc xa hay thời điểm của nút sâu.
- **S5.** Cây `dengue-all` và `dengue-all-e` gộp bốn serotype, mà workflow dùng **một** tốc độ đồng hồ cố định chung cho cả bốn (`clock_rate` của
  `config_dengue.yaml`: 0,00051 cho `all/genome`, 0,00052 cho `all/E`; sửa chữ ở Phase 68, trước đó ghi là
  "ước lượng"). Gốc của hai cây rơi vào khoảng năm 1370 (bản publish ngày 2026-11-21: 1372 và 1364), một con số không có nghĩa sinh học. Cây gộp của nextstrain.org dựng theo cùng cách.
- **S8.** Cây sởi N450 ước lượng tốc độ đồng hồ trên chính đoạn N450 (khoảng 450 nt). Quá ít vị trí để định ngày chắc chắn, nên ngày chỉ là chỉ báo thô.
- **S3.** Biểu đồ tần suất cho tỉ lệ **trong các mẫu đang hiện**. Cây chọn mẫu đều theo (nơi, năm) và dồn mẫu vào Việt Nam, nên tỉ lệ đó phụ thuộc cách chọn mẫu, không phải tỉ lệ lưu hành. Câu chú thích hiện tại không nói điều này.

Khoa học giữ nguyên: không đổi workflow, cách chọn mẫu hay tham số nào. Phase này chỉ đổi cách trình bày.

## Thiết kế

- **Cấu hình** (`pathogen.toml`, chỉ để hiển thị nên nằm trong `_TREE_IRRELEVANT`, không đổi hash cây):
  - `[[datasets]] default_axis = "time" | "div"`, mặc định `"time"`. Đây là `display_defaults.distance_measure` của Auspice. Config upstream của dengue và sởi không khai trường này, nên lựa chọn là của ứng dụng.
  - `[[datasets]] date_caveat = "shared_clock" | "short_segment"`, mặc định không có: lý do riêng khiến ngày trên cây này yếu.
  - `global_tree_url` ở cấp mầm bệnh: cây toàn cầu của Nextstrain cho câu hỏi về nguồn gốc xa. Phải là `https://`.
  - Khai cho `dengue-all`, `dengue-all-e`: `div` + `shared_clock`; `measles-n450`: `div` + `short_segment`. Link toàn cầu: `https://nextstrain.org/dengue`, `https://nextstrain.org/measles`, `https://nextstrain.org/ncov/open/global/6m` (tập mở, đúng nguồn dữ liệu của ứng dụng).
- **API** `GET /api/datasets[/{slug}]` thêm `defaultAxis`, `dateCaveat`, `globalTreeUrl`. Dataset không có trong cấu hình (dataset tổng hợp của script đo, mầm bệnh đã bỏ) mở ở trục `"time"`, không có lý do riêng (`null`); link toàn cầu theo mầm bệnh nếu registry còn mầm bệnh đó, không thì `null`.
- **URL** (`state/view.ts`): tham số `m` ghi theo mặc định của cây, như Auspice. Cây mặc định `time` thì trục khoảng cách ghi `m=div`. Cây mặc định `div` thì trục thời gian ghi `m=num_date`, và trục khoảng cách không ghi gì. Link không có `m` mở ở trục mặc định của cây.
- **Ghi chú về ngày** (`tree/dateNote.ts` chọn câu chữ, `Sidebar.tsx` hiện): một dòng `caution` ở phần "Hiển thị", kèm nút ⓘ.
  - Cây có `date_caveat` thì dòng luôn hiện, ở cả hai trục. Câu ngắn theo lý do riêng của cây; ⓘ giải thích lý do đó, ghi năm gốc đọc từ cây, nói vì sao cây mở ở trục khoảng cách, rồi thêm phần chung.
  - Cây khác thì dòng chỉ hiện khi trục ngang là thời gian (trục `time`, hay bố cục clock), với câu ngắn chung. Phần chung gồm:
    - khoảng tin cậy chỉ tính trên một lần dựng, kèm số đo độ lặp lại (2,6 và 6,6 năm);
    - cây dồn mẫu vào Việt Nam để trả lời câu hỏi về mẫu gần đây, không để kết luận nguồn gốc xa hay thời điểm nút sâu;
    - link cây toàn cầu của Nextstrain, khi có.
- **Tần suất** (`FrequencyPanel.tsx`): dòng "Theo {cột}" thành "Theo {cột}, trong các mẫu đang hiện". ⓘ nói rõ tỉ lệ này không phải tỉ lệ lưu hành, và vì sao.

## Tiêu chí nghiệm thu

| ID | Tiêu chí | Kiểm |
|---|---|---|
| W1 | Registry đọc `default_axis`, `date_caveat`, `global_tree_url`; từ chối giá trị lạ và link không phải `https://`; mặc định `time`, không có, không có | pytest `test_pathogen_registry.py` |
| W2 | Đổi ba trường đó không đổi `config_sha256`; hash đầu vào của 12 dataset y hệt trước phase | pytest + `hash_dau_vao.py` |
| W3 | API trả ba trường theo cấu hình; dataset không có trong cấu hình nhận mặc định | pytest `test_datasets_api.py` |
| W4 | `m` ghi theo trục mặc định của cây (cả hai chiều), link không có `m` mở ở trục mặc định; round-trip với cả hai mặc định | vitest `view.test.ts`, `viewSync.test.ts` |
| W5 | Mở `/measles/n450` thì cây ở trục khoảng cách, URL không có `m`; chọn trục thời gian thì URL có `m=num_date`, tải lại giữ trục đó. `/dengue/denv1/genome` vẫn mở ở trục thời gian. `/dengue/all/genome` (fixture e2e không có cây này) kiểm trên stack chính | e2e + stack chính |
| W6 | Câu chữ ghi chú ngày đúng theo (lý do riêng, trục, bố cục), năm gốc lấy từ cây, có link khi có `globalTreeUrl`, không có link khi không có | vitest `dateNote.test.ts` |
| W7 | Cây DENV1 trục thời gian có dòng ghi chú; trục khoảng cách thì không; ⓘ có số 2,6 năm và link `nextstrain.org/dengue`. Cây sởi có dòng ghi chú ở cả hai trục | e2e |
| W8 | Tần suất ghi "trong các mẫu đang hiện"; ⓘ có câu "không phải tỉ lệ lưu hành" | vitest + e2e |
| W9 | Mọi bộ test qua; mutation đủ; ảnh 1280, 390 px không tràn ngang | pytest, vitest, `npm run e2e`, `e2e:web`, mutation |

Không mời reviewer: chỉ câu chữ và một mặc định hiển thị, không đụng quyền, dữ liệu hay khoa học.

## Kết quả (2026-11-21)

| ID | Kết quả |
|---|---|
| W1 | đạt: `test_pathogen_registry.py` (cây nào mở ở trục nào, link toàn cầu của ba mầm bệnh, mặc định khi không khai, sáu cấu hình hỏng bị từ chối) |
| W2 | đạt: bốn trường hợp đổi ba trường không đổi `config_sha256`; hash của cấu hình dengue y hệt hằng số cũ; `hash_dau_vao.py` cho 12 dòng y hệt giữa mã `main` và mã nhánh |
| W3 | đạt: `test_datasets_api.py`; stack chính sau khi khởi động lại `api`: `dengue-all`, `dengue-all-e` là `div` + `shared_clock`, `measles-n450` là `div` + `short_segment`, 9 cây còn lại `time` |
| W4 | đạt: `view.test.ts` (7 test mới, gồm round-trip cả hai trục trên cả hai mặc định), `viewSync.test.ts` (2 test) |
| W5 | đạt: e2e `date-notes.spec.ts` trên cây sởi; trên stack chính `/dengue/all/genome` mở ở "Độ phân kỳ", URL không có `?`, hộp ⓘ ghi "Gốc của cây rơi vào năm 1372" (ảnh 04) |
| W6 | đạt: `dateNote.test.ts` (6 test); `i18n.test.ts` bắt được một lỗi khi viết: năm gốc truyền dạng số thì `translate` ghi "1.372" |
| W7 | đạt: e2e (DENV1 trục thời gian có ghi chú, trục độ phân kỳ thì không, clock thì có lại; ⓘ có 2,6 năm và link `nextstrain.org/dengue`; cây sởi có ghi chú ở cả hai trục) |
| W8 | đạt: `i18n.test.ts`; e2e (dòng "Theo …, trong các mẫu đang hiện", ⓘ có "Đây không phải tỉ lệ lưu hành") |
| W9 | đạt: xem dưới |

Kiểm chứng trên mã cuối:
- pytest api 1.697 qua, 24 bỏ qua; worker 1.721 qua; ruff sạch.
- vitest 831 qua; typecheck, lint sạch.
- `npm run e2e` 158 qua, 1 bỏ qua (3 test mới); `npm run e2e:web` 167 qua, 1 bỏ qua.
- Mutation 23/23 bị bắt (`do-dac/scripts/mutation/mutants_p62b.py`, `mutants_p62b_list.py`). Lượt đầu Q21 "bị bắt" giả vì mã mutant không biên dịch (`note && false`); viết lại thành `note.lines.length < 0` thì bị e2e bắt thật.
- Ảnh 1280 và 390 px ở `do-dac/results/P62b-canh-bao/anh/`: không tràn ngang, không lỗi trang.

Không mời reviewer: chỉ câu chữ và một mặc định hiển thị.

## Điều cần biết

- Link cũ của `dengue-all`, `dengue-all-e`, `measles-n450` không có `m` từng mở ở trục thời gian, nay mở ở trục độ phân kỳ. Link có `m=div` vẫn như cũ. Muốn chia sẻ trục thời gian trên ba cây này thì link mang `m=num_date`, như Auspice.
- Số 2,6 và 6,6 năm là phép đo trên DENV1 genome (P62a, `SPEC-parity.md`, K10); câu chữ nói rõ là của DENV1. Đo lại thì sửa `dateNoteRepeat` ở `i18n.ts` và test `i18n.test.ts`.
- Năm gốc truyền cho `translate` dạng chuỗi: số bị định dạng theo ngôn ngữ ("1.372").
- Thêm cây có ngày yếu: khai `default_axis` và `date_caveat` trong `pathogen.toml`. Hai trường và `global_tree_url` nằm trong `_TREE_IRRELEVANT`, nên không làm dựng lại cây.
- Test e2e `compact.spec.ts` (G2) đọc câu chú thích của tần suất: đổi câu thì sửa cả test đó.
