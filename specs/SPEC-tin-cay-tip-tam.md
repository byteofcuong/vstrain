# Chỉ báo tin cậy của tip tạm (Phase 55)

## Objective

Lần review 2026-11-17 (I2, S7, D4) cho thấy tip tạm không nói nó đáng tin tới đâu. Hệ thống đã lưu số đột biến riêng,
`div` và `attach_div` của mỗi lần gắn, nhưng không dùng chúng; QC của Nextclade không được lưu. Mẫu gắn sai trong phép đo
1b thường là mẫu xa mọi mẫu đã có trong cây, đúng loại ca du nhập mà giám sát cần nhất.

Sau phase này mỗi tip tạm có:

- **trạng thái QC của Nextclade**, tính theo đúng cấu hình QC của dataset Nextclade dengue của Nextstrain;
- **độ dài cành gắn**: số thay thế từ điểm gắn tới mẫu (`div − attach_div`, quy ra số vị trí);
- nhãn **"vị trí không chắc"** khi cành gắn dài từ một ngưỡng chọn bằng phép đo, hoặc khi QC không tốt.

Ba thứ này hiện ở bảng chi tiết của tip tạm, ở bảng rê chuột trên cây và ở "Mẫu của tôi".

Khoa học không đổi: không sửa `vendor/`; cách gắn và tham số Nextclade giữ nguyên. Cấu hình QC chép từ dataset Nextclade
dengue (nguồn ghi ở `NGUON.md`).

## Thiết kế

### QC của Nextclade

- Dataset Nextclade dengue (`nextstrain/dengue`, `nextclade/datasets/denvN/pathogen.json`) chỉ bật hai quy tắc QC:
  `frameShifts` và `stopCodons`; `missingData`, `mixedSites`, `privateMutations`, `snpClusters` đều tắt. Bốn serotype
  dùng cùng các quy tắc đang bật.
- Không có cấu hình QC thì Nextclade vẫn trả `qc.overallStatus = "good"` cho mọi chuỗi (đã thử): giá trị đó không nói
  gì. Vì vậy lần gắn tạm truyền `--input-pathogen-json` với một file chỉ gồm `schemaVersion` và khối `qc` chép từ
  dataset. File không có `alignmentParams`: tham số gióng vẫn lấy từ `[alignment]` của `pathogen.toml` như trước, nên vị
  trí gắn không đổi.
- Khối QC khai ở `pathogen.toml` (`[alignment.qc]`), chỉ với hai quy tắc đang bật; quy tắc thiếu là tắt (đã thử:
  Nextclade cho cùng kết quả như với khối đầy đủ). Lúc gắn, `place_on_build` ghi file JSON vào thư mục làm việc. Mầm
  bệnh không khai `qc` thì không truyền file, và trạng thái QC để trống (không ghi "good").
- `sample_placement` thêm `qc_status` (`good`, `mediocre`, `bad`, hay rỗng với dòng cũ và mầm bệnh không có QC).

### Cành gắn và nhãn "vị trí không chắc"

- Độ dài cành gắn = `(div − attach_div) × độ dài reference của gen của cây`, làm tròn tới số nguyên: số thay thế ước
  lượng từ điểm gắn tới mẫu. Tính lúc đọc, không lưu thêm.
- Ngưỡng `uncertain_branch_substitutions` khai cho từng cây: ở `[alignment]` cho cây genome, ở `[alignment.genes.E]`
  cho cây gen E (xem "Chọn ngưỡng"). `[alignment]` nằm ngoài hash cấu hình, nên đổi ngưỡng không dựng lại cây. Tip là
  "vị trí không chắc" khi cành gắn ≥ ngưỡng của cây đó, hoặc `qc_status` là `mediocre`/`bad`.
- API `placements` và `SubmissionOut.placements` thêm `qcStatus`, `branchSubstitutions`, `uncertain`.

### Chọn ngưỡng

Phép đo 1b của R1 chỉ có vài mẫu cành dài (mẫu bốc ngẫu nhiên hiếm khi xa cây), nên đo thêm một lượt phân tầng
(`do-dac/scripts/p55-tin-cay/do_phan_tang.py`): trên cây hiện hành, bỏ ra các tip có cành cuối dài nhất cộng một số
tip ngẫu nhiên, dựng cây thiếu chúng bằng workflow, gắn tạm từng mẫu, so hàng xóm gần nhất với cây đầy đủ như 1b. Cành
gắn đọc từ `sample_placement` của build tạm.

