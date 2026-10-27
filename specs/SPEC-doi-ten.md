# Đổi tên sản phẩm sang VStrain (Phase 45)

Quyết định: `docs/decisions/ADR-014-ten-vstrain.md`.

## Objective

Tên tạm cũ của sản phẩm được thay bằng **VStrain**, trùng tên repo `byteofcuong/vstrain`. Người dùng chọn (2026-10-28) đổi tên hiển thị và tên trong mã, giữ tên của database và dữ liệu.

## Phạm vi

| Loại | Chỗ | Tên mới |
|---|---|---|
| Hiển thị | thanh trên (`appName` của `i18n.ts`), `<title>` của `index.html`, tiêu đề của API (`main.py`), mô tả của CLI (`cli.py`), dòng ghi nguồn của ảnh SVG tải về (`DownloadPanel.tsx`), README, `SPEC.md`, `tasks/plan.md`, `tasks/todo.md` | `VStrain` |
| Tên file tải về | `vstrain_<slug>_<ngày publish>_<loại>.<đuôi>` | `vstrain_` |
| Mã | hook debug `window.__vstrain`; performance mark `vstrain:first-frame`, `vstrain:first-frame-presented`; sự kiện `vstrain:navigate`; header `X-Requested-With: vstrain`; khoá localStorage `vstrain.lang`, `vstrain.sidebar`; image `vstrain-api`, `vstrain-worker`; venv `/opt/vstrain` của image worker; thư mục `/etc/nginx/vstrain` và chứng chỉ dev `vstrain.crt`, `vstrain.key` | `vstrain` |

**Giữ tên cũ** (đổi thì phải chuyển dữ liệu sang volume mới; xem ADR-014):
- user, mật khẩu và tên database của PostgreSQL, URL database mặc định (`config.py`);
- tên project của Docker Compose (tên volume dữ liệu);
- database của test (`*_test`, `*_restore`, `*_old`…);
- service `backup` (`deploy/backup/*`, thư mục mount `/opt/…`, tên file dump);
- tiền tố biến môi trường `VS_`, cookie `vs_session`;
- `name` của `frontend/package.json`, `package-lock.json` và `backend/pyproject.toml` (người dùng không đổi ba file này).

Khoá localStorage cũ vẫn được đọc khi chưa có khoá mới, để người dùng không mất ngôn ngữ đã chọn.

## Tiêu chí nghiệm thu

| ID | Tiêu chí | Kiểm |
|---|---|---|
| R1 | Tên hiển thị cũ không còn ở file nào được track, trừ ADR-014, đặc tả này và `tasks/todo.md`. Trong mã (backend, frontend, deploy), tên viết thường cũ chỉ còn ở các dạng trong danh sách "Giữ tên cũ" | vitest `src/name.test.ts` |
| R2 | Thanh trên, tiêu đề tab, ảnh SVG tải về ghi "VStrain"; tên file tải về bắt đầu bằng `vstrain_` | vitest, e2e `download.spec.ts`, ảnh |
| R3 | Ngôn ngữ và trạng thái thanh bên đã lưu dưới khoá cũ vẫn được dùng | vitest `state/storage.test.ts` |
| R4 | `npm run e2e`, `npm run e2e:web`, `npm run e2e:https` qua; pytest api và worker qua | lệnh |

## Kết quả (2026-10-28)

| ID | Kết quả |
|---|---|
| R1 | đạt: `src/name.test.ts` quét mã của backend, frontend, deploy và tài liệu của repo; 54 file đổi bằng một script có kiểm số lần thay |
| R2 | đạt: tiêu đề tab "VStrain: Giám sát bộ gen mầm bệnh cho Việt Nam", thanh trên "VStrain" ở 1280 và 390 px (`do-dac/results/P45-doi-ten/anh/ket-qua.json`); tên file tải về `vstrain_…` (`download.spec.ts`) |
| R3 | đạt (`src/state/storage.test.ts`) |
| R4 | `npm test` 658 passed; `npm run e2e` 121 passed; `npm run e2e:web` 130 passed; `npm run e2e:https` 3 passed; pytest api 1.231 passed, 15 skipped; worker 1.246 passed; `ruff` sạch |

Mutation: 7/7 bị bắt (`do-dac/scripts/mutation/mutants_p45.py`).

## Điều cần biết

- Image cũ được gắn tag mới (`docker tag vietstrain-api vstrain-api`, cùng cho worker), rồi `up -d`; không build lại. Tag cũ vẫn còn trên máy, xoá được bằng `docker rmi vietstrain-api vietstrain-worker` (chỉ gỡ tag).
- Chứng chỉ dev trong `deploy/certs/` (không vào git) phải đổi tên theo; máy khác thì chạy lại `sh deploy/make-dev-cert.sh`.
- Script đo trong `do-dac/scripts/` dùng hook debug cũng đã đổi sang `window.__vstrain`.
- Tên package (`package.json`, `pyproject.toml`) giữ nguyên vì người dùng không đổi các file đó; `name.test.ts` chấp nhận dạng này.
