# Kết quả đo

Tài liệu này trả lời một câu hỏi: năm vấn đề đã đo được ở Nextstrain có được xử lý trong ứng dụng này không. Mỗi tiêu chí dưới đây được đặt ngưỡng **trước khi viết mã** (mục Success Criteria của [`SPEC.md`](../SPEC.md)); không ngưỡng nào được nới sau khi đo. Bộ tiêu chí thì có đổi: tiêu chí 2 bị bỏ ở Phase 24 (ADR-011), 3d và 3e được thêm ở Phase 42. Cách đọc lại các kết quả sau review 2026-11-17 ở mục "Đọc lại sau review".

## Điều kiện đo

- Một máy Windows 11, Docker Desktop trên WSL 2 được cấp 8 nhân và 13 GB bộ nhớ. Cả số của Nextstrain lẫn số của ứng dụng đều đo trên máy này, với cùng phiên bản công cụ (Augur 34.1.4, Nextclade 3.24, IQ-TREE 3.0.1).
- Dữ liệu: 59.551 bản ghi dengue công khai từ GenBank, trong đó 4.305 của Việt Nam. Mọi phép đo trên cây dùng DENV1.
- Stack thật: trình duyệt hoặc script gọi qua nginx ở cổng 8080, PostgreSQL thật, công cụ sinh học thật. Không phép đo nào dùng mock.
- "Baseline" là số đo Nextstrain (Augur, Auspice, workflow dengue) ở giai đoạn đầu của đồ án.
- File số liệu của từng phép đo nằm ở [`docs/so-lieu/`](so-lieu/). Script đo nằm trong thư mục đo đạc của đồ án, ngoài repo này.

## Bảng tổng hợp

| # | Tiêu chí | Ngưỡng | Baseline (Nextstrain) | Kết quả trên ứng dụng | Đạt |
|---|---|---|---|---|---|
| 1 | Nộp một genome hợp lệ vào cây ≤ 5.000 tip, tip tạm hiện trên cây (từ Phase 38 chỉ phòng đã nộp và admin thấy, tới khi mẫu được công bố) | ≤ 30 giây | Nextclade chạy tay trên cây đang phát: 0,36 giây (đo sau, 2026-11-22); để mẫu thành tip thật: dựng lại cả cây, 2.020 giây | 2,4 giây ở cây 4.949 tip; 1,1 giây ở cây 1.964 tip | có |
| 1b | Mẫu gắn tạm có hàng xóm gần nhất trùng với cây dựng lại | ≥ 85% | Prototype: 88–91% | 95 trong 100 mẫu | có |
| 2 | Build không chạy lại bước gióng hàng; thời gian từng bước được ghi; N = 2.000 không chậm hơn baseline | ≤ 771 giây | 771 giây, trong đó gióng 72 giây | 755, 770, 770 giây trên cùng tập mẫu; mỗi bước có thời gian và log trong database | có, sát ngưỡng |
| 3 | Cây 35 nghìn tip: thời gian tới khung hình đầu | ≤ 1 giây | Auspice 4,44 giây | 0,47 giây (trung vị 5 lần, qua nginx) | có |
| 3b | Cây 35 nghìn tip: lọc hoặc đổi màu | ≤ 100 ms main thread bận | Auspice 1.971–2.879 ms | Nhiều nhất 40 ms; task dài nhất 26 ms | có |
| 3c | Rê chuột và bấm vào tip cho đúng mẫu | có | — | 100 tip ngẫu nhiên đều đúng | có |
| 4 | 4.305 bản ghi dengue Việt Nam: gán được tỉnh | ≥ 781 | 88 (2,0%) | 782 (18,2%) | có |
| 4b | Gán được tỉnh hoặc vùng | 2.306, tức mọi giá trị không trống | không có cấp vùng riêng: vài luật của Augur ghi tên vùng vào `division`, chỗ của tỉnh | 2.306 (53,6%); 0 giá trị chưa khớp | có |
| 4c | 331 cách viết của 63 tỉnh ra đúng tỉnh | ≥ 95% | Augur đúng 245 (74%) | 320 (96,7%) chỉ nhờ chuẩn hoá; 331 khi có bảng tên thay thế | có |
| 5 | Mẫu tên `Hà_Nội/01/2024` đi trọn luồng nộp và dựng cây | qua | `augur tree` thoát mã 2 | qua, kể cả khi tên là `Hà_Nội/01/2024; touch pwned` | có |
| 5b | Chuỗi tấn công trong tham số không được thực thi | không tạo file, job bị từ chối | `--tree-builder-args` thực thi lệnh | không file nào được tạo; công cụ ngoài danh sách bị từ chối trước khi chạy | có |

Hai tiêu chí của các mốc sau, đo thêm vì chúng trả lời cùng năm vấn đề:

| Tiêu chí | Baseline | Kết quả |
|---|---|---|
| Sửa một cách viết địa danh chưa khớp, tới lúc người xem thấy tỉnh mới trên cây | Sửa file TSV trong repo rồi chạy lại cả workflow (771 giây ở 2.000 chuỗi) | 0,64 giây; không job dựng cây nào được xếp, `tree.json` giữ nguyên hash |
| Mẫu nộp vào cây chính thức (hoặc được báo lý do) mà không ai gõ lệnh | Lịch nằm ngoài ứng dụng (GitHub Actions): nạp hằng ngày, `check-new-data` bỏ dựng cây khi sha256 của cả tập dữ liệu không đổi; không có đường cho mẫu chưa lên GenBank | Worker tự xét mỗi phút, chỉ dựng khi tập mẫu đổi; một lần xét tốn 19–64 ms mỗi bộ dữ liệu |

## Đo lại sau khi đưa dựng cây về workflow của Nextstrain (2026-10-26)

Từ Phase 20 ứng dụng dựng cây bằng chính workflow `nextstrain/dengue` (thêm `nextstrain/measles`, `nextstrain/ncov`), publish định dạng 2 mang mọi thuộc tính của workflow, và viewer làm thêm các việc của Auspice ([`specs/SPEC-parity.md`](../specs/SPEC-parity.md)). Các tiêu chí ở trên được đo lại với cùng script, cùng máy, trên dữ liệu ngày 2026-10-26.

| # | Ngưỡng | Mốc M7 (2026-10-13) | Đo lại | Đạt |
|---|---|---|---|---|
| 1 | ≤ 30 giây | 1,1 giây (cây 1.964 tip) | 2,1 giây, trung vị 20 lần (1,8 – 2,7), cây DENV1 1.705 tip | có |
| 2 | — | 755 – 770 giây | bị thay bởi [ADR-011](decisions/ADR-011-khoa-hoc-chay-bang-workflow-nextstrain.md): cây dựng bằng workflow của Nextstrain, không còn bước dựng riêng của ứng dụng; xem dưới | — |
| 3 | ≤ 1 giây ở 35 nghìn tip | 0,47 giây | 0,67 giây; 100 nghìn tip mở trong 1,40 giây, không lỗi | có |
| 3b | ≤ 100 ms main thread | nhiều nhất 40 ms | nhiều nhất 98 ms (lọc theo ngày khi tô theo clade) | có, sát ngưỡng |
| 3c | 100 tip đúng | 100/100 | 100/100 (`e2e/viewer.spec.ts`) | có |
| 4 | ≥ 781 | 782 trên 4.305 | 782 trên 4.331 (18,1%) | có |
| 4b | mọi giá trị không trống | 2.306; 0 chưa khớp | 2.306; 0 chưa khớp | có |
| 4c | ≥ 95% | 320 (96,7%); 331 với bảng tên | 320 (96,7%); 331 với bảng tên | có |
| 5, 5b | qua | qua | qua, kể cả khi tên `Hà_Nội/01/2024; touch pwned` đi qua Snakemake và workflow thật | có |
| Sửa địa danh | — | 0,64 giây | 1,51 giây, trung vị 3 lần; không job dựng cây nào được xếp, hash của cây giữ nguyên | — |

