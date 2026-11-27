# Vận hành bản triển khai

Hướng dẫn cho người chạy VStrain trên một server. Cấu hình: `deploy/docker-compose.prod.yml`. Lý do của từng lựa chọn: `specs/SPEC-trien-khai.md`. Máy phát triển dùng `deploy/docker-compose.yml` và README.

Mọi lệnh chạy từ thư mục gốc của repo. Đặt một biến cho gọn:

```bash
P="docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env"
```

Có thêm HTTPS thì thêm `-f deploy/docker-compose.prod-https.yml` vào `P`, ngay sau file prod.

## 1. Cần gì

- Linux có Docker Engine và Compose 2.24 trở lên (`docker compose version`). Compose cũ hơn không hiểu `!override` của file HTTPS.
- RAM: 8 GB. Dựng cây SARS-CoV-2 dùng tới 3,4 GB trong container worker (đo ở Phase 63); database và các service khác dùng thêm khoảng 1,5 GB.
- Đĩa: 40 GB trống.
  - Tập mở SARS-CoV-2 tải mỗi tuần là 2,3 GB, và chỉ giữ trong lúc nạp.
  - Database khoảng 0,7 GB.
  - Mỗi cặp sao lưu khoảng 0,1 GB; mặc định giữ 14 ngày.
- Node 24 trên máy build frontend. Frontend được build ngoài Docker, rồi nginx phát thư mục `frontend/dist`.
- Mạng ra ngoài tới `data.nextstrain.org`: nạp GenBank mỗi ngày, SARS-CoV-2 mỗi tuần, bộ dữ liệu Nextclade mỗi lần dựng cây SARS-CoV-2.

## 2. Lên server lần đầu

```bash
git clone https://github.com/byteofcuong/vstrain.git && cd vstrain
install -m 600 deploy/.env.example deploy/.env   # mật khẩu database: chỉ chủ của tệp đọc được
# Sửa deploy/.env: VS_DB_PASSWORD (chỉ chữ và số, ví dụ `openssl rand -hex 24`), VS_HOST_DATA, VS_HOST_BACKUPS.
sudo mkdir -p /srv/vstrain/data /srv/vstrain/backups
(cd frontend && npm ci && npm run build)
$P up -d --build
```

Khi chạy, `up` làm theo thứ tự sau:
1. `prepare` tạo thư mục dữ liệu cho user 999. API và worker chạy bằng user đó.
2. `init` chạy migration và nạp danh mục địa danh.
3. Các service còn lại khởi động.
4. `backup` sao lưu cặp đầu tiên ngay sau `init`.

Kiểm:

```bash
$P ps                                   # init, prepare: Exited (0); còn lại: Up, api (healthy)
curl -s http://127.0.0.1/api/health     # 200 và "ok" khi cả hai worker đã báo; 503 khi một worker vắng
```

Tạo tài khoản admin đầu tiên. Mật khẩu đọc từ stdin, không nằm trong lịch sử lệnh:

```bash
$P exec -T api python -m app.cli create-user --email <email> --name "<tên>" --role admin --password-stdin < <tệp chứa mật khẩu>
```

Dữ liệu GenBank được nạp lúc 20:00 UTC hằng ngày; cây được dựng lại khi đầu vào đổi. Muốn có dữ liệu ngay thì xếp một lần nạp cho từng mầm bệnh (`dengue`, `measles`, `sars-cov-2`):

```bash
$P exec -T worker python -m app.cli enqueue ingest_genbank --params '{"pathogen": "dengue"}'
```

Nạp xong thì bấm "Dựng ngay" ở trang Quản trị cho từng bộ dữ liệu.

## 3. HTTPS

Cookie phiên có cờ `Secure`: qua HTTP thuần, trình duyệt không gửi lại cookie, nên **không đăng nhập được**. Có hai cách bật HTTPS:

- **Sau một reverse proxy có TLS** (Caddy, Traefik, nginx của hệ thống). Đây là cách khuyên dùng. Đặt `VS_HTTP_BIND=127.0.0.1:8080` trong `.env`, rồi cho proxy chuyển `https://<tên miền>` tới `127.0.0.1:8080`. Khai thêm địa chỉ của proxy, xem "Địa chỉ thật của người dùng" bên dưới.
- **nginx của VStrain tự giữ chứng chỉ:**
  1. Đặt `vstrain.crt` (chuỗi đầy đủ) và `vstrain.key` vào một thư mục.
  2. Trong `.env`, đặt `VS_CERT_DIR` trỏ tới thư mục đó.
  3. Thêm `-f deploy/docker-compose.prod-https.yml` vào `P`, rồi chạy `$P up -d`.
  4. Khi tên miền đã ổn định, đặt `VS_HSTS_MAX_AGE=31536000`.

