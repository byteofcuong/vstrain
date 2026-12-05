# Cây SARS-CoV-2: bối cảnh toàn cầu chọn theo proximity (Phase 63)

Plan: `PLAN-P51-P65-CAI-TIEN.md`, P63 (review 2026-11-17, mục S1, S3). Cổng đo trước: `SPEC-parity.md`, mục "Cổng của P63" (P62a). Đặc tả trước: `SPEC-nhieu-mam-benh.md` (cây SARS-CoV-2 từ P29).

## Objective

Cây SARS-CoV-2 Việt Nam có bối cảnh lệch mạnh về châu Á: 92% tip bối cảnh là mẫu châu Á, chỉ 229/2.931 tip ngoài châu Á (đếm trên `b000089`). Nguyên nhân có hai:

- Bước nạp chỉ giữ mẫu Việt Nam cộng tập bối cảnh mà Nextstrain đã chọn cho build `open/asia`.
- Workflow chạy với `subsampling_scheme: all`, tức không chọn thêm, nên rule proximity của `nextstrain/ncov` không bao giờ chạy.

Như vậy cây chỉ trả lời được "virus gần với mẫu châu Á nào", trong khi câu hỏi của người giám sát là "mẫu Việt Nam gần với mẫu nào trên thế giới".

Đo lại trước khi sửa (2026-11-21, `do-dac/scripts/p63-proximity/thanh_phan_cay.py`): cây hiện hành (build 261, dựng ở R1) đã khác build 89 mà review đếm. Webapp chia bối cảnh vòng tròn theo (nước, năm) trên mọi mẫu đã nạp, trong đó có phần bối cảnh toàn cầu của tập `open/asia`. Kết quả là 103 nước, 343/697 tip bối cảnh ngoài châu Á.

| Build | Tip | Tip Việt Nam | Nước bối cảnh | Tip bối cảnh ngoài châu Á | Tip Việt Nam tới tip bối cảnh gần nhất (đột biến, trung vị / p90) |
|---|---|---|---|---|---|
| 89 (review) | 2.931 | 2.235 | 85 | 229 | 8 / 14 |
| 261 (R1) | 2.932 | 2.235 | 103 | 343 | 10 / 16 |

Vậy độ rộng địa lý đã đủ. Cái còn thiếu là **độ liên quan**: bối cảnh chọn đều theo nước và năm nằm xa mẫu Việt Nam hơn bối cảnh châu Á cũ (trung vị 10 so với 8 đột biến). Chọn theo proximity nhắm đúng chỗ đó.

`nextstrain/ncov` làm việc này cho build theo nước theo hai bước:

1. Lấy một kho ứng viên toàn cầu.
2. Chọn bối cảnh theo mức giống về di truyền với tập focal (`priorities: proximity`).

P62a đã đo rule proximity trên máy này với kho 10.000, 25.000 và 50.000 mẫu: cả ba đều qua (≤ 51 s, ≤ 2,48 GB RAM, 132 nước).

## Thiết kế

- **Kho ứng viên khi nạp** (`app/samples/prefilter.py`). Thay tập `open/asia` bằng một kho lấy đều theo (nước, tháng) từ chính metadata đầy đủ của tập mở:
  - Một lượt `csvtk cut` lấy năm cột cần dùng ra khỏi file nén.
  - Lọc như workflow: ngày đủ (`YYYY-MM-DD`), `length` ≥ `min_length`, có nước và vùng, nước khác nước nhà.
  - Trong mỗi ô (nước, tháng), mẫu xếp theo SHA-1 của tên mẫu, nên kho không phụ thuộc thứ tự dòng của file và đổi ít giữa hai lần nạp.
  - Lấy vòng tròn qua các ô cho tới `context_pool` mẫu.
  - Cấu hình `[source.prefilter]`: `context_pool` (10.000) và `min_length` (27.000) thay cho `context_metadata_url`. Không còn tải tập `open/asia`.