**Cây genome DENV1** (build 252, 1.727 tip; 60 tip cành cuối 54–202 thay thế, 40 ngẫu nhiên):

| Cành gắn (thay thế) | Gắn đúng |
|---|---|
| 0–4 | 9/11 |
| 5–14 | 16/17 |
| 15–29 | 4/4 |
| 30–59 | 18/19 |
| 60–99 | 17/21 |
| từ 100 | 21/28 |

- Ngưỡng 60: từ 60 trở lên gắn đúng 38/49 (78%), dưới 60 gắn đúng 47/51 (92%). 11 trong 15 mẫu gắn sai có cành từ 60.
  Ba trong bốn mẫu sai dưới ngưỡng có cành 1–6: chọn nhầm giữa các mẫu gần như giống nhau, không phải lỗi mà nhãn
  bắt được; mẫu còn lại có cành 41.
- Trong 40 mẫu ngẫu nhiên chỉ 1 mẫu có cành từ 60: nhãn hiếm khi hiện với mẫu thường.
- Ngưỡng cao hơn tách sắc hơn nhưng bắt ít mẫu hơn: từ 150 gắn đúng 9/16, từ 190 là 4/11.
- Số đột biến riêng của Nextclade cho cùng hình ảnh (từ 60: 44/55 so với 41/45), nhưng gồm cả đột biến hồi quy; cành
  gắn (`div − attach_div`) là đại lượng của chính cây, nên được dùng.

**Cây gen E DENV1** (build 253, 1.987 tip; 30 tip cành cuối 14–32 thay thế, 10 ngẫu nhiên):

- 10 mẫu ngẫu nhiên có cành 0–3, cả 10 gắn đúng; 30 mẫu cành dài (14–68) gắn đúng 25/30. Mọi ngưỡng từ 4 tới 14 chia
  như nhau.
- Ngưỡng 8 = 60 quy theo độ dài (60 × 1.485 / 10.735 ≈ 8,3), nằm trong khoảng mà phép đo ủng hộ.
- Trần của phép đo trên cây gen E thấp hơn cây genome: hai lần dựng cây đầy đủ cho cùng hàng xóm ở 34/37 mẫu.

Cỡ mẫu nhỏ (49 và 30 mẫu trên ngưỡng), một serotype: ngưỡng là chỗ độ chính xác giảm rõ, không phải một xác suất
chính xác. Câu cảnh báo ở giao diện nói "khoảng một lần trong năm" và nói rõ là đo trên cây DENV1.

### Giao diện

- Bảng chi tiết của tip tạm: dòng "QC của Nextclade", dòng "Cành gắn" (số thay thế), và một câu cảnh báo khi
  `uncertain`.
- Bảng rê chuột: thêm "vị trí không chắc" khi `uncertain`.
- "Mẫu của tôi": mỗi cây có tip tạm ghi kèm "vị trí không chắc" khi `uncertain`.

## Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| C1 | Gắn tạm truyền cấu hình QC của dataset; chuỗi lệch khung đọc ra `mediocre` hay `bad`, chuỗi sạch ra `good`; mầm bệnh không có QC thì `qc_status` rỗng | `test_placement_*.py` (Nextclade thật) |
| C2 | Có QC thì vị trí gắn không đổi so với không truyền QC | test với Nextclade thật |
| C3 | Khối QC trong `pathogen.toml` bằng đúng khối của dataset (ghi ở `NGUON.md`); khối hỏng là lỗi cấu hình | `test_pathogen_registry.py` |
| C4 | Migration thêm `qc_status`, có downgrade | `test_migrations.py` |
| C5 | `branchSubstitutions` tính đúng, `uncertain` đúng ở biên ngưỡng và theo QC | `test_submissions_api.py` |
| C6 | Giao diện hiện QC, cành gắn và nhãn ở ba nơi; câu chữ hai ngôn ngữ | vitest, e2e |
| C7 | Ngưỡng chọn từ phép đo phân tầng; số đo ghi ở mục Kết quả | `do-dac/results/P55-tin-cay/` |
| C8 | Hash đầu vào của 12 dataset không đổi | `hash_dau_vao.py` |

## Kết quả

Chạy ngày 2026-11-19 và 2026-11-20, trên mã cuối.

