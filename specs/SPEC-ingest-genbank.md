# Spec: nạp GenBank hằng ngày (`ingest_genbank`)

Trạng thái: **xong** (Phase 25, 2026-10-23). Thuộc dòng T1 của `specs/SPEC-parity.md`. Phần trước: `specs/SPEC-build-workflow.md` (Phase 24).

## Objective

Tới Phase 24, bản ghi GenBank được nạp bằng tay: chạy workflow `ingest` của Nextstrain ở đâu đó, chép hai file vào `data/genbank-dengue/`, rồi `python -m app.cli import-genbank`. Nextstrain cập nhật dữ liệu mỗi ngày và dựng lại cây theo đó; webapp thì đứng yên ở lần nạp cuối.

Phase này thêm một job tự tải kết quả ingest mà Nextstrain công bố (`data.nextstrain.org/files/workflows/dengue/`, đã được duyệt), kiểm nó, nạp nó, và ẩn những bản ghi đã bị rút khỏi nguồn. Lịch build có sẵn (ADR-010) thấy hash đầu vào đổi và tự dựng lại.

## Thiết kế

### Job `ingest_genbank` (`app/samples/source.py`)

Tham số: `{"pathogen": "<id>"}`. Chạy trong worker chung (cần `augur`). Mầm bệnh phải có trong registry; URL lấy từ `[source]` của `pathogen.toml` (bắt buộc `https`), **không bao giờ** từ tham số job.

Các bước (mỗi bước một `job_step`):

1. **`download`**: tải `metadata_url` và `sequences_url` bằng `urllib` (thư viện chuẩn) vào thư mục tạm `data/sources/<pathogen>/<YYYY-MM-DD>.part/`; đủ cả hai file thì ghi `SOURCE.json` (URL, kích thước, SHA-256, `ETag`, `Last-Modified`, thời điểm tải) rồi mới đổi tên thành `<YYYY-MM-DD>/` (thay bản cùng ngày nếu có). Hỏng giữa chừng thì thư mục tạm bị xoá: không có thư mục ngày nào trông như hoàn chỉnh mà thiếu file. Ngày tính theo UTC.
   - Chỉ `http`/`https` (registry còn đòi `https`); **không theo redirect** nào (redirect là lỗi rõ ràng: URL cố định trong cấu hình, nên một redirect là dấu hiệu nguồn đã đổi). Không thử lại.
   - Timeout của từng thao tác mạng 300 giây, và hạn cho cả lần tải mỗi file 30 phút (máy chủ nhỏ giọt vẫn qua được timeout từng thao tác). Mỗi file tối đa 1 GiB, đếm trên byte thật nhận được, không tin `Content-Length`. Nhận ít byte hơn `Content-Length` (file cụt) là lỗi.
   - Bản cùng ngày đã có được dời sang `<ngày>.old/` và chỉ bị xoá sau khi bản mới vào chỗ; hỏng thì được trả lại. Thư mục `.part`/`.old` sót lại của một lần tải bị dừng hẳn (worker bị dừng) được xoá ở lần tải sau.
2. **`decompress`**: `augur read-file <file>` qua `run_tool`, stdout ghi ra `metadata.tsv` và `sequences.fasta` trong **thư mục làm việc của job** (khoảng 315 MB, xoá khi job xong). `run_tool` được thêm tuỳ chọn `stdout_path`: stdout vào file đó, stderr vào log như cũ; và `max_output_bytes`: file đó vượt trần (8 GiB cho bước này) thì công cụ bị dừng cùng tiến trình con, để một file nén nhỏ không bung ra làm đầy đĩa.
3. **`check`**: đọc dòng đầu của `metadata.tsv`.
   - File rỗng, cột trùng tên, hay thiếu một cột trong `required_columns` (kể cả khi file là trang HTML báo lỗi, hay có BOM làm tên cột đầu lệch) → job hỏng, lý do nêu tên cột. Không ghi gì vào database.
   - Cột không có trong `required_columns` lẫn `known_columns` → cảnh báo trong kết quả job (`unknown_columns`), vẫn nạp.
   - Cột trong `known_columns` mà file không có → cảnh báo (`missing_known_columns`).
   - **Bản ghi "có mặt"** trong nguồn mới là accession (đã cắt khoảng trắng, như importer) có trong **cả** metadata lẫn FASTA: bản ghi không có chuỗi thì không nạp được, nên coi như vắng. Nhờ vậy một file FASTA cụt bị ngưỡng dưới đây chặn, thay vì lặng lẽ ẩn bớt.
   - **Ngưỡng rút:** M = số bản ghi GenBank của mầm bệnh đang có và chưa bị đánh dấu rút (kể cả bản ghi admin ẩn); N = số trong đó không có mặt. N > 5% × M → job hỏng ("file mới thiếu N/M bản ghi; có thể file bị cụt"), không ghi gì. M = 0 (lần nạp đầu) thì không xét.
