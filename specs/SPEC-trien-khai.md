# Triển khai lên server (Phase 64)

Plan: `PLAN-P51-P65-CAI-TIEN.md`, P64 (review 2026-11-17, mục N1, N2, A7, A8, Đ4, Đ7). Đặc tả trước: `SPEC-operations.md` (sao lưu, khôi phục, diễn tập), `SPEC-bao-hong.md` (`/api/health`, băng cảnh báo).

## Objective

VStrain chỉ có cấu hình cho máy phát triển. Review 2026-11-17 nêu các thiếu sót sau:

- **N1:**
  - mật khẩu database viết cứng trong `docker-compose.yml`;
  - image cài cả `requirements-dev.txt`;
  - `api`, `db`, `web` không có `restart`;
  - mã nguồn mount đè lên image;
  - không có hướng dẫn nâng cấp hay quay lại bản trước.
- **N2:** sao lưu nằm cùng đĩa với database. `/api/health` và băng cảnh báo đã làm ở P56.
- **A7:**
  - bản dump database và bản nén thư mục `builds` lấy ở hai thời điểm khác nhau, nên một cặp sao lưu có thể không khớp nhau;
  - `backup.sh once` ghi đè bản của hôm nay.
- **A8:** mật khẩu viết cứng; `/api/docs` mở công khai; `VS_COOKIE_SECURE` mặc định tắt.
- **Đ4:** Snakemake và các công cụ chạy cùng UID với worker. Worker giữ URL database trong môi trường của nó; công cụ không nhận biến đó, nhưng cùng UID thì đọc được `/proc/<pid>/environ` của worker. Ngoài ra `/srv/backend` được mount rw.
- **Đ7:** không có CI.

Quyết định của người dùng (2026-11-21):
- Sao lưu ngoài máy: chỉ viết hướng dẫn, mã không tự gửi đi đâu.
- CI GitHub: workflow nhẹ, không chạy e2e hay dựng cây.
- Chạy `npm audit` và `pip-audit` một lần, ghi kết quả.

## Thiết kế

- **Image có hai đích** (`api.Dockerfile`, `worker.Dockerfile`):
  - `prod` chỉ cài `requirements.txt` và chép mã vào image;
  - `dev` thêm `requirements-dev.txt`.

  Compose phát triển dùng `dev`, như hiện nay.
- **`deploy/docker-compose.prod.yml`**, một file đứng riêng, project `vstrain`:
  - Mật khẩu database lấy từ `deploy/.env` (`VS_DB_PASSWORD`, bắt buộc: thiếu thì Compose từ chối chạy). Mẫu ở `deploy/.env.example`; `.env` không vào git.
  - Mọi service có `restart: unless-stopped`.
  - Database không mở cổng ra máy chủ. API chỉ đi qua nginx.
  - Không mount mã nguồn. `vendor/` được chép vào image worker, chỉ đọc.
  - `VS_COOKIE_SECURE=true`, `VS_API_DOCS=false`.
  - nginx phát `frontend/dist` đã build; HTTPS ghép bằng `docker-compose.https.yml` hoặc đặt sau một reverse proxy có TLS.
- **`VS_API_DOCS`** (`settings.api_docs`, mặc định bật cho máy phát triển): tắt thì `/api/docs`, `/api/redoc`, `/api/openapi.json` trả 404.
- **Worker không cho đọc bộ nhớ và môi trường của nó** (Đ4):
  - Ngay khi khởi động, worker đặt `prctl(PR_SET_DUMPABLE, 0)`. Từ đó `/proc/<pid>/environ` và `/proc/<pid>/mem` thuộc root, và tiến trình cùng UID không đọc hay `ptrace` được.
  - Công cụ con vẫn nhận môi trường đã lược như trước (`tools.py`). Ở bản triển khai, mã nguồn nằm trong image, không mount rw.
  - **Không đổi sang UID khác.** Worker không chạy bằng root, nên muốn chạy công cụ bằng UID khác thì cần `sudo`. Khi đó worker không còn gửi `SIGKILL` được cho công cụ (huỷ job, quá giờ), không đo được RAM bằng `wait4`, và không xoá được thư mục làm việc do công cụ ghi. Mục tiêu của Đ4 là công cụ không với tới credential; `PR_SET_DUMPABLE` đạt mục tiêu đó mà không đổi cách worker điều khiển công cụ. Ghi là hạn chế: công cụ vẫn ghi được vào `/data` như worker.