- **Tiêu chí 1** chậm gấp đôi; vì sao thì **chưa tìm hiểu** (cây nhỏ hơn, nên không phải do số tip). Vẫn cách ngưỡng hơn 10 lần.
- **Tiêu chí 3** chậm đi rõ ở cây lớn: `tree.json` định dạng 2 nặng gần gấp đôi (6,6 MB ở 35 nghìn tip, so với 3,5 MB), có long task 50 – 156 ms lúc tải mà trước đây không có, và khi tô theo clade viewer vẽ khoảng 57 nghìn nét nhánh thay vì 20 nghìn. Đổi sang bố cục toả tròn ở 35 nghìn tip bận 137 ms (trước 49 ms). Chưa tối ưu: việc làm cho ngang Nextstrain về chức năng được ưu tiên trước. Số liệu: `viewer_35000_tip_p30.json`, `viewer_100000_tip_p30.json`, `viewer_denv1_p30.json`.
- **Sửa địa danh** chậm hơn vì mẫu được đo nay nằm trong cả cây genome lẫn cây gen E, nên mỗi lần sửa xếp hai job publish.
- **Tiêu chí 4**: lệnh `geo-report --pathogen dengue`. Từ khi có SARS-CoV-2, 3.298 mẫu ghi tỉnh là "Vietnam" (cách tập mở của Nextstrain ghi khi không biết tỉnh); chúng nay được tính là thiếu thông tin, không phải cách viết chưa khớp.
- **Thời gian dựng cây (thay tiêu chí 2)**: job dựng cây DENV1 (2.000 mẫu được chọn, 1.705 tip sau các bộ lọc của workflow) chạy 739 giây; cây sởi N450 (2.000 mẫu, 1.817 tip) 356 giây; cây SARS-CoV-2 Việt Nam (3.000 mẫu, 2.931 tip) 1.279 giây. So khoa học với cây của workflow chạy nguyên bản: [`specs/SPEC-parity.md`](../specs/SPEC-parity.md), dòng K9.
- Số liệu: `thoi_gian_nop_p30.json`, `sua_dia_danh_tron_luong_p30.json`, `dia_danh_dengue_p30.json`, `dia_danh_331_cach_viet_p30.json`.

## Đo lại sau khi sửa viewer và tip tạm (2026-10-27)

Sau Phase 33 (cây vẽ trong Web Worker), 34–36 (tip tạm qua bộ lọc và lên bản đồ, nộp nhiều chuỗi) và 36b, hai nhóm tiêu chí được đo lại trên mã cuối, cùng máy và cùng script với các lần trước. Tiêu chí 1b đo lần đầu trên cây dựng bằng workflow của Nextstrain.

| # | Ngưỡng | Mốc M7 | Đo lại 2026-10-26 | Đo lại 2026-10-27 | Đạt |
|---|---|---|---|---|---|
| 1b | ≥ 85% | 95 trong 100 (cây dựng bằng đường build cũ) | không đo lại | **96 trong 100** (cây dựng bằng workflow) | có |
| 3 | ≤ 1 giây ở 35 nghìn tip | 0,47 giây | 0,67 giây | 0,78 giây; 100 nghìn tip 1,67 giây | có |
| 3b | ≤ 100 ms main thread | nhiều nhất 40 ms | nhiều nhất 98 ms | nhiều nhất 93 ms (đổi cột màu); trung vị của mọi lần lọc dưới 25 ms | có |

### 1b trên cây dựng bằng workflow

Cùng chỉ số và cùng cách bốc mẫu với mốc M7, nhưng mọi cây dựng bằng đường của job `build_dataset` (workflow `nextstrain/dengue` chép trong repo), và gắn tạm bằng `place_on_build`, đúng hàm của job nộp mẫu. Script: `do-dac/scripts/p37-do-lai/do_gan_tam_workflow.py`, chạy trong container worker; dataset tạm, hai build, các job và thư mục của chúng được xoá khi xong (database lại 12 dataset).

1. Cây DENV1 đang phát (build 79, 1.705 tip) là cây đầy đủ. Bốc 100 tip, seed 1: 82 mẫu Việt Nam, 18 mẫu bối cảnh.
2. Dựng cây từ 1.605 tip còn lại bằng workflow: 1.589 tip (workflow loại 16), 553 giây.
3. Gắn tạm từng mẫu lên cây đó: cả 100 mẫu gắn được, trung vị 0,59 giây mỗi mẫu, chậm nhất 1,26 giây.
4. So tập mẫu cũ gần nhất của mỗi mẫu trong cây đã gắn với cây đầy đủ.

| | Gắn đúng |
|---|---|
| Cả 100 mẫu | 96 (96%) |
| 82 mẫu Việt Nam | 79 (96,3%) |
| 18 mẫu bối cảnh | 17 (94,4%) |
| Trần: cây đầy đủ so với cây đầy đủ dựng lại | 99 trong 99 |
| Cây đã gắn so với cây đầy đủ dựng lại | 97 trong 99 |

- **Trần của chỉ số:** dựng lại cây từ 1.705 tip của build hiện hành bằng workflow lần nữa (1.691 tip, 595 giây). Workflow không cố định seed của IQ-TREE, nên đây là hai lần chạy độc lập như lịch dựng lại thật. Một mẫu bị loại ở lần dựng lại, nên chỉ so 99 mẫu.
- Bốn mẫu gắn sai: ba mẫu Việt Nam ở phần cây dày đặc mẫu rất giống nhau (cách hàng xóm gần nhất khoảng 2 tới 7 đột biến), và một mẫu bối cảnh của Trung Quốc nằm trên một cành dài.
- Giới hạn như mốc M7: một lần bốc 100 mẫu, một serotype; chỉ xét hàng xóm gần nhất.
- Số liệu: `gan_tam_p37.json` (có kết quả của từng mẫu).

### 3, 3b sau Phase 33

Harness W5 như các lần trước, qua nginx, 5 lần mỗi cây; cả 15 lần chạy vẽ bằng worker, không lỗi trang. Số là trung vị, ms.

| Thao tác, cây 35 nghìn tip | Mốc M7 | Đo lại 2026-10-26 | Phase 33 | Đo lại 2026-10-27 (nhiều nhất) |
|---|---:|---:|---:|---:|
| Khung hình đầu | 470 | 670 | 787 | 783 |
| Đổi cột màu | 28 | 73 | 66 | 69 (93) |
| Lọc theo giá trị | — | 33 | 18 | 22 (27) |
| Bỏ lọc | — | 67 | 13 | 12 (14) |
| Lọc theo ngày | 20 | 64 | 12 | 12 (18) |
| Đổi sang toả tròn | — | 137 | 47 | 45 (49) |

- Lọc theo ngày nhanh hơn mốc M7; đổi cột màu và khung hình đầu vẫn chậm hơn mốc M7, vì định dạng 2 nặng hơn và việc nạp worker vẽ cộng thêm khoảng 80 ms vào khung hình đầu (Phase 33).
- Cây 100 nghìn tip mở trong 1,67 giây (2026-10-26: 1,40 giây), với 3 tới 4 long task 55–140 ms lúc tải. Không có ngưỡng cho cỡ này; vì sao chậm hơn lần đo trước thì **chưa tìm hiểu**.
- Cây DENV1 thật (1.705 tip): khung hình đầu 265 ms; lần vẽ lâu nhất 4,9 ms trên 70 lần vẽ của các thao tác.
- Số liệu: `viewer_35000_tip_p37.json`, `viewer_100000_tip_p37.json`, `viewer_denv1_p37.json`.

## Đo lại sau bố cục Lai, animation và bố cục clock (2026-10-27)

Sau Phase 38–41 (mẫu chưa công bố, bố cục "Lai" với hai panel theo Auspice, animation theo thời gian, bố cục clock), viewer được đo lại bằng harness W5 cộng ba phép đo mới, qua nginx, 5 lần mỗi cây. Script `do-dac/scripts/p42-do-lai/do_viewer_p42.mjs` (dựng từ harness W5, các thao tác cũ không đổi); chi tiết ở `do-dac/results/P42-do-lai/README.md`.

