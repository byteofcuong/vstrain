# Spec: ngang Nextstrain (Phase 20–30)

Trạng thái: **đặc tả** (2026-10-23). Cột "Hiện tại" ghi trạng thái ở commit `518851a`; cột "Kết quả" được điền khi từng phase xong (P30 điền đủ).

Các phase sau P30 chỉ sửa những dòng mà chúng đụng tới, và ghi rõ phase trong cột "Kết quả"; lần sửa cuối là P80 (2026-12-05, sau plan P72–P81). Hai mục dưới cùng file — "Hai việc Nextstrain không làm" và "Lợi thế phải giữ" — không phải tiêu chí ngang.

## Objective

Ứng dụng là một nền tảng giám sát cho Việt Nam xây trên Nextstrain. Trước khi tính tới việc làm nhanh hơn, nó phải không thua Nextstrain ở bốn mặt: độ chính xác khoa học, những việc người xem làm được trên cây, mức tự động, và độ hoàn thiện khi vận hành.

"Ngang" được đo như sau:

- **Khoa học:** mọi bước tính toán chạy đúng mã và cấu hình của workflow `nextstrain/dengue`, ở một commit đã ghim (ADR-011). Ứng dụng chỉ quyết **mẫu nào vào cây** và **tên mẫu** (mã nội bộ). Bằng chứng là bộ đối chứng ở mục "Đối chứng khoa học": cây dựng qua ứng dụng không lệch khỏi cây dựng bằng workflow nguyên bản nhiều hơn hai lần chạy nguyên bản lệch nhau.
- **Viewer:** đo theo **việc** người dùng Việt Nam cần làm (mục "Viewer theo việc"), không theo danh sách nút của Auspice. Chức năng Auspice không phục vụ việc nào thì ghi "không áp dụng" kèm lý do.
- **Tự động và vận hành:** dữ liệu mới tự vào, cây tự dựng lại khi đầu vào đổi, có sao lưu và có cách biết hệ thống còn sống.

Mỗi dòng dưới đây có mức **must** (thiếu thì chưa được gọi là ngang) hoặc **should** (làm theo thứ tự ưu tiên; thiếu thì ghi là hạn chế), phase sẽ làm, và phép thử chứng minh.

## Số đo đầu vào (P20, 2026-10-23)

Workflow `nextstrain/dengue` ở commit `f6bb8a3` chạy nguyên vẹn trong image worker, từ một bản chép trong thư mục job, với config overlay và tên mẫu là mã nội bộ. 26/26 rule qua. Chi tiết: `do-dac/results/P20-thu-workflow/README.md` (ngoài repo).

| Cỡ (DENV1, 75% Việt Nam) | Tip cây genome | Tip cây E | Thời gian (cả hai cây) | `refine` genome |
|---|---:|---:|---:|---:|
| 200 | 188 | 188 | 118 s | 42 s |
| 2.000 | 1.844 | 1.838 | 930 s | 472 s |

Đường build hiện tại (chỉ cây genome, 2.000 mẫu): 755–770 s, trong đó `refine` 649–660 s (`docs/KET-QUA.md`).

## Khoa học

