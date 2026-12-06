# VStrain

Ứng dụng web giám sát bộ gen mầm bệnh cho Việt Nam, xây trên [Nextstrain](https://nextstrain.org). Phần khoa học (lọc, gióng, dựng cây theo thời gian, suy luận trait của tổ tiên, genotype, tần suất) chạy bằng chính các workflow của Nextstrain, chép vào repo và ghim theo commit. Phần quanh nó được thiết kế để **vận hành liên tục**: dữ liệu công khai tự nạp mỗi ngày, phòng xét nghiệm nộp một chuỗi và thấy nó trên cây sau vài giây, cây được dựng lại theo lịch khi đầu vào đổi, và địa danh Việt Nam được chuẩn hoá tới cấp tỉnh.

Đây là sản phẩm của học phần Dự án công nghệ, ngành công nghệ thông tin. Mầm bệnh chính là virus dengue (mười cây như trên nextstrain.org, nhận mẫu nộp); có thêm sởi (cây gen N450), RSV-A (cây gen G) và SARS-CoV-2 (một cây tập trung vào Việt Nam, để trình diễn), chỉ với dữ liệu công khai từ GenBank và Pathoplexus.

![Cây DENV1, tô theo genotype, cạnh bản đồ biểu đồ tròn theo miền](docs/anh/cay-va-ban-do.png)

## Ứng dụng làm được gì

- **Xem:** trang danh sách trình bày như `nextstrain.org/pathogens`, mỗi mầm bệnh một khung liệt kê đường dẫn của từng cây kèm số mẫu và ngày cập nhật; mỗi cây có đường dẫn riêng như nextstrain.org, khai trong `pathogen.toml` (ví dụ `/dengue/denv1/genome?c=country`, `/measles/n450`), `/dengue` mở cây đầu tiên của dengue, và link cũ của cây đã đổi đường dẫn vẫn mở được; cây vẽ bằng Canvas trong Web Worker (bố cục chữ nhật, toả tròn và clock với đường hồi quy qua gốc, trục thời gian hoặc độ phân kỳ); cây, bản đồ và hai biểu đồ xếp chung một màn hình; animation theo thời gian với thanh trượt ngày; rê chuột vào nhánh để thấy đột biến và ngày suy luận kèm khoảng tin cậy; tô màu và lọc theo mọi thuộc tính của workflow; tần suất theo thời gian; đa dạng theo vị trí tính lại trên các mẫu đang hiện, tô theo kiểu gen ở một hay nhiều vị trí; bản đồ theo miền, vùng, tỉnh (bộ 63 tỉnh cũ và bộ 34 đơn vị từ 1/7/2025), mỗi địa bàn một biểu đồ tròn theo màu đang tô như Auspice; tập trung vào mẫu đang hiện và tách cây theo một thuộc tính suy luận (Focus on selected, Explode tree by của Auspice); thêm cột metadata của mình bằng cách kéo thả một file CSV hoặc TSV (chỉ đọc trong trình duyệt); chia sẻ góc nhìn bằng link; xuất ảnh; tải cây, metadata và FASTA của phần đang lọc; tiếng Việt và tiếng Anh.
- **Nộp mẫu (dengue):** người nộp đăng nhập, gửi một file FASTA kèm ngày và nơi lấy mẫu. Hệ thống tự tìm serotype, kiểm tra chất lượng, rồi gắn tạm mẫu vào cây đang phát. Mẫu đã công bố vào cây chính thức ở lần dựng sau; không vào được thì "Mẫu của tôi" ghi lý do. Thành viên của phòng sửa được tên, ngày, tỉnh và vật chủ của mẫu phòng đã nộp.
- **Theo dõi và báo cáo (không có ở Nextstrain):** thanh bên của cây có mục **tín hiệu giám sát** — một cặp (tỉnh, dòng) lần đầu có mẫu trong bộ dữ liệu, và mẫu nộp gắn lên cành dài (dòng chưa có trong cây, hay chuỗi lỗi); bấm một tín hiệu thì mở đúng mẫu đó trên cây. Trang **báo cáo** `/report` đếm mẫu theo tỉnh × tuần ISO, liệt kê dòng đang lưu hành kèm tuần gần nhất, in được trên A4 và tải được TSV. Cả hai đi theo quyền thấy mẫu: số của mẫu chưa công bố chỉ phòng đã nộp và admin thấy.
- **Hướng dẫn:** trang `/guide` song ngữ (cách đọc cây, cách nộp mẫu, quyền riêng tư của mẫu) kèm file TSV mẫu tải về; mỗi khung mầm bệnh ở trang danh sách có một câu mô tả và link tới cây toàn cầu tương ứng trên nextstrain.org.
- **Vận hành:** dữ liệu GenBank tự nạp theo lịch; cây được dựng lại theo lịch và chỉ khi đầu vào đã đổi; sao lưu mỗi ngày; admin theo dõi các việc nền (kể cả từng rule của workflow), chạy lại việc hỏng, và gán các cách viết địa danh chưa khớp ngay trên giao diện.

| Mẫu vừa nộp, gắn tạm lên cây (chưa công bố) | Báo cáo theo tỉnh và tuần (sởi, 26 tuần) |
|---|---|
| ![Mẫu tạm trên cây](docs/anh/mau-tam-tren-cay.png) | ![Báo cáo theo tỉnh và tuần](docs/anh/bao-cao.png) |

## Vì sao không dùng thẳng Nextstrain

Giai đoạn đầu của đồ án đo Nextstrain trên cùng máy và tìm ra năm vấn đề khi dùng nó cho giám sát thường xuyên. Mỗi vấn đề được trả lời bằng một quyết định thiết kế, rồi đo trên ứng dụng này. Mỗi số dưới đây là lần đo mới nhất của tiêu chí đó, kèm ngày đo (các tiêu chí không được đo lại cùng một ngày); bảng đầy đủ (cả các mốc trước), cách đo và giới hạn ở [`docs/KET-QUA.md`](docs/KET-QUA.md).

| Vấn đề đo được ở Nextstrain | Cách làm ở đây | Kết quả |
|---|---|---|
| Muốn biết một mẫu mới rơi vào đâu thì chạy Nextclade tay trên cây đang phát (0,36 giây, đo 2026-11-22); muốn mẫu thành tip thật thì dựng lại cả cây (771 giây ở 2.000 chuỗi) | Ứng dụng chạy đúng lệnh Nextclade đó khi mẫu được nộp (tip tạm), rồi đưa mẫu đã công bố vào cây ở lần dựng theo lịch | 2,53 giây từ lúc nộp tới lúc tip tạm hiện (2026-11-19, cây DENV1 1.727 tip), cho phòng đã nộp và admin tới khi mẫu được công bố. Chậm hơn lệnh tay khoảng 2 giây; phần thêm là vòng đời của mẫu: lưu, riêng tư, gắn lại sau mỗi lần dựng, vào cây hoặc được báo lý do |
| Một cách viết địa danh lạ phải sửa file rồi chạy lại cả pipeline | Địa danh gốc lưu nguyên văn trong database; sửa là thêm một dòng rồi publish lại các cột, cây giữ nguyên | 1,51 giây (2026-10-26), so với 739 giây của một lần dựng cây |
| Auspice mất 4,4 giây để mở cây 35 nghìn tip và không mở được cây 100 nghìn tip | Cây nằm trong mảng phẳng, parse trong Web Worker, vẽ bằng Canvas có gộp chi tiết trong một Web Worker khác | 0,80 giây tới khung hình đầu ở 35 nghìn tip; lọc và đổi màu bận main thread nhiều nhất 71 ms; cây 100 nghìn tip mở trong 1,72 giây (2026-10-27). Trên cây DENV1 thật (1.733 tip) cây hiện sau 0,31 giây, Auspice 1,29 giây (2026-11-22) |
| 2% bản ghi dengue Việt Nam ra được tỉnh | Bảng đơn vị hành chính có mã và hiệu lực theo thời gian, bảng tên thay thế, cấp vùng riêng | 782 trên 4.331 ra tỉnh, 2.306 ra tỉnh hoặc vùng (2026-10-26; phần còn lại không có địa danh dưới cấp nước ngay từ GenBank). Phần lớn của 782 làm được bằng vài luật của Augur; phần hơn thật là cấp vùng và hiệu lực theo thời gian |
| Tên mẫu có dấu làm hỏng `augur tree`; tham số chèn được lệnh | Công cụ chỉ thấy mã nội bộ; gọi bằng danh sách đối số, không qua shell | Tên `Hà_Nội/01/2024; touch pwned` đi trọn luồng nộp và dựng cây, kể cả qua Snakemake, không file nào được tạo |

Cây dựng qua ứng dụng được so với cây của workflow chạy nguyên bản, mỗi bên 10 lần trên cùng 2.000 mẫu DENV1: ở cả năm chỉ số (khoảng cách giữa hai cây, ngày gốc, tốc độ đồng hồ, genotype, mẫu bị loại), độ lệch giữa hai bên không lớn hơn độ lệch giữa hai lần chạy nguyên bản ([`specs/SPEC-parity.md`](specs/SPEC-parity.md), dòng K9).

Đọc lại sau review 2026-11-17 ([`docs/KET-QUA.md`](docs/KET-QUA.md), mục "Đọc lại sau review"): ba vấn đề được giải (viewer ở cây lớn, địa danh, tên mẫu và tham số), một được né bằng tip tạm (dựng cây vẫn mất 6–22 phút), một bị bỏ để đổi lấy đúng khoa học (gióng hàng lại mỗi lần, vì cây dựng bằng workflow của Nextstrain). VStrain là lớp vận hành và dữ liệu cho phòng xét nghiệm trong nước, đặt trên phần khoa học không đổi của Nextstrain.

Hai việc ứng dụng làm mà Nextstrain **không** làm, vì chúng là việc của một nơi giám sát chứ không phải của một nơi công bố cây: **ghi tín hiệu giám sát** khi một cặp (tỉnh, dòng) lần đầu xuất hiện hay một mẫu nộp gắn lên cành dài ([`specs/SPEC-tin-hieu-giam-sat.md`](specs/SPEC-tin-hieu-giam-sat.md), [ADR-016](docs/decisions/ADR-016-tin-hieu-giam-sat-ghi-khi-xay-ra.md)), và **báo cáo theo tỉnh × tuần ISO** in được trên A4 ([`specs/SPEC-bao-cao-tinh-tuan.md`](specs/SPEC-bao-cao-tinh-tuan.md)). Tín hiệu được ghi đúng lúc dữ liệu đổi, không tính lại khi có người hỏi, vì "lần đầu" là một mệnh đề về lịch sử mà cây đang phát không giữ.

Những điều ứng dụng **không** làm tốt hơn, nói rõ để khỏi hiểu nhầm:

- **Dựng cây không nhanh hơn.** Cây được dựng bằng chính workflow của Nextstrain, nên mất đúng thời gian đó (DENV1, 2.000 mẫu: 739 giây). Thứ giữ thời gian dựng cây trong tầm kiểm soát là trần số mẫu của mỗi bộ dữ liệu và việc chỉ dựng lại khi đầu vào đổi.
- **Mẫu gắn tạm chỉ là tạm.** Giấu 100 mẫu bốc ngẫu nhiên khỏi cây DENV1 rồi gắn tạm lại từng mẫu: 96 mẫu rơi cạnh đúng hàng xóm gần nhất mà chúng có trong cây dựng lại đầy đủ, 4 mẫu thì không (2026-11-19). Mẫu xa cây thì sai nhiều hơn: ở một lượt đo chọn riêng mẫu có cành cuối dài, mẫu có cành gắn từ 60 thay thế chỉ gắn đúng 38/49 (78%), dưới 60 là 47/51 (92%); 11 trong 15 mẫu sai thuộc nhóm cành dài, tức kiểu mẫu của một lần du nhập mới. Mẫu đã công bố vào cây chính thức ở lần dựng sau; không vào được (hết chỗ, bị bộ lọc của workflow loại) thì "Mẫu của tôi" ghi lý do. Giao diện đánh dấu mẫu tạm khác hẳn tip thường, và ghi "vị trí không chắc" khi QC hay cành gắn cho thấy vậy.
- **Chậm hơn chính nó trước đây.** Sau khi thêm các chức năng xem cây, viewer mở cây 35 nghìn tip chậm hơn (0,80 so với 0,47 giây) và nộp mẫu chậm hơn (2,53 so với 1,1 giây); vẫn trong ngưỡng.

## Kiến trúc

```
trình duyệt ── nginx (web, cổng 8080) ─┬─ frontend đã build (React, Canvas)
                                       ├─ file của các bản publish (tên theo hash, cache vĩnh viễn)
                                       └─ /api ── FastAPI (api) ── PostgreSQL (db)
                                                                      │  bảng `job` là hàng đợi
              worker: nạp GenBank, dựng cây (Snakemake + workflow), xét lịch ──┤
              ingest: chỉ kiểm tra mẫu vừa nộp ─────────────────────────────────┤
              backup: pg_dump và bản chép các bản publish mỗi ngày ─────────────┘
```

- **PostgreSQL** là nguồn sự thật cho mẫu, chuỗi, địa danh, build và job, và kiêm luôn hàng đợi (`FOR UPDATE SKIP LOCKED`); không có Redis.
- **Worker** chạy trong image dẫn xuất từ `nextstrain/base`. Một job dựng cây chọn mẫu từ database, chép workflow của Nextstrain từ [`vendor/`](vendor/) vào thư mục của job, kiểm từng file với danh sách SHA-256, ghi đầu vào và một config overlay, rồi chạy một lệnh `snakemake`. Thời gian và bộ nhớ của từng rule được ghi vào database để giao diện thấy tiến độ.
- **Viewer** đọc định dạng cột (một file cho cây, mỗi thuộc tính một file, đột biến, tần suất và entropy tải khi cần) thay cho Auspice JSON; bản publish vẫn kèm file Auspice v2 nguyên bản của workflow.

Lý do của từng quyết định lớn nằm trong mười sáu ADR ở [`docs/decisions/`](docs/decisions/); ADR-011 là quyết định chạy phần khoa học bằng workflow của Nextstrain. Đặc tả tổng ở [`SPEC.md`](SPEC.md), đặc tả từng module ở [`specs/`](specs/), kết quả nghiệm thu ở từng đặc tả và ở [`docs/KET-QUA.md`](docs/KET-QUA.md).

## Chạy trên máy

Cần: Docker (Docker Desktop trên Windows), Node.js 24 để build frontend, và khoảng 15 GB đĩa trống (các image chiếm 7 GB, phần còn lại là database và cache lúc build). Các lệnh dưới đây chạy từ thư mục gốc của repo.

**1. Bật các service** (lần đầu sẽ build hai image; image của worker kéo theo `nextstrain/base`, vài GB):

```bash
docker compose -f deploy/docker-compose.yml up -d --build
curl -s http://127.0.0.1:8000/api/health
```

Service `init` tự chạy migration và nạp dữ liệu địa danh cùng 13 bộ dữ liệu: mười của dengue (cây genome và cây gen E cho từng serotype DENV1 tới DENV4 và cho cả bốn serotype gộp), cây N450 của sởi, cây gen G của RSV-A, và cây SARS-CoV-2 Việt Nam (danh sách ở `backend/app/pathogens/*/pathogen.toml`). Bộ dữ liệu dengue, sởi và RSV được xét lịch mỗi 24 giờ, SARS-CoV-2 mỗi tuần: cây chỉ được dựng lại khi đầu vào đã đổi. `/api/health` báo cả database lẫn các worker: `status` là `degraded`, với mã HTTP 503, khi một worker im lặng quá 5 phút, hoặc khi một worker được chờ (`VS_EXPECTED_WORKERS`, mặc định `all;fast`, đúng hai worker của file compose) chưa từng báo. `/api/health/live` chỉ báo tiến trình API còn trả lời (healthcheck của container dùng nó). Trang admin hiện băng cảnh báo khi worker vắng, job hỏng, việc chờ lâu, lần nạp GenBank quá hạn hay hỏng, sao lưu cũ, hay lịch đang tạm dừng.

**2. Build frontend** (nginx phát thư mục `frontend/dist`):

```bash
cd frontend
npm install
npm run build
cd ..
```

**3. Nạp dữ liệu GenBank.** Repo không chứa dữ liệu. Mỗi ngày lúc 20 giờ UTC (3 giờ sáng ở Việt Nam), worker tự tải kết quả ingest mà Nextstrain công bố (`data.nextstrain.org/files/workflows/dengue/`, khoảng 7 MB), kiểm cột, nạp, và ẩn những bản ghi đã bị rút khỏi nguồn (`specs/SPEC-ingest-genbank.md`). Lần đầu thì không cần chờ, xếp ngay một lần nạp (khoảng 40 giây):

```bash
docker compose -f deploy/docker-compose.yml exec api python -m app.cli enqueue ingest_genbank --params '{"pathogen": "dengue"}'
```

Giờ nạp đặt bằng `VS_INGEST_HOUR_UTC` (0–23; để rỗng thì tắt). File tải về nằm ở `data/sources/dengue/<ngày>/`, giữ 7 ngày gần nhất. Nạp từ file của chính mình (ví dụ kết quả workflow `ingest` của [nextstrain/dengue](https://github.com/nextstrain/dengue) chạy ở nơi khác) vẫn được, nhưng cách này không ẩn bản ghi bị rút:

```bash
MSYS_NO_PATHCONV=1 docker compose -f deploy/docker-compose.yml exec api \
  python -m app.cli import-genbank \
  --metadata /data/genbank-dengue/metadata_all.tsv \
  --sequences /data/genbank-dengue/sequences_all.fasta
```

`MSYS_NO_PATHCONV=1` chỉ cần trong Git Bash trên Windows.

Sởi, RSV-A và SARS-CoV-2 nạp cùng cách (`--params '{"pathogen": "measles"}'`, `'{"pathogen": "rsv"}'`, `'{"pathogen": "sars-cov-2"}'`). Sởi tải khoảng 20 giây mỗi ngày, RSV-A khoảng 45 giây. SARS-CoV-2 tải tập mở đầy đủ của Nextstrain mỗi tuần (khoảng 2,3 GB, 15 phút) và chỉ giữ mẫu Việt Nam cùng một kho 25.000 mẫu bối cảnh lấy đều theo nước và tháng; job dựng cây SARS-CoV-2 và RSV-A còn tải bộ dữ liệu Nextclade mỗi lần dựng (đúng phiên bản ghim trong `pathogen.toml`), nên cần mạng.

**4. Dựng cây.** Cây được dựng bằng workflow của Nextstrain, chép nguyên vào `vendor/` (`nextstrain-dengue/`, `nextstrain-measles/`, `nextstrain-rsv/`, `nextstrain-ncov/`; xem `VENDORED.md` ở từng thư mục); webapp chọn mẫu rồi chạy workflow với một config overlay. Trong vòng một phút sau khi nạp dữ liệu, lịch của worker tự xếp một việc dựng cây cho mỗi bộ dữ liệu, và worker chạy lần lượt từng việc. Muốn dựng lại ngay một bộ, xếp tay (lệnh in ra mã của việc):

```bash
docker compose -f deploy/docker-compose.yml exec api python -m app.cli enqueue build_dataset --params '{"dataset": "dengue-denv1"}'
docker compose -f deploy/docker-compose.yml exec api python -m app.cli job 2   # xem việc mang mã 2 và các bước của nó
```

Trên máy 8 nhân, một cây genome dengue 2.000 mẫu mất 12–13 phút, một cây gen E 6–7 phút; cả mười bộ dữ liệu dengue mất khoảng một tiếng rưỡi. Cây sởi mất khoảng 6 phút, cây RSV-A khoảng 2 phút, cây SARS-CoV-2 (3.000 mẫu) khoảng 21 phút.

**5. Tạo tài khoản quản trị đầu tiên** (mật khẩu được hỏi khi chạy):

```bash
docker compose -f deploy/docker-compose.yml exec api \
  python -m app.cli create-user --email ten@donvi.vn --name "Tên hiển thị" --role admin
```

**6. Mở** <http://127.0.0.1:8080> và đăng nhập. Từ đây không cần dòng lệnh nữa: ở trang Quản trị, admin đổi lịch dựng cây và tạo tài khoản cho các phòng xét nghiệm (tab Tài khoản; ở đó cũng khoá, mở khoá và đặt lại mật khẩu). Ai cũng tự đổi được mật khẩu của mình: bấm vào tên mình ở thanh đầu trang.

Cấu hình này dành cho một máy phát triển: mật khẩu database là mặc định, cổng chỉ mở trên `127.0.0.1`.

**HTTPS (tuỳ chọn).** Tạo một chứng chỉ tự ký rồi bật stack kèm file `docker-compose.https.yml`:

```bash
sh deploy/make-dev-cert.sh      # Git Bash; chứng chỉ nằm ở deploy/certs/, không đưa vào git
docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.https.yml up -d
```

Webapp khi đó ở <https://127.0.0.1:8443> (trình duyệt cảnh báo vì chứng chỉ tự ký). Cổng 8080 chỉ còn chuyển hướng sang đó, cookie phiên mang cờ `Secure`, nginx chỉ nhận TLS 1.2 và 1.3. Quay về bản HTTP: chạy lại `up -d` chỉ với file chính. Trên server thật, đặt chứng chỉ do một nơi cấp chứng chỉ ký vào `deploy/certs/` với cùng tên file, `VS_HTTPS_PORT=443` và `VS_HSTS_MAX_AGE=31536000`.

## Sao lưu và khôi phục

Service `backup` (image `postgres:16`) sao lưu mỗi ngày một bản vào `backups/` ở gốc repo (không vào git): database ở `backups/db/vstrain-YYYYMMDD.dump` (`pg_dump -Fc`) và thư mục bản dựng ở `backups/builds/builds-YYYYMMDD.tar.gz`. Nó kiểm mỗi giờ: cặp của hôm nay (giờ UTC) chưa đủ thì sao lưu, nên khởi động lại không tạo thêm bản. Một lần sao lưu là một cặp: bản dump trước, bản nén sau, rồi kiểm mọi bản publish hiện hành mà database ghi đều có trong bản nén; một nửa hỏng thì cả cặp không mang tên thật và được làm lại. Bản được giữ `VS_BACKUP_KEEP_DAYS` ngày (mặc định 14); bản mới nhất không bao giờ bị xoá, kể cả khi đã quá hạn. Với dữ liệu hiện có của bốn mầm bệnh, một ngày là khoảng 260 MB (database) và 85 MB (bản dựng), nên 14 ngày chiếm chừng 5 GB. `docker compose -f deploy/docker-compose.yml ps` báo service `backup` là `unhealthy` khi bản dump mới nhất cũ hơn hôm qua; log ở `docker compose -f deploy/docker-compose.yml logs backup`.

```bash
B="docker compose -f deploy/docker-compose.yml run --rm backup sh /opt/vstrain"
$B/backup.sh once        # sao lưu ngay, vào cặp mang giờ (…-YYYYMMDD-HHMMSS…); không ghi đè cặp của hôm nay
$B/backup.sh drill       # diễn tập: dump, khôi phục vào vstrain_restore, so số dòng mọi bảng, rồi xoá nó
$B/restore.sh /backups/db/vstrain-20261023.dump      # khôi phục vào database vstrain_restore
```

Trong Git Bash, đặt `MSYS_NO_PATHCONV=1` trước các lệnh có đường dẫn bắt đầu bằng `/`.

`restore.sh` chỉ khôi phục vào database có tên kết thúc bằng `_restore`, nên không bao giờ ghi đè database đang chạy, database hệ thống, hay bản cũ giữ lại sau khi đổi tên. Khi cần thay database chính bằng bản đã khôi phục (sau khi đã kiểm nó bằng `restore.sh` hoặc `drill`):

```bash
DC="docker compose -f deploy/docker-compose.yml"
$DC stop api worker ingest backup
$DC exec db psql -U vstrain -d postgres -c "ALTER DATABASE vstrain RENAME TO vstrain_old"
$DC exec db psql -U vstrain -d postgres -c "ALTER DATABASE vstrain_restore RENAME TO vstrain"
$DC up -d
```

Các bản dựng: giải nén bản lưu ra một thư mục tạm, kiểm, rồi mới thay `data/builds`. Bản sao lưu nằm trên cùng máy với database; muốn chống mất máy thì chép `backups/` sang nơi khác (`docs/VAN-HANH.md`, mục "Sao lưu ra ngoài máy").

Lên một server thật: `deploy/docker-compose.prod.yml` và hướng dẫn ở `docs/VAN-HANH.md` (cài lần đầu, HTTPS, nâng cấp, quay lại bản trước, sao lưu ra ngoài máy).

## Test

```bash
# Backend: pytest với PostgreSQL thật (database riêng cho test)
docker compose -f deploy/docker-compose.yml exec api pytest
# Cùng bộ test trong image worker: các test cần Augur, Nextclade, IQ-TREE chạy thật
docker compose -f deploy/docker-compose.yml exec worker pytest
docker compose -f deploy/docker-compose.yml exec api ruff check .
# Sao lưu và khôi phục: chạy trong container backup, trên database thử riêng
docker compose -f deploy/docker-compose.yml run --rm backup sh /opt/vstrain/test-backup.sh

# Frontend (trong frontend/)
npm run test        # logic, vitest
npm run typecheck
npm run lint
node e2e/fixture.mjs build   # một lần: dựng stack riêng của test đầu-cuối và chụp snapshot (khoảng 5 phút)
npm run e2e         # Playwright trên stack riêng của test, qua vite preview
npm run e2e:web     # cùng bộ test, đi qua nginx của stack riêng
npm run e2e:https   # kiểm tra bản HTTPS; cần chứng chỉ (sh deploy/make-dev-cert.sh)
```

Hai lệnh pytest dùng chung một database test, nên chạy lần lượt, không chạy cùng lúc.

Test đầu-cuối chạy trên một stack Docker Compose riêng, project `vstrain-e2e` (`deploy/docker-compose.e2e.yml`, `specs/SPEC-e2e-co-lap.md`), không bao giờ trên database phát triển:
- database, volume và thư mục `data-e2e/` riêng; api ở cổng 18000, nginx ở 18080;
- lịch dựng cây và lịch nạp GenBank tắt;
- fixture là một tập mẫu GenBank cố định (`backend/e2e/accessions/`), lấy từ nguồn đã tải trong `data/sources/` (stack chính phải nạp GenBank ít nhất một lần trước).

Trước mỗi lượt chạy, stack được khôi phục từ snapshot (khoảng 25 giây); trước test đầu tiên, Playwright kiểm rằng trang test nói chuyện đúng với API của stack đó. Sau lượt chạy, stack dừng để trả RAM; đặt `E2E_KEEP=1` để giữ nó chạy khi cần xem lỗi.

Tạm dừng lịch bằng tay khi bảo trì stack chính: `python -m app.cli schedule-hold --minutes 30 --reason "bảo trì"`, gỡ bằng `schedule-release`.

## Cập nhật thư viện

Gói trực tiếp của backend khai ở `backend/requirements.txt` (chạy) và `backend/requirements-dev.txt` (test). Image và CI cài từ hai file khoá có hash của mọi gói, kể cả gói phụ thuộc: `requirements.lock`, `requirements-dev.lock`. Đổi một gói thì sửa file `.txt` rồi sinh lại hai file khoá trong một container dùng một lần của image API (Python 3.12, như CI). Image worker (Python 3.11) cài từ cùng file khoá: build lại cả hai image và chạy cả hai bộ pytest.

```bash
MSYS_NO_PATHCONV=1 docker compose -f deploy/docker-compose.yml run --rm --no-deps -T -w /srv/backend api python -c "
import subprocess, sys
subprocess.check_call([sys.executable, '-m', 'pip', 'install', '-q', '--user', 'pip-tools'])
common = [sys.executable, '-m', 'piptools', 'compile', '--quiet', '--generate-hashes', '--strip-extras', '--no-emit-index-url']
subprocess.check_call(common + ['--output-file=requirements.lock', 'requirements.txt'])
subprocess.check_call(common + ['--output-file=requirements-dev.lock', 'requirements.txt', 'requirements-dev.txt'])
"
docker compose -f deploy/docker-compose.yml build api worker   # rồi chạy hai bộ pytest
```

Frontend dùng `package-lock.json` của npm. Soát lỗ hổng: `docs/VAN-HANH.md`, mục "Soát lỗ hổng của thư viện".

## Cấu trúc thư mục

```
backend/app/        mã backend, mỗi module một gói: geo, samples, jobs, scheduling, build, pathogens, accounts,
                    submissions, operations, signals, reports
backend/migrations/ migration Alembic
backend/tests/      pytest
frontend/src/       React: tree (cây, mẫu tạm), map (bản đồ), submit (form nộp), report (báo cáo), admin, account,
                    state, data, components
frontend/e2e/       test đầu-cuối
frontend/map-data/  hai file đường biên tỉnh và nguồn của chúng
deploy/             các file Docker Compose (phát triển, HTTPS, test đầu-cuối, triển khai), hai Dockerfile, cấu hình
                    nginx, script sao lưu (backup/) và script kiểm bản triển khai
vendor/             workflow của Nextstrain và bộ dữ liệu genotype Nextclade của dengue, chép nguyên và ghim phiên bản
docs/               ADR, kết quả đo, ảnh
specs/, SPEC.md     đặc tả
data/               dữ liệu nạp vào và file build sinh ra; không nằm trong git
backups/            bản sao lưu; không nằm trong git
```

## Giới hạn

- Chạy trên một máy bằng Docker Compose; chưa triển khai lên server, chưa đo dưới tải. HTTPS mới được thử với chứng chỉ tự ký.
- Phần lớn số đo dùng DENV1, và mọi số đo chạy trên một máy (8 nhân, 13 GB cho Docker). Phép so với workflow chạy nguyên bản (K9) mới làm cho DENV1 genome; cây sởi, SARS-CoV-2 và RSV-A mới qua `augur validate` và các phép đo của R1–R4, dù chúng dùng adapter khác cây dengue ([`docs/KET-QUA.md`](docs/KET-QUA.md), mục "Chưa đo").
- Mẫu nộp mặc định chưa công bố: chỉ thành viên của phòng xét nghiệm đã nộp nó và admin thấy nó, kể cả trên cây, cho tới khi được công bố. Đã công bố thì không rút lại được (admin vẫn ẩn được mẫu). Quyền theo phòng là bản tối thiểu: một tài khoản thuộc đúng một phòng, không có vai trò riêng trong phòng, chỉ xoá được phòng trống ([`specs/SPEC-quyen-lab.md`](specs/SPEC-quyen-lab.md)). Chỉ dengue nhận mẫu nộp.
- Dữ liệu công khai của Việt Nam mỏng: gần một nửa bản ghi dengue không có địa danh dưới cấp nước, và trên cây SARS-CoV-2 rất ít mẫu Việt Nam có tỉnh. Cây RSV-A là bối cảnh lịch sử, không phải giám sát hiện tại: mẫu Việt Nam công khai gần như dừng ở 2015 (50 mẫu vào cây, 1 trong số đó ghi tỉnh), vì phần lớn chuỗi RSV của Việt Nam ngắn hơn ngưỡng 600 nt mà workflow upstream đặt cho cây gen G ([`specs/SPEC-nhieu-mam-benh.md`](specs/SPEC-nhieu-mam-benh.md), Phase 78).
- Không có cây cúm gia cầm H5N1: nguồn công khai của Nextstrain (`avian-flu`, NCBI) chỉ có mẫu Bắc Mỹ, không có mẫu Việt Nam nào; cây toàn cầu của họ dùng dữ liệu GISAID ([`specs/SPEC-nhieu-mam-benh.md`](specs/SPEC-nhieu-mam-benh.md), Phase 74).
- Chưa có đường lây trên bản đồ như Auspice: workflow chỉ suy luận nước và vùng cho tổ tiên, không suy luận tỉnh, và bản đồ chỉ có Việt Nam. Chưa có bố cục unrooted và scatter. Cột số tô theo thang mười mốc như Auspice, nhưng chưa đọc điểm neo màu riêng mà workflow có thể khai cho cột đó. Kéo thả file chỉ nhận CSV và TSV, không nhận Excel hay node-data JSON như Auspice (danh sách đủ ở `specs/SPEC-parity.md`).
- Không có lịch sử bản dựng: viewer chỉ mở bản publish hiện hành của mỗi dataset, không mở được cây của một ngày trước như đường dẫn `<dataset>@YYYY-MM-DD` của nextstrain.org. Ứng dụng chỉ giữ 5 bản gần nhất của mỗi dataset; ẩn hay rút một mẫu gỡ nó khỏi cả các bản đó.
- Giới hạn đăng nhập theo địa chỉ IP nằm ở nginx (30 lần liền nhau, sau đó một lần mỗi 2 giây). Trên Docker Desktop mọi người dùng tới nginx với cùng một địa chỉ, nên ở máy phát triển giới hạn này là chung.
- Không có tự đăng ký và không có "quên mật khẩu" qua email (hệ thống không gửi thư): tài khoản do admin tạo, người quên mật khẩu nhờ admin đặt lại. Mật khẩu admin đặt không bị ép đổi ở lần đăng nhập đầu.
- Mỗi lần nộp tới 20 chuỗi; chuỗi của mẫu đã nộp không sửa được (chuỗi khác là mẫu khác).
- Vùng của 34 đơn vị hành chính mới chưa có nguồn chính thức nên chưa được gán; mã đơn vị là mã nội bộ.
- Mẫu bối cảnh thế giới của cây dengue và cây sởi được chọn bằng một quy tắc đơn giản (luân phiên theo nước và năm), chưa theo độ gần di truyền. Chỉ cây SARS-CoV-2 chọn bối cảnh theo độ gần di truyền với mẫu Việt Nam (`priorities: proximity` của workflow ncov; [`specs/SPEC-covid-proximity.md`](specs/SPEC-covid-proximity.md)).
- Mọi nguồn dữ liệu đi qua `data.nextstrain.org` (các file mà workflow `ingest` của Nextstrain công bố hằng ngày). Nguồn đó ngừng thì ứng dụng không còn dữ liệu mới; chưa có đường nạp thay thế chạy `ingest` trên máy mình.
- Không có đường đưa dữ liệu ra ngoài theo chuẩn: mẫu của phòng chỉ sống trong ứng dụng, không có gói nộp GenBank/Pathoplexus (FASTA kèm metadata theo template) để mẫu vào cây toàn cầu. Metadata dịch tễ cũng tối thiểu: tên, ngày, tỉnh, quận, vật chủ, mã phòng, đơn vị gửi — không có tuổi, giới, mức độ bệnh, ngày khởi phát, phương pháp giải trình tự.
- Không tích hợp được bằng máy: chỉ có đăng nhập bằng phiên (cookie), mọi request ghi phải mang `X-Requested-With`, trang tài liệu API tắt ở bản triển khai, và một lần nộp tối đa 20 chuỗi. Một hệ LIMS không đẩy mẫu tự động vào được; chưa có token theo phòng.
- Không có khung pháp lý: không trang điều khoản, không chính sách riêng tư, không ghi nhận đồng ý khi công bố mẫu, và không xoá hay ẩn danh được một tài khoản đã thôi dùng (Nghị định 13/2023 về bảo vệ dữ liệu cá nhân).
- Admin xem được audit log trong database, nhưng chưa có trang đọc nó trên giao diện. Quan sát hệ thống chỉ có log văn bản và trang việc nền: không có metrics, không có request-id, không có thông báo chủ động (cảnh báo chỉ hiện khi admin mở trang).
- Sao lưu không mã hoá và không tự ra khỏi máy; bản dump chứa băm mật khẩu, email và chuỗi chưa công bố, nên phải được bảo vệ như dữ liệu gốc ([`docs/VAN-HANH.md`](docs/VAN-HANH.md)).
- Không có tag phiên bản và CHANGELOG; migration chỉ đi lên (muốn lùi thì khôi phục từ bản sao lưu). CI chạy ruff, pytest của image API, kiểm bản triển khai và frontend, **không** chạy bộ test đầu-cuối hay bộ pytest của image worker (hai thứ đó chạy trên máy phát triển, có ghi số ở `docs/KET-QUA.md`); chưa đo coverage.
- Trên điện thoại: cây nhận một ngón (chưa có phóng bằng hai ngón), và thanh bên nằm dưới cây và bản đồ nên trang khá dài.

## Dữ liệu và công cụ của bên khác

- Chuỗi và metadata dengue và SARS-CoV-2: GenBank (NCBI); sởi và RSV-A: bản ghi dùng tự do của Pathoplexus (`ppx_open`). Tất cả lấy qua kết quả workflow `ingest` của Nextstrain trên `data.nextstrain.org`.
- Reference, chú giải gen và định nghĩa genotype dengue: chép từ [nextstrain/dengue](https://github.com/nextstrain/dengue); nguồn của từng file ở [`backend/app/pathogens/dengue/NGUON.md`](backend/app/pathogens/dengue/NGUON.md). Repo đó không có file giấy phép; chuỗi reference là bản ghi RefSeq công khai.
- Workflow dựng cây dengue của Nextstrain (`phylogenetic/`, `shared/`): chép nguyên vẹn vào [`vendor/nextstrain-dengue/`](vendor/nextstrain-dengue/VENDORED.md) ở một commit đã ghim; test so từng file với `SHA256SUMS`. Workflow của sởi, RSV và SARS-CoV-2 (`nextstrain/measles`, `nextstrain/rsv`, `nextstrain/ncov`) chép cùng cách vào `vendor/nextstrain-measles/`, `vendor/nextstrain-rsv/`, `vendor/nextstrain-ncov/`. Cấu hình mầm bệnh của webapp ở `backend/app/pathogens/*/pathogen.toml`.
- Bộ dữ liệu genotype Nextclade của dengue (`community/v-gen-lab/dengue/denv1` tới `denv4`, ghim tag): chép vào [`vendor/nextclade-dengue/`](vendor/nextclade-dengue/VENDORED.md), dùng để gán genotype cho mẫu nộp giống như ingest của Nextstrain.
- Augur, Nextclade, IQ-TREE, TreeTime: chạy nguyên bản trong image `nextstrain/base`.
- Đường biên tỉnh: OCHA COD-AB trên Humanitarian Data Exchange (34 đơn vị, CC BY-IGO) và geoBoundaries (63 tỉnh). Chi tiết, giấy phép và các thay đổi đã làm ở [`frontend/map-data/NGUON.md`](frontend/map-data/NGUON.md).