| # | Ngưỡng | Đo lại 2026-10-27 (P37) | Đo lại sau Phase 41 | Đạt |
|---|---|---|---|---|
| 3 | ≤ 1 giây ở 35 nghìn tip | 0,78 giây | 0,80 giây | có |
| 3b | ≤ 100 ms main thread | nhiều nhất 93 ms | nhiều nhất 71 ms (đổi cột màu); đổi sang clock 57 ms (nhiều nhất 63) | có |
| 3d (mới, A5) | ≤ 30 ms main thread mỗi nhịp animation, 35 nghìn tip | — | 6,4 ms (nhiều nhất 6,9) | có |
| 3e (mới, E4) | ≤ 50 ms main thread khi lọc lúc panel đa dạng mở, 35 nghìn tip | — | 31 ms (nhiều nhất 33), task dài nhất 14 ms | có |

| Thao tác, trung vị ms (nhiều nhất) | 35 nghìn tip, P37 | 35 nghìn tip | 100 nghìn tip | DENV1 |
|---|---:|---:|---:|---:|
| Khung hình đầu | 783 | 798 | 1.723 | 261 |
| Đổi cột màu | 69 (93) | 66 (71) | 124 (134) | 16 (17) |
| Lọc theo giá trị | 22 (27) | 23 (30) | 24 (31) | 16 (19) |
| Lọc theo ngày | 12 (18) | 12 (18) | 15 (18) | 9 (13) |
| Đổi sang toả tròn | 45 (49) | 39 (41) | 96 (99) | 11 (26) |
| Đổi sang clock | — | 57 (63) | 168 (169) | 13 (16) |
| Một nhịp animation | — | 6,4 (6,9) | 8,1 (8,9) | 5,4 (6,0) |
| Lọc khi panel đa dạng mở | — | 31 (33) | 42 (92) | 31 (35) |

- **Panel đa dạng tính lại theo bộ lọc trong worker:** panel đổi khoảng 518 ms sau khi bấm lọc, trong đó 500 ms là chờ bộ lọc yên (như Auspice chờ trước khi tính lại); worker tính và gửi lại trong 4–6 ms ở 35 nghìn tip, 6 ms ở 100 nghìn tip.
- **Animation:** worker vẽ khoảng 20 khung hình mỗi giây; ở 35 nghìn tip có một task 36,5 ms trong một lần đo, các lần khác dưới 11 ms.
- **Sửa khi đo:** lần đo đầu cho đổi sang clock ở 100 nghìn tip bận 306 ms, vì lưới tìm nhánh ghi mỗi nhánh chéo vào mọi ô của hộp bao của nó (14,7 triệu mục). Nay đoạn chéo chỉ được ghi vào các ô nó đi qua (3,2 triệu mục): đổi sang clock 168 ms, đổi sang toả tròn 195 thành 96 ms ở 100 nghìn tip; bố cục chữ nhật không đổi. Test viết trước, mutation 4/4.
- Cây 100 nghìn tip mở trong 1,72 giây ở lượt này và 1,45 giây ở lượt trước khi sửa lưới, với cùng mã ở phần tải; khoảng dao động này **chưa tìm hiểu**.
- Số liệu: `viewer_35000_tip_p42.json`, `viewer_100000_tip_p42.json`, `viewer_denv1_p42.json`.

## Bản đồ biểu đồ tròn và các chức năng Auspice cuối (2026-10-28)

Phase 47 vẽ mỗi địa bàn trên bản đồ thành một biểu đồ tròn theo màu đang tô, như Auspice (`specs/SPEC-viewer-ban-do-tron.md`). Dataset tổng hợp 35 nghìn tip không có cột địa danh, nên trên nó bản đồ không hiện; phép đo M8 chạy trên DENV1 (1.705 tip, bản đồ ở chế độ tròn), cùng harness P42, qua nginx, 5 lần:

| Thao tác, DENV1 | P42 | P47 |
|---|---:|---:|
| Đổi cột màu, bận main thread trung vị | 15,6 ms | 16,9 ms |
| Lọc theo giá trị | 15,7 ms | 15,0 ms |
| Lọc theo ngày | 9,1 ms | 9,2 ms |
| Animation, tổng bận trong 3 giây | 318,8 ms | 498,4 ms |
| Animation, task dài nhất | 6,5 ms | 17,9 ms |

Mỗi nhịp animation nay tính và vẽ lại các biểu đồ tròn: khoảng 8,3 ms thay vì 5,3 ms, dưới ngưỡng 30 ms (A5). Số liệu: `do-dac/results/P47-bieu-do-tron/do/`.

Phase 48 và 49 thêm các chức năng Auspice còn thiếu (`specs/SPEC-viewer-auspice-nho.md`, `SPEC-viewer-auspice-lon.md`). Lọc DENV1 theo clade DENV1/III (21 tip) rồi bật "Tập trung vào mẫu đang hiện" thì 21 tip đó trải từ 8 px lên 627 px theo chiều dọc ở khung 1.280 × 800 (`do-dac/results/P49-auspice-lon/anh/ket-qua.json`).

## Dựng lại 12 cây sau Phase 52–54 (2026-11-19)

Phase 52 đổi cách tính hash cấu hình và bỏ hai cột metadata, nên cả 12 hash đầu vào đổi; lịch dựng cây được tắt từ
Phase 52 tới khi Phase 54 xong, để 12 cây dựng lại một lần. Sau đó đo lại tiêu chí 1 và 1b, lần đầu cho cả cây gen E.

**Dựng lại.** Bật lại lịch: 11 job được xếp ngay (cây SARS-CoV-2 có chu kỳ 168 giờ nên xếp tay). Cả 12 job thành công,
mỗi dataset một build hiện hành mới, tổng khoảng 2 giờ 5 phút trên một worker:

| Dataset | Thời gian | Mẫu | Dataset | Thời gian | Mẫu |
|---|---:|---:|---|---:|---:|
| `dengue-all` | 11:42 | 1.999 | `dengue-all-e` | 5:47 | 1.684 |
| `dengue-denv1` | 13:17 | 1.727 | `dengue-denv1-e` | 8:16 | 1.987 |
| `dengue-denv2` | 14:47 | 1.960 | `dengue-denv2-e` | 7:17 | 1.983 |
| `dengue-denv3` | 13:41 | 1.981 | `dengue-denv3-e` | 7:18 | 1.980 |
| `dengue-denv4` | 9:09 | 1.615 | `dengue-denv4-e` | 6:16 | 1.991 |
| `measles-n450` | 5:57 | 1.817 | `sars-cov-2-vietnam` | 21:55 | 2.932 |

**Tiêu chí 1** (cách đo ở mục dưới; nay đọc `placements?scope=mine` vì mẫu nộp mặc định chưa công bố, 10 lần mỗi loại):

| Chuỗi nộp | Cây | Trung vị | Nhanh nhất – chậm nhất |
|---|---|---|---|
| Genome DENV1 | `dengue-denv1`, 1.727 tip | 2,53 giây | 1,76 – 4,22 |
| Chỉ gen E, DENV1 (1.000–4.999 nt) | `dengue-denv1-e`, 1.987 tip | 1,93 giây | 1,78 – 2,29 |

- Cả 20 mẫu được gắn tạm; mỗi chuỗi gen E được nhận là loại "E" và chỉ gắn lên cây gen E.
- Genome nay được gắn lên cả cây genome và cây gen E (Phase 54); số đo là lúc tip hiện trên cây genome, khi lần gắn thứ
  hai còn đang chạy.

**Tiêu chí 1b** (cùng cách đo, cây dựng bằng workflow như job dựng cây):