- **Chọn mẫu của webapp** (`app/build/selection.py`). Mầm bệnh khai `[selection] context_candidates` thì phần bối cảnh không còn cắt theo trần của cây (`max_samples − mẫu trong nước`). Webapp đưa tới `context_candidates` ứng viên, chia vòng tròn theo (nước, năm) như cũ, và workflow chọn trong số đó.
  - Phần mẫu trong nước không đổi.
  - Mầm bệnh không khai trường này (dengue, sởi) chọn như cũ, hash không đổi.
- **Workflow** (`_Ncov.overlay`) chạy scheme `vstrain_proximity`, theo cách build theo nước của ncov:
  - `focal`: mọi mẫu của nước nhà mà webapp đưa vào (`--query "country == 'Vietnam'"`), không cắt thêm.
  - `context`: mẫu nước khác, `group_by: "year month"`, `max_sequences` bằng phần bối cảnh của trần (`max_samples × min_context_share`), `priorities: {type: proximity, focus: focal}`.
  - Cả hai dùng `--subsample-seed 0`, truyền qua `sampling_scheme`, là chỗ duy nhất của scheme ncov nhận một tham số tự do của `augur filter`. Nhờ seed, cùng đầu vào cho cùng tập bối cảnh.
- **RAM của Snakemake.** `snakemake_command` truyền `--resources mem_mb=<VS_WORKFLOW_MEM_MB>`, mặc định 4.500. Máy ảo Docker có 5,79 GB cho cả stack. Snakemake 9 hạ mức của rule khai cao hơn (proximity khai 6.000) xuống bằng giới hạn, và không chạy song song hai rule mà tổng vượt giới hạn.
- **Tiêu đề** của dataset: "SARS-CoV-2: Việt Nam và bối cảnh thế giới". `seed_datasets` không sửa dataset đã có, nên trên database phát triển tiêu đề được sửa tay ở R2.
- **R2:** chạy lại job nạp SARS-CoV-2 trên stack chính, rồi dựng lại cây. Đây là lần dựng thật duy nhất của phase.

## Tiêu chí nghiệm thu

| ID | Tiêu chí | Kiểm |
|---|---|---|
| C1 | Kho ứng viên: mẫu nước nhà, gốc, và tới `context_pool` mẫu nước khác lấy đều theo (nước, tháng); bỏ dòng ngày thiếu, chuỗi ngắn, thiếu nước hay vùng; cùng dữ liệu đảo thứ tự dòng cho cùng kho | pytest `test_prefilter.py` (công cụ thật) |
| C2 | Cấu hình `context_pool`, `min_length`, `context_candidates` được đọc và kiểm; không còn tải tập `open/asia` | pytest `test_pathogen_registry.py`, `test_genbank_source.py` |
| C3 | Với `context_candidates`, bối cảnh tới đúng số đó; không khai thì như cũ | pytest `test_build_selection.py` |
| C4 | Overlay ncov có scheme proximity, seed, phần bối cảnh đúng trần | pytest `test_build_workflow.py` |
| C5 | Lệnh Snakemake có `--resources mem_mb=` theo cấu hình | pytest |
| C6 | Hash đầu vào của 11 dataset dengue và sởi y hệt; của SARS-CoV-2 đổi (lý do: cấu hình nguồn, ứng viên, overlay) | `hash_dau_vao.py` |
| C7 | R2: job nạp và job dựng cây xong, cây mới qua `augur validate`. Bối cảnh vẫn ≥ 50 nước; trung vị khoảng cách từ tip Việt Nam tới tip bối cảnh gần nhất nhỏ hơn của build 261 (10 đột biến). Ghi thời gian, RAM đỉnh, số tip Việt Nam | job thật, `thanh_phan_cay.py`, `do-dac/results/P63-proximity/` |
| C8 | Mọi bộ test qua; mutation đủ | pytest, vitest, e2e |

## Kết quả (2026-11-21)