- **Sao lưu** (`deploy/backup/backup.sh`, A7):
  - Một lần sao lưu là một **cặp**: dump database trước, rồi nén `builds`. Sau khi nén, kiểm mọi bản publish hiện hành mà database ghi (`build.path` của build `is_current`) đều có trong bản nén. Thiếu thì cặp đó hỏng và không mang tên thật.
  - `tick` làm lại cả cặp khi một nửa của hôm nay còn thiếu.
  - `once` không ghi đè bản hằng ngày: nó ghi `vietstrain-YYYYMMDD-HHMMSS.dump` và `builds-YYYYMMDD-HHMMSS.tar.gz`. Dọn bản quá hạn và healthcheck nhận cả hai dạng tên.
- **`docs/VAN-HANH.md`:**
  - lên server lần đầu;
  - nâng cấp: sao lưu `once`, kéo mã, build, `init`, `up`;
  - quay lại bản trước: image cũ cộng bản dump;
  - chép bản sao lưu ra ngoài máy và diễn tập khôi phục ở máy khác;
  - giám sát bằng `/api/health` và băng cảnh báo;
  - kết quả `npm audit` và `pip-audit`;
  - các hạn chế.
- **CI** (`.github/workflows/ci.yml`), chạy trên mỗi push và pull request:
  - backend (Python 3.12, PostgreSQL 16 làm service): `ruff check`, `ruff format --check`, pytest. Test đánh dấu `tools` tự bỏ qua vì không có Augur.
  - frontend (Node 24): `npm ci`, vitest, typecheck, lint.

  Không chạy e2e hay dựng cây trên CI.

## Tiêu chí nghiệm thu

| ID | Tiêu chí | Kiểm |
|---|---|---|
| D1 | `docker compose -f deploy/docker-compose.prod.yml config` từ chối khi thiếu `VS_DB_PASSWORD`; với `.env` thì mọi service có `restart`, không service nào mount `../backend`, `db` không có `ports`, `api` có `VS_COOKIE_SECURE=true` và `VS_API_DOCS=false` | test cấu hình (pytest đọc YAML đã render) |
| D2 | Image `prod` không có `pytest`, `ruff`; image `dev` có | build hai đích, `pip show` |
| D3 | Stack prod chạy được trên máy phát triển, project riêng, cổng riêng: `init` xong, `/api/health/live` 200, `/api/docs` 404, trang chủ 200, cookie đăng nhập có `Secure` | chạy thật, rồi `down -v` |
| D4 | `VS_API_DOCS=false`: ba đường dẫn tài liệu trả 404; mặc định vẫn 200 | pytest |
| D5 | Worker sau khi khởi động không dumpable; một tiến trình cùng UID không đọc được `/proc/<pid>/environ` của nó | pytest (tiến trình thật) |
| D6 | Sao lưu: cặp dump và bản nén cùng một lần; thiếu bản publish hiện hành trong bản nén thì hỏng; `tick` làm lại cả cặp; `once` không ghi đè bản hằng ngày; dọn bản và healthcheck nhận bản `once` | `test-backup.sh` |
| D7 | `docs/VAN-HANH.md` có đủ các mục ở trên; mỗi lệnh trong đó chạy được trên stack prod thử | đọc lại + D3 |
| D8 | CI chạy xanh trên GitHub ở commit của phase | `gh run watch` |
| D9 | Kết quả `npm audit` và `pip-audit` ghi vào `docs/VAN-HANH.md`; lỗ hổng thật (nếu có) được báo người dùng trước khi nâng | chạy thật |
| D10 | Mọi bộ test qua; mutation đủ; reviewer hai pha | pytest, vitest, e2e, `test-backup.sh` |

## Kết quả (2026-11-21)