| Cây | Mẫu bỏ ra | Gắn đúng | Việt Nam | Bối cảnh | Trần (hai cây đầy đủ) |
|---|---:|---:|---:|---:|---:|
| `dengue-denv1` | 100 | 96 (96%) | 81/84 | 15/16 | 98/99 |
| `dengue-denv1-e` | 20 | 20 (100%) | 19/19 | 1/1 | 20/20 |

- Một lần gắn lên cây gen E mất 0,38 giây (trung vị), chậm nhất 0,64.
- Cây gen E: 20 mẫu là cỡ mẫu nhỏ, đủ để thấy gắn tạm theo reference gen E rơi đúng chỗ, chưa đủ để nói về tỉ lệ sai.

**Chuỗi gen E đã nộp thành tip chính thức** (trên stack e2e, `dengue-denv1-e` của fixture): một chuỗi gen E thật
1.485 nt nộp qua giao diện và công bố ngay, được nhận là gen E (`E_coverage` 1,0), gắn tạm, rồi lần dựng cây kế tiếp đưa
nó vào cây. Tập mẫu gần nhất trong cây chính thức trùng hẳn với lúc gắn tạm (4/4 mẫu); không có lý do nào bị ghi ở
`submission_outcome`. Bản ghi GenBank gốc (cùng chuỗi) được loại khỏi tập hàng xóm ở cả hai cây.

- Số liệu: `thoi_gian_nop_r1_genome.json`, `thoi_gian_nop_r1_gen_e.json`, `gan_tam_r1_denv1.json`,
  `gan_tam_r1_denv1_e.json`, `tip_gen_e_r1.json`.

## Dựng lại 12 cây sau Phase 70 (2026-11-29)

Phase 70 đổi cách chọn mẫu theo các quyết định khoa học của review lần hai: cây sởi luôn có 34 chủng tham chiếu của
upstream, cây gen E không lọc theo độ phủ (như upstream), kho bối cảnh của SARS-CoV-2 lên 25.000 mẫu. Cả 12 hash đầu
vào đổi nên 12 cây được dựng lại (R3). Chi tiết ở [`specs/SPEC-build-workflow.md`](../specs/SPEC-build-workflow.md),
mục R3.

- **Dựng lại.** 12 job thành công, tổng 106,5 phút trên một worker.
- **Sởi.** 34/34 chủng của `include_strains_N450.txt` (vaccine Edmonston và chủng tham chiếu genotype của WHO) là tip
  của cây; cây trước có 6/34.
- **Gen E.** Tip có độ phủ gen E dưới 0,9 nay vào cây như ở upstream: `dengue-all-e` 68, DENV1 55, DENV2 86, DENV3 72,
  DENV4 60 (cây trước: 0). Cửa nộp mẫu vẫn đòi độ phủ 0,9; đó là ngưỡng riêng của VStrain (`specs/SPEC-gen-e.md`).
- **SARS-CoV-2.** Trung vị số đột biến từ tip bối cảnh tới tip Việt Nam gần nhất vẫn là 7; phần bối cảnh 569 tip từ 65
  nước (trước 723 tip, 88 nước).
- **1b gen E** (DENV1, 20 mẫu bỏ ra, seed 1): 18/20 gắn đúng (Việt Nam 15/15, bối cảnh 3/5), bằng trần 18/20 của chính
  lượt đo; R1 là 20/20. Hai mẫu lệch là mẫu bối cảnh có độ phủ gen E 1,0; vì sao lệch thì **chưa tìm hiểu**.
- **Lỗi tìm ra khi đo.** Gốc cây do `augur ancestral` suy ra có thể chứa `-`, mà Nextclade bỏ mọi `-` khi đọc
  reference. Vì vậy gắn tạm hỏng trên cây có gốc như vậy: cây gen E làm Nextclade sập, cây genome làm nó dừng vì đột
  biến trên nhánh không khớp. Cây DENV2, DENV4 và DENV4 gen E bị từ build đầu tiên (Phase 24); chưa mẫu nộp nào gặp vì
  database phát triển chưa có mẫu nộp DENV2–4. Nay lần gắn tạm thay `-` bằng base của reference và viết lại các đột biến
  tương ứng trong một bản sao cây; cây và bản publish không đổi.
- Số liệu: ngoài repo, như các phép đo khác của R3 (`specs/SPEC-build-workflow.md`, mục R3).

## Cây RSV và dựng lại cây SARS-CoV-2 (R4, 2026-12-05)

Phase 78 thêm mầm bệnh thứ tư (RSV-A, cây đoạn gen G) và Phase 79 ghim phiên bản bộ dữ liệu Nextclade mà hai workflow
tự tải, nên hash đầu vào của cây RSV và cây SARS-CoV-2 đổi. R4 nạp nguồn RSV rồi dựng hai cây đó; mười cây dengue và
cây sởi không phải dựng lại. Chi tiết ở [`specs/SPEC-nhieu-mam-benh.md`](../specs/SPEC-nhieu-mam-benh.md), mục R4.

- **Nạp RSV-A.** 43 giây, 39.478 mẫu, trong đó 337 của Việt Nam (mới nhất 2026-07-09, 12 mẫu có tỉnh).
- **Cây RSV-A gen G.** 1 phút 46 giây; 756 tip từ 63 nước. Việt Nam 50 tip, nhiều thứ hai sau Hoa Kỳ (58). Chỉ 50 trong
  337 mẫu Việt Nam vào được cây vì ngưỡng `min_length: 600` mà chính workflow upstream đặt cho cây gen G, và chỉ 1 trong
  50 mẫu đó ghi tỉnh: cây này là **bối cảnh lịch sử**, không phải giám sát hiện tại.
- **Dựng lại cây SARS-CoV-2.** 21 phút 06 giây. Ghim phiên bản bộ dữ liệu Nextclade không làm cây xấu đi: 2.805 tip
  (trước 2.804), phần bối cảnh 570 tip từ 66 nước (trước 569 từ 65), và trung vị số đột biến từ một tip Việt Nam tới
  tip bối cảnh gần nhất vẫn là **7** (p25 4, p75 10, p90 13, lớn nhất 32). Nguồn dữ liệu cố ý **không** nạp lại, để
  phép so chỉ khác một thứ.
- **Một lỗi lộ ra khi dựng thật.** Lần dựng cây RSV đầu tiên hỏng ở rule cuối của workflow: script đổi tên tip đọc cột
  hiển thị **sau** khi cột mã đã thành index của bảng metadata, nên khai cả hai là cùng một cột cho `KeyError`. Cổng của
  một mầm bệnh mới chạy trên metadata của upstream, còn job dựng cây chạy trên metadata do ứng dụng ghi, nên cổng không
  bắt được lỗi này.
- **Tín hiệu giám sát trên dữ liệu thật.** 71 cặp (tỉnh, dòng) được ghi làm mốc trên 13 bộ dữ liệu; 0 tín hiệu đang mở.
  Đúng như thiết kế: lần publish đầu của một bộ dữ liệu chỉ ghi mốc, không gọi dữ liệu đã có là "lần đầu"
  (`docs/decisions/ADR-016-tin-hieu-giam-sat-ghi-khi-xay-ra.md`).
- **Cái giá của hai tính năng mới.** Bước publish chậm thêm 3,3% khi ghi tín hiệu (Phase 75, đo trên cây DENV1 thật;
  ngưỡng tự đặt 10%). Hai dải mới của bản đồ (Phase 77) thêm 0,010 ms khi đổi màu và 0,181 ms khi đổi cấp địa bàn, trên
  một panel mất 19,1–29,5 ms.
- Số liệu và ảnh: ngoài repo (`do-dac/results/R4-mam-benh-moi/`).

## Đọc lại sau review (2026-11-17, sửa ở Phase 65)

Ngày 2026-11-17 tám reviewer đọc lại toàn bộ ứng dụng và đối chiếu từng phần với mã của Nextstrain. Số đo ở các mục
trên giữ nguyên; mục này nói chúng chứng minh được gì, sửa các so sánh không công bằng, và thêm hai phép đo baseline
mà review yêu cầu. Câu "năm vấn đề đều được xử lý" ở các bản trước không còn đúng với mã cuối.