| ID | Kết quả |
|---|---|
| C1 | đạt: `test_prefilter.py`. Bốn test thuần cho `context_pool`: mỗi ô một mẫu trước khi lấy mẫu thứ hai; bỏ ngày thiếu, chuỗi ngắn, thiếu vùng, thiếu nước; không phụ thuộc thứ tự dòng; tháng đông không lấn tháng khác của cùng nước. Một test với `csvtk`, `seqkit`, `zstd` thật |
| C2 | đạt: `test_pathogen_registry.py` (cấu hình thật, bốn cấu hình hỏng bị từ chối, nước nhà có dấu nháy bị từ chối); `test_genbank_source.py` (chỉ tải hai file, chỉ giữ `SOURCE.json`) |
| C3 | đạt: `test_build_selection.py` (bối cảnh tới đủ ứng viên, giới hạn ứng viên vẫn chia đều theo nước) |
| C4, C5 | đạt: `test_build_workflow.py`, `test_build_pipeline.py`. `snakemake -n` trên workflow thật có đủ `subsample` ×2, `proximity_score`, `priority_score` |
| C6 | đạt: `hash_dau_vao.py`, 11 dataset dengue và sởi y hệt mã `main`, chỉ `sars-cov-2-vietnam` đổi |
| C7 | đạt, xem dưới |
| C8 | đạt: xem "Kiểm chứng" |

**R2 trên stack chính** (bằng chứng ở `do-dac/results/P63-proximity/`):

- **Job nạp 1229** xong sau 591 s; lần đầu (job 1228) hỏng vì tải tập chuỗi bị đứt ở 1,03/1,29 GB.
  - Thời gian các bước: tải 275 s; cắt năm cột của 9,4 triệu dòng 27 s; trích chuỗi 146 s.
  - Kết quả: 13.305 dòng (3.305 Việt Nam + kho 10.000), tạo 9.168 mẫu, không rút mẫu nào. 257 dòng không có accession GenBank bị bỏ như trước.
  - Database có 15.097 mẫu SARS-CoV-2 từ 135 nước.
- **Job dựng cây 1233** xong sau 1.223 s; build 261 mất khoảng 22 phút.
  - Thời gian các rule: `refine` 625 s, `tree` 301 s, `align` 69 s, `proximity_score` 13,5 s.
  - RAM đỉnh từng rule: `tree` 2,31 GB, `proximity_score` 1,51 GB. Container worker cao nhất 3,35 GiB trong 5,79 GiB.
  - `augur validate export-v2` qua, có 34 cảnh báo, cùng loại cảnh báo tọa độ nước như build 261 (25 cảnh báo).

| Build | Tip | Tip Việt Nam | Tip bối cảnh | Nước bối cảnh | Tip bối cảnh ngoài châu Á | Tip Việt Nam tới tip bối cảnh gần nhất (đột biến, trung vị / p25 / p75 / p90) |
|---|---|---|---|---|---|---|
| 261 (trước) | 2.932 | 2.235 | 697 | 103 | 343 | 10 / 6 / 13 / 16 |
| 278 (P63) | 2.956 | 2.235 | 721 | 85 | 347 | **7** / 4 / 10 / 13 |

Bối cảnh nay gần mẫu Việt Nam hơn: trung vị từ 10 xuống 7 đột biến, và mọi phân vị đều giảm. Số nước giảm từ 103 xuống 85 nhưng vẫn trên ngưỡng 50. Proximity chọn theo mức giống, nên không còn rải đều mỗi nước một ít. Các nước nhiều nhất: Trung Quốc 137, Nhật Bản 80, Mỹ 40, Đan Mạch 36, Anh 36, Thái Lan 32, Lào 25.

Kiểm chứng:
- pytest api 1.707 qua, 24 bỏ qua; worker 1.731 qua; ruff sạch.
- `npm run e2e` 158 qua, 1 bỏ qua (có test dựng cây thật, chạy với lệnh Snakemake mới); `npm run e2e:web` 167 qua, 1 bỏ qua. Frontend không đổi.
- Mutation 15/15 bị bắt (`do-dac/scripts/mutation/mutants_p63.py`, `mutants_p63_list.py`).
- Ảnh 1280 và 390 px của cây mới trên stack chính: không tràn ngang, không lỗi trang.

