# Nhận chuỗi chỉ có gen E (Phase 54)

## Objective

Lần review 2026-11-17 (G2, D6, I4) cho thấy cửa nộp mẫu đặt ngưỡng riêng 10.000 nucleotide đọc được: chỉ genome gần
đủ mới qua. Nextstrain thì nhận từ 1.000 nt: workflow `nextstrain/dengue` có cây gen E cho mỗi serotype
(`filter.min_length`: genome 5.000, E 1.000), và phần lớn phòng xét nghiệm ở Việt Nam chỉ giải trình tự gen E. Phòng
như vậy không nộp được gì, dù hệ thống đã có sẵn năm cây gen E.

Sau phase này:

- Cửa nộp nhận chuỗi từ 1.000 nt. Mẫu là **genome** nếu có từ 5.000 vị trí A, C, G, T, là **gen E** nếu bản dịch gen E
  phủ từ 90%, như hai ngưỡng mà workflow và việc chọn mẫu đã dùng. Không thuộc loại nào thì bị từ chối với lý do riêng.
- Độ phủ gen E của mẫu nộp được tính đúng như ingest của Nextstrain tính cho bản ghi GenBank, nên một mẫu nộp và một
  bản ghi GenBank giống hệt nhau qua cùng điều kiện chọn mẫu.
- Mẫu được gắn tạm lên cây gen E cùng serotype (genome gắn lên cả cây genome và cây gen E), bằng reference gen E sinh
  bằng chính script của upstream.
- "Mẫu của tôi" cho biết mẫu là loại gì và sẽ vào những cây nào.