**Năm vấn đề, sau cùng:**

| Vấn đề | Trạng thái | Vì sao |
|---|---|---|
| 1. Mẫu mới phải chờ dựng lại cả cây | Né bằng tip tạm | Dựng cây vẫn mất 6–22 phút (mục "Dựng lại 12 cây"). Mẫu mới có vị trí ước lượng sau 2–3 giây, rồi vào cây chính thức ở lần dựng sau (Phase 52) |
| 2. Mỗi lần dựng cây gióng hàng lại | Bỏ | Từ Phase 24 cây dựng bằng chính workflow của Nextstrain (ADR-011), nên gióng lại mỗi lần; đổi lấy kết quả khoa học như Nextstrain (K9) |
| 3. Viewer chậm ở cây lớn | Giải | Ở cây 35 nghìn tip như tiêu chí 3; ở cây thật DENV1 cũng nhanh hơn rõ (bảng dưới) |
| 4. Địa danh Việt Nam | Giải phần mô hình | Cấp miền, vùng, tỉnh và hiệu lực theo thời gian là thật; con số "2% lên 18%" thì phần lớn làm được bằng vài luật của Augur (dưới) |
| 5. Tên mẫu và tham số | Giải trong bối cảnh web | Mã nội bộ là cùng mẫu thiết kế mà workflow dengue đã dùng (`strain_id_field: "accession"`); điểm mới là không tham số nào của người dùng tới được dòng lệnh |

**Tiêu chí 1: baseline đúng là Nextclade.** Baseline ở bảng tổng hợp là dựng lại cả cây (2.020 giây ở 5.000 mẫu). Người
dùng Nextstrain muốn biết một genome mới rơi vào đâu thì không dựng lại cây: họ chạy `nextclade run --input-tree`, hoặc
mở Nextclade Web với tham số `input-tree` (`nextclade-web/src/io/loadInputs.ts`, dòng 9). Đo lệnh đó trên cùng cây DENV1
hiện hành (build 270, 1.733 tip), cùng reference và tham số mà tip tạm dùng, 8 luồng, mỗi lần một genome:

| Đường | Trung vị | 5 lần |
|---|---|---|
| `nextclade run --input-tree`, chạy tay trong container worker | 0,36 giây | 0,33 – 0,37 |
| Nộp qua VStrain tới khi tip tạm hiện (R1, cây 1.727 tip) | 2,53 giây | 1,76 – 4,22 (10 lần) |

Đặt mẫu thì VStrain chậm hơn lệnh tay khoảng 2 giây (hàng đợi job, ghi database, trình duyệt đọc lại), vì nó chạy đúng
lệnh đó. Phần VStrain thêm là vòng đời của mẫu: lưu, riêng tư theo mẫu, gắn lại sau mỗi lần dựng, tự vào cây chính
thức, báo lý do khi không vào. Script `do-dac/scripts/p65-don-dep/do_nextclade_cli.py`; số liệu `nextclade_cli_p65.json`.

**Tiêu chí 3: cây cỡ thật.** Tiêu chí 3 chỉ đo ở cây tổng hợp 35 nghìn tip, trong khi cây thật lớn nhất có 2.932 tip.
Số đo Auspice ở các cỡ nhỏ hơn (giai đoạn đầu, cây tổng hợp):

| Tip | 1 nghìn | 5 nghìn | 10 nghìn | 35 nghìn |
|---|---|---|---|---|
| Auspice: tới khi cây hiện | 0,37 giây | 0,85 giây | 1,32 giây | 4,44 giây |
| Auspice: lọc theo ngày, long task dài nhất | 78 ms | 242 ms | 513 ms | 1.677 ms |
| Auspice: đổi màu, long task dài nhất | 114 ms | 364 ms | 682 ms | 2.491 ms |

Đo thêm trên cây DENV1 thật (build 270, 1.733 tip), Auspice 3.0.0 (`auspice view` trong image worker) và VStrain qua
nginx, cùng máy, cùng buổi, 5 lần (trung vị, bỏ lần khởi động):

| Thao tác | Auspice: main thread | VStrain: main thread |
|---|---|---|
| Tới khi cây hiện | 1,29 giây | 0,31 giây |
| Đổi màu | 1.173 ms (long task dài nhất 620 ms) | 22 ms |
| Lọc theo ngày | 1.994 ms (1.397 ms) | 36 ms |
| Đổi sang bố cục toả tròn | 2.767 ms (1.336 ms) | 47 ms |

- Cây thật nặng hơn cây tổng hợp cùng cỡ nhiều với Auspice (nhiều cột, đột biến trên nhánh): ở lượt đo này cây tổng hợp
  1 nghìn tip lọc theo ngày bận 79 ms, cây DENV1 1.994 ms.
- Máy lúc đo chậm hơn giai đoạn đầu: cây tổng hợp 1 nghìn tip lượt này mất 0,75 giây tới khi hiện (giai đoạn đầu 0,37).
  Vì vậy chỉ so hai cột của bảng này với nhau, không so với bảng trên.
- Hai harness khác nhau: Auspice đo theo task của Chromium (`TaskDuration`), cửa sổ 1.600 × 900; VStrain đo task của
  main thread, cửa sổ 1.920 × 1.080. Script `do-dac/scripts/auspice-profiling/do_trinh_duyet.mjs`,
  `do-dac/scripts/p61-viewer-url/do_viewer_p61.mjs`; số liệu `auspice_denv1_p65.json`, `auspice_synth_1000_p65.json`,
  `viewer_denv1_p65.json`.

**Tiêu chí 4: 88 không phải năng lực của Augur.** 88 là số bản ghi mà GenBank đã ghi tên tỉnh ở `division`. Ngưỡng 781
đúng bằng tổng ba chuỗi đã biết: 562 bản ghi "Nha Trang" (một tên thay thế; Augur không có luật cho Nha Trang), 131
"Hanoi" (luật mặc định `Hanoi/*` của Augur đưa nó vào `location`, nên không thành tỉnh) và 88. Phần hơn thật là cấp vùng
(1.524 bản ghi chỉ ra được vùng), hiệu lực theo thời gian (bộ 63 và bộ 34 tỉnh) và sửa tên thay thế mà không dựng lại
cây. Trên cây DENV1, mẫu Việt Nam chỉ có hai tỉnh: con số này là hạ tầng sẵn cho dữ liệu của phòng xét nghiệm, không
phải "từ 2% lên 18%" về hiểu biết dịch tễ. Baseline của 4c có một định nghĩa: Augur ra đúng tỉnh 245 trong 331 cách viết
(74%) khi bỏ qua khác biệt dấu và dấu cách; luật của Augur chỉ đổi 30 giá trị trong đó.

**Tiêu chí 5: điều kiện của baseline.** Tiêu chí 5 đo `augur tree` gọi trực tiếp. Workflow dengue dùng accession làm
mã mẫu, nên tên tiếng Việt không làm nó hỏng. Với 5b, chuỗi tấn công chỉ chạy khi chính người gõ lệnh đưa nó vào
`--tree-builder-args`: với dòng lệnh thì không phải lỗ hổng. Nó chỉ thành lỗ hổng khi một ứng dụng web nhận tham số từ
người dùng rồi chuyển cho Augur, là bối cảnh của VStrain.

**Lịch.** Bản trước ghi lịch của Nextstrain "chạy lại dù dữ liệu có đổi hay không". Sai: workflow dengue nạp dữ liệu
hằng ngày, rồi job `check-new-data` so sha256 của cả tập dữ liệu và bỏ bước dựng cây khi nó không đổi. VStrain so ở mức
từng cây (tập mẫu được chọn), và xét lịch ngay trong ứng dụng; hơn ở độ mịn, không phải ở ý tưởng.

**Cái giá đã đo và các hạn chế còn lại.**