Không mời reviewer. Phase chỉ đổi mẫu bối cảnh công khai nào được nạp và chọn; quyền, mẫu nộp và cách rút bản ghi không đổi.

## Điều cần biết

- Mỗi lần nạp (hằng tuần), kho ứng viên được chọn lại từ bản nguồn mới. Mẫu rời kho vẫn ở database (cách rút chỉ hỏi bản nguồn đầy đủ, như Phase 53), nên số ứng viên tăng dần qua các tuần. Bước chọn mẫu cắt ở `context_candidates` (10.000; 25.000 từ Phase 70), chia đều theo (nước, năm).
- Hash đầu vào của cây SARS-CoV-2 đổi khi kho đổi, tức gần như mỗi tuần. Lịch dựng lại 168 giờ, khớp nhịp nạp.
- `--subsample-seed 0` đi qua `sampling_scheme` của scheme ncov. Nếu ncov đổi cách đọc trường đó, overlay phải đổi theo (test `test_build_workflow.py`).
- Snakemake 9 hạ mức RAM khai của rule xuống bằng `--resources mem_mb` thay vì từ chối chạy. Đã thử bằng một Snakefile tạm.
- `seed_datasets` không sửa dataset đã có: tiêu đề "bối cảnh thế giới" được sửa tay trên database phát triển. Database mới nhận tiêu đề đúng từ cấu hình.
- Sao lưu trước R2: `webapp/backups/db/vietstrain-truoc-p63-20261121.dump`.

## Phase 70 (2026-11-28)