| ID | Kết quả |
|---|---|
| D1 | đạt: `deploy/check_prod_compose.py` (máy và CI). Thiếu `VS_DB_PASSWORD`, `VS_HOST_DATA` hay `VS_HOST_BACKUPS` thì Compose từ chối; mọi service dài hạn `unless-stopped`; không mount `backend/`; `vendor/` chỉ đọc; chỉ `web` mở cổng; overlay HTTPS ghép được |
| D2 | đạt: `deploy/check_prod_image.py`. Lần đầu báo `tests`, `e2e`, `.ruff_cache` trong image (review pha 2, phát hiện 1); thêm `backend/.dockerignore` thì đạt. Image `prod` không có `pytest`, `ruff`, chạy bằng UID 999; image `dev` có đủ |
| D3 | đạt: stack prod chạy thật, project `vstrain-prodthu`, cổng 18180. `/api/health/live` 200; `/api/docs`, `/api/openapi.json`, `/api/redoc` 404; trang chủ và trang cây 200; cookie `vs_session`, `vs_device` có `Secure`. Xong thì `down -v`, không đụng project `vietstrain` |
| D4 | đạt: `test_hardening.py` (hai cấu hình, mỗi cấu hình một tiến trình mới) |
| D5 | đạt: `test_hardening.py`. Tiến trình đã gọi `forbid_inspection` không đọc được `environ` và `mem`, tiến trình đối chứng thì đọc được; worker gọi nó trước khi nhận job. Trên stack prod thử: `cat /proc/1/environ` trong worker bị từ chối, trong API (đối chứng) thì đọc được |
| D6 | đạt: `test-backup.sh` 143 kiểm tra, 0 hỏng. Các test mới chạy trên script cũ: 141 kiểm tra, 12 hỏng. 8 test cũ ghi thiết kế "dump và bản nén độc lập" được viết lại theo thiết kế cặp; ý kiểm của chúng giữ nguyên (bản dở không mang tên thật, không dọn bản cũ khi hỏng, tệp tạm ngẫu nhiên) |
| D7 | đạt: chạy thử trên stack prod các lệnh `backup.sh once`, `status`, `drill`, `enqueue`, truy vấn hàng đợi, và cả quy trình quay lại (số tài khoản 0 → 1 sau "nâng cấp" → 0 sau khi khôi phục và đổi tên database). Kịch bản: `do-dac/scripts/p64-trien-khai/thu_prod.sh` |
| D8 | đạt: CI lượt hai (`gh run` 44961119473) xanh cả bốn job: backend (pytest 1.711 qua, 25 bỏ qua, với PostgreSQL 16), frontend (vitest, typecheck, lint), backup (`test-backup.sh` 143 kiểm tra, 0 hỏng), deploy (cấu hình và image prod đạt) |
| D9 | đạt: `docs/VAN-HANH.md`, mục 8. Thư viện chạy: 0 lỗ hổng. Công cụ phát triển: `minimatch` (qua eslint), `pytest` 8.4.2. Chưa nâng phiên bản nào |
| D10 | đạt: xem "Kiểm chứng" |

Kiểm chứng:
- pytest api 1.711 qua, 24 bỏ qua; worker 1.735 qua; ruff sạch.
- vitest 831 qua; typecheck, lint sạch.
- `npm run e2e` 158 qua, 1 bỏ qua; `npm run e2e:web` 167 qua, 1 bỏ qua (image dev build lại từ Dockerfile mới).
- Mutation 15/15 bị bắt (`do-dac/scripts/mutation/mutants_p64.py`, `mutants_p64_list.py`).
- CI lượt đầu: backend (pytest với PostgreSQL 16) và kiểm cấu hình qua; frontend hỏng ở `name.test.ts`, vì URL database của compose prod mang tên database cũ `vietstrain` mà test chưa cho phép ở dạng mật khẩu lấy từ biến. Đã sửa.

Review hai pha:
- **Pha 1** chỉ nhận yêu cầu và viết 23 mục kiểm.
- **Pha 2** nhận patch và bằng chứng, kết luận: chấp nhận, không có phát hiện mức cao.

| # | Mức | Phát hiện | Xử lý |
|---|---|---|---|
| 1 | trung bình | Không có `.dockerignore`: image prod mang theo test, cache, và mọi tệp lạc vào `backend/` | Sửa, có kiểm hỏng trước (`check_prod_image.py`), mutant H14 |
| 2 | thấp | `psql` hỏng khi đọc bản publish hiện hành bị coi là danh sách rỗng: kiểm cặp qua mà không kiểm gì | Sửa, có test hỏng trước (`test-backup.sh`), mutant H15 |
| 3 | thấp | CI không chạy `test-backup.sh`, và không chạy test của worker (Python 3.11) | Thêm job `backup` vào CI. Test của worker cần image `nextstrain/base` (vài GB), nên vẫn chạy trên máy; ghi là hạn chế |
| 4 | thấp | Mật khẩu có `@`, `/`, `:` làm hỏng URL database | Giữ chú thích "chỉ chữ và số" ở `.env.example` và `VAN-HANH.md`, mục 2 |
| 5 | thấp | Việc dọn bản quá hạn giữ bản dump mới nhất và bản nén mới nhất riêng rẽ | Không đổi: trong trường hợp thường, hai bản mới nhất là cùng một cặp |
| 6 | thấp | Action của CI ghim theo tag, không theo SHA | Chấp nhận |