| ID | Việc | Nextstrain | Mức | Phase | Phép thử | Hiện tại | Kết quả |
|---|---|---|---|---|---|---|---|
| K1 | Mọi bước augur chạy bằng workflow upstream ở commit đã ghim; overlay chỉ đổi đầu vào, tên mẫu, `exclude`, trần số mẫu | `phylogenetic/Snakefile` + `defaults/config_dengue.yaml` | must | P23, P24 | test: tệp trong `vendor/` khớp danh sách hash ghi lúc vendor; test nội dung overlay (chỉ các khoá được phép) | không: `pipeline.py` tự gọi lệnh | đạt (P23, P24): `tests/test_vendor.py` (dengue, sởi, ncov khớp `SHA256SUMS`), `tests/test_build_workflow.py` (overlay chỉ có các khoá được phép); `SPEC-build-workflow.md` B5, B6 |
| K2 | `refine` theo cấu hình dengue: `--coalescent const`, `--clock-rate` theo serotype × gen, `--date-confidence`, `--date-inference marginal`, `--clock-filter-iqd 4` | `rules/construct_phylogeny.smk` | must | P24 | lệnh in trong log snakemake; `branch-lengths.json` có `clock.rate` đúng bảng | không: `opt`, tự ước lượng tốc độ | đạt (P24): `refine` chạy từ `rules/construct_phylogeny.smk` của bản chép (`const`, `marginal`, `clock_filter_iqd 4`, `--clock-rate` theo `config_dengue.yaml`); overlay không đè `refine` (K1); P26 so với workflow chạy nguyên bản |
| K3 | Suy luận `country`, `region` của tổ tiên, kèm độ tin cậy | `augur traits --confidence`, `sampling_bias_correction 3` | must | P24 | mọi nút trong của `auspice.json` có `country.confidence` | không | đạt (P24, P27): `country`, `region` theo node có `confidence` và `entropy` trong bản publish; P29 thêm bốn giá trị khả dĩ nhất (`SPEC-viewer-du-nhap-dot-bien.md` D1) |
| K4 | Tần suất tip | `augur frequencies --method kde` | must | P24 | có `*_tip-frequencies.json`, khoá là mã nội bộ của mọi tip | không | đạt (P24): `tests/test_build_pipeline.py` chép `tip-frequencies.json` của workflow; round-trip của P27, P29 so từng giá trị |
| K5 | Genotype (`clade_membership`) theo `clades_genotypes.tsv` | `augur clades` | must | P24 | mọi nút của cây genome có `clade_membership` | có: bản chép `clades_genotypes.tsv` trùng upstream, lọc theo tiền tố serotype trong mã | đạt (P24): cây genome có `clade_membership` ở mọi nút (B8); viewer tô theo genotype mặc định |
| K6 | Đủ 10 cây: `all`, `denv1`–`denv4` × `genome`, `E` | 10 dataset trên nextstrain.org/dengue | must | P23, P24 | 10 dataset có build hiện hành trên máy phát triển | 4 dataset, chỉ DENV1 genome có cây | đạt (P24): 10 dataset có build hiện hành, khoảng 90 phút tổng (B9); P29 thêm sởi N450 và SARS-CoV-2, P78 và R4 thêm RSV-A gen G → **13 dataset, cả 13 có build hiện hành** (R4, 2026-12-05) |
| K7 | Bỏ mẫu trong `exclude.txt` và mẫu `is_lab_host`, **trước** khi chọn mẫu | `--exclude`, `--exclude-where is_lab_host='true'` | must | P24 | test chọn mẫu: accession trong `exclude.txt` không bao giờ được chọn | không | đạt (P24): `tests/test_build_selection.py` (B1): accession trong `exclude.txt` và mẫu `is_lab_host` không bao giờ được chọn |
| K8 | `augur validate export-v2` qua | `augur export` tự validate | must | P24 | job build hỏng nếu validate hỏng | không kiểm | đạt (P24): `augur export` của workflow tự validate, workflow hỏng thì job hỏng; `augur validate` chạy tay qua cho cây sởi và SARS-CoV-2 (P29) |
| K9 | Đối chứng: cây qua ứng dụng không lệch hơn mức lệch tự nhiên của workflow nguyên bản | — | must | P26 | mục "Đối chứng khoa học" | chưa từng so | đạt (2026-10-24): cả năm chỉ số, trung vị A–B ≤ p95 A–A; validate 20/20. **Chỉ cho DENV1 genome** (review lần ba, #4): sởi và SARS-CoV-2 chạy adapter khác (sởi thay khối subsample của upstream, ncov tự viết scheme `vstrain_proximity`), và lượt rút gọn 3×3 cho hai cây đó bị cắt khỏi plan P72–P81 vì tốn 6–8 giờ máy. Hai cây đó mới qua `augur validate` (K8) và đo lại ở R2, R3, R4 — ghi là hạn chế ở `README.md` và `docs/KET-QUA.md`, mục "Chưa đo" |
| K10 | Cách chọn mẫu của ứng dụng không làm lệch bức tranh dịch tễ so với cách chọn của Nextstrain | cây trên nextstrain.org | should | P62a | mục "Đối chứng cách chọn mẫu" | không | đo ở P62a, ngoài sản phẩm (K9 đưa cùng tập mẫu vào hai bên nên không đo phần này): không thấy lệch, cỡ mẫu nhỏ, chỉ DENV1 genome |
| K11 | Mẫu nộp bị clock filter loại thì người nộp được báo | — (Nextstrain không có mẫu nộp) | should | P24 | test: mẫu nộp có trong đầu vào, không có trong tip → có `build_note`, hiện ở "Mẫu của tôi" | không | đạt (P24): mẫu nộp bị workflow loại có ghi chú, hiện ở "Mẫu của tôi" (`droppedFrom`); `tests/test_build_pipeline.py` (B7) |

Ghi chú:
- Cây E và cây genome có thể có tập tip khác nhau (P20: 1.844 so với 1.838), nên `BuildSample` và viewer đi theo từng cây.
- Seed của IQ-TREE không cố định, như Nextstrain (workflow không có chỗ truyền seed). Hai lần dựng trên cùng đầu vào có thể ra cây hơi khác; K9 đo đúng phần lệch này.

## Đối chứng khoa học (K9, chốt trước khi chạy)

- **Đầu vào chung:** tập `vs_id`/accession của build DENV1 genome của ứng dụng.
- **(A)** workflow vendor với config upstream nguyên bản, `--include` đúng tập đó, tắt subsample. **(B)** job `build_dataset` của ứng dụng. Mỗi bên **10 lần**.
- **Chỉ số**, mỗi chỉ số tính cho mọi cặp lần chạy: A–A (45 cặp) và A–B (100 cặp):
  1. RF chuẩn hoá trên tập tip chung, sau khi gộp nhánh có độ dài < 1e-6. Tự viết bằng bipartition, duyệt cây bằng vòng lặp;
  2. chênh ngày gốc (năm);
  3. chênh tốc độ đồng hồ (từ `branch-lengths.json`; với tốc độ cố định thì phải bằng nhau tuyệt đối);
  4. tỉ lệ tip chung có `clade_membership` khác nhau;
  5. 1 − Jaccard của tập mẫu bị clock filter loại;
  6. `augur validate export-v2`: 20/20 lần qua.
- **Ngưỡng:** với chỉ số 1–5, **trung vị** của A–B ≤ **phân vị 95** của A–A. Báo cả giá trị lớn nhất của A–B.
- Thêm DENV2 nếu còn thời gian. Bằng chứng: `do-dac/results/P26-doi-chung/`.

### Kết quả (P26, chạy 2026-10-23, phân tích 2026-10-24)

DENV1 genome, 2.000 mẫu của build job 323; (B) chạy đúng các hàm của job `build_dataset` (`write_inputs`, `prepare_workflow`, overlay, `snakemake_command`), chỉ khác là không qua hàng đợi và không publish. Mỗi lần khoảng 12 phút, như nhau ở hai bên. `augur validate export-v2` qua 20/20.

| Chỉ số | A–A trung vị | A–A p95 | A–B trung vị | A–B lớn nhất | Đạt |
|---|---|---|---|---|---|
| RF chuẩn hoá | 0,0692 | 0,0841 | 0,0709 | 0,0965 | đạt |
| Chênh ngày gốc (năm) | 2,56 | 15,19 | 1,86 | 17,23 | đạt |
| Chênh tốc độ đồng hồ | 0 | 0 | 0 | 0 | đạt |
| Tỉ lệ tip chung khác `clade_membership` | 0 | 0,00059 | 0 | 0,00059 | đạt |
| 1 − Jaccard tập mẫu bị loại | 0,0394 | 0,1475 | 0,0373 | 0,1661 | đạt |

Điều cần biết:
- Ngày gốc dao động 1908–1927 ngay giữa các lần chạy nguyên bản (một lần ngoại lệ 1926,6; bỏ lần đó thì 1908–1915), trong khi khoảng tin cậy 95% của gốc ở mỗi lần chỉ rộng khoảng 4 năm: khoảng tin cậy của TreeTime không gồm bất định của topology.
- Số mẫu bị `refine --clock-filter-iqd 4` loại dao động theo cây (A 269–300, B 273–284 trên 2.000), nên một mẫu nộp có thể vào cây ở lần dựng này và bị loại ở lần sau (K11 báo việc này cho người nộp).
- Không đo DENV2: đường của ứng dụng giống nhau cho mọi dataset.

## Đối chứng cách chọn mẫu (K10, chốt trước khi chạy)

K9 đưa **cùng** 2.000 mẫu vào cả hai bên, nên nó chứng minh đường ống của ứng dụng cho cùng kết quả với workflow
nguyên bản, chứ không nói gì về **luật chọn mẫu**. K10 đo đúng phần đó: ứng dụng dành 75% chỗ cho mẫu Việt Nam và
chia đều theo (đơn vị, năm), còn `nextstrain/dengue` chia đều theo (năm, châu lục).

- **Pool chung:** mọi mẫu DENV1 genome mà ứng dụng coi là ứng viên (`_eligible` của `app/build/selection.py`),
  lấy từ bản nguồn Nextstrain đã tải. Hai bên khác nhau **đúng ở luật chọn**.
- **(U)** config upstream nguyên bản (`group_by: year region`), nhận cả pool, `augur filter` tự chọn; trần hạ từ
  4.000 xuống 2.000 để hai cây cùng cỡ. **(V)** 2.000 mẫu do `select_samples` chọn, chạy qua overlay của ứng dụng.
  Mỗi bên **5 lần** (cả `augur filter` lẫn IQ-TREE đều không có seed cố định, nên các lần chạy cùng bên khác nhau).
- **Chỉ số**, tính cho mọi cặp: U–U (10 cặp), V–V (10), U–V (25):
  1. RF chuẩn hoá trên tập tip Việt Nam chung, tức quan hệ họ hàng giữa các mẫu Việt Nam (thêm sau lần chạy đầu;
     xem ghi chú dưới);
  2. tỉ lệ tip Việt Nam chung có `clade_membership` khác nhau;
  3. lệch tần suất genotype **trong riêng mẫu Việt Nam** theo thời gian (trung bình nửa khoảng cách L1 trên các mốc
     mà cả hai bên đều có dữ liệu);
  4. lệch phân bố nguồn du nhập gần nhất của tip Việt Nam (nước của tổ tiên gần nhất không phải Việt Nam);
  5. lệch phân bố nước suy luận ở các nút trong;
  6. chênh ngày gốc (năm).
- **Đọc kết quả:** U–U và V–V là dao động tự nhiên của từng cách chọn. Cách chọn của ứng dụng bị coi là **làm lệch**
  khi trung vị U–V vượt hẳn cả hai mức đó ở chỉ số 1–4 (các chỉ số nói về bức tranh dịch tễ ở Việt Nam). Chỉ số 5
  chắc chắn khác nhiều và được ghi lại như thông tin, không dùng để kết luận: hai cây có thành phần mẫu khác hẳn
  nên các nút trong của chúng không so trực tiếp được. Số tip Việt Nam cũng chắc chắn khác nhau rất nhiều: đó là
  mục đích của build focal, không phải lệch.
- **Ghi chú trung thực về thiết kế:** chỉ số 1 được thêm sau lần chạy đầu tiên, khi số liệu cho thấy **mọi** mẫu
  DENV1 của Việt Nam trong dữ liệu đều thuộc genotype I, nên chỉ số 2 và 3 không phân biệt được hai cách chọn.
  RF trên tip Việt Nam chung đo thẳng thứ mà người dùng thật sự tra: các mẫu Việt Nam có họ hàng với nhau ra sao.
- Bằng chứng: `do-dac/results/P62-khoa-hoc/`.

### Kết quả (P62a, chạy 2026-11-17)

Pool 9.405 mẫu DENV1 genome (Việt Nam 1.586). Mười lần chạy, `augur validate export-v2` qua 10/10.

| Chỉ số | U–U trung vị | V–V trung vị | U–V trung vị | U–V lớn nhất |
|---|---|---|---|---|
| RF chuẩn hoá trên tip Việt Nam chung | 0,041 | 0,088 | 0,096 | 0,159 |
| Tỉ lệ tip Việt Nam chung khác genotype | 0 | 0 | 0 | 0 |
| Lệch tần suất genotype trong mẫu Việt Nam | 0 | 0 | 0 | 0 |
| Lệch phân bố nguồn du nhập gần nhất | 0,059 | 0,0001 | 0,034 | 0,158 |
| Lệch phân bố nước ở nút trong (chỉ để biết) | 0,041 | 0,007 | 0,769 | 0,776 |
| Chênh ngày gốc (năm) | 0,50 | 2,64 | 2,78 | 5,48 |

**K10: không thấy lệch, cỡ mẫu nhỏ, chỉ DENV1 genome** (bản đầu ghi "đạt"; sửa ở Phase 71). Chỉ RF là chỉ số có nghĩa ở DENV1 (hai chỉ số genotype vô hiệu, nguồn du nhập chỉ có hai giá trị; xem dưới), và RF nằm ở mức biên; mỗi bên 5 lần, một serotype, một gen. Theo cách đọc đã chốt trước, trung vị U–V không vượt hẳn dao động tự nhiên ở các chỉ số dùng để kết luận: nguồn du nhập còn đồng ý
hơn cả hai lần chạy upstream với nhau (0,034 so với 0,059), và RF trên tip Việt Nam ngang mức dao động của chính
cây V (0,096 so với 0,088). Đổi lại, cây của ứng dụng mang 1.486 mẫu Việt Nam thay vì 155.

Điều cần biết:
- Chỉ số genotype vô hiệu ở DENV1: **mọi** mẫu Việt Nam trong dữ liệu đều thuộc genotype I, nên hai bên tất nhiên
  trùng nhau. Kết luận dựa vào RF và nguồn du nhập.
- Chỉ số nguồn du nhập chỉ có **hai** giá trị ở DENV1 (Thailand 92–96%, Cambodia 4–8% ở cả hai bên), nên nó dễ
  đồng ý. Nó chứng minh hai cách chọn trả lời "từ đâu tới" giống nhau, chứ không chứng minh câu trả lời đó mịn.
- Chỉ số "nước ở nút trong" lệch 0,769, và đã được bóc ra để biết lệch ở đâu (bước 5 của `do-dac/results/
  P62-khoa-hoc/`, script `dia_ly_k10.py`). Kết quả: **không** cây nào gán Việt Nam cho nút sâu — 0% trước năm 1980
  ở cả hai bên, và cả hai gọi gốc bằng một nước khác với độ tin cậy 0,04 (upstream) và 0,16 (ứng dụng), tức cả hai
  đều không biết DENV1 khởi nguồn ở đâu. Toàn bộ phần lệch nằm ở nhóm nút sau năm 2000 (89% so với 9%), nơi nhãn
  "Vietnam" là đúng: các nút đó nằm trong những cụm chỉ gồm mẫu Việt Nam, sinh ra từ một lần du nhập thật. Trong
  140 tip Việt Nam có ở cả hai cây, 6/7 cụm du nhập của cây upstream được cây ứng dụng giữ thành cụm riêng (một
  cụm 2 tip bị nhập vào cụm lớn), nên lấy mẫu dày **không** trộn các lần du nhập lại.
- **Cái giá thật của build focal, đã đo được**, cả ba nằm ở phần sâu của cây:
  1. suy luận yếu đi ở nút cổ — độ tin cậy của nước ở 20 nút cổ nhất 0,52 so với 0,69 của upstream, trước 1980
     0,60 so với 0,77; ngày gốc dao động 2,6 năm so với 0,5 năm;
  2. ít nước bối cảnh hơn (51–55 so với 82–88), mà nước không có mẫu trên cây thì không bao giờ được gọi là nguồn;
  3. đường từ tip Việt Nam lên tổ tiên nước ngoài dài hơn (trung vị 14 nhánh so với 9), nên cây khó phân biệt "mới
     du nhập" với "du nhập lâu rồi, lưu hành nội địa nhiều năm".

  Cả ba thuộc nhóm câu hỏi phả hệ địa lý xa, không thuộc nhóm câu hỏi mà sản phẩm phục vụ. Viewer **đã** thể hiện
  độ bất định này đúng như Auspice: `paint.ts` pha nhạt màu nhánh theo entropy của trait suy luận
  (`colorByConfidence`), bảng chi tiết ghi giá trị kèm phần trăm, rê chuột hiện danh sách độ tin cậy, `draw.ts` vẽ
  thanh khoảng tin cậy ngày. Việc còn lại ở P62b là **câu chữ**: nói rõ cây focal không dùng để kết luận nguồn gốc
  xa hay thời điểm của nút sâu, kèm con số dao động 2,6 năm. Đã làm ở P62b (`SPEC-canh-bao-khoa-hoc.md`): ghi chú
  về ngày ở thanh bên, có link cây toàn cầu của Nextstrain.
- `traits.sampling_bias_correction` không nhạy: đổi 3 → 5 chỉ đổi nước ở 0,15% (cây ứng dụng) và 0,35% (cây
  upstream) số nút trong. Giữ giá trị 3 của upstream.
- Độ lặp lại (5 lần, cùng đầu vào): số tip Việt Nam 1.483–1.487, ngày gốc lệch trung vị 2,6 năm.

### Cổng của P63: chọn bối cảnh SARS-CoV-2 theo proximity (P62a, chạy 2026-11-17/18)

Câu hỏi: rule `proximity_score` của `nextstrain/ncov` (khai `mem_mb=6000`) có chạy nổi trên máy ảo Docker 5,79 GB
không. Không suy từ con số khai báo: các rule khai `mem_mb=12000` của cùng workflow vẫn chạy được ở cỡ dữ liệu của
ứng dụng. Đo bằng chính `scripts/get_distance_to_focal_set.py` của workflow đã vendor, `--chunk-size` theo đúng
công thức trong rule; RAM đỉnh lấy từ `VmHWM`. Tiêu chí chốt trước: RAM ≤ 4,0 GB, ≤ 30 phút, bối cảnh ≥ 50 nước.

Tập mở có 9.446.229 dòng metadata; 3.295 mẫu Việt Nam làm focal; kho bối cảnh lấy vòng tròn theo (nước, tháng).

| Kho bối cảnh | Số nước | Thời gian | RAM đỉnh |
|---|---|---|---|
| 10.000 | 132 | 12,6 s | 2.128 MB |
| 25.000 | 132 | 30,9 s | 2.361 MB |
| 50.000 | 132 | 50,8 s | 2.478 MB |

**Cổng qua ở cả ba cỡ.** RAM gần như không tăng theo kho, vì với 3.295 mẫu focal công thức của rule giữ
`chunk_size` ở 10.000. Số này chỉ là riêng rule proximity; P63 còn phải đo cả build ở cỡ kho đã chọn, và
`snakemake_command()` phải truyền `--resources mem_mb=…` (hiện không truyền, Snakemake coi RAM là vô hạn).

## Tự động và vận hành

| ID | Việc | Nextstrain | Mức | Phase | Phép thử | Hiện tại | Kết quả |
|---|---|---|---|---|---|---|---|
| T1 | Nạp GenBank hằng ngày từ `data.nextstrain.org` | GitHub Actions chạy ingest mỗi ngày | must | P25 | test với máy chủ HTTP cục bộ; một lần tải thật | nạp làm tay | đạt (P25): `tests/test_genbank_source.py` với máy chủ HTTP cục bộ; ba lần nạp thật (`SPEC-ingest-genbank.md` G1, G10); P29 thêm sởi (mỗi ngày) và SARS-CoV-2 (mỗi tuần) |
| T2 | Accession bị rút thì ẩn; hơn 5% biến mất thì không ẩn và job hỏng | file mới thay file cũ | must | P25 | test ngưỡng 5% | không | đạt (P25): G5, G6; P29 giới hạn việc rút ở mẫu nước nhà với nguồn lọc trước |
| T3 | Thiếu cột bắt buộc trong dữ liệu tải về thì job hỏng, lý do rõ | — | must | P25 | test thiếu cột | không | đạt (P25): G4 (thiếu cột thì hỏng, nêu tên cột, database không đổi) |
| T4 | Mọi dataset mặc định dựng lại mỗi 24 giờ khi đầu vào đổi | lịch hằng ngày của GitHub Actions; `check-new-data` bỏ dựng cây khi sha256 của tập dữ liệu không đổi (sửa ở P65 theo review 2026-11-17: bản trước ghi là lịch cố định) | must | P22 | test migration; dataset mới có lịch 24 giờ | lịch mặc định trống || Đạt (P22): migration 0013, `seed_datasets`; xem `SPEC-operations.md` H1, H2 |
| T5 | Dựng lại khi commit workflow, cấu hình mầm bệnh, overlay hay phiên bản công cụ đổi | dữ liệu đổi thì dựng lại mọi cây; đổi mã workflow thì chạy tay hoặc chờ lượt sau (sửa ở P65: bản trước ghi "dựng lại toàn bộ mỗi lần") | must | P24 | test `inputs_hash` đổi theo từng thứ | hash chỉ gồm mẫu | đạt một phần (P24): commit, cấu hình mầm bệnh, overlay và đầu vào nằm trong hash (`SPEC-build-workflow.md` B3); phiên bản công cụ không nằm trong hash (quyết định ở P24: image cố định, đổi image là đổi có chủ ý) |
| T6 | Thời gian và bộ nhớ của từng rule hiện ở trang job | log của Snakemake | must | P24 | test đọc `benchmarks/` ra `JobStep` | có cho 6 bước tự viết | đạt (P24): `tests/test_build_workflow.py` đọc `benchmarks/` thành bước con của job, kể cả khi workflow hỏng |
| T7 | Sao lưu database và bản dựng hằng ngày, có diễn tập khôi phục | (dữ liệu nằm ở S3) | must | P22 | script dump → restore vào DB tạm → so số dòng | không || Đạt (P22): service `backup`, diễn tập thật khớp 17 bảng; đã dùng thật để cứu database phát triển (`SPEC-operations.md`, mục review) |
| T8 | Biết worker còn sống và hàng đợi có nghẽn không | — | must | P22 | `/api/health` báo `degraded` khi worker im quá 5 phút | health chỉ kiểm DB || Đạt (P22): `/api/health` có `workers`, `oldestQueuedSeconds`; thử thật với worker bị dừng |

## Viewer theo việc

Thứ tự ưu tiên 1–7 (PLAN-NGANG mục 4): thiếu giờ thì cắt từ dưới lên. Tham số URL dùng tên của Auspice khi có tương ứng.

| ID | Việc | Chức năng | Auspice | Mức | Phase | Phép thử | Hiện tại | Kết quả |
|---|---|---|---|---|---|---|---|---|
| V1.1 | 1. Cụm dịch | Tip 4 px (7 px khi khớp legend hay đang chọn), nhánh 2 px | cỡ tip, nhánh mặc định | must | P28 | test `tipRadius`; ảnh 1280/390 | tip ~1 px ở 2.000 tip | đạt (2026-10-24), `SPEC-viewer-cum-dich.md` |
| V1.2 | 1. Cụm dịch | Rê chuột vào nhánh: số con cháu, đột biến nt/aa (đánh dấu homoplasy, reversion), ngày + CI, giá trị màu + độ tin cậy | tooltip nhánh | must | P28 | e2e kịch bản 1 | không | đạt (2026-10-24), `SPEC-viewer-cum-dich.md` |
| V1.3 | 1. Cụm dịch | Bấm nhánh để phóng vào clade; "Về gốc"; Esc để lùi | bấm nhánh, "Reset layout" | must | P28 | e2e kịch bản 1 | có phóng, chưa bấm nhánh | đạt (2026-10-24), `SPEC-viewer-cum-dich.md` |
| V1.4 | 1. Cụm dịch | Nhãn nhánh: clade / aa / không | `label` | must | P28 | test + ảnh | không | đạt (2026-10-24), `SPEC-viewer-cum-dich.md` |
| V1.5 | 1. Cụm dịch | Bảng đột biến của tip | bảng chi tiết tip | must | P28 | e2e kịch bản 4 | chỉ tip tạm | đạt (2026-10-24), `SPEC-viewer-cum-dich.md` |
| V1.6 | 1. Cụm dịch | Thanh CI ở node | `ci` | should | P28 | test + ảnh | dữ liệu có (`numDateLower/Upper`), chưa vẽ | đạt (2026-10-24), `SPEC-viewer-cum-dich.md` |
| V1.7 | 1. Cụm dịch | Nhãn tip khi phóng đủ lớn, chọn cột làm nhãn | `tl` | should | P28 | test + ảnh | không | đạt (2026-10-24), `SPEC-viewer-cum-dich.md` |
| V1.8 | 1. Cụm dịch | Cây vẽ và thao tác như Auspice: đoạn nối dưới thân nhánh, màu nhánh và tip của Auspice, rê nhánh thấy nhánh đậm lên, bảng rê chuột như `hover.js`, bấm tip hay shift + bấm nhánh mở bảng chi tiết (bảng đột biến bấm được, chép TSV), bấm nhánh gốc của khung để lùi ra | `phyloTree`, `infoPanels` | must | P32 (thêm, theo yêu cầu 2026-10-26) | test bộ vẽ + e2e `auspice.spec.ts` | nhánh trông đứt đoạn; tooltip riêng; bảng "Mẫu" ở cột phải | đạt (2026-10-26), `SPEC-viewer-hien-thi-auspice.md` |
| V1.9 | 1. Cụm dịch | Bố cục clock: ngày × độ phân kỳ, nhánh thẳng, hồi quy qua gốc trên tip đang hiện kèm tốc độ ước lượng, lưới hai trục (`l=clock`, `branches`, `regression`) | layout clock | should | P41 (thêm, plan P38–P42) | vitest + e2e `clock.spec.ts` | không | đạt (2026-10-27), `SPEC-viewer-clock.md` |
| V2.1 | 2. Tình hình | Tô theo mọi coloring của build (kể cả `num_date`, `major_lineage`, `minor_lineage`), thang liên tục và thời gian | `c` | must | P27, P28, P73 | e2e kịch bản 2, `continuous.spec.ts` | 6 cột phân loại | cột phân loại và thang ngày `num_date` đạt (2026-10-24); cột số `continuous` (thang, legend theo khoảng bấm để lọc, màu trung bình trên bản đồ) chỉ có từ P73: trước đó viewer bỏ chúng lúc tải, cây SARS-CoV-2 mất bảy coloring. Workflow chưa publish cột `temporal` nào ngoài `num_date`, nên viewer chưa đọc kiểu đó. `SPEC-viewer-tinh-hinh.md`, mục Phase 73 |
| V2.2 | 2. Tình hình | Bảng màu đủ nhóm, lấy scale của upstream; không gộp "Khác" | `colors.tsv`, `color_schemes` | must | P28 | test `colors.ts` | gộp xám khi > 8 nhóm | đạt (2026-10-24), `SPEC-viewer-tinh-hinh.md` |
| V2.3 | 2. Tình hình | Lọc theo mọi trait, nhiều giá trị, kể cả `authors` | `f_<key>` | must | P28 | e2e kịch bản 2 | ngày, cột, bản đồ | đạt (2026-10-24), `SPEC-viewer-tinh-hinh.md` |
| V2.4 | 2. Tình hình | Panel tần suất xếp chồng theo màu đang chọn, mặc định trên tip Việt Nam, có công tắc "toàn bộ", theo bộ lọc | panel frequencies | must | P27, P28 | e2e kịch bản 2 | không | đạt (2026-10-24), `SPEC-viewer-tinh-hinh.md` |
| V2.5 | 2. Tình hình | Rê chuột vào dòng legend thì phóng to tip khớp | legend hover | should | P28 | test | không | đạt (2026-10-24), `SPEC-viewer-tinh-hinh.md` |
| V2.6 | 2. Tình hình | Bố cục "Lai": cây và bản đồ ở trên, tần suất và đa dạng ở dưới; tần suất vẽ như Auspice (dải theo thứ tự legend đảo, nhãn trên dải, rê ra đường và bảng, chuẩn hoá bật tắt) | panel frequencies | must | P39 (thêm) | vitest + e2e `layout.spec.ts`, `situation.spec.ts` | panel xếp chồng ở cột phải | đạt (2026-10-27), `SPEC-viewer-panel-auspice.md` |
| V2.7 | 2. Tình hình | Animation theo thời gian (cửa sổ 7,5% trượt mỗi 50 ms, ba tốc độ, lặp, tích luỹ; `animate=`) và thanh trượt ngày hai đầu | animation controls | should | P40 (thêm) | vitest + e2e `animation.spec.ts` | không | đạt (2026-10-27), `SPEC-viewer-animation.md` |
| V3.1 | 3. Chia sẻ | Trạng thái xem trên URL (`c`, `f_<key>`, `dmin`, `dmax`, `l`, `m`, `label`, `tl`, `ci`, `p`), mở link ra đúng góc nhìn | query string | must | P28 | e2e kịch bản 2 | không | đạt (2026-10-24), `SPEC-viewer-chia-se.md` |
| V3.2 | 3. Chia sẻ | Xuất SVG và PNG của cây kèm legend | "Download data" → SVG | must | P28 | e2e | không | đạt (2026-10-24), `SPEC-viewer-chia-se.md` |
| V3.3 | 3. Chia sẻ | Tải Newick (thời gian, độ phân kỳ), Nexus, metadata TSV, authors TSV, acknowledgements, Auspice JSON — **của phần đang lọc** khi có nghĩa | "Download data" | must | P28 | e2e kịch bản 3: số dòng = số tip đang hiện | không | đạt (2026-10-24), `SPEC-viewer-chia-se.md` |
| V3.4 | 3. Chia sẻ | Tải FASTA của phần đang lọc (`POST /api/datasets/{slug}/sequences`, có trần, chỉ mẫu công khai) | — (Auspice không có) | must | P28 | test API + e2e kịch bản 3 | không | đạt (2026-10-24), `SPEC-viewer-chia-se.md` |
| V3.5 | 3. Chia sẻ | Byline (nguồn, ngày cập nhật, người duy trì), tóm tắt dataset, footer ghi công, banner `meta.warning`, đơn vị trục độ phân kỳ | byline, footer | must | P27, P28 | e2e + ảnh | một phần | đạt (2026-10-24), `SPEC-viewer-chia-se.md` |
| V3.6 | 3. Chia sẻ | Chọn dataset ngay trong viewer, sidebar thu gọn, hướng dẫn thao tác hiện trên màn hình | dataset selector, sidebar | should | P28 | e2e | không | đạt (2026-10-24), `SPEC-viewer-chia-se.md` |
| V4.1 | 4. Du nhập | Tô nhánh theo nước suy luận, hiện độ tin cậy | trait của node trong, `confidence` | should | P29 | test + ảnh | không | đạt (2026-10-26), `SPEC-viewer-du-nhap-dot-bien.md` |
| V5.1 | 5. Theo dõi đột biến | Panel entropy nt/aa, chọn gen (mặc định E); bấm vị trí để tô theo genotype tại đó (`gt`, `gmin`, `gmax`) | panel entropy | should | P29 | e2e | không | đạt (2026-10-26), `SPEC-viewer-du-nhap-dot-bien.md` |
| V5.2 | 5. Theo dõi đột biến | Panel đa dạng tính lại trên mẫu đang hiện (trong worker), dải gen, dải điều hướng kéo chọn vùng, Shift + bấm tô theo kiểu gen nhiều vị trí (`gt-E_a,b`) | panel entropy | should | P39 (thêm) | vitest + e2e `entropy.spec.ts` | tính trên toàn cây, một vị trí | đạt (2026-10-27), `SPEC-viewer-panel-auspice.md` |
| V6.1 | 6. Mẫu của tôi | Tìm theo mọi trait; chọn kết quả thì cuộn và phóng tới tip | search | must | P28 | e2e kịch bản 4 | tìm theo tên, accession | đạt (2026-10-24), `SPEC-viewer-tinh-hinh.md` |
| V6.2 | 6. Mẫu của tôi | Từ trang "Mẫu của tôi" có lối tắt tới tip trên cây | — | should | P29 | e2e | tip tạm đã có | đạt (2026-10-26), `SPEC-viewer-du-nhap-dot-bien.md` |
| V6.3 | 6. Mẫu của tôi | Mẫu nộp mặc định chưa công bố: vẫn kiểm tra và gắn tạm, chỉ người nộp và admin thấy, công bố tay, không rút lại | — (Nextstrain không có mẫu nộp) | must | P38 (thêm) | test API + e2e `submission.spec.ts`; reviewer hai pha | mẫu công khai ngay | đạt (2026-10-27), `SPEC-submission.md` |
| V7.1 | 7. Lây lan trên bản đồ | Đường lây giữa nước/tỉnh từ traits | `transmissions` | should | — | — | không; **cắt đầu tiên** | cắt (quyết định 2026-10-27): workflow chỉ suy luận nước và vùng cho tổ tiên, không suy luận tỉnh, và bản đồ chỉ có Việt Nam; ghi là hạn chế |

**Đã có, giữ nguyên:** phóng và kéo; bố cục chữ nhật / toả tròn; trục thời gian / độ phân kỳ; lọc theo khoảng ngày; bản đồ lọc theo miền/vùng/tỉnh (63 và 34 tỉnh); bảng chi tiết mẫu; song ngữ; tip tạm.

**Kịch bản e2e** (`frontend/e2e/parity.spec.ts`):
1. Mở DENV1 → rê chuột vào nhánh → thấy đột biến, ngày + CI → bấm để phóng vào clade → về gốc.
2. Tô theo `major_lineage` → lọc Việt Nam + 1I_E → xem tần suất → copy link → mở ở tab mới → đúng góc nhìn.
3. Lọc một tỉnh → tải Newick, metadata TSV, FASTA → số dòng khớp số tip đang hiện.
4. Tìm theo tác giả → cuộn tới tip → bảng đột biến.

## Không áp dụng

| Chức năng Auspice | Lý do |
|---|---|
| Measurements panel | Dengue không có dữ liệu huyết thanh học công khai đi kèm cây |
| Narratives | Việc "báo cáo, chia sẻ" đã do link trạng thái (V3.1), xuất ảnh (V3.2) và tải dữ liệu (V3.3) đảm nhận |
| Tanglegram (so hai cây) | Không việc nào của người dùng Việt Nam cần so hai cây cạnh nhau |
| Stream trees | Còn thử nghiệm ở Auspice |

**Cắt vì hạn, ghi là hạn chế** (không phải "không áp dụng"): bố cục unrooted, scatter; đường lây trên bản đồ (V7.1); lịch sử build theo ngày; chọn mẫu theo độ gần di truyền. Bố cục clock và animation theo thời gian từng nằm trong danh sách này, đã làm ở P40, P41.

**Rà soát lại theo mã Auspice 3.0 (2026-10-27, Phase 43).** Đối chiếu tham số URL (`middleware/changeURL.js`), điều khiển ở thanh bên (`components/controls/`), menu tải về (`components/download/downloadButtons.js`) và bản đồ (`components/map/`) với viewer. Ngoài các mục đã ghi ở trên, viewer còn thiếu hoặc làm khác:

| Chức năng của Auspice | Viewer | Ghi chú |
|---|---|---|
| Bản đồ vẽ mỗi nơi chốn là một biểu đồ tròn chia theo màu đang tô (`mapHelpers.js`, `pieChart`), cỡ theo số mẫu, trên bản đồ thế giới; chọn cấp `country`/`region` (`r=`) | **làm ở P47** (`SPEC-viewer-ban-do-tron.md`): biểu đồ tròn theo màu đang tô trên từng miền, vùng, tỉnh Việt Nam, cùng công thức cỡ, cùng lát xám, hình tròn màu trung bình khi tô theo ngày, rê thì tip to lên; chế độ "Mật độ" giữ bản đồ cũ (`mapStyle=density`). Vẫn không có bản đồ thế giới | mẫu bối cảnh ngoài Việt Nam không có trên bản đồ |
| "Focus on selected" (`focus=selected`) | **làm ở P49** ("Tập trung vào mẫu đang hiện") | `SPEC-viewer-auspice-lon.md` X1 |
| "Explode tree by" | **làm ở P49** ("Tách cây theo"); chỉ liệt kê cột có giá trị ở node trong; ghi `ex=` lên URL (Auspice không ghi) | X2 |
| "Show all labels" cho nhãn nhánh (`showBranchLabels=all`) | **làm ở P48** ("Hiện mọi nhãn") | `SPEC-viewer-auspice-nho.md` N1 |
| Chọn nhãn nhánh: mọi khoá có trong `branch_attrs.labels` của cây (`choose-branch-labelling.js`) | Ba lựa chọn cố định: clade, aa, không (`BRANCH_LABELS` ở `state/view.ts`); khoá nhãn khác của workflow không hiện được | ghi ở P71, chưa làm |
| Mục "Genotype" trong ô tô màu: gõ gen và vị trí | **làm ở P48** ("Kiểu gen…"); vị trí sai thì báo thay vì bỏ lặng lẽ | N2 |
| Kéo thả file CSV/TSV vào trang để thêm cột metadata | **làm ở P49** (cả nút chọn file); không nhận Excel, bỏ qua toạ độ; cột trùng khoá mang thêm tên file thay vì ghi đè | X3 |
| Tải "Genetic diversity data (TSV)" | **làm ở P48** | N3 |
| Bố cục panel "full"/"grid" (`p=`) | **làm ở P48**; "Lai" (P39) vẫn là mặc định | N4 |
| Thanh trượt ngày bắt đầu từ ngày của gốc | **làm ở P48** cho thanh trượt; animation vẫn chạy trong khoảng của tip (có chủ ý) | N5 |

Tần suất theo màu đang tô là **giống** Auspice: panel tần suất của Auspice luôn dùng `controls.colorBy` (`components/frequencies/index.js`), và bấm một thanh entropy là đổi `colorBy` thành kiểu gen tại vị trí đó (`components/entropy/index.js`, `changeColorBy`). Khác duy nhất là viewer mặc định tính trên mẫu Việt Nam (V2.4).

**Chọn mẫu so với upstream sau Phase 70:**

- **Sởi:** overlay thay khối subsample của upstream, nên từ P29 tới P69 cây mất các chủng của `include_strains_N450.txt` (6 chủng vaccine Edmonston, 28 chủng tham chiếu genotype WHO), trừ khi vòng xoay tình cờ chọn. Từ P70 các chủng đó luôn được chọn (`[selection] include` của `pathogen.toml`); R3: 34/34 có trong cây. Phần còn lại vẫn là cách chọn của ứng dụng, không theo cách chia của upstream.
- **Gen E:** phần phylogenetic của upstream không lọc theo độ phủ gen E (chỉ `--min-length 1000` trên chuỗi đã cắt). Từ P70 cây gen E của ứng dụng cũng vậy; ngưỡng 0,9 chỉ còn ở cửa nộp mẫu và là ngưỡng riêng của VStrain (`SPEC-gen-e.md`). R3: 341 tip có độ phủ dưới 0,9 vào năm cây gen E.

**Mầm bệnh thứ hai** (trước đây nằm trong danh sách cắt): làm ở P29, sởi chỉ cây N450, thêm SARS-CoV-2 làm dataset demo (dengue vẫn là mầm bệnh lõi, nộp mẫu chỉ cho dengue); kết quả ở `specs/SPEC-nhieu-mam-benh.md`.

**Số mầm bệnh sau plan P72–P81** (review lần ba nêu 12 dataset so với khoảng 25 mầm bệnh core của Nextstrain): **4 mầm bệnh, 13 dataset** — dengue 10 cây, sởi N450, SARS-CoV-2 Việt Nam, RSV-A gen G (P78, dựng thật ở R4). Hai ứng viên bị loại, cả hai vì nguồn chứ không vì mã:

- **H5N1** (P74): nguồn công khai `avian-flu/h5n1/` của Nextstrain có 24.065 bản ghi và **không bản ghi nào của Việt Nam** (ingest NCBI của họ lọc `Region_s:("North America")`); cây toàn cầu của họ dựng từ dữ liệu GISAID, không dùng lại được. Cổng không qua → cắt phase, không tự viết cấu hình khoa học mới.
- **EV-A71**: có dữ liệu Việt Nam tốt nhất trong các ứng viên (1.642 bản ghi, tới 2026), nhưng Nextstrain **không có workflow** cho nó (`enterovirus` của họ chỉ có D68), nên thêm nó là tự viết phần khoa học — trái ADR-011, và mất luôn đối chứng kiểu K9.

Khung mã thì không còn chặn: từ P78 danh sách kiểu workflow là `ADAPTERS` chứ không phải một `Literal` ba giá trị, và `check_workflows()` chạy lúc khởi động cả API lẫn worker (review lần ba, #27a). Phần còn lại của #27 (`[source]` nhận nhiều file chuỗi theo đoạn gen) **không làm**: một cây của VStrain là một đoạn gen, nên mỗi cây chỉ cần một file chuỗi.

## Hai việc Nextstrain không làm (P75, P76)

Hai mục dưới đây không phải tiêu chí "ngang": Auspice và nextstrain.org không có chúng. Chúng là phần trả lời câu hỏi "hơn Nextstrain ở đâu" và được đặc tả riêng.

| ID | Việc | Nextstrain | Phase | Kết quả |
|---|---|---|---|---|
| X1 | Tín hiệu giám sát ghi khi xảy ra: cặp (tỉnh, dòng) lần đầu có mẫu trong một dataset, và mẫu nộp gắn lên cành dài | không có: Auspice chỉ cho xem, không cảnh báo | P75 | `specs/SPEC-tin-hieu-giam-sat.md` (S1–S6). Tín hiệu của mẫu chưa công bố chỉ phòng nộp và admin thấy; R4: 71 cặp đã biết, 0 tín hiệu đang mở trên dữ liệu công khai |
| X2 | Báo cáo theo tỉnh × tuần ISO, dòng đang lưu hành, in được trên A4 và tải TSV | không có: nextstrain.org không có trang báo cáo; Auspice tải được metadata của cây | P76 | `specs/SPEC-bao-cao-tinh-tuan.md` (B1–B4). Cửa sổ neo vào mẫu mới nhất có ngày chính xác mà người hỏi thấy, không neo vào hôm nay |

## Lợi thế phải giữ (đo lại ở P29, P30)

| Tiêu chí (`docs/KET-QUA.md`) | Ngưỡng sau khi thêm chức năng |
|---|---|
| 1. Mẫu nộp lên cây (tip tạm) | ≤ 30 s, như cũ (đo được 1,1–2,4 s) |
| 3. Viewer | khung hình đầu ≤ 1 s ở 35k tip **kèm đột biến và trait giả lập**; 100k tip mở được, không lỗi; lọc, đổi màu ≤ 100 ms main thread |
| 4. Địa danh Việt Nam | không giảm số bản ghi khớp |
| 5. Tên tiếng Việt, chống chèn lệnh | **test lại qua snakemake** (P20 đã thử: metadata có `$(…)`, backtick, `;`, `\|` đi nguyên vẹn vào `auspice.json`, không lệnh nào chạy) |
| Sửa địa danh thấy ngay | republish không dựng lại cây, hash `auspice.json` giữ nguyên |

Tiêu chí 2 (build không gióng lại) bị thay thế bởi ADR-011.

**Đo lại tiêu chí 3 ở P29 (2026-10-26): đạt, sát ngưỡng.** Khung hình đầu ở 35k tip 671 ms; 100k mở được, không lỗi; lọc và đổi màu ở 35k bận main thread tối đa 98 ms. Chậm hơn lần đo ở M7 (418 ms ở 35k), xem `do-dac/results/P29-quy-mo/README.md`. Các tiêu chí còn lại đo ở P30.

**Đo lại tiêu chí 3 ở P32 và P33 (2026-10-26).** P32 (cây vẽ như Auspice) vượt ngưỡng: lọc và đổi màu ở 35k bận main thread 113–252 ms. P33 vẽ cây trong một Web Worker trên `OffscreenCanvas`: 12–66 ms (lớn nhất 72 ms), đạt; khung hình đầu ở 35k 787 ms. Chi tiết: `specs/SPEC-viewer-hien-thi-auspice.md`, mục "Tốc độ ở quy mô lớn"; `do-dac/results/P33-toc-do/README.md`.

**Đo lại tiêu chí 3 và 1b ở P37 (2026-10-27), trên mã sau P36b: đạt.** Khung hình đầu ở 35k 783 ms, 100k 1,67 giây; lọc và đổi màu ở 35k bận main thread trung vị 12–69 ms, lớn nhất 93 ms. Tiêu chí 1b lần đầu đo trên cây dựng bằng workflow: 96 trong 100 mẫu gắn tạm có hàng xóm gần nhất trùng cây dựng lại, trần 99 trong 99. Chi tiết: `docs/KET-QUA.md`, mục "Đo lại sau khi sửa viewer và tip tạm".