- **Kho 25.000 (#16).** `context_pool` và `context_candidates` lên 25.000, theo lựa chọn của người dùng. P62a đã đo rule
  proximity với kho 25.000 trên máy này: qua (≤ 51 s, ≤ 2,48 GB RAM). Chú thích "khoảng 14.000 ô" ở `prefilter.py` sai:
  P63 đếm được 2.531 ô (nước, tháng), nên vòng tròn lấy tới độ sâu khoảng 10, vẫn dưới `BUCKET_CAP` 64.
- **Bối cảnh cố định 750 (F6).** Phần bối cảnh của cây là `max_samples × min_context_share` = 3.000 × 0,25 = 750 mẫu,
  cố định, bất kể số mẫu Việt Nam. Kho lớn hơn chỉ cho proximity nhiều ứng viên hơn để chọn 750 mẫu đó, không làm cây
  lớn hơn. Giữ nguyên: đổi tỉ lệ là đổi cách đọc cây (tỉ lệ mẫu Việt Nam ở byline, Phase 35).
- Nạp lại với kho mới: cấu hình nguồn đổi nên lần nạp đầu sau Phase 70 tải không điều kiện (E8,
  `specs/SPEC-build-workflow.md`, mục Phase 70). R3 đo lại trung vị số đột biến tới bối cảnh.

## Phase 79: phần bối cảnh dùng hết trần (review lần ba, #25)

**Vấn đề.** Phần bối cảnh của cây ncov là `max_samples × min_context_share`, một số **cố định** (3.000 × 0,25 = 750),
bất kể bước chọn mẫu của webapp tìm được bao nhiêu mẫu Việt Nam. `min_context_share` vốn là **sàn** của phần bối
cảnh ("ít nhất ngần này mẫu thế giới"), không phải trần: khi Việt Nam chỉ có 500 mẫu đủ điều kiện, cây ra 500 + 750
= 1.250 tip trong khi trần là 3.000, và 1.750 chỗ còn lại — tức độ phân giải của chính cành mang mẫu Việt Nam —
bỏ không.

**Cách sửa.** Phần bối cảnh là **phần dư của trần**: `max_sequences = max_samples − <số mẫu trong nước đã chọn>`.
Vì bước chọn mẫu luôn cắt phần trong nước ở `max_samples × (1 − min_context_share)`, số này không bao giờ nhỏ hơn
`max_samples × min_context_share`, nên luật "ít nhất ngần này bối cảnh" vẫn giữ nguyên.

- Số mẫu trong nước đã chọn đi vào `overlay()` qua tham số `home`, và `inputs_hash` đếm đúng số đó từ cùng danh sách
  lựa chọn, nên hash và file `overlay.yaml` luôn nói cùng một chuyện.
- `home=None` (gọi overlay mà chưa chọn mẫu, ví dụ trong test hay lệnh kiểm) giữ cách tính cũ.
- Hôm nay **số không đổi**: database phát triển có đủ mẫu Việt Nam để lấp phần trong nước (2.250/2.250), nên bối
  cảnh vẫn là 750 và hash của cây ncov không đổi vì lý do này. Đây là sửa đúng một luật, không phải sửa một con số.

**Không làm: ép bối cảnh vào 24 tháng gần.** Plan có nêu, nhưng bối cảnh của cây này đã được chọn theo **mức giống
về di truyền** với tập focal (`priorities: proximity`), và tập focal là mẫu Việt Nam, phần lớn gần đây. Cắt bối cảnh
theo một cửa sổ ngày sẽ bỏ đúng những họ hàng gần nhất mà lại cũ hơn — thứ cho biết một dòng vào Việt Nam từ đâu —
và làm ước lượng độ phân kỳ lệch. Ghi là quyết định, không phải việc còn thiếu.

### Tiêu chí nghiệm thu

| # | Tiêu chí | Cách kiểm |
|---|---|---|
| K2 | Mẫu Việt Nam ít thì phần bối cảnh dùng hết trần, không để trống; nhiều thì vẫn đúng `min_context_share` | test số trên overlay |
| K2b | `inputs_hash` đếm cùng số mẫu trong nước với file overlay đã ghi | test hash |
| K3 | Hash ncov đổi đúng như dự kiến (vì tag ghim); dengue, sởi y hệt | `hash_dau_vao.py` trước và sau |

### Kết quả (2026-12-05)

| # | Kết quả |
|---|---|
| K2 | Đạt. `max_sequences` của phần bối cảnh: 750 khi chưa chọn mẫu, 750 khi phần trong nước đầy (2.250 trên trần 3.000), 2.500 khi chỉ có 500 mẫu Việt Nam, 3.000 khi không có mẫu nào (`test_the_ncov_context_takes_what_the_home_samples_left_of_the_cap`) |
| K2b | Đạt. `inputs_hash` đếm mẫu vai `home` từ chính danh sách lựa chọn của lần dựng và truyền số đó cho `overlay()` (`test_the_inputs_hash_counts_the_home_samples_the_overlay_of_the_build_is_written_from`); file `overlay.yaml` của một lần dựng thật với 2 mẫu Việt Nam trên trần 10 ghi `max_sequences: 8` (`test_a_build_fetches_the_pinned_nextclade_dataset_its_workflow_would_download`) |
| K3 | Đạt. 11 hash của dengue và sởi y hệt; hash của `sars-cov-2-vietnam` và `rsv-a-g` đổi (vì tag ghim của Phase 79). Số liệu `do-dac/results/P79-ghim-nextclade/ket-qua.md`, mục 2 |

Database phát triển hôm nay có 2.250 mẫu Việt Nam được chọn trên trần 3.000, tức phần trong nước đã đầy, nên luật
mới **không đổi cây hiện tại**: phần bối cảnh vẫn là 750. Hash của cây ncov đổi vì tag Nextclade, không vì mục này.

### Điều cần biết

- `home=None` là "chưa chọn mẫu", không phải "không có mẫu nào": lệnh kiểm cấu hình và `hash_dau_vao.py` gọi
  `overlay(dataset)` mà không chọn mẫu, và phải ra đúng con số của cách tính cũ.
- Tham số `home` của `overlay()` che biến `home_country` nếu đặt cùng tên: biến cục bộ của `_Ncov.overlay` nay là
  `country`.
- `rsv-a-g` cũng đổi hash ở phase này, nhưng dataset đó chưa có bản dựng nào, nên không phải dựng lại gì; cây ncov
  dựng lại ở R4.