- Cách chọn mẫu dồn 75% vào Việt Nam (K10, Phase 62a) giữ được nguồn du nhập và clade của tip Việt Nam, nhưng phần sâu
  của cây kém hơn cách chọn của upstream: độ tin cậy về nước ở 20 nút cổ nhất 0,52 so với 0,69; ngày gốc dao động
  2,6 năm giữa các lần dựng so với 0,5; 51–55 nước bối cảnh so với 82–88. Viewer ghi chú điều này cạnh ngày (Phase 62b)
  và trỏ tới cây toàn cầu của Nextstrain.
- Sao lưu nằm cùng máy; `docs/VAN-HANH.md` hướng dẫn chép ra ngoài và thử khôi phục, mã không tự gửi đi đâu (Phase 64).
- Worker chạy công cụ ngoài cùng UID với chính nó; chỉ có `PR_SET_DUMPABLE` chặn đọc môi trường (Phase 64).
- VStrain phụ thuộc Nextstrain nhiều hơn tên gọi gợi ý: dữ liệu curate từ `data.nextstrain.org`, workflow ghim một
  commit, viewer tự viết phải theo Auspice.

**Đề xuất gửi upstream (không làm trong đồ án):**

1. `augur/data/geolocation_rules.tsv`: thêm luật cho Nha Trang (→ Khánh Hòa), sửa ba luật lạ `Binh Dinh` → `Binhdinh`,
   `Tra Vinh` → `Travinh`, `Central Region` → `Vietnam` (dòng 45126, 45154, 45137), và hai luật làm mất tỉnh:
   `Quangnam` chỉ còn vùng `South Central Coast` (dòng 45150), `Vinh Phuc/*` thành `Vinhphuc` (dòng 45155).
2. Auspice `src/util/treeJsonProcessing.ts`, dòng 182: `nodesArray.push(...flattenTree(treeRootNode))` trải mảng vào
   tham số hàm và tràn stack ở khoảng 100 nghìn tip; thay bằng một vòng lặp là đủ.
3. Gốc cây mà `augur ancestral` suy ra có thể chứa `-`, và Nextclade bỏ mọi `-` khi đọc reference, nên dùng một cây của
   Nextstrain làm cây tham chiếu cho `nextclade run --input-tree` thì gắn mẫu mới hoặc sập (bản dịch gen) hoặc lệch toạ
   độ (bản genome). Tìm ra ở R3, sửa ở phía ứng dụng bằng cách lấp `-` theo base của reference rồi viết lại cây
   (`backend/app/submissions/placement.py`); chỗ sửa đúng nằm ở tổ hợp augur + Nextclade của upstream.

## Điều ứng dụng không làm tốt hơn

Từ Phase 24 cây được dựng bằng chính workflow của Nextstrain, nên gióng hàng và các bước dưới đây là của workflow, không còn của ứng dụng; bảng dưới là số đo của mốc M7, giữ lại làm lịch sử. Sau khi đo lại, ứng dụng còn kém mốc M7 ở hai chỗ: nộp mẫu chậm hơn gấp đôi (2,53 so với 1,1 giây), và viewer mở cây lớn chậm hơn (0,80 so với 0,47 giây ở 35 nghìn tip; các mục trên).

**Dựng cây không nhanh hơn Nextstrain (mốc M7).** Gióng từng mẫu một lần lúc nhập bỏ được bước gióng hàng, là bước tăng nhanh hơn tuyến tính theo số mẫu. Nhưng `augur refine`, bước chiếm phần lớn thời gian và chạy một luồng, lại chậm hơn trên đầu vào của ứng dụng, và ăn hết phần tiết kiệm được.

| Bước (giây) | Nextstrain, 2.000 | Ứng dụng, 2.000 (cùng tập mẫu, 3 lần) | Nextstrain, 5.000 | Ứng dụng, 5.000 |
|---|---|---|---|---|
| Chọn mẫu và gióng | 77,0 | 0,1 – 0,3 | 322,9 | 1,1 |
| `tree` | 75,6 | 71,7 – 73,4 | 276,3 | 301,3 |
| `refine` | 573,5 | 648,6 – 659,7 | 1.316,4 | 1.598,4 |
| `ancestral`, `translate`, `clades`/`traits`, `export` | 44,5 | 35,1 – 38,5 | 104,7 | 87,3 |
| **Tổng** | **770,6** | **755,4 – 770,3** | **2.020,4** | **2.026,2** |

- Thời gian từng bước là số do tiến trình chạy công cụ tự đo; tổng là khoảng cách giữa lúc job bắt đầu và kết thúc theo đồng hồ của database. Ở 2.000 mẫu hai cách khớp nhau. Ở 5.000 mẫu, cộng các bước chỉ ra 1.989 giây: 37 giây chênh nằm gần hết trong bước `refine` (1.628 giây theo dấu thời gian của database, 1.598 giây theo tiến trình). Có thể hai đồng hồ của máy ảo lệch nhau trong một lần chạy dài; **chưa kiểm chứng**. Kết luận không đổi theo cách tính nào.
- Ở 2.000 mẫu hai bên chạy trên cùng 1.999 mẫu, nên so được. Ở 5.000 mẫu ứng dụng tự chọn mẫu theo quy tắc của nó (5.000 được chọn, 4.949 còn lại sau bộ lọc đồng hồ phân tử), nên đây là so cùng cỡ, không cùng tập mẫu.
- Một phép thử tách nguyên nhân ở 2.000 mẫu cho thấy trong khoảng 85 giây chênh của `refine`, nhiều nhất 32 giây là do môi trường chạy, ít nhất 54 giây là do đầu vào (alignment của Nextclade và cây dựng từ nó). Vì sao đầu vào này làm `refine` chậm hơn thì **chưa tìm hiểu**.
- Thứ giữ thời gian dựng cây trong tầm kiểm soát vì thế là trần số mẫu của mỗi bộ dữ liệu, và việc chỉ dựng lại khi tập mẫu đã đổi. Còn thứ làm người nộp không phải chờ là tip tạm, không phải build nhanh.

**Mẫu gắn tạm chỉ là tạm.** 5 trong 100 mẫu thử ở mốc M7, và 4 trong 100 khi đo lại trên cây dựng bằng workflow, không rơi cạnh hàng xóm gần nhất của chúng trong cây dựng lại. Đó là mẫu bốc ngẫu nhiên, hiếm khi xa cây. Đo riêng mẫu có cành cuối dài (Phase 55, [`specs/SPEC-tin-cay-tip-tam.md`](../specs/SPEC-tin-cay-tip-tam.md)): mẫu có cành gắn từ 60 thay thế gắn đúng 38/49 (78%), dưới 60 là 47/51 (92%); 11 trong 15 mẫu sai thuộc nhóm cành dài, tức kiểu mẫu của một lần du nhập mới. Giao diện ghi "vị trí không chắc" cho nhóm đó.

## Cách đo từng tiêu chí

### 1. Thời gian từ lúc nộp tới lúc tip tạm hiện

Script đăng nhập bằng một tài khoản tạm, gửi một genome GenBank không nằm trong cây qua `POST /api/submissions`, rồi hỏi `GET /api/datasets/<slug>/placements` tới khi mẫu có trong danh sách. Thời gian tính từ lúc gửi form. Mỗi lần một genome khác nhau, 20 lần.

| Cây | Trung vị | Nhanh nhất – chậm nhất |
|---|---|---|
| DENV1, 1.964 tip | 1,07 giây | 0,67 – 1,18 |
| DENV1, 4.949 tip | 2,40 giây | 1,85 – 2,78 |

