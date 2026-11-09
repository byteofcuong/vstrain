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
