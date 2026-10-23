# VietStrain

Ứng dụng web giám sát bộ gen mầm bệnh cho Việt Nam. Nó có các tính năng lõi của [Nextstrain](https://nextstrain.org) (cây phát sinh loài theo thời gian, bản đồ, lọc và tô màu), nhưng được thiết kế để **vận hành liên tục**: phòng xét nghiệm nộp một chuỗi và thấy nó trên cây sau vài giây, cây được dựng lại theo lịch, và địa danh Việt Nam được chuẩn hoá tới cấp tỉnh.

Đây là sản phẩm của một đồ án tốt nghiệp ngành công nghệ thông tin. Tên "VietStrain" là tên tạm. Mầm bệnh đầu tiên là virus dengue, dùng dữ liệu công khai từ GenBank.

![Cây DENV1 và bản đồ theo tỉnh](docs/anh/cay-va-ban-do.png)

## Ứng dụng làm được gì

- **Xem:** danh sách bộ dữ liệu; cây vẽ bằng Canvas (bố cục chữ nhật và toả tròn, trục thời gian hoặc độ phân kỳ); tô màu, lọc theo thuộc tính và theo ngày; tìm mẫu; bản đồ theo miền, vùng, tỉnh (bộ 63 tỉnh cũ và bộ 34 đơn vị từ 1/7/2025); tiếng Việt và tiếng Anh.
- **Nộp mẫu:** người nộp đăng nhập, gửi một file FASTA kèm ngày và nơi lấy mẫu. Hệ thống tự tìm serotype, kiểm tra chất lượng, rồi gắn tạm mẫu vào cây đang phát. Mẫu thành tip chính thức ở lần dựng cây kế tiếp. Người nộp sửa được tên, ngày, tỉnh và vật chủ của mẫu mình đã nộp.
- **Vận hành:** cây được dựng lại theo lịch và chỉ khi tập mẫu đã đổi; admin theo dõi các việc nền, chạy lại việc hỏng, và gán các cách viết địa danh chưa khớp ngay trên giao diện.

| Mẫu vừa nộp, gắn tạm lên cây | Trang việc nền của admin |
|---|---|
| ![Mẫu tạm trên cây](docs/anh/mau-tam-tren-cay.png) | ![Việc nền](docs/anh/cong-viec-nen.png) |

## Vì sao không dùng thẳng Nextstrain

Giai đoạn đầu của đồ án đo Nextstrain trên cùng máy và tìm ra năm vấn đề khi dùng nó cho giám sát thường xuyên. Mỗi vấn đề được trả lời bằng một quyết định thiết kế, rồi đo lại trên ứng dụng này. Bảng đầy đủ, cách đo và giới hạn của từng phép đo ở [`docs/KET-QUA.md`](docs/KET-QUA.md).

| Vấn đề đo được ở Nextstrain | Cách làm ở đây | Kết quả đo lại |
|---|---|---|
| Thêm một mẫu là dựng lại cả cây: 2.020 giây ở 5.000 chuỗi | Mẫu mới được Nextclade gắn tạm vào cây có sẵn; cây được dựng lại theo lịch | 2,4 giây từ lúc nộp tới lúc mẫu hiện công khai, trên cây 4.949 tip |
| Một cách viết địa danh lạ phải sửa file rồi chạy lại cả pipeline | Địa danh gốc lưu nguyên văn trong database; sửa là thêm một dòng rồi publish lại các cột, cây giữ nguyên | 0,64 giây, so với 682 giây của một lần dựng cây |
| Auspice mất 4,4 giây để mở cây 35 nghìn tip và không mở được cây 100 nghìn tip | Cây nằm trong mảng phẳng, parse trong Web Worker, vẽ bằng Canvas có gộp chi tiết | 0,47 giây tới khung hình đầu ở 35 nghìn tip; lọc và đổi màu bận main thread nhiều nhất 40 ms; cây 100 nghìn tip mở được |
| 2% bản ghi dengue Việt Nam ra được tỉnh | Bảng đơn vị hành chính có mã và hiệu lực theo thời gian, bảng tên thay thế, cấp vùng riêng | 18,2% ra tỉnh và 53,6% ra tỉnh hoặc vùng (phần còn lại để trống ngay từ GenBank) |
| Tên mẫu có dấu làm hỏng `augur tree`; tham số chèn được lệnh | Công cụ chỉ thấy mã nội bộ; gọi bằng danh sách đối số, không qua shell | Tên `Hà_Nội/01/2024; touch pwned` đi trọn luồng nộp và dựng cây, không file nào được tạo |

Hai điều ứng dụng **không** làm tốt hơn, nói rõ để khỏi hiểu nhầm:

- **Dựng cây không nhanh hơn.** Gióng từng mẫu một lần lúc nhập bỏ được bước gióng hàng (318 giây ở 5.000 chuỗi), nhưng bước `augur refine` chạy chậm hơn trên đầu vào này và ăn hết phần đó: 2.026 giây so với 2.020 giây. Thứ giữ thời gian dựng cây trong tầm kiểm soát là trần số mẫu của mỗi bộ dữ liệu.
- **Mẫu gắn tạm chỉ là tạm.** Giấu 100 mẫu khỏi cây DENV1 rồi gắn tạm lại từng mẫu: 95 mẫu rơi cạnh đúng hàng xóm gần nhất mà chúng có trong cây dựng lại đầy đủ, 5 mẫu thì không. Vị trí chính thức chỉ có sau lần dựng cây kế tiếp, và giao diện đánh dấu mẫu tạm khác hẳn tip thường.

## Kiến trúc

```
trình duyệt ── nginx (web, cổng 8080) ─┬─ frontend đã build (React, Canvas)
                                       ├─ file của các bản publish (tên theo hash, cache vĩnh viễn)
                                       └─ /api ── FastAPI (api) ── PostgreSQL (db)
                                                                      │  bảng `job` là hàng đợi
                                          worker: dựng cây, gắn lại mẫu, xét lịch ──┤
                                          ingest: chỉ kiểm tra mẫu vừa nộp ─────────┘
```

- **PostgreSQL** là nguồn sự thật cho mẫu, chuỗi, địa danh, build và job, và kiêm luôn hàng đợi (`FOR UPDATE SKIP LOCKED`); không có Redis hay Snakemake.
- **Worker** chạy trong image dẫn xuất từ `nextstrain/base`, nên dùng đúng Augur, Nextclade và IQ-TREE đã đo. Mỗi bước của pipeline là một hàm Python ghi trạng thái, thời gian và log vào database, để giao diện thấy được tiến độ.
- **Viewer** đọc định dạng cột (một file cho cây, mỗi cột tô màu một file) thay cho Auspice JSON; bản publish vẫn kèm một file Auspice v2 để tương thích.

Lý do của từng quyết định lớn nằm trong mười ADR ở [`docs/decisions/`](docs/decisions/). Đặc tả tổng ở [`SPEC.md`](SPEC.md), đặc tả từng module ở [`specs/`](specs/), tiến độ và kết quả nghiệm thu từng mốc ở [`tasks/todo.md`](tasks/todo.md).

## Chạy trên máy

Cần: Docker (Docker Desktop trên Windows), Node.js 24 để build frontend, và khoảng 15 GB đĩa trống (các image chiếm 7 GB, phần còn lại là database và cache lúc build). Các lệnh dưới đây chạy từ thư mục gốc của repo.

**1. Bật các service** (lần đầu sẽ build hai image; image của worker kéo theo `nextstrain/base`, vài GB):

```bash
docker compose -f deploy/docker-compose.yml up -d --build
curl -s http://127.0.0.1:8000/api/health
```

Service `init` tự chạy migration và nạp dữ liệu địa danh cùng mười bộ dữ liệu dengue: cây genome và cây gen E cho từng serotype DENV1 tới DENV4 và cho cả bốn serotype gộp (danh sách ở `backend/app/pathogens/dengue/pathogen.toml`). Mỗi bộ dữ liệu được xét lịch mỗi 24 giờ: cây chỉ được dựng lại khi tập mẫu đã đổi. `/api/health` báo cả database lẫn các worker: `status` là `degraded` khi một worker im lặng quá 5 phút, hoặc khi một worker được chờ (`VS_EXPECTED_WORKERS`, mặc định hai worker của file compose) chưa từng báo. Khi đó mã HTTP vẫn là 200; công cụ theo dõi phải đọc trường `status`.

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

**4. Dựng cây.** Cây được dựng bằng workflow `phylogenetic` của nextstrain/dengue, chép nguyên vào `vendor/nextstrain-dengue/` (xem `VENDORED.md` ở đó); webapp chọn mẫu rồi chạy workflow với một config overlay. Trong vòng một phút sau khi nạp dữ liệu, lịch của worker tự xếp một việc dựng cây cho mỗi bộ dữ liệu, và worker chạy lần lượt từng việc. Muốn dựng lại ngay một bộ, xếp tay (lệnh in ra mã của việc):

```bash
docker compose -f deploy/docker-compose.yml exec api python -m app.cli enqueue build_dataset --params '{"dataset": "dengue-denv1"}'
docker compose -f deploy/docker-compose.yml exec api python -m app.cli job 2   # xem việc mang mã 2 và các bước của nó
```

Trên máy 8 nhân, một cây genome 2.000 mẫu mất 12–13 phút, một cây gen E 6–7 phút; cả mười bộ dữ liệu mất khoảng một tiếng rưỡi.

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

Service `backup` (image `postgres:16`) sao lưu mỗi ngày một bản vào `backups/` ở gốc repo (không vào git): database ở `backups/db/vietstrain-YYYYMMDD.dump` (`pg_dump -Fc`) và thư mục bản dựng ở `backups/builds/builds-YYYYMMDD.tar.gz`. Nó kiểm mỗi giờ: bản của hôm nay (giờ UTC) chưa có thì sao lưu, nên khởi động lại không tạo thêm bản. Database và bản dựng được sao lưu độc lập: một bước hỏng không kéo bước kia theo. Bản được giữ `VS_BACKUP_KEEP_DAYS` ngày (mặc định 14); bản mới nhất không bao giờ bị xoá, kể cả khi đã quá hạn. Với dữ liệu dengue hiện có, một ngày là khoảng 52 MB (database) và dưới 1 MB (bản dựng), nên 14 ngày chiếm chừng 750 MB. `docker compose -f deploy/docker-compose.yml ps` báo service `backup` là `unhealthy` khi bản dump mới nhất cũ hơn hôm qua; log ở `docker compose -f deploy/docker-compose.yml logs backup`.

```bash
B="docker compose -f deploy/docker-compose.yml run --rm backup sh /opt/vietstrain"
$B/backup.sh once        # sao lưu ngay
$B/backup.sh drill       # diễn tập: dump, khôi phục vào vietstrain_restore, so số dòng mọi bảng, rồi xoá nó
$B/restore.sh /backups/db/vietstrain-20261023.dump      # khôi phục vào database vietstrain_restore
```

Trong Git Bash, đặt `MSYS_NO_PATHCONV=1` trước các lệnh có đường dẫn bắt đầu bằng `/`.

`restore.sh` chỉ khôi phục vào database có tên kết thúc bằng `_restore`, nên không bao giờ ghi đè database đang chạy, database hệ thống, hay bản cũ giữ lại sau khi đổi tên. Khi cần thay database chính bằng bản đã khôi phục (sau khi đã kiểm nó bằng `restore.sh` hoặc `drill`):

```bash
DC="docker compose -f deploy/docker-compose.yml"
$DC stop api worker ingest backup
$DC exec db psql -U vietstrain -d postgres -c "ALTER DATABASE vietstrain RENAME TO vietstrain_old"
$DC exec db psql -U vietstrain -d postgres -c "ALTER DATABASE vietstrain_restore RENAME TO vietstrain"
$DC up -d
```

Các bản dựng: giải nén bản lưu ra một thư mục tạm, kiểm, rồi mới thay `data/builds`. Bản sao lưu nằm trên cùng máy với database; muốn chống mất máy thì chép `backups/` sang nơi khác.

## Test

```bash
# Backend: pytest với PostgreSQL thật (database riêng cho test)
docker compose -f deploy/docker-compose.yml exec api pytest
# Cùng bộ test trong image worker: các test cần Augur, Nextclade, IQ-TREE chạy thật
docker compose -f deploy/docker-compose.yml exec worker pytest
docker compose -f deploy/docker-compose.yml exec api ruff check .
# Sao lưu và khôi phục: chạy trong container backup, trên database thử riêng
docker compose -f deploy/docker-compose.yml run --rm backup sh /opt/vietstrain/test-backup.sh

# Frontend (trong frontend/)
npm run test        # logic, vitest
npm run typecheck
npm run lint
npm run e2e         # Playwright trên stack đang chạy; cần bộ dữ liệu dengue-denv1 đã có cây
npm run e2e:web     # cùng bộ test, đi qua nginx
npm run e2e:https   # kiểm tra bản HTTPS; cần stack bật kèm docker-compose.https.yml
```

Hai lệnh pytest dùng chung một database test, nên chạy lần lượt, không chạy cùng lúc.

## Cấu trúc thư mục

```
backend/app/        mã backend, mỗi module một gói: geo, samples, jobs, build, accounts, submissions, operations
backend/migrations/ migration Alembic
backend/tests/      pytest
frontend/src/       React: tree (cây, mẫu tạm), map (bản đồ), submit (form nộp), admin, components
frontend/e2e/       test đầu-cuối
frontend/map-data/  hai file đường biên tỉnh và nguồn của chúng
deploy/             docker-compose.yml, hai Dockerfile, nginx.conf, script sao lưu (backup/)
docs/               ADR, kết quả đo, ảnh
specs/, SPEC.md     đặc tả
tasks/              kế hoạch và danh sách việc, kèm kết quả nghiệm thu từng mốc
data/               dữ liệu nạp vào và file build sinh ra; không nằm trong git
backups/            bản sao lưu; không nằm trong git
```

## Giới hạn

- Chạy trên một máy bằng Docker Compose; chưa triển khai lên server, chưa đo dưới tải. HTTPS mới được thử với chứng chỉ tự ký.
- Mọi số đo dùng DENV1 và một máy (8 nhân, 13 GB cho Docker).
- Giới hạn đăng nhập theo địa chỉ IP nằm ở nginx (30 lần liền nhau, sau đó một lần mỗi 2 giây). Trên Docker Desktop mọi người dùng tới nginx với cùng một địa chỉ, nên ở máy phát triển giới hạn này là chung.
- Không có tự đăng ký và không có "quên mật khẩu" qua email (hệ thống không gửi thư): tài khoản do admin tạo, người quên mật khẩu nhờ admin đặt lại. Mật khẩu admin đặt không bị ép đổi ở lần đăng nhập đầu.
- Mỗi lần nộp một chuỗi, và chuỗi của mẫu đã nộp không sửa được (chuỗi khác là mẫu khác).
- Vùng của 34 đơn vị hành chính mới chưa có nguồn chính thức nên chưa được gán; mã đơn vị là mã nội bộ.
- Cách chọn mẫu bối cảnh thế giới cho mỗi cây là một quy tắc đơn giản; đồ án tập trung vào kiến trúc, không đánh giá chất lượng khoa học của cây.

## Dữ liệu và công cụ của bên khác

- Chuỗi và metadata dengue: GenBank (NCBI), lấy qua workflow `ingest` của Nextstrain.
- Reference, chú giải gen và định nghĩa genotype dengue: chép từ [nextstrain/dengue](https://github.com/nextstrain/dengue); nguồn của từng file ở [`backend/app/pathogens/dengue/NGUON.md`](backend/app/pathogens/dengue/NGUON.md). Repo đó không có file giấy phép; chuỗi reference là bản ghi RefSeq công khai.
- Workflow dựng cây dengue của Nextstrain (`phylogenetic/`, `shared/`): chép nguyên vẹn vào [`vendor/nextstrain-dengue/`](vendor/nextstrain-dengue/VENDORED.md) ở một commit đã ghim; test so từng file với `SHA256SUMS`. Cấu hình mầm bệnh của webapp ở `backend/app/pathogens/dengue/pathogen.toml`.
- Augur, Nextclade, IQ-TREE, TreeTime: chạy nguyên bản trong image `nextstrain/base`.
- Đường biên tỉnh: OCHA COD-AB trên Humanitarian Data Exchange (34 đơn vị, CC BY-IGO) và geoBoundaries (63 tỉnh). Chi tiết, giấy phép và các thay đổi đã làm ở [`frontend/map-data/NGUON.md`](frontend/map-data/NGUON.md).