4. **`import`**: `import_genbank` có sẵn (upsert theo accession, theo lô). Trước khi upsert, bản ghi từng bị đánh dấu rút mà xuất hiện lại được trả về `accepted` và bỏ dấu.
5. **`withdraw`**: bản ghi GenBank của mầm bệnh, `status = 'accepted'`, accession không có trong file mới → `status = 'hidden'`, `meta.withdrawn_at` = thời điểm job. Bản ghi admin đã ẩn (không có `withdrawn_at`) không bị đụng tới, và không bao giờ tự hiện lại. Làm **sau** khi nạp xong: nạp hỏng giữa chừng thì không ẩn gì.
6. Dọn: xoá file giải nén trong thư mục job (cả khi job hỏng); sau một lần nạp thành công, giữ 7 thư mục ngày mới nhất trong `data/sources/<pathogen>/`, sắp theo tên (chỉ xoá thư mục thật, không phải symlink, tên đúng dạng `YYYY-MM-DD`).

Nạp commit theo lô (`import_genbank` có sẵn), nên một lần hỏng giữa bước `import` để lại một phần bản ghi đã cập nhật và chưa ẩn gì; lần chạy sau cùng file hội tụ về đúng trạng thái (upsert theo accession). Chỉ có một worker chung, chạy job lần lượt: một lần nạp không chạy cùng lúc với một lần dựng cây hay một lần nạp khác.

Kết quả job: các số của `ImportReport`, `withdrawn`, `restored`, `unknown_columns`, `missing_known_columns`, SHA-256 hai file.

### Cấu hình (`pathogen.toml`)

`[source]` thêm `known_columns`: các cột của ingest Nextstrain mà webapp biết nhưng không bắt buộc. `required_columns` thêm `is_lab_host` và `E_coverage`, hai cột mà việc chọn mẫu đọc (thiếu chúng thì điều kiện chọn mẫu lặng lẽ cho qua mọi bản ghi).

### Lịch (`app/jobs/schedule.py`)

Worker chung, cùng nhịp mỗi phút với lịch build; hai lịch độc lập (lịch build hỏng thì phần dở của nó bị huỷ, lịch nạp vẫn được xét). Cấu hình `VS_INGEST_HOUR_UTC` (mặc định 20, tức 03:00 giờ Việt Nam; giá trị rỗng thì tắt; ngoài 0–23 thì cấu hình hỏng và cả `api` lẫn `worker` không khởi động, vì mọi service đọc chung một cấu hình). Đổi giờ trong ngày sang muộn hơn (20 thành 22) thì hôm đó có thể nạp thêm một lần: lần nạp lúc 20 giờ có trước mốc mới. Việc xét lịch giữ một advisory lock của PostgreSQL trong transaction, để hai lượt xét không xếp hai job. Với mỗi mầm bệnh có `[source]`: tới hạn khi giờ hiện tại ≥ giờ đó **và** chưa có job `ingest_genbank` nào của mầm bệnh được tạo từ mốc giờ đó hôm nay **và** không có job nào đang chờ hay đang chạy. Job hỏng không được thử lại trong ngày (không dội máy chủ của Nextstrain); admin chạy lại bằng tay được.

### Không làm ở phase này

- Chạy workflow `ingest` của Nextstrain trong webapp (tải từ NCBI): dùng kết quả Nextstrain đã công bố.
- Trang quản trị riêng cho việc nạp: job hiện ở trang công việc như mọi job.

## Tiêu chí nghiệm thu

| # | Tiêu chí | Ngưỡng |
|---|---|---|
| G1 | Tải qua máy chủ HTTP cục bộ trong test: file đúng nội dung, `SOURCE.json` đúng SHA-256 và kích thước; vượt giới hạn kích thước hay lỗi mạng thì job hỏng, không còn `.part` | Có test |
| G2 | URL chỉ đến từ `pathogen.toml`; URL không `https` bị registry từ chối; tham số job lạ bị từ chối | Có test |
| G3 | Giải nén `.zst` thật bằng `augur read-file` | Test `tools` |
| G4 | Thiếu cột bắt buộc → hỏng, nêu tên cột, database không đổi; cột lạ → cảnh báo | Có test |
| G5 | Ngưỡng 5%: 5% thì nạp và ẩn, hơn 5% thì hỏng và database không đổi | Có test |
| G6 | Bản ghi bị rút bị ẩn và có `withdrawn_at`; xuất hiện lại thì hiện lại; bản ghi admin ẩn không bị đụng | Có test |
| G7 | Nạp lặp lại cùng file cho cùng database (không tạo, không cập nhật chuỗi, không ẩn thêm) | Có test |
| G8 | Lịch: đúng một job mỗi ngày mỗi mầm bệnh sau giờ đặt; không xếp khi có job đang chờ; hỏng thì không thử lại trong ngày; tắt được | Có test |
| G9 | Dọn: giữ 7 thư mục ngày, không xoá thứ gì khác; file giải nén bị xoá | Có test |
| G10 | Chạy thật một lần trên máy phát triển: số bản ghi mới, cập nhật, rút; thời gian; lịch build xếp lại các dataset có đầu vào đổi | `do-dac/results/P25-nap-genbank/` |
| G11 | Mutation check | `mutants_p25.py` |
| G12 | Reviewer độc lập hai pha (ẩn dữ liệu, tải từ mạng) | mục review |