- Ở lần đo thứ hai hệ thống có hai cây DENV1, và mỗi mẫu được gắn lên cả hai (0,4 giây cho cây nhỏ, 0,9 giây cho cây lớn), nên 2,4 giây là số của trường hợp nặng hơn.
- Khi worker dựng cây bị dừng hẳn, mẫu vẫn được xử lý bởi worker riêng cho mẫu nộp: trung vị 1,13 giây (5 lần, cây 1.964 tip).
- Giới hạn: đo trên máy cục bộ, một người nộp tại một thời điểm. Dữ liệu công khai không có genome Việt Nam nào đứng ngoài cây, nên genome thử là của nước khác.
- Số liệu: `thoi_gian_nop_2000.json`, `thoi_gian_nop_5000.json`.

### 1b. Mẫu gắn tạm có rơi đúng chỗ không

1. Lấy cây DENV1 đang phát (1.964 tip) làm "cây dựng lại đầy đủ". Bốc ngẫu nhiên 100 tip của nó, seed cố định: 74 mẫu Việt Nam, 26 mẫu bối cảnh.
2. Dựng một cây thiếu 100 mẫu đó bằng chính các bước dựng cây của ứng dụng (1.857 tip sau bộ lọc đồng hồ).
3. Gắn tạm từng mẫu lên cây thiếu bằng đúng hàm mà job nộp mẫu gọi.
4. Với mỗi mẫu, tìm tập mẫu cũ gần nó nhất dọc theo cành, trong cây đã gắn và trong cây đầy đủ. Hai tập giao nhau thì mẫu được tính là gắn đúng. Các mẫu cách nhau dưới nửa đột biến được coi là gần như nhau.

| | Gắn đúng |
|---|---|
| Cả 100 mẫu | 95 (95%) |
| 74 mẫu Việt Nam | 69 (93,2%) |
| 26 mẫu bối cảnh | 26 (100%) |

- Một lần gắn mất 0,46 giây (trung vị), chậm nhất 0,85 giây; cả 100 mẫu đều gắn được.
- **Trần của chỉ số:** dựng lại cây đầy đủ lần nữa với seed IQ-TREE khác, rồi so hai cây đầy đủ với nhau: 100 trong 100. Hai cây đó không giống hệt nhau (1.964 và 1.957 tip). Ở prototype trước đây trần là 94–97%; vì sao lần này cao hơn thì **chưa tìm hiểu**.
- Giới hạn: một lần bốc 100 mẫu, một serotype. Chỉ số chỉ xét hàng xóm gần nhất, không xét ngày suy luận hay vị trí của mẫu trên trục thời gian (tip tạm dùng ngày do người nộp khai).
- Số liệu: `gan_tam.json` (có kết quả của từng mẫu).

### 2. Thời gian build

Bảng ở mục trên. Mỗi bước của pipeline ghi thời gian, số liệu và đuôi log vào bảng `job_step`; trang việc nền của admin đọc từ đó.

- Số liệu: `build_tap_p1_lan1.json` tới `lan3.json` (cùng tập mẫu với baseline), `job_build_denv1_2000.json` và `job_build_denv1_5000.json` (tập mẫu do ứng dụng chọn), `nextstrain_p1_thoi_gian_tung_buoc.txt` (baseline, trung vị 3 lần mỗi bước).

### 3, 3b, 3c. Viewer

Chromium headless qua Playwright, cửa sổ 1920 × 1080, cache tắt, mỗi lần một context mới, 5 lần. Cây 35 nghìn tip (57.930 node) và 100 nghìn tip là đúng hai cây tổng hợp đã dùng để đo Auspice. Số "main thread bận" lấy từ trace của Chromium.

| | Auspice | Ứng dụng, đo ở mốc viewer | Ứng dụng, bản cuối (qua nginx) |
|---|---|---|---|
| Khung hình đầu, 35 nghìn tip | 4,44 giây | 0,31 giây | 0,47 giây (0,37 – 0,57) |
| Khung hình đầu, 100 nghìn tip | không mở được | 0,46 giây | không đo lại |
| Đổi cột màu, 35 nghìn tip: main thread bận | 2.491 ms (long task dài nhất) | 62 ms | 28 ms |
| Lọc theo ngày, 35 nghìn tip | 1.677 ms (long task dài nhất) | 24 ms | 20 ms (nhiều nhất 40) |
| Task dài nhất trong mọi thao tác đo được | — | 77 ms (lần đầu đổi sang bố cục toả tròn) | 45,5 ms |

- Số 0,31 giây đo trên máy chủ thử của Vite; số 0,47 giây đo qua nginx, có nén và có thêm bản đồ, phiên đăng nhập và tip tạm trong trang. Hai số không cùng điều kiện; số nên trích là 0,47 giây.
- Mỗi thao tác chỉ chạy một lần cho mỗi lần tải trang, nên đây là số của lần dùng đầu tiên. Việc ghi trace làm trình duyệt chậm đi; các số là cận trên.
- Lúc đo, console của trình duyệt ghi một dòng `401` mỗi lần khách mở trang (câu trả lời của `GET /api/auth/me` cho người chưa đăng nhập), và harness đếm nó là một lỗi. Sau mốc M7 giao diện hỏi `GET /api/auth/session`, trả 200 cho cả khách; một test đầu-cuối nay kiểm tra khách mở cây không có request hỏng hay dòng lỗi nào.
- Tiêu chí 3c là một test đầu-cuối: rê chuột và bấm vào 100 tip ngẫu nhiên của cây DENV1 thật, so tên hiện ra với file của bản publish (`frontend/e2e/viewer.spec.ts`).
- Số liệu: `viewer_35000_tip.json` (bản cuối), `viewer_100000_tip.json` (mốc viewer).

### 4, 4b, 4c. Địa danh

- 4 và 4b là kết quả của lệnh `python -m app.cli geo-report` trên database thật: 782 bản ghi ra tỉnh (562 là "Nha Trang", về Khánh Hòa), 1.524 chỉ ra tới vùng hoặc miền ("South" 1.455), 1.999 để trống ngay từ GenBank. Trần của cả hai tiêu chí do dữ liệu quyết định.
- 4c dùng 331 cách viết của 63 tỉnh (có dấu, không dấu, viết liền, chữ thường, kèm "Province", và 16 tên khác hẳn như "Saigon", "BRVT"). 11 cách viết mà chuẩn hoá không tự ra được đều thuộc nhóm tên khác hẳn; chúng cần một dòng trong bảng tên thay thế. Con số 331 trên 331 không nói lên nhiều, vì 16 tên đó cũng chính là dữ liệu đã nạp vào bảng; số nên trích là 96,7%.
- Số liệu: `dia_danh.json`, `dia_danh_331_cach_viet.json`.

### 5, 5b. Tên có dấu và chuỗi tấn công

Đây là các test trong bộ `pytest`, chạy với công cụ thật trong image worker (61 test của năm file liên quan đều qua; danh sách ở `test_an_toan.txt`):

- Tên hiển thị `Hà_Nội/01/2024; touch pwned` đi qua gióng hàng, dựng cây và publish. Mọi file đưa cho công cụ chỉ chứa mã nội bộ (`S000123`), ngày ở dạng chuẩn và chuỗi; tên có trong bản publish cuối cùng; không file `pwned` nào được tạo.
- Đối số tới công cụ đúng nguyên văn, không shell nào diễn giải. Công cụ ngoài danh sách cho phép (`touch`, `sh`, đường dẫn tới `python3`) bị từ chối trước khi bất cứ thứ gì chạy.
- Một mẫu nộp qua form với tên có dấu thành tip tạm, rồi thành tip chính thức ở lần dựng cây do lịch xếp (`tests/test_ingest.py`, `frontend/e2e/submission.spec.ts`).

### Sửa địa danh và lịch dựng cây