Khoa học không đổi: không sửa `vendor/`, không đổi ngưỡng, cách lọc hay cách cắt gen của workflow. Ngưỡng độ phủ
gen E 0,9 (`min_gene_coverage`) là của riêng VStrain, không có ở upstream (review lần hai, #15): nó chỉ là cửa nộp mẫu.
Từ Phase 70 bước chọn mẫu của cây gen E không dùng nó (`specs/SPEC-build-workflow.md`, mục Phase 70).

## Thiết kế

### Loại chuỗi và ngưỡng

| Đại lượng | Lấy từ | Dengue |
|---|---|---|
| Độ dài tối thiểu khi nộp (cả `len` và số A, C, G, T) | `min_length` nhỏ nhất trong các dataset của mầm bệnh | 1.000 |
| Ngưỡng genome (số A, C, G, T của chuỗi nộp) | `min_length` nhỏ nhất của các dataset `gene = "genome"` | 5.000 |
| Ngưỡng một gen (riêng VStrain, chỉ ở cửa nộp) | `[selection] min_gene_coverage` | 0,9 |

- `min_length` của dataset đã theo `filter.min_length` của workflow (P23); test ở bộ worker so hai bên.
- Bỏ `min_valid_nt` khỏi `pathogen.toml` và `Lineage`: nó là ngưỡng riêng của hệ thống này, không có ở upstream.
- Số A, C, G, T tính trên chuỗi nộp (`sample_sequence.acgt_count`), như `augur filter --min-length` và như điều kiện
  chọn mẫu (`_eligible`), không trên chuỗi đã gióng. Một mẫu vì vậy được nhận là genome đúng khi nó đủ điều kiện vào
  cây genome.
- Kết luận của `check_sample` (job `ingest_sample`), theo thứ tự:
  1. không lineage nào gióng được: `NOT_THIS_PATHOGEN` (như cũ);
  2. đủ ngưỡng genome: nhận, loại `genome`;
  3. một gen của workflow (dengue: E) có độ phủ từ ngưỡng: nhận, loại là gen đó;
  4. còn lại: từ chối, mã mới `NOT_GENOME_OR_E`, lời nhắn nêu số A, C, G, T và độ phủ gen E.
- Mã cũ `TOO_FEW_VALID_SITES` không còn được tạo; giao diện vẫn dịch nó cho mẫu đã bị từ chối trước phase này.

### Độ phủ gen

- Ingest của Nextstrain (`ingest/rules/nextclade.smk`, `calculate-gene-converage-from-nextclade-translation.py`): chạy
  Nextclade với `--output-translations`, rồi độ phủ = số axit amin chuẩn (`[ACDEFGHIKLMNPQRSTVWY]`) chia độ dài bản
  dịch, làm tròn 3 chữ số; không có bản dịch thì 0.
- Ở đây: lần gióng của `check_sample` (theo genome reference của từng lineage, như cũ) thêm `--output-translations`;
  với mỗi gen của workflow trừ genome, độ phủ của lineage gần nhất tính bằng đúng công thức trên và ghi vào
  `sample.meta["<gen>_coverage"]` dạng chuỗi (như cột của ingest). Điều kiện chọn mẫu đọc khoá này như với GenBank.
- Plan ghi "lấy `E_coverage` từ `cdsCoverage`". Cột đó là độ phủ của phần gióng, không phải của bản dịch; ingest dùng bản
  dịch, nên ở đây dùng bản dịch (đo trên chuỗi thật ở mục Kết quả).
- Điều kiện chọn mẫu cho cây một gen: mẫu nộp **phải** có khoá độ phủ (thiếu là chưa đủ điều kiện). Bản ghi GenBank
  giữ như cũ (cột bắt buộc của nguồn).

### Reference gen E

- Script `backend/scripts/gene_reference.py` chạy nguyên `vendor/nextstrain-dengue/phylogenetic/scripts/newreference.py
  --gene E` trên `defaults/denvN/reference.gb` của bản vendor (như rule `generate_E_reference_files`), rồi ghi
  `app/pathogens/dengue/denvN/E/{reference.fasta, reference.gb, annotation.gff3}`. GFF3 sinh từ feature CDS của file
  GenBank đó, cùng dạng với `genome_annotation.gff3`. Các file được commit.
- Registry tìm reference của gen `G` ở thư mục `<lineage>/<G>/` theo quy ước; mầm bệnh có `lineages` mà thiếu thư mục
  của một gen trong `workflow.genes` thì là lỗi cấu hình.
- Tham số Nextclade khi gắn lên cây gen E theo rule `align_and_extract_E` của upstream (`--min-seed-cover 0.01
  --min-length 1000`), khai ở `[alignment.genes.E]` của `pathogen.toml`; test ở bộ worker đọc rule để so.
- `[alignment]` nằm ngoài hash cấu hình (`_TREE_IRRELEVANT`, P52): thêm khoá này không dựng lại cây.

### Gắn tạm

- Một mẫu "hợp" một dataset khi: cùng mầm bệnh; serotype của dataset là lineage của mẫu hoặc `all`; đủ `min_length`
  của dataset (số A, C, G, T); và với cây một gen, độ phủ gen đó từ ngưỡng. Hàm thuần `fits` dùng chung cho gắn tạm và
  cho danh sách cây của "Mẫu của tôi"; điều kiện SQL của `_eligible` và `place_pending` cùng nghĩa.
- `place_sample` gắn mẫu lên mọi dataset **một lineage** (không `all`) mà nó hợp và có build hiện hành: genome lên cây
  genome và cây gen E; chuỗi gen E chỉ lên cây gen E. Cây `all` không nhận tip tạm (gộp bốn serotype, không reference
  chung), như trước.
- `place_on_build` dùng reference, annotation và tham số theo (lineage, gen). Chuỗi gốc của cây (`root_sequence`) phải
  dài bằng reference của gen đó, không thì lần gắn hỏng với lỗi rõ (không gắn lệch toạ độ).
- `place_pending` chạy cho cả cây gen E (bỏ `return` sớm cho gen khác genome), chỉ lấy mẫu hợp dataset.

### Tính bù cho mẫu nộp cũ

- Job mới `gene_coverage` (không tham số): mẫu nộp `accepted` hay `hidden` thiếu khoá độ phủ của một gen được gióng lại
  theo lineage đã lưu, ghi độ phủ, rồi mẫu `accepted` được gắn tạm như sau khi nộp. Chạy lại không làm gì thêm.
- `init-db` xếp job này khi có mẫu như vậy và chưa có job `gene_coverage` đang chờ hay chạy.

### API và giao diện

- `SubmissionOut` thêm `kind` (`genome`, tên gen, hay rỗng khi chưa nhận) và `targets` (các dataset mẫu hợp, kèm tiêu
  đề; chỉ với mẫu đã nhận).
- Form nộp nói hai loại chuỗi nhận được và ngưỡng của mỗi loại; lỗi độ dài nói 1.000 nt; bỏ mọi câu "10.000".
- "Mẫu của tôi" hiện loại chuỗi và danh sách cây sẽ vào; câu về tip tạm nói rõ cây `all` không nhận tip tạm.

## Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| E1 | Chuỗi 999 nt bị từ chối khi nộp (`SEQUENCE_TOO_SHORT`), 1.000 nt qua bước kiểm định dạng; tương tự cho số A, C, G, T | `test_submission_validate.py`, `test_submissions_api.py` |
| E2 | `check_sample` phân loại: đủ 5.000 A, C, G, T là genome; ít hơn mà độ phủ E ≥ 0,9 là gen E; còn lại `NOT_GENOME_OR_E`; không gióng được vẫn `NOT_THIS_PATHOGEN` | `test_ingest.py` (Nextclade giả) |
| E3 | Độ phủ gen tính đúng công thức của ingest (chữ chuẩn, `X`, `-`, `*`, bản dịch rỗng, không có bản dịch) và ghi vào `sample.meta` | `test_align.py` |
| E4 | Bốn chuỗi gen E thật (một mỗi serotype) qua Nextclade thật: đúng serotype, độ phủ bằng `E_coverage` của ingest | `test_align.py` (worker) |
| E5 | Reference gen E: chạy lại script cho ra đúng từng byte của file đã commit; chuỗi bằng đoạn CDS E của genome reference | `test_pathogen_registry.py` (worker) |
| E6 | Ngưỡng theo upstream: `min_length` của dataset bằng `filter.min_length` của `config_dengue.yaml`; tham số gắn gen E bằng rule `align_and_extract_E`; `min_valid_nt` không còn | `test_pathogen_registry.py` (worker) |
| E7 | Gắn tạm: genome lên cây genome và gen E cùng serotype; chuỗi E chỉ lên cây gen E; không lên cây `all`; reference và annotation đúng theo gen; chuỗi gốc lệch độ dài thì lỗi | `test_ingest.py`, `test_placement_*.py` |
| E8 | `place_pending` chạy cho cây gen E và chỉ lấy mẫu hợp | `test_ingest.py` |
| E9 | Chọn mẫu: mẫu nộp thiếu khoá độ phủ không vào cây gen E; có độ phủ ≥ 0,9 thì vào; bản ghi GenBank như cũ (**thay ở Phase 70**: bước chọn mẫu không lọc độ phủ) | `test_build_selection.py` |
| E10 | Job `gene_coverage` tính bù và gắn tạm; chạy lại không làm gì; `init-db` chỉ xếp khi cần | `test_ingest.py`, `test_db.py` hay test của CLI |
| E11 | API trả `kind`, `targets`; giao diện không còn chuỗi "10.000"/"10,000", có câu cho `NOT_GENOME_OR_E` | `test_submissions_api.py`, `i18n.test.ts`, `form.test.ts` |
| E12 | e2e: nộp một chuỗi gen E thật của fixture, mẫu được nhận là gen E và có tip tạm trên `dengue-denv1-e`, "Mẫu của tôi" nói loại và cây | `e2e/submission.spec.ts` |
| E13 | Hash đầu vào của 12 dataset trên stack chính không đổi so với sau P52 | `do-dac/scripts/p36b-don-ma/hash_dau_vao.py` |

Nghiệm thu ở R1 (sau khi dựng lại 12 cây): chuỗi gen E thật đã nộp thành tip chính thức của cây gen E, hàng xóm gần nhất
trùng với lúc gắn tạm; đo tiêu chí 1b cho gen E (20 mẫu).

## Quyết định khi làm

1. **Độ phủ lấy từ bản dịch, không từ `cdsCoverage`** (plan ghi `cdsCoverage`). Ingest của Nextstrain tính từ bản dịch;
   đo ở mục Kết quả cho thấy cách này khớp `E_coverage` của upstream.
2. **Độ phủ ghi dạng chuỗi**, như cột của ingest. `selection` và `gene_coverage()` đọc cùng một cách; đã làm tròn 3 chữ số
   nên không có dạng `1e-05`.
3. **Ngưỡng genome tính trên số A, C, G, T của chuỗi nộp** (plan ghi `valid_nt` sau gióng), cho khớp `_eligible` và
   `augur filter --min-length`.
4. **Gióng được mà không có bản dịch thì độ phủ là `"0.0"`**, như ingest điền 0. Không gióng được thì không ghi khoá.
5. **Không có migration.** Mẫu nộp cũ được tính bù bằng job `gene_coverage`, do `init-db` xếp.
6. **Sửa toạ độ gen E của DENV3** trong `denv3/genome_annotation.gff3` (935..2419 thành 935..2413, theo CDS của RefSeq
   `reference.gb`; NS1 bắt đầu ở 2414). File này lấy từ dataset Nextclade của `nextstrain/dengue` và lệch với RefSeq
   6 nt; với toạ độ cũ, độ phủ của 33/100 bản ghi DENV3 lệch so với ingest. `test_pathogen_registry.py` so mọi gen của
   annotation với CDS của GenBank.

## Kết quả

Đo và chạy ngày 2026-11-19, trên mã cuối (sau khi sửa theo review pha 2).

- E1–E12 đạt (test ở bảng trên). E13: 12 hash đầu vào trên stack chính y hệt sau P52 (`hash_dau_vao.py`).
- **Độ phủ so với ingest** (400 bản ghi GenBank, mỗi serotype 50 chuỗi chỉ có gen E dài 1.000–2.000 nt và 50 genome):
  - độ phủ tính ở đây bằng đúng `E_coverage` của ingest ở 399/400 bản ghi, lệch nhiều nhất 0,004;
  - 400/400 nằm cùng phía ngưỡng 0,9 với ingest;
  - trước khi sửa annotation DENV3 là 367/400 (DENV3 67/100);
  - cả 200 chuỗi chỉ có gen E được gióng ra đúng serotype của GenBank.
- Cây DENV3 gen E hiện hành có chuỗi gốc 1.479 nt, bằng reference gen E sinh bằng `newreference.py`.
- pytest api 1.447 passed / 24 skipped, worker 1.471; `ruff check`, `ruff format --check` sạch.
- vitest 730; `typecheck`, `lint` sạch; `npm run e2e` 142 passed / 1 skipped; `npm run e2e:web` 151 passed / 1 skipped (cả hai
  `--workers=1`).
- Mutation 35/35 bị bắt (K01–K35, gồm 4 mutant cho các sửa theo review).

## Review

Reviewer độc lập làm hai pha:

- pha 1 nhận yêu cầu, viết 28 điều cần kiểm;
- pha 2 nhận patch và bằng chứng: chấp nhận, 26 đạt, 2 chưa xác định (ảnh, e2e và bộ worker chưa chạy xong). Không có
  phát hiện mức cao. Sáu quyết định ở trên được đánh giá là hợp lý.

Năm phát hiện mức thấp. Mỗi phát hiện đã kiểm lại trong mã và có test hỏng trước khi sửa:

| # | Phát hiện | Xử lý |
|---|---|---|
| 1 | Job `gene_coverage`: một lần gắn tạm hỏng làm cả job dừng sau khi nhóm lineage đó đã ghi độ phủ; chạy lại thì các mẫu đó không còn khớp điều kiện nên không được gắn lại | Gắn từng mẫu trong `try`, như `place_pending`; `PlacementFailed` ném sau khi thử hết |
| 2 | Khi nâng cấp, một lần dựng cây gen E chạy trước job tính bù sẽ thiếu các mẫu nộp chưa có độ phủ | Job xếp với ưu tiên `INTERACTIVE`, chạy trước job dựng cây đang chờ; ghi ở "Điều cần biết" |
| 3 | Gióng lại hỏng vẫn ghi độ phủ `"0.0"`, mẫu bị loại khỏi cây gen E | Mẫu gióng lại hỏng không được ghi độ phủ, chờ lần chạy sau |
| 4 | Trang admin chưa có tên cho job `gene_coverage` | Thêm vào `JOB_KINDS` và `i18n.ts` |
| 5 | `SPEC-submission.md` còn ghi mốc 10.000; câu `placedNote` chưa nói điều kiện phủ 90% gen E | Sửa cả hai |

## Điều cần biết

- **Thứ tự nâng cấp.** Từ phase này, mẫu nộp thiếu khoá `E_coverage` không vào cây gen E. Sau khi nâng cấp, `init-db`
  xếp job `gene_coverage` với ưu tiên `INTERACTIVE`, nên nó chạy trước các job dựng cây đang chờ. Nhưng một job dựng cây
  gen E **đang chạy** lúc nâng cấp vẫn ra bản dựng thiếu các mẫu đó; lần dựng sau sẽ có lại.
- **Một đoạn từ 5.000 A, C, G, T mà không chứa gen E vẫn là "genome"**, như `augur filter --min-length` của workflow.
  Nó vào cây genome nếu qua các bước lọc của workflow, và không vào cây gen E.
- **Sửa toạ độ gen E của DENV3 đổi annotation khi gắn tạm lên cây genome DENV3.** Đột biến axit amin ở 2 codon cuối của
  E (vị trí 2414–2419 cũ) giờ thuộc NS1, như annotation của RefSeq. Cây do workflow dựng không đọc file này.
- Cây `all` (bốn serotype) vẫn không nhận tip tạm; mẫu vẫn vào cây `all` chính thức khi qua chọn mẫu.
- Reference gen E dựng lại bằng `/usr/local/bin/python3 scripts/gene_reference.py` trong `backend/` của image worker (cần
  Biopython; venv `/opt/vstrain` không có). Test ở bộ worker so từng byte với file đã commit.
- Ở 390 px, bảng "Mẫu của tôi" phải cuộn ngang mới thấy cột tình trạng (có từ P38, không do phase này); sửa ở P59
  cùng phân trang và ô tìm.
- Nghiệm thu ở R1 (2026-11-19, `docs/KET-QUA.md`, mục "Dựng lại 12 cây sau Phase 52–54"): đạt. Một chuỗi gen E
  thật nộp qua giao diện thành tip chính thức của `dengue-denv1-e`, hàng xóm gần nhất trùng với lúc gắn tạm (4/4);
  tiêu chí 1b cho cây gen E DENV1 20/20 (trần 20/20); tiêu chí 1 cho chuỗi gen E trung vị 1,93 giây.

## Phase 72: genotype của mẫu nộp (review lần ba, #1)

### Objective

Cây gen E tô clade theo cột metadata `major_lineage` (`prepare_auspice_config` của workflow dengue: `clade_membership`
ở cây genome, `major_lineage` ở cây gen E). Bản ghi GenBank có cột đó từ ingest của Nextstrain; mẫu nộp thì không, nên
trên năm cây gen E mẫu nộp luôn có clade trống, cả khi là tip tạm lẫn khi đã thành tip chính thức. Phase này gán cho mẫu
nộp đúng các cột mà ingest gán cho bản ghi GenBank, bằng đúng cách của ingest.

### Thiết kế

- **Dataset:** `community/v-gen-lab/dengue/denv1..4` của Nextclade, dataset mà ingest dùng (`ingest/rules/nextclade.smk`,
  rule `get_nextclade_dataset`), tag `2026-10-06--17-37-18Z`, chép vào `vendor/nextclade-dengue/` có `SHA256SUMS`
  (`VENDORED.md`). Không tải gì lúc chạy.
- **Cấu hình:** `[alignment.genotype]` của `pathogen.toml`: `datasets` (thư mục dưới `vendor/`, có `SHA256SUMS`, một
  dataset mỗi lineage) và `columns` (tên cột → regex trên clade, nhóm 1 là giá trị). Dengue khai bốn cột theo rule
  `concat_genotype_nextclade_results` và `infer_major_lineage` của ingest: `genotype_nextclade` (cả clade), `genotype`
  (`^([0-9][A-Z]+)`), `major_lineage` (`^([0-9][A-Z]+(?:_[A-Z])?)`), `minor_lineage` (cả clade). Khối nằm dưới
  `[alignment]`, vốn ngoài hash cấu hình: cây đọc ô của mẫu, không đọc khối này.
- **Lúc nhận mẫu** (`check_sample`, sau khi kết luận đã commit): kiểm dataset với `SHA256SUMS`, chạy `nextclade run
  --input-dataset=<datasets>/<lineage>` một lần theo lineage đã tìm, ghi bốn cột vào `sample.meta`. Clade trống hay không
  khớp thì ô trống (mẫu đã được xét). Nextclade hỏng hay dataset bị sửa: mẫu vẫn được nhận, `genotype_error` của job nói
  lý do, chưa có cột nào (`app/submissions/genotype.py`).
- **File metadata:** nhánh mẫu nộp của `metadata_row` ghi `major_lineage`, `minor_lineage` từ `meta` (hai cột trong
  `METADATA_COLUMNS`). Tip tạm có cùng giá trị qua `provisional_attributes` (cùng hàm).
- **Tính bù:** job `genotype` (`init-db` xếp, ưu tiên `INTERACTIVE`) cho mẫu nộp đã nhận hay bị ẩn, gióng được, chưa có
  khoá `genotype_nextclade`. Không ghi đè mẫu đã được xét (kể cả khi lần nhận mẫu ghi trong lúc job chạy); mẫu bị xoá giữa
  chừng thì bỏ qua.
- **Hash đầu vào:** đổi với dataset có mẫu nộp đã gán genotype được chọn (ô mới); database phát triển có 0 mẫu nộp nên
  12 hash y hệt.

### Tiêu chí nghiệm thu

| # | Tiêu chí | Kiểm bằng |
|---|---|---|
| G1 | Mẫu nộp có `genotype_nextclade`, `major_lineage`, `minor_lineage` trong `meta` ngay sau khi nhận, khớp giá trị ingest gán cho cùng chuỗi | `test_genotype.py`, `test_ingest.py` (Nextclade thật) |
| G2 | Ô `major_lineage` của mẫu nộp trong file metadata không trống; tip tạm trên cây gen E mang genotype | `test_genotype.py`, `test_ingest.py` (cây gen E thật) |
| G3 | Nextclade hỏng, đầu ra thiếu cột `clade` hay dataset bị sửa: mẫu vẫn được nhận, không có genotype, job ghi lý do | `test_genotype.py`, `test_ingest.py` |
| G4 | 12 `inputs_hash` y hệt trước và sau phase | `hash_dau_vao.py` trên cùng dữ liệu |
| G5 | `verify_vendored` bắt một byte đổi trong dataset đã chép | `test_vendor.py` |
| G6 | Job tính bù chạy lại được, không ghi đè genotype đã có; mẫu bị xoá giữa lúc chạy không làm job hỏng | `test_genotype.py` |

### Quyết định khi làm

- **Không dùng `nextclade/datasets/denvN` của repo `nextstrain/dengue`.** Plan định chép thư mục đó (đã có trong
  `repos/`), nhưng nó là bản cũ với tên clade kiểu `DENV1/I`. Chạy thử trên 400 bản ghi GenBank Việt Nam (100 mỗi
  serotype): bản cũ khớp 0/400 với `genotype_nextclade` của ingest, dataset cộng đồng tag `2026-10-06--17-37-18Z` khớp
  400/400 (`do-dac/scripts/p72-genotype/thu_genotype.py`). Người dùng duyệt tải bốn dataset này.
- **Genotype không là điều kiện nhận mẫu.** Nó chỉ là một cột của cây; một chuỗi Nextclade không gán được clade vẫn là
  một genome hay gen E hợp lệ.
- **Đầu ra thiếu cột `clade` hay `seqName` là lỗi** (`GenotypeOutputUnreadable`), không phải "không có clade": coi
  nó là ô trống thì mẫu bị đánh dấu đã xét và không bao giờ được tính bù.
- **Job tính bù gộp bằng `meta || {...}` ở tầng SQL**, điều kiện "chưa có `genotype_nextclade`" nằm trong `WHERE`. Đọc
  `meta` lên Python rồi ghi lại cả cột thì mất khoá mà job khác (độ phủ gen) ghi vào cùng mẫu trong lúc đó.

### Kết quả

| # | Kết quả |
|---|---|
| G1 | Đạt. Nextclade thật trên hai genome của bộ thử cho đúng `genotype_nextclade` của ingest (1I_E.4, 2II_A.2.2); qua cửa nộp mẫu, bốn cột có trong `meta`. Cổng: 400/400 bản ghi Việt Nam khớp |
| G2 | Đạt. Ô `major_lineage`, `minor_lineage` của mẫu nộp trong file metadata; tip tạm trên cây gen E thật mang `major_lineage` |
| G3 | Đạt. Nextclade mã thoát khác 0, đầu ra thiếu cột, dataset lệch checksum: mẫu `accepted`, `genotype_error` nói lý do, job tính bù được xếp; mẫu bị từ chối không chạy genotype |
| G4 | Đạt. 12 `inputs_hash` y hệt giữa `main` và nhánh trên cùng dữ liệu; test riêng: mẫu nộp có genotype đổi hash, ô trống thì không |
| G5 | Đạt. Đổi một byte của `denv2/tree.json` bị `verify_vendored` bắt |
| G6 | Đạt. Chạy lại không làm gì; mẫu đã xét không bị ghi đè; mẫu bị xoá giữa chừng bị bỏ qua; khoá do job khác ghi trong lúc chạy còn nguyên |

Kiểm chứng: pytest api 1.813 passed / 26 skipped (trước khi thêm test đua của review), worker 1.840 (có test đua và các test chạy Nextclade thật); ruff sạch;
vitest 857, typecheck, lint sạch; `npm run e2e` 165/1, `npm run e2e:web` 174/1; mutation 19/19 (mutant cũ "bỏ `populate_existing`" là tương đương: truy vấn trước nó
chỉ đọc cột nên mẫu chưa nằm trong identity map; đã thay bằng mutant "thay cả `meta`").

### Review

Hai pha. Pha 1 (chỉ yêu cầu) viết danh sách kiểm chín nhóm: gán lúc nhận, file metadata, đường hỏng, job tính bù, cấu
hình, hash, riêng tư, vendor, test. Từ danh sách đó thêm ba test: hash đổi hay không đổi theo genotype, đầu ra thiếu cột
`clade` (tìm ra lỗi: trước đó thành ô trống), mẫu bị từ chối không chạy genotype. Pha 2 (patch và bằng chứng) chấp nhận,
bốn phát hiện thấp:

1. Job tính bù có thể xoá khoá mà job khác ghi vào `meta` giữa lúc đọc và commit. **Đã sửa** (gộp ở tầng SQL), có test
   hai kết nối thấy hỏng trước.
2. Nextclade hỏng ở một lineage làm cả job hỏng, lineage sau chờ lần chạy sau. Ghi lại (Nextclade bỏ qua từng chuỗi
   lỗi, không dừng cả lô).
3. Mẫu mà Nextclade không trả dòng nào không bao giờ có genotype; mỗi lần `init-db` xếp lại job cho nó. Ghi lại.
4. Mỗi lần nhận mẫu băm lại cả bốn dataset (khoảng 4,6 MB). Ghi lại.

### Điều cần biết

- Nâng dataset genotype: tải tag mới bằng `nextclade dataset get --name community/v-gen-lab/dengue/denvN --tag <tag>`,
  chép đè `vendor/nextclade-dengue/` bằng script (không sửa tay), sinh lại `SHA256SUMS`, sửa `VENDORED.md`. Genotype của
  mẫu đã xét không tự tính lại: xoá khoá `genotype_nextclade` của chúng rồi xếp job `genotype`.
- Hash đầu vào của cây có mẫu nộp đổi khi mẫu đó được gán genotype: lần gán đầu (lúc nhận hay ở job tính bù) có thể
  làm lịch dựng lại cây đó một lần.
- Mầm bệnh khác muốn có genotype của mẫu nộp: khai `[alignment.genotype]` với dataset theo lineage dưới `vendor/`.