## Kết quả (2026-10-23)

| # | Kết quả | Kiểm bằng |
|---|---|---|
| G1 | Đạt | `tests/test_genbank_source.py` với `http.server` thật trong test: file đúng byte, SHA-256, `ETag`; 404, file cụt (`Content-Length` nói 1000, gửi 11 byte), quá giới hạn (cả khi không có `Content-Length`), nhỏ giọt quá hạn tổng, redirect: đều hỏng, không còn `.part`, bản cũ cùng tên không bị ghi đè; tải hỏng giữa chừng giữ nguyên thư mục ngày tốt của hôm đó |
| G2 | Đạt | Registry từ chối URL `http://` và `file://` (`test_pathogen_registry.py`); `download` từ chối `file:` và `ftp:`; job có tham số `url` hay mầm bệnh lạ hỏng trước khi tạo thư mục nào. Test thay địa chỉ bằng cách thay `Pathogen` trong registry, không qua tham số job hay biến môi trường |
| G3 | Đạt | Test `tools` trong image worker: nén bằng `zstd`, đọc lại bằng `augur read-file` qua `run_tool(stdout_path=…)`, đúng từng byte. Hai test của `run_tool`: stdout vào file nguyên byte (tab, CRLF, NUL), stderr vào log; mã thoát khác 0 vẫn là lỗi |
| G4 | Đạt | Thiếu `is_lab_host`, `E_coverage`; header rỗng, trang HTML, BOM, cột trùng: hỏng, database không đổi; cột lạ và cột biết trước bị thiếu chỉ là cảnh báo trong kết quả |
| G5 | Đạt | 1/20 (đúng 5%) nạp và ẩn; 2/20 hỏng và bản ghi mới trong file không được nạp; FASTA cụt (10/20 không có chuỗi) hỏng; bản ghi đã rút không bị tính lại vào ngưỡng (1/38 sau khi 2/40 đã rút) |
| G6 | Đạt | Rút → `hidden` + `withdrawn_at`; vẫn vắng thì không đánh dấu lại; xuất hiện lại → `accepted`, mất dấu; bản ghi admin ẩn giữ `hidden` cả khi vắng lẫn khi có lại; bản ghi đã rút mà admin cho hiện lại giữ quyết định đó |
| G7 | Đạt | Test: nạp lại cùng file không đổi trạng thái, `meta` hay SHA-256 của chuỗi nào. Chạy thật: lần hai cùng ngày 0 mới, 0 rút, 0 hiện lại |
| G8 | Đạt | `tests/test_schedule.py`: trước giờ không xếp; sau giờ đúng một job; job hỏng trong ngày chặn tới mốc của ngày sau; job chạy tay trước mốc không chặn; job còn chờ từ hôm qua chặn; tắt được; giờ 24, -1, "noon" làm cấu hình hỏng; bốn lượt xét cùng lúc chỉ xếp một job (advisory lock) |
| G9 | Đạt | Giữ 7 thư mục ngày (sắp theo tên), không đụng thư mục tên khác, file, symlink mang tên ngày trỏ ra ngoài; bản giải nén bị xoá khỏi thư mục job; thư mục `.part`/`.old` sót lại bị dọn ở lần sau; bản cùng ngày được trả lại khi bản mới không vào được chỗ |
| G10 | Đạt | Ba lần nạp thật (`do-dac/results/P25-nap-genbank/README.md`): 989 bản ghi mới, 59.551 cập nhật, 0 rút, 37 giây; hai lần sau 0 mới, và hash đầu vào của cả 10 dataset không đổi. Mọi dataset có tập mẫu khác cây hiện hành; chạy thử lịch build ở mốc 25 giờ sau (transaction bị huỷ) xếp đủ 10 job |
| G11 | Đạt | 38 mutant, 38 bị bắt trên mã cuối (`evidence-p25-mutation-cuoi-{1,1b,2,2b,3}.txt`; ba mutant chạy lại sau khi lấy chuỗi tìm từ mã đã đổi dạng). Lượt trước review: 30/30 |
| G12 | Đạt | Mục review dưới đây |