- Một mẫu GenBank đang nằm trong cây DENV1 được tạm đổi địa danh gốc thành một cách viết lạ. Admin gọi API gán cách viết đó cho một tỉnh; phép đo tính từ lời gọi tới lúc `GET /api/datasets` phát một bản publish khác. 3 lần: lời gọi API 83 ms (trung vị), bản publish mới sau 0,64 giây (0,60 – 0,92). Sau phép đo, mẫu và bản publish quay về đúng như cũ.
- So với 682 giây của lần dựng cây gần nhất, đây là so bậc độ lớn, không phải hai lần chạy cùng điều kiện.
- Dữ liệu thật hiện không có địa danh Việt Nam nào chưa khớp, nên cách viết lạ phải được tạo ra cho phép đo.
- Lịch chưa được để chạy qua nhiều ngày trên dữ liệu thật; bằng chứng là test với đồng hồ được truyền vào và một lần chạy vòng lặp của worker với công cụ thật.
- Số liệu: `sua_dia_danh_tron_luong.json`, `xet_lich.json`.

## Đo lại viewer sau Phase 61 (trạng thái xem trên URL)

Phase 61 đổi cách trạng thái xem đi lên URL và đi ngược lại (`specs/SPEC-viewer-url.md`). Thay đổi gồm:
- một bảng tham số;
- ghi địa chỉ nhiều nhất một lần mỗi 250 ms;
- thanh bên không vẽ lại khi rê chuột trên bản đồ;
- không so chồng nhãn khi hiện mọi nhãn.

Đo bằng harness W5 của Phase 42, thêm thao tác "Hiện mọi nhãn". Điều kiện đo:
- cây tổng hợp 35 nghìn tip, qua nginx;
- 5 lần trong một tiến trình;
- ngày 2026-11-21, cùng máy, cùng ngày cho cả mã `main` và mã sau P61.

Đơn vị: main thread bận, trung vị, ms.

| Thao tác | P42 (2026-10-27) | `main` cùng ngày | Sau P61, lượt 1 | Sau P61, lượt 2 |
|---|---:|---:|---:|---:|
| Khung hình đầu | 798 | 787 | 942 | 837 |
| Đổi cột màu | 66 | 62 | 58 | — |
| Lọc theo giá trị | 23 | 18 | 14 | — |
| Lọc theo ngày | 12 | 11 | 12 | — |
| Đổi sang toả tròn | 39 | 37 | 35 | — |
| Đổi sang clock | 57 | 55 | 56 | — |
| Hiện mọi nhãn | — | 7,6 | 6,6 | — |
| Một nhịp animation | 6,4 | 7,6 | 8,1 | 8,4 |
| Lọc khi panel đa dạng mở | 31 | 37 | 34 | — |

- **Khung hình đầu.** Lần đầu của mỗi lượt là trình duyệt nguội. Hôm nay lần đó chậm ở cả hai mã: 1.673 ms với `main`, 1.650–1.794 ms sau P61; P42 đo được 1.053 ms. Các lần sau dao động 735–962 ms. Trung vị của lượt 1 (942 ms) dính lần 942 trong năm lần; lượt 2 cho 837 ms.
- **Một nhịp animation** chậm hơn `main` cùng ngày 0,5–0,8 ms (7–11%), nhưng còn xa ngưỡng A5 là 30 ms. Mỗi nhịp, store đổi khoảng ngày, nên phần ghi URL và phần chọn state của thanh bên chạy lại; mã trước P61 cũng chạy phần ghi URL ở mỗi nhịp.
- **"Hiện mọi nhãn"** được vẽ trong worker. Cây tổng hợp không có nhãn clade, nên số ở đây không đo được vòng so chồng nhãn. Vòng đó có test riêng: 0 phép so khi bật "Hiện mọi nhãn".
- **Số liệu:** `do-dac/results/P61-viewer-url/` gồm `viewer_synth-35000.json`, `viewer_synth-35000-lan2.json`, `viewer_synth-35000-main.json`. Harness ở `do-dac/scripts/p61-viewer-url/do_viewer_p61.mjs`.

## Kiểm thử

Bản cuối (2026-12-05, sau R4): 1.874 test backend trong image api (26 test cần công cụ sinh học tự bỏ qua ở đó), 1.900 test trong image worker với công cụ thật, 928 test logic của frontend, 189 test đầu-cuối và 198 khi đi qua nginx (frontend và đầu-cuối là lần chạy ở Phase 79; R4 không đổi frontend). Ngày 2026-11-29 (sau R3) các con số là 1.792, 1.816, 857, 165 và 174. Ngày 2026-10-28 (sau Phase 49) là 1.257, 1.272, 711, 137 và 146. Ở mốc M7 là 603, 620, 277, 46 và 52. Mỗi phase còn qua mutation check: mã bị sửa sai có chủ đích ở từng chỗ một để xem bộ test có bắt được không; mọi chỗ sửa thử đều bị bắt sau khi bổ sung test. Các thay đổi mà sai thì đắt (sao lưu và khôi phục, dựng cây bằng workflow, nạp GenBank, tải FASTA, nhiều mầm bệnh, quyền riêng tư của mẫu, khoá tài khoản, quyền theo phòng, triển khai) được review độc lập theo hai pha (pha đầu chỉ có yêu cầu, pha sau mới có bản sửa).

Lần chạy cuối của bộ test qua nginx tìm ra một lỗi hiếm: một request ghi lớn hơn trần của API có lúc nhận trang 502 của nginx thay cho lời từ chối 413 của API (2 trong 160 request 4,5 MB), vì API trả lời rồi đóng kết nối khi nginx còn đang gửi thân. Sau khi sửa (API đọc bỏ thân rồi mới trả lời): 640 request liền đều nhận 413.

## Chưa đo

- Nhiều người dùng cùng lúc, mạng chậm, máy khác.
- Bộ nhớ và thời gian của viewer trên điện thoại.
- Bản đồ biểu đồ tròn ở 35 nghìn tip (dataset tổng hợp không có cột địa danh; đã đo trên DENV1), và "Tập trung vào mẫu đang hiện" ở 35 nghìn tip: khi bật, thứ tự dọc và lưới tìm tip được tính lại ở mỗi lần đổi bộ lọc.
- Vì sao tiêu chí 1 chậm gấp đôi so với M7, và vì sao cây 100 nghìn tip mở chậm hơn lần đo trước (và dao động khoảng 300 ms giữa hai lượt đo của Phase 42): đã ghi số, chưa tìm nguyên nhân. Vì sao lọc và đổi màu chậm đi sau Phase 32 thì đã tìm ra và sửa ở Phase 33 (raster canvas trên main thread).
- Cách chọn mẫu của ứng dụng (dồn mẫu Việt Nam, bối cảnh xoay vòng theo nước và năm) mới được so với cách chọn của upstream một lần, cho DENV1 genome (K10, Phase 62a): không thấy lệch ở phần gần của cây, với 5 lần chạy mỗi bên; các serotype khác, cây gen E và cây sởi chưa so. Cây SARS-CoV-2 chọn bối cảnh theo độ gần di truyền từ Phase 63.
- Cây sởi và SARS-CoV-2 đã dựng lại nhiều lần (R1, R2, R3, R4) nhưng **chưa đối chứng với workflow chạy nguyên bản như
  K9**, dù hai cây đó dùng adapter khác cây dengue (sởi thay khối subsample của upstream, SARS-CoV-2 tự viết scheme
  `vstrain_proximity`). Lượt K9 rút gọn 3×3 cho hai cây này được xếp vào plan P72–P81 rồi cắt vì tốn 6–8 giờ máy (review
  lần ba, #4). Cây RSV-A cũng chưa đối chứng.
- Vì sao hai mẫu bối cảnh lệch hàng xóm ở 1b gen E của R3 (18/20, trần cũng 18/20).
- Tín hiệu giám sát và báo cáo theo tỉnh × tuần chưa đo trên dữ liệu có nhiều tỉnh: trên dữ liệu công khai hiện có, 71
  cặp (tỉnh, dòng) chỉ là mốc và chưa tín hiệu nào đang mở (R4). Chúng đã có test cho mọi ca, nhưng chưa có số đo từ một
  đợt dịch thật.
- Thời gian dựng trang báo cáo trên bộ dữ liệu lớn nhất (trang `/report` đếm theo tỉnh × tuần ở server): chưa đo riêng.