Bản ghi đầy đủ: `do-dac/results/bang-chung/review-p64-pha{1,2}.txt`.

## Điều cần biết

- `docker compose -f deploy/docker-compose.yml` (máy phát triển) không đổi một dòng nào. Đích `dev` là stage cuối của hai Dockerfile, nên `build` không ghi `target` vẫn ra image có thư viện test.
- `backend/.dockerignore` loại `tests/`, `e2e/` khỏi image. Máy phát triển và stack e2e mount cả `backend/`, nên vẫn có đủ.
- `backup.sh once` nay ghi `vietstrain-YYYYMMDD-HHMMSS.dump` và `builds-YYYYMMDD-HHMMSS.tar.gz`. Script hay tài liệu nào tìm `vietstrain-YYYYMMDD.dump` sau khi chạy `once` phải tìm cả dạng có giờ.
- Một lần sao lưu là một cặp, nên bước nén hỏng thì bản dump của lần đó cũng không giữ lại. Lần sau (tối đa một giờ) làm lại cả cặp.
- Ở bản prod, `backup` chờ `init`. Lần chạy thử đầu cho thấy cặp đầu tiên của một bản cài mới là database rỗng (4 KB) mà `tick` không làm lại tới hôm sau.
- `run --rm backup` ở bản prod kéo theo `prepare` và `init`; runbook dùng `--no-deps`.
- `MSYS_NO_PATHCONV=1` đặt bằng `export` trong Git Bash cũng làm `curl -o /dev/null` hỏng (`curl.exe` nhận nguyên đường dẫn). Chỉ đặt nó cho lệnh docker.
- `name.test.ts` quét repo tìm tên cũ `vietstrain`. File cấu hình mới mang tên database phải khớp một mẫu trong `KEPT`.

# Phase 69: vận hành sau review lần hai

