# Nguồn của cấu hình dengue

Các file trong thư mục này được chép từ repo `nextstrain/dengue`, commit `f6bb8a3a854a61eab6a42b0c53bf4f93b9aa1e55` (ngày 2026-09-21), bản đã ghim ở `D:\nextstrain\repos\pathogens\dengue`.

| File ở đây | File gốc trong repo dengue | Ghi chú |
|---|---|---|
| `denvN/reference.gb` | `phylogenetic/defaults/denvN/reference.gb` | Reference của RefSeq: NC_001477.1 (10.735 nt), NC_001474.2 (10.723), NC_001475.2 (10.707), NC_002640.1 (10.649) |
| `denvN/reference.fasta` | sinh từ `reference.gb` | Cùng một chuỗi, dạng FASTA cho Nextclade; có test so hai file |
| `denvN/genome_annotation.gff3` | `nextclade/datasets/denvN/genome_annotation.gff3` | Toạ độ gene. Tên chuỗi trong file là tên reference của dataset Nextclade; toạ độ trùng với CDS của RefSeq, trừ gen E của DENV3: dataset ghi 935..2419, RefSeq ghi 935..2413. Phase 54 sửa dòng đó theo RefSeq (test so mọi CDS với `reference.gb`) |
| `denvN/E/reference.fasta`, `denvN/E/reference.gb` | sinh bằng `phylogenetic/scripts/newreference.py --gene E` trên `phylogenetic/defaults/denvN/reference.gb` | Như rule `generate_E_reference_files` của workflow; chạy lại bằng `backend/scripts/gene_reference.py` (Python của image worker, có Biopython). Test ở bộ worker so từng byte |
| `denvN/E/annotation.gff3` | sinh từ CDS của `denvN/E/reference.gb` | Một gen E từ 1 tới hết reference gen E (DENV1, 2, 4: 1.485 nt; DENV3: 1.479) |

Genotype (`augur clades`) do workflow chép ở `vendor/nextstrain-dengue/` tự gán bằng file của nó, từ Phase 24. Tham số gióng mẫu nộp của Nextclade (`[alignment]` trong `pathogen.toml`) lấy từ `nextclade/datasets/denvN/pathogen.json` trong cùng repo. Khối `[alignment.qc]` (Phase 55) cũng lấy từ đó: cả bốn serotype chỉ bật `frameShifts` và `stopCodons`; các quy tắc còn lại tắt (tham số của chúng khác nhau ở DENV3 nhưng không dùng tới), nên không khai.

## Điều cần biết

- Độ phủ gen E của mẫu nộp (Phase 54) tính trên bản dịch của Nextclade theo `genome_annotation.gff3`, như ingest của Nextstrain tính `E_coverage`. Đo trên 400 bản ghi GenBank (100 mỗi serotype): với toạ độ RefSeq, 399 bản ghi cho đúng số của ingest; với toạ độ cũ của dataset, 367 (lệch ở DENV3, tối đa 0,004). Kết quả ở `specs/SPEC-gen-e.md`.

- Repo `nextstrain/dengue` không có file LICENSE ở thư mục gốc. Các file trên là dữ liệu cấu hình nhỏ; chuỗi reference là bản ghi công khai của GenBank. Nếu công bố mã nguồn dự án này thì cần kiểm tra lại điều kiện sử dụng.
- Dataset Nextclade của dengue dùng một reference khác ("reconstructed root sequence"), khác RefSeq vài trăm vị trí nhưng cùng hệ toạ độ. Hệ thống này gióng theo RefSeq để mọi bước (gióng, suy diễn tổ tiên, dịch mã) dùng chung một reference, như pipeline đã đo ở P1.
- Ngưỡng `max_divergence` = 25% được đặt từ số đo trên 21.909 genome đã nhập (`do-dac/results/W3-giong-mau-webapp/`): phần lớn genome khác reference 6–8%; genotype rừng của DENV2 (2VI) khác 17,6–18,6%; chín chuỗi bằng sáng chế không có ngày và nước khác 21–25%; genome bị gán nhầm serotype khác khoảng 31%. Ngưỡng 15% ban đầu đã loại nhầm 39 genome DENV2 thể rừng.