Chạy đủ (Git Bash, 2026-10-23, sau khi sửa theo review): `pytest` trong image api → 970 passed, 14 skipped; trong image worker → 984 passed; `ruff` sạch. Frontend: `npm test` → 298 passed; `typecheck`, `lint` sạch; `npm run e2e:web` → 63 passed. Ảnh trang công việc với chi tiết lần nạp thật, 1280 px và 390 px: `do-dac/results/P25-nap-genbank/anh/` (không tràn ngang, không lỗi trên trang).

## Review độc lập (2026-10-23)

Reviewer hai pha (pha 1 chỉ nhận yêu cầu, viết 57 điều cần kiểm và 10 chỗ mơ hồ; pha 2 nhận patch và bằng chứng). Các chỗ mơ hồ được chốt vào spec trước khi viết mã. Pha 2 không có phát hiện mức cao. Mỗi phát hiện được kiểm lại trong mã:

| # | Mức | Phát hiện | Xử lý |
|---|---|---|---|
| F1 | vừa | Không có hạn tổng cho lần tải (máy chủ nhỏ giọt giữ job, và cả lịch build, vô hạn); không có trần cho bản giải nén | Đúng (test hỏng trước). Hạn tổng 30 phút, xét sau mỗi lần nhận (`read1`); `run_tool(max_output_bytes=…)` dừng cả nhóm tiến trình khi file kết quả vượt 8 GiB |
| F2 | vừa | Thứ tự kiểm → hiện lại → nạp → ẩn không có test hay mutant khoá | Đúng. Thêm test nạp hỏng sau khi đã commit (không ẩn gì; chạy lại thì hội tụ) và mutant "ẩn trước khi nạp", "hiện lại sau khi nạp" |
| F3 | thấp | Ngưỡng so bằng số thực | Không làm hỏng biên trên thực tế (0,05 trong số thực lớn hơn 1/20 một chút), nhưng đổi sang `Fraction(1, 20)`; test quét 1–2.000 bản ghi ở cả hai phía biên |
| F4 | thấp (nghi vấn) | Hai truy vấn khoá dòng thiếu `populate_existing` | Thêm, theo BAN-GIAO §7. Không dựng được tình huống hỏng nên không có test riêng |
| F5 | thấp | Giờ nạp sai làm cả `api` không khởi động, spec nói "worker" | Sửa spec và tên test |
| F6 | thấp | Xoá bản cùng ngày trước khi đổi tên; thư mục `.part` sót không bao giờ được dọn | Đúng (test hỏng trước). Dời bản cũ sang `.old`, trả lại khi hỏng; dọn `.part`/`.old` sót ở lần tải sau |
| F7 | thấp | Đổi giờ nạp trong ngày làm nạp thêm một lần | Ghi vào spec; không hại |
| F8 | thấp | Bằng chứng chạy thật: chưa so hash sau lần nạp lặp lại; đường ẩn chưa chạy trên dữ liệu thật | So hash: trùng cả 10 dataset. Đường ẩn: nguồn hôm nay không rút gì, ghi là giới hạn của bằng chứng |
| F9 | thấp | Test giới hạn kích thước chỉ có trường hợp `Content-Length` đúng | Thêm test không có `Content-Length` |

Ngoài danh sách: mục 45 của pha 1 (lịch build hỏng chặn lịch nạp cùng lượt) đúng, có test hỏng trước; hai lịch giờ độc lập (savepoint cho lịch build). Bản ghi: `do-dac/results/bang-chung/review-p25-pha1.txt`, `review-p25-pha2.txt`.

## Điều cần biết

- Lần nạp tay (`app.cli enqueue ingest_genbank`) trước 20 giờ UTC không thay cho lần nạp hằng ngày; hôm đó vẫn nạp thêm một lần theo lịch (vô hại: nạp lại cùng file không đổi gì).
- Nạp hằng ngày ghi lại mọi cột của bản ghi GenBank, kể cả địa danh đã phân giải (theo `place_alias` hiện hành). Admin sửa địa danh qua `place_alias`, nên lần nạp sau dùng đúng bản sửa.
- Hash đầu vào gồm dòng metadata (Phase 24): bản ghi Nextstrain sửa vùng hay serotype thì cây chứa nó được dựng lại ở chu kỳ sau.
- Một bản ghi GenBank bị ẩn vì rút thì mất khỏi các lần dựng sau; trong cây hiện hành nó còn tới lần dựng kế tiếp.
- `required_columns` có thêm `is_lab_host`, `E_coverage`: nguồn bỏ một trong hai cột thì việc nạp hỏng, thay vì để việc chọn mẫu cho qua mọi bản ghi.