### Địa chỉ thật của người dùng

nginx giới hạn số lần đăng nhập và số lần tải FASTA theo địa chỉ IP. Sau một reverse proxy, mọi request đến từ địa chỉ của proxy: không khai gì thì mọi người dùng chung một xô, và một người thử mật khẩu là đủ chặn đăng nhập của tất cả.

1. Xem proxy kết nối tới nginx từ địa chỉ nào: gửi một request qua proxy, rồi đọc cột đầu của dòng mới nhất trong `$P logs --tail 5 web`. Proxy chạy trên cùng server và nối tới `127.0.0.1:8080` thì đó thường là gateway của mạng Docker, ví dụ `172.18.0.1`.
2. Trong `.env`, đặt `VS_TRUSTED_PROXIES` là địa chỉ đó (hay dải CIDR của nó). Nhiều proxy thì cách nhau bằng dấu cách hay dấu phẩy. Proxy gửi địa chỉ thật ở header khác `X-Forwarded-For` thì đặt thêm `VS_REAL_IP_HEADER`.
3. `$P up -d web`, rồi đọc lại log: cột đầu giờ là địa chỉ của người dùng.

nginx chỉ đọc header từ các địa chỉ đã khai. Không có proxy thì để trống `VS_TRUSTED_PROXIES`: khai thừa một địa chỉ mà người ngoài nối tới được thì họ tự đặt được IP của mình và thoát giới hạn. Giá trị không phải địa chỉ IP thì `web` không khởi động; lý do nằm trong `$P logs web`.

## 4. Giám sát

| Ở đâu | Báo gì |
|---|---|
| `/api/health` | 503 khi database không trả lời hay một vai worker vắng mặt. Hợp với một dịch vụ giám sát bên ngoài gọi mỗi vài phút |
| Trang Quản trị | Băng cảnh báo: job hỏng, hàng đợi chờ quá lâu, lần nạp hỏng hay cũ, worker vắng, bản sao lưu cũ hơn hôm qua, lịch đang tạm dừng |
| `$P ps` | `backup` là `unhealthy` khi cặp sao lưu mới nhất cũ hơn hôm qua |
| `$P logs --since 1h worker` | Nhật ký của job dựng cây và nạp dữ liệu |

## 5. Sao lưu

Service `backup` sao lưu mỗi ngày một **cặp** vào `VS_HOST_BACKUPS`:
- `db/vstrain-YYYYMMDD.dump`: `pg_dump -Fc` của database;
- `builds/builds-YYYYMMDD.tar.gz`: thư mục bản dựng.

Bản dump làm trước, bản nén làm sau. Sau đó script kiểm mọi bản publish hiện hành mà database ghi đều có trong bản nén; thiếu thì cả cặp hỏng và được làm lại sau một giờ. Bản dựng được ghi ra đĩa trước khi database trỏ tới nó, và chỉ bị xoá sau nhiều ngày, nên một cặp luôn khớp nhau.

```bash
B="$P run --rm --no-deps backup sh /opt/vstrain"    # --no-deps: không chạy lại prepare, init
$B/backup.sh once      # sao lưu ngay vào cặp mang giờ (…-YYYYMMDD-HHMMSS…), không đụng cặp của hôm nay
$B/backup.sh status    # cặp mới nhất là của hôm nay hay hôm qua
$B/backup.sh drill     # diễn tập: dump, khôi phục vào vstrain_restore, so số dòng mọi bảng, rồi xoá nó
```

### Sao lưu ra ngoài máy

Cả hai bản của cặp vẫn nằm trên server: hỏng đĩa hay mất server là mất cả database lẫn bản sao lưu. VStrain **không tự gửi** bản sao lưu đi đâu, nên không giữ khoá của dịch vụ nào. Người vận hành chép chúng ra ngoài, mỗi ngày hoặc ít nhất mỗi tuần:

```bash
# Trên một máy khác (máy sao lưu), kéo về thư mục bản sao lưu của server. Bản sao lưu chỉ root đọc được (chúng chứa
# băm mật khẩu và email), nên rsync ở phía server chạy bằng sudo:
rsync -a --delete --rsync-path="sudo rsync" <user>@<server>:/srv/vstrain/backups/ /duong/dan/sao-luu/vstrain/
# Kiểm cặp mới nhất đọc được:
ls /duong/dan/sao-luu/vstrain/db | tail -n 1
tar -tzf "$(ls -d /duong/dan/sao-luu/vstrain/builds/* | tail -n 1)" > /dev/null && echo "bản nén đọc được"
```