| # | Kết quả |
|---|---|
| C1 | Đạt. Test cây gen E thật (`test_ingest.py`): hai chuỗi thật ra `good`; chuỗi gen E bỏ một nucleotide gần cuối gen ra `mediocre` hay `bad` và API trả `uncertain`. Thử tay: không có cấu hình QC thì Nextclade trả `good` cho cả chuỗi lệch khung |
| C2 | Đạt. Gắn lại cùng mẫu không truyền QC: `parent_node`, `branch_node`, `attach_div`, `div`, số đột biến riêng, clade y hệt; `qc_status` rỗng |
| C3 | Đạt. Registry trả đúng khối QC và ngưỡng cho cả tám cây một lineage; năm cấu hình hỏng bị từ chối (tên quy tắc sai, `enabled` không phải boolean, tham số lạ, ngưỡng 0, ngưỡng không nguyên) |
| C4 | Đạt. Migration `0020` lên, xuống, lên lại; giá trị ngoài ba trạng thái bị database từ chối |
| C5 | Đạt. Bảy ca: biên 59/60 của cây genome, biên 7/8 của cây gen E, `mediocre`, `bad`, và dòng gắn trước khi có QC |
| C6 | Đạt. vitest cho `qcKey` và câu chữ; e2e kiểm dòng QC, dòng cành gắn và câu cảnh báo ở bảng tip tạm theo đúng điều API nói. Ảnh 1280 và 390 px ở `do-dac/results/P55-tin-cay/anh/` |
| C7 | Đạt. Mục "Chọn ngưỡng"; số liệu `docs/so-lieu/phan_tang_denv1_p55.json`, `phan_tang_denv1_e_p55.json` |
| C8 | Đạt. 12 hash đầu vào y hệt sau P54 |

Kiểm chứng:

- pytest api 1.462 qua / 24 bỏ qua; worker 1.486 qua; `ruff check`, `ruff format --check` sạch.
- vitest 731; typecheck, lint sạch.
- `npm run e2e` 140 qua / 1 hỏng / 1 bỏ qua: test huỷ job dựng cây của admin không thấy dòng của job thứ hai trong 20
  giây; chạy lại riêng thì qua (20 giây), và qua ở lượt `e2e:web`. `npm run build && npm run e2e:web` 151 qua / 1 bỏ
  qua. Cả hai `--workers=1`.
- Mutation 17/17 (`do-dac/scripts/mutation/mutants_p55.py`). Lượt đầu mutant "bỏ ràng buộc check khỏi model" sống sót:
  `compare_metadata` của alembic không so ràng buộc check, nên thêm `test_the_models_declare_every_check_constraint_of_the_migrated_schema`
  (so mọi bảng); lượt sau bắt được.
- Test mới chạy trên mã cũ: 16 test hỏng (registry, API, ràng buộc).
- Database phát triển lên `0020` (sao lưu trước: `backups/db/vietstrain-truoc-p55-20261119.dump`).
- Xem ảnh tìm ra một lỗi bố cục mà e2e chưa kiểm: ở "Mẫu của tôi", link tới cây đầu tiên nằm chung dòng với nhãn "chưa
  công bố" (khung bọc link mới là `inline-flex`). Đã thêm kiểm vị trí vào e2e, thấy nó hỏng trên CSS cũ, rồi sửa.

## Điều cần biết

- Dòng `sample_placement` gắn trước phase này có `qc_status` rỗng ("Chưa có" ở giao diện) và không tính bù; lần dựng cây
  kế tiếp của dataset gắn lại mọi tip tạm (`place_pending`) với QC.
- Nhãn chỉ dùng cành gắn và QC. Số đột biến riêng của Nextclade vẫn hiện như trước, nhưng không vào nhãn (nó tính cả đột
  biến hồi quy và cho cùng hình ảnh trong phép đo).
- Một chuỗi gen E lệch khung ở giữa gen bị từ chối ngay khi nhận: bản dịch hỏng từ chỗ lệch, độ phủ dưới 0,9
  (`NOT_GENOME_OR_E`). QC chỉ còn bắt được lệch khung gần cuối gen hay codon dừng.
- Ngưỡng là chỗ độ chính xác giảm rõ trên cây DENV1, với 49 và 30 mẫu trên ngưỡng; serotype khác dùng cùng ngưỡng mà chưa
  đo riêng. Đổi ngưỡng ở `pathogen.toml` không dựng lại cây (`[alignment]` ngoài hash).
- Câu cảnh báo không hứa gì về lần dựng cây (vitest của P52 chặn các cụm đó).