Plan: `PLAN-P66-P71-REVIEW-2.md`, P69 (review 2026-11-23, mục #10, #11, #12, B4, B5, H4–H9).

## Objective

Review lần hai tìm ra những chỗ sau trong bản triển khai:

- **#10:** `CMD` của `worker.Dockerfile` vẫn trỏ tới `app.jobs.worker`, module đã dời sang `app.scheduling.worker` ở P65. Compose ghi đè `command` nên chưa hỏng; `docker run vstrain-worker:prod` thì hỏng. `check_prod_image.py` chỉ kiểm image API.
- **#11:** đặt sau reverse proxy (cách runbook khuyên), giới hạn đăng nhập và tải FASTA của nginx tính theo IP của proxy: mọi người dùng chung một xô.
- **#12:** runbook nâng cấp không dừng `api`, `worker`, `ingest` trước khi sao lưu và chạy migration. Mẫu nộp trong khoảng đó mất khi quay lại, và API cũ chạy trên schema mới trong lúc `init` chạy.
- **B4:** một job nạp hỏng tính như đã nạp cho cả chu kỳ. Với SARS-CoV-2 (mỗi bảy ngày) là mất một tuần dữ liệu.
- **B5:** `backup.sh drill` lấy mã thoát của `wc`, nên không báo bản nén hỏng.
- **H4:** container của bản prod ghi log không giới hạn.
- **H5:** bản dump và `deploy/.env` trên host đọc được bởi mọi user.
- **H6:** CI không chạy `vite build`.
- **H7:** image nền ghim theo tag, không theo digest.
- **H8:** file khoá sinh bằng Python 3.11, image API cài trên Python 3.12.
- **H9:** đổi `VS_DB_PASSWORD` sau lần chạy đầu không đổi mật khẩu đã nằm trong volume của database.

## Thiết kế

- **Image worker (#10):**
  - `CMD` là `python -m app.scheduling.worker`.
  - `check_prod_image.py` kiểm cả hai Dockerfile: module trong `CMD` phải có trong `backend/` (kiểm tĩnh, không cần build). Sau đó build đích `prod` của cả hai image và kiểm bên trong: module của `CMD` nạp được, không có `pytest`/`ruff`, không có `tests/`, không chạy bằng root. `--skip-worker-build` bỏ bước build image worker (image nền vài GB): CI dùng cờ này, máy phát triển thì không.
  - `thu_prod.sh` chạy image worker với `CMD` mặc định trên mạng của stack thử, và chờ dòng "waiting for jobs".
- **Địa chỉ thật của người dùng sau proxy (#11):**
  - Service `web` của bản prod chạy `deploy/nginx/real-ip.sh` trước entrypoint của nginx. Script ghi `/etc/nginx/conf.d/00-real-ip.conf` từ hai biến:
    - `VS_TRUSTED_PROXIES`: địa chỉ hay dải CIDR của proxy, cách nhau bằng dấu cách hay dấu phẩy. Mặc định rỗng: không có `set_real_ip_from` nào, nginx dùng địa chỉ của kết nối như trước.
    - `VS_REAL_IP_HEADER`: header mang địa chỉ thật, mặc định `X-Forwarded-For`.
  - Khi có proxy được tin, file có một dòng `set_real_ip_from` cho mỗi địa chỉ, `real_ip_header`, và `real_ip_recursive on`. nginx chỉ tin header khi kết nối đến từ một địa chỉ đã khai, nên người ngoài không tự đặt được IP của mình.
  - Giá trị sai (không phải IPv4, IPv6 hay CIDR; tên header lạ) thì script thoát mã khác 0 và container `web` không chạy. Không lặng lẽ bỏ qua: bỏ qua thì giới hạn lại thành một xô chung.
  - `check_prod_compose.py` kiểm `web` của cả bản HTTP và bản HTTPS chạy qua script, và `VS_TRUSTED_PROXIES` mặc định rỗng. `deploy/check_real_ip.py` chạy script trong image nginx thật với từng cấu hình, rồi `nginx -t`.
- **Runbook (#12, H5, H9), `docs/VAN-HANH.md`:**
  - Nâng cấp: kiểm hàng đợi, `stop api worker ingest`, rồi mới sao lưu `once`, gắn tag image cũ, kéo mã, `up -d --build`. Trong lúc đó trang vẫn mở nhưng API trả 502.
  - Quay lại: ghi rõ mọi thứ ghi vào database sau điểm sao lưu (mẫu nộp, tài khoản, job) mất.
  - Tạo `deploy/.env` bằng `install -m 600`.
  - Đổi mật khẩu database: `ALTER ROLE` trong database đang chạy, sửa `.env`, rồi `up -d` để các service nhận mật khẩu mới.
- **Lịch nạp (B4):** trong một chu kỳ `interval_days`, chỉ job nạp **thành công** chặn lần nạp tới hết chu kỳ. Job hỏng hay bị huỷ chỉ chặn tới mốc của ngày sau, như nguồn nạp hằng ngày. Job đang chờ hay đang chạy vẫn chặn.
- **Sao lưu (B5, H5):**
  - `drill` lấy mã thoát của chính `tar -tzf`. Bản nén mới nhất hỏng thì diễn tập hỏng.
  - `backup.sh` đặt `umask 077`: bản dump và bản nén chỉ chủ (root của container) đọc được. Thư mục `db/`, `builds/` mà script tạo thì để `755`: API (UID 999) chỉ đọc tên tệp để báo bản sao lưu cũ.
  - Runbook ghi: chép bản sao lưu ra ngoài cần quyền root trên server (`--rsync-path="sudo rsync"`).
- **Log (H4):** mọi service của bản prod dùng driver `json-file`, `max-size: 10m`, `max-file: "5"`. `check_prod_compose.py` kiểm.
- **CI (H6):** job frontend chạy thêm `npm run build`.
- **Image nền (H7):** `FROM` của hai Dockerfile và `image` của các service không build (`db`, `backup`, `web`) ghim `@sha256:` của bản đang dùng. Digest đọc bằng `docker image inspect` (hay build history của BuildKit với `nextstrain/base`), không kéo bản mới. Hai bộ kiểm báo lỗi khi thiếu digest. Tag vẫn giữ cạnh digest để người đọc biết đó là bản nào.
- **File khoá (H8):** sinh lại bằng `pip-compile` trong image API (Python 3.12). Image worker (Python 3.11) vẫn cài từ cùng file; kiểm bằng cách build cả hai image và chạy cả hai bộ pytest.

## Tiêu chí nghiệm thu

| ID | Tiêu chí | Kiểm |
|---|---|---|
| V1 | `CMD` của hai Dockerfile trỏ tới module có trong `backend/`; image worker `prod` có `CMD` nạp được, không có `pytest`, `ruff`, `tests/`, không chạy bằng root; chạy image worker với `CMD` mặc định thì worker nhận job | `check_prod_image.py` (hỏng trên mã cũ), `thu_prod.sh` |
| V2 | Mặc định không có `set_real_ip_from`; `VS_TRUSTED_PROXIES` đặt thì có đủ dòng, `real_ip_header`, `real_ip_recursive on`, và `nginx -t` qua; giá trị sai thì `web` không chạy; bản HTTP và HTTPS đều chạy qua script | `check_real_ip.py`, `check_prod_compose.py`, `thu_prod.sh` (log nginx ghi IP của header khi proxy được tin, IP của proxy khi không) |
| V3 | Runbook: nâng cấp dừng `api worker ingest` trước sao lưu; quay lại nói dữ liệu sau điểm sao lưu mất; `install -m 600`; đổi mật khẩu bằng `ALTER ROLE` | đọc lại, `thu_prod.sh` chạy các bước nâng cấp, quay lại, đổi mật khẩu |
| V4 | Nguồn bảy ngày: job hỏng hay bị huỷ hôm nay thì mai nạp lại; job thành công chặn tới hết chu kỳ; job đang chờ vẫn chặn. Nguồn hằng ngày như cũ | pytest `test_schedule.py` |
| V5 | `drill` hỏng khi bản nén mới nhất hỏng | `test-backup.sh` |
| V6 | Mọi service của bản prod có log `json-file` 10m × 5 | `check_prod_compose.py` |
| V7 | Bản dump và bản nén mới có quyền `600`; thư mục script tạo có quyền `755` | `test-backup.sh` |
| V8 | CI chạy `npm run build` | `gh run` của commit |
| V9 | `FROM` của hai Dockerfile và `image` của `db`, `backup`, `web` có `@sha256:`; thiếu thì bộ kiểm hỏng | `check_prod_image.py`, `check_prod_compose.py` |
| V10 | Hai file khoá ghi "Python 3.12"; image API và worker build được; pytest của cả hai qua | build, pytest |
| V11 | 12 hash đầu vào y hệt; mọi bộ test qua; mutation đủ | `hash_dau_vao.py`, pytest, vitest, e2e, `test-backup.sh` |

## Kết quả (2026-11-27)

| ID | Kết quả |
|---|---|
| V1 | đạt: `check_prod_image.py` trên mã cũ báo 4 chỗ (hai image nền không digest; `CMD` của worker trỏ `app.jobs.worker`, cả kiểm tĩnh lẫn trong image); sau khi sửa: "image prod (api và worker): đạt". Stack prod thử: `vstrain-worker:prod` chạy bằng `CMD` mặc định, log "waiting for jobs" |
| V2 | đạt: `check_real_ip.py` trên mã cũ 13 chỗ hỏng, sau khi sửa đạt; `check_prod_compose.py` kiểm cả bản HTTP và HTTPS. Stack prod thử: mặc định nginx ghi địa chỉ của kết nối (`172.24.0.1`), 40 lần đăng nhập liền bị từ chối 8 lần và một địa chỉ khác trong header vẫn bị từ chối (chung xô); tin `172.24.0.1` thì log ghi `203.0.113.7` của header, 40 lần liền bị từ chối 9 lần và người khác không bị từ chối; `VS_TRUSTED_PROXIES=10.0.0.0/8;evil` thì `web` không phục vụ và log nói lý do |
| V3 | đạt: stack prod thử chạy các bước của runbook: `stop api worker ingest` (API không trả lời), `backup.sh once`, `up -d`, tạo tài khoản sau "nâng cấp", khôi phục và đổi tên database (số tài khoản về 0 như trước điểm sao lưu), truy vấn mẫu nộp sau điểm sao lưu; đổi mật khẩu bằng `ALTER ROLE`: mật khẩu cũ bị từ chối, mật khẩu mới đăng nhập được, `up -d` với `.env` mới thì `/api/health` 200 |
| V4 | đạt: `test_schedule.py`, 4 test mới (5 ca); hai ca "hỏng/huỷ chỉ chặn ngày của nó" hỏng trên mã cũ |
| V5 | đạt: `test-backup.sh`, hai ca bản nén mới nhất bị cắt cụt hay không phải tar; hỏng trên mã cũ |
| V6 | đạt: `check_prod_compose.py` (mã cũ: cả 8 service không giới hạn); stack thử: `HostConfig.LogConfig` của cả 6 container là json-file 10m × 5 |
| V7 | đạt: `test-backup.sh`. Bản dump và bản nén **đã** là `600` trước P69 (tệp tạm tạo bằng `mktemp`, rồi `mv`), nên test quyền tệp qua cả trên mã cũ; `umask 077` là lớp phòng thêm (mutant B02 tương đương). Test thư mục `755` giữ cho `umask 077` không khoá API khỏi tên tệp (mutant B03 bị bắt) |
| V8 | đạt: xem "Kiểm chứng" (CI) |
| V9 | đạt: hai bộ kiểm báo thiếu digest trên mã cũ; digest đọc bằng `docker image inspect` (`python`, `postgres`, `nginx`) và build history của BuildKit (`nextstrain/base`, image không còn tag trên máy) |
| V10 | đạt: `pip-compile` trong container dùng một lần của image API. **Không gói nào đổi phiên bản**, chỉ dòng đầu đổi "Python 3.11" thành "3.12". Image `prod` và `dev` của API và worker build được |
| V11 | đạt: 12 hash đầu vào của mã nhánh y hệt mã `main` trên cùng dữ liệu |

Kiểm chứng:
- pytest api 1.775 qua, 24 bỏ qua; worker 1.799 qua; ruff sạch (cả `deploy/*.py` với cấu hình của backend).
- vitest 857 qua; typecheck, lint sạch.
- `npm run e2e` 165 qua, 1 bỏ qua; `npm run e2e:web` 174 qua, 1 bỏ qua.
- `test-backup.sh` 153 kiểm tra, 0 hỏng (trên mã cũ: 2 hỏng).
- `check_prod_compose.py`, `check_prod_image.py` (cả hai image), `check_real_ip.py`: đạt.
- Stack prod thử (`do-dac/scripts/p69-trien-khai/thu_prod.sh`, project `vstrain-prodthu`): 24 kiểm đạt, 0 hỏng; xong thì `down -v`.
- Mutation 17/18 bị bắt (`do-dac/scripts/mutation/mutants_p69.py`, `mutants_p69_list.py`); B02 (bỏ `umask 077`) tương đương. Lượt đầu R03–R05 sống vì `check_real_ip.py` chỉ tìm chữ "real-ip:" mà script in cả khi nhận giá trị; đã siết bộ kiểm.
- Không mời reviewer: không đổi xác thực, quyền riêng tư hay dữ liệu; lịch nạp chỉ nới điều kiện xếp job.

## Điều cần biết (Phase 69)

- Service `web` của bản prod đổi `entrypoint` sang `sh /etc/nginx/vstrain/real-ip.sh` và ghi lại `command`: Compose xoá `CMD` của image khi đặt `entrypoint`.
- Trong container `db`, kết nối tới `127.0.0.1` là `trust` theo `pg_hba.conf` mặc định của image postgres: kiểm mật khẩu phải đi qua mạng của project (`psql -h db` từ container khác).
- `docker run vstrain-worker:prod` cần `vendor/` mount ở `/srv/vendor` như service `worker`: registry đọc workflow ở đó ngay khi nạp.
- Trên Docker Desktop, request từ máy tới nginx của project `vstrain-prodthu` mang địa chỉ gateway `172.24.0.1`; mỗi project có gateway riêng. Runbook bảo đọc địa chỉ thật trong log, không đoán.
- Image nền ghim digest không tự nhận bản vá; đổi bản là một lần nâng cấp (`docs/VAN-HANH.md`, mục "Hạn chế").
- `thu_prod.sh` nhận đường dẫn kiểu `D:/…`: lệnh docker chạy với `MSYS_NO_PATHCONV=1`, nên `/d/…` không được đổi và Compose không tìm thấy tệp env.