Ở máy sao lưu, giữ thư mục đó chỉ chủ đọc được (`chmod 700`). Có thể dùng `rclone` tới một kho lưu trữ, hay một ổ ngoài thay cho `rsync`. Điều cần giữ là luôn chép **cả cặp cùng ngày**: một bản dump đi với bản nén cùng nhãn ngày, hay cùng nhãn ngày giờ.

### Diễn tập khôi phục ở máy khác

Mỗi tháng một lần. Đây là cách duy nhất biết chắc bản sao lưu dùng được.

1. Trên máy khác: clone repo, tạo `deploy/.env` với một mật khẩu mới, `VS_PROJECT=vstrain-dien-tap`, và một `VS_HTTP_BIND` chưa dùng.
2. Chạy `$P up -d --build` để có một database trống đã migration.
3. Chép một cặp vào `VS_HOST_BACKUPS` của máy đó, rồi khôi phục và đưa bản khôi phục thành database chính như mục 7.
4. Giải nén bản dựng: `tar -xzf builds-<nhãn>.tar.gz -C <VS_HOST_DATA>/builds`.
5. Mở trang, xem một cây, đăng nhập bằng một tài khoản thật. Xong thì `$P down -v`, xoá hai thư mục dữ liệu và sao lưu của lần diễn tập.

## 6. Nâng cấp

Trước hết kiểm hàng đợi. Nâng cấp dừng worker, nên cắt ngang job đang dựng cây; job đó bị đánh hỏng sau 90 giây, và lịch không thử lại trước hạn kế tiếp. Chờ job xong, hay chấp nhận dựng lại sau. Xem ở trang Quản trị, hay bằng:

```bash
$P exec -T db psql -U vstrain -d vstrain -c "SELECT id, kind, status FROM job WHERE status IN ('queued','running')"
```

Rồi nâng cấp:

```bash
$P stop api worker ingest                           # không còn gì ghi vào database; trang vẫn mở, API trả 502
$B/backup.sh once                                   # cặp mang giờ: điểm để quay lại, có mọi thứ đã ghi
docker image tag vstrain-api:prod vstrain-api:truoc-nang-cap
docker image tag vstrain-worker:prod vstrain-worker:truoc-nang-cap
git rev-parse HEAD > deploy/.ban-truoc              # bản mã đang chạy
git pull
(cd frontend && npm ci && npm run build)
$P up -d --build                                    # init chạy migration xong thì api, worker, ingest mới khởi động
$P ps && curl -s http://127.0.0.1/api/health
```

Dừng ba service trước khi sao lưu vì hai lẽ. Một là bản sao lưu có mọi mẫu đã nộp: mẫu nộp giữa lần sao lưu và migration sẽ không có trong cặp `once`. Hai là API cũ không chạy trên schema mới trong lúc `init` chạy migration.

## 7. Quay lại bản trước

Migration không có đường lùi tự động. Quay lại gồm ba bước: lấy mã cũ, lấy image cũ, lấy database của cặp sao lưu `once` làm ngay trước khi nâng cấp.

**Mọi thứ ghi vào database sau điểm sao lưu đó sẽ mất:** mẫu nộp trên bản mới, tài khoản tạo hay sửa, mật khẩu đổi, mẫu ẩn hay công bố, job và nhật ký. Trước khi quay lại, xem có gì phải báo người dùng nộp lại (giờ của nhãn `once` là UTC):

```bash
$P exec -T db psql -U vstrain -d vstrain -c "SELECT id, created_at FROM submission WHERE created_at > '<YYYY-MM-DD HH:MM:SS>+00'"
```

```bash
git checkout "$(cat deploy/.ban-truoc)"
docker image tag vstrain-api:truoc-nang-cap vstrain-api:prod
docker image tag vstrain-worker:truoc-nang-cap vstrain-worker:prod
(cd frontend && npm ci && npm run build)
# Khôi phục database của cặp trước nâng cấp vào vstrain_restore (restore.sh không bao giờ ghi vào database đang chạy):
MSYS_NO_PATHCONV=1 $P run --rm --no-deps backup sh /opt/vstrain/restore.sh /backups/db/vstrain-<nhãn>.dump
$P stop api worker ingest backup
$P exec -T db psql -U vstrain -d postgres -c "ALTER DATABASE vstrain RENAME TO vstrain_old"
$P exec -T db psql -U vstrain -d postgres -c "ALTER DATABASE vstrain_restore RENAME TO vstrain"
$P up -d --no-build
```

`MSYS_NO_PATHCONV=1` chỉ cần khi chạy trong Git Bash trên Windows.

Bản dựng: giải nén `builds-<nhãn>.tar.gz` của cùng cặp ra một thư mục tạm, kiểm nó, rồi thay `VS_HOST_DATA/builds`. Khi bản cũ đã chạy ổn vài ngày, xoá `vstrain_old`:

```bash
$P exec -T db psql -U vstrain -d postgres -c "DROP DATABASE vstrain_old"
```

## 8. Đổi mật khẩu database

`VS_DB_PASSWORD` chỉ đặt mật khẩu khi database được tạo lần đầu (volume `pgdata` rỗng). Sửa `.env` sau đó thì database vẫn giữ mật khẩu cũ, còn các service dùng mật khẩu mới và không kết nối được. Đổi theo thứ tự:

```bash
# 1. Đổi trong database đang chạy (ALTER ROLE). psql trong container `db` vào qua socket, không cần mật khẩu cũ;
#    mật khẩu mới gõ hai lần ở dấu nhắc, không nằm trong lịch sử lệnh. Chỉ dùng chữ và số, như mục 2.
$P exec db psql -U vstrain -d vstrain -c '\password vstrain'
# 2. Ghi mật khẩu mới vào VS_DB_PASSWORD của deploy/.env.
# 3. Tạo lại các service để chúng nhận mật khẩu mới, rồi kiểm:
$P up -d
$P ps && curl -s http://127.0.0.1/api/health
```

`\password` gửi lệnh `ALTER ROLE vstrain PASSWORD '…'` với mật khẩu đã băm. Giữa bước 1 và bước 3, các service đang chạy vẫn giữ kết nối cũ; kết nối mới (sau khi một service khởi động lại) thì hỏng cho tới bước 3. Làm ba bước liền nhau.

## 9. Soát lỗ hổng của thư viện

| Ngày | Lệnh | Kết quả |
|---|---|---|
| 2026-11-21 (Phase 64) | `npm audit` | 9 mức trung bình, cùng một gốc: `minimatch` 10.2.6 (GHSA-g3hv-75wg-m249), qua `eslint` và `typescript-eslint`; `npm audit --omit=dev`: 0 |
| 2026-11-21 (Phase 64) | `pip-audit` trên `requirements*.txt` | `pytest` 8.4.2 (PYSEC-2026-1845); thư viện chạy: 0 |
| 2026-11-22 (Phase 65) | `npm audit` sau `npm audit fix` | 0 (`minimatch` 11.0.9, `eslint` 10.15.0, `typescript-eslint` 8.73.0) |
| 2026-11-22 (Phase 65) | `pip-audit --require-hashes` trên hai file khoá | 0 (`pytest` 9.0.3) |

Chạy lại trước mỗi lần nâng cấp. `pip-audit` không có trong image; chạy nó trong một container dùng một lần:

```bash
docker run --rm -v "$PWD/backend:/src:ro" python:3.12-slim   python -c "import subprocess, sys; subprocess.check_call([sys.executable, '-m', 'pip', 'install', '-q', 'pip-audit']); sys.exit(subprocess.call([sys.executable, '-m', 'pip_audit', '--require-hashes', '-r', '/src/requirements.lock', '-r', '/src/requirements-dev.lock']))"
(cd frontend && npm audit)
```

## 10. Hạn chế

- **Bản sao lưu nằm trên cùng máy**, cho tới khi người vận hành chép nó ra ngoài (mục 5).
- **Image nền ghim digest** (Phase 69): build lại ra đúng bản đã đo, nhưng không tự nhận bản vá bảo mật của `python`, `postgres`, `nginx`, `nextstrain/base`. Đổi bản là một lần nâng cấp: sửa tag và digest trong hai Dockerfile và `docker-compose.prod.yml`, build, chạy lại các bộ test.
- **Công cụ của workflow chạy cùng UID với worker.**
  - Worker tự đánh dấu không đọc được: tiến trình cùng UID không đọc được môi trường hay bộ nhớ của nó, nên không lấy được mật khẩu database.
  - Công cụ cũng không nhận biến môi trường nào của worker.
  - Nhưng công cụ vẫn ghi được vào thư mục dữ liệu như worker.

  Tách hẳn UID cần `sudo` hay root trong container, và khi đó worker không còn dừng được công cụ khi huỷ job hay quá giờ (`specs/SPEC-trien-khai.md`).
- **Một server, một bản.** Không có bản dự phòng nóng; mất server thì phải dựng lại từ bản sao lưu đã chép ra ngoài.
- **CI không chạy e2e, dựng cây, hay bộ test trong image worker** (Python 3.11 cùng Augur, Nextclade, IQ-TREE). Ba việc đó cần stack Docker đầy đủ và image `nextstrain/base` nặng vài GB; chạy chúng trên máy trước khi nâng cấp (README, mục "Test"). CI chạy pytest trên Python 3.12, như image API.
