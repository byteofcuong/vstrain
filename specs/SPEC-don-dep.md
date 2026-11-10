# Dọn mã, đổi tên database, khoá thư viện, sửa tài liệu (Phase 65)

Plan: `PLAN-P51-P65-CAI-TIEN.md`, P65 (review 2026-11-17: Đ5, Đ6, các mục nhỏ của H; mục 1 và 5 về tài liệu). Phase cuối của plan.

## Objective

Bốn phần, mỗi phần một commit.

**A. Thư viện**
- Audit của P64 còn hai lỗ hổng trong công cụ phát triển: `pytest` 8.4.2 (PYSEC-2026-1845) và `minimatch` (qua eslint).
- Backend chỉ ghim gói trực tiếp, nên build lại image có thể kéo gói phụ thuộc khác.
- Người dùng chọn: nâng cả hai, và thêm file khoá có hash bằng `pip-compile`.

**B. Tên database**
- Sản phẩm đã đổi tên VStrain ở P45 (ADR-014), nhưng database, user, project Compose và file sao lưu vẫn mang tên cũ `vietstrain`.
- Người dùng chọn đổi thành `vstrain`.

**C. Mã**
- Đ5: vòng phụ thuộc giữa các gói `jobs ↔ build` và `jobs ↔ submissions`.
- Đ6: `DatasetView.tsx` và `TreeCanvas.tsx` mỗi file hơn 1.000 dòng.
- Mục nhỏ của H: `pathogen` của `dataset_def` và `sample` là chuỗi tự do, không có ràng buộc.

**D. Tài liệu**
- Mục 1 của review: sáu khẳng định không đứng vững, và câu chuyện "giải năm vấn đề".
- Mục 5: các so sánh không công bằng với Nextstrain.
- Hai phép đo còn thiếu: Auspice trên cây DENV1 thật, và Nextclade CLI làm baseline thứ hai cho tiêu chí 1.
- Ba cái giá của build focal đo ở P62a; đề xuất gửi upstream (chỉ ghi, không gửi PR).

## Thiết kế

**A.**
- `requirements-dev.txt` ghim `pytest==9.0.3`.
- `pip-compile --generate-hashes`, chạy trong container Python 3.11, phiên bản thấp hơn trong hai image, sinh hai file:
  - `requirements.lock` từ `requirements.txt`;
  - `requirements-dev.lock` từ cả hai file.
- Dockerfile và CI cài bằng `pip install --require-hashes -r …lock`. `requirements*.txt` vẫn là chỗ khai gói trực tiếp; cập nhật thì sửa nó rồi chạy lại lệnh compile (README).
- Frontend: `npm audit fix` chỉ đổi `package-lock.json`.

**B.**
- User, database và project Compose của máy phát triển đổi thành `vstrain`; file sao lưu thành `vstrain-YYYYMMDD.dump`; database phụ thành `vstrain_test` và `vstrain_restore`.
- Database phát triển được đổi tên tại chỗ, không dump rồi nạp lại, theo các bước:
  1. `pg_dump`;
  2. dừng các service ghi;
  3. một role tạm làm `ALTER ROLE … RENAME`, `ALTER DATABASE … RENAME`;
  4. đặt lại mật khẩu;
  5. chép volume `vietstrain_pgdata` sang `vstrain_pgdata`;
  6. khôi phục `drill`.
- Volume cũ được giữ tới khi người dùng cho xoá (đã xoá sau phase).
- `name.test.ts` bỏ các mẫu cho phép tên cũ. Từ đó tên cũ chỉ còn được nhắc trong tài liệu lịch sử, ADR-014 và hướng dẫn chuyển bản cài cũ.

**C.**
- Tách phần lịch ra gói `app/scheduling`, tách nhật ký hành động ra `app/audit`, để không còn vòng `jobs ↔ build` và `jobs ↔ submissions`. Có test quét import để giữ điều đó.
- Tách `DatasetView.tsx` và `TreeCanvas.tsx` theo phần việc, không đổi hành vi.
- Thêm bảng `pathogen` (mã, tên), khoá ngoại từ `dataset_def.pathogen` và `sample.pathogen`. `init-db` nạp bảng này từ registry.
- Script mutation cũ ở `do-dac/` mất chuỗi tìm khi module dời. Đây là rủi ro đã biết của plan: chúng là bằng chứng của các phase cũ, không chạy lại.

**D.**
- Sửa `SPEC.md`, `docs/KET-QUA.md`, `KHOANG-CACH-VOI-NEXTSTRAIN.md`, `SPEC-parity.md`, docstring `scheduling/schedule.py` (trước phần C: `jobs/schedule.py`).
- Đo hai phép còn thiếu, ghi vào `KET-QUA.md`.
- Sửa báo cáo đồ án và báo cáo kỹ thuật (chương 5 và 11) bằng script. Phần hậu xử lý Word do người dùng chạy.

## Tiêu chí nghiệm thu

| ID | Tiêu chí | Kiểm |
|---|---|---|
| Z1 | `pip-audit` trên hai file khoá: 0 lỗ hổng; `npm audit`: 0 lỗ hổng | chạy thật |
| Z2 | Hai image build từ file khoá có hash; `pip check` sạch; mọi bộ test qua với pytest 9 | build, pytest, CI |
| Z3 | Database phát triển tên `vstrain`, số dòng mọi bảng y hệt trước khi đổi; `drill` khớp | `backup.sh compare`, `drill` |
| Z4 | Không còn `vietstrain` trong mã, cấu hình, test (trừ chỗ được ghi rõ); `name.test.ts` chặn | vitest |
| Z5 | Không còn vòng import giữa các gói của `app/`; test quét import | pytest |
| Z6 | `DatasetView.tsx`, `TreeCanvas.tsx` mỗi file dưới 600 dòng; hành vi không đổi | vitest, e2e |
| Z7 | `dataset_def.pathogen`, `sample.pathogen` có khoá ngoại; migration có downgrade | pytest, `test_migrations.py` |
| Z8 | Sáu khẳng định của mục 1 và sáu so sánh của mục 5 được sửa, mỗi chỗ ghi nguồn | đọc lại, bảng đối chiếu |
| Z9 | Đo Auspice trên DENV1 thật và Nextclade CLI cho tiêu chí 1; ghi vào `KET-QUA.md` | đo thật |
| Z10 | Mọi bộ test qua; mutation cho phần mã mới; CI xanh | pytest, vitest, e2e, CI |

## Kết quả

| ID | Kết quả |
|---|---|
| Z1 | `pip-audit` trên `requirements.lock` và `requirements-dev.lock`: 0 lỗ hổng. `npm audit`: 0 lỗ hổng (`minimatch` 11.0.9 qua `npm audit fix`) |
| Z2 | Hai image cài từ file khoá với `--require-hashes`; `pip check` sạch; pytest 9.0.3 không làm hỏng test nào; CI xanh |
| Z3 | Database phát triển tên `vstrain`: số dòng của 22 bảng y hệt trước khi đổi; `drill` khớp; bản sao lưu đầu tiên `vstrain-20261122.dump` |
| Z4 | `name.test.ts` chỉ còn cho tên gói cũ; quét thêm `deploy/**/*.{py,example}` và `.github/**/*.yml`; mutant đưa tên cũ vào `config.py` bị bắt |
| Z5 | `tests/test_architecture.py`: không vòng import nào giữa các gói của `app/` (Tarjan), `app.jobs` chỉ import tầng nền và chính nó |
| Z6 | `DatasetView.tsx` 137 dòng, `OpenDataset.tsx` 582, `TreeCanvas.tsx` 592; `size.test.ts` giữ dưới 600; e2e không đổi |
| Z7 | Bảng `pathogen` (migration 0025, có downgrade), khoá ngoại `fk_sample_pathogen_pathogen`, `fk_dataset_def_pathogen_pathogen`; `init-db` ghi tên từ registry trước dataset; database phát triển đã lên (sao lưu `backups/db/vstrain-truoc-p65c-20261122.dump`) |
| Z8 | Bảng đối chiếu dưới |
| Z9 | `docs/KET-QUA.md`, mục "Đọc lại sau review": Nextclade chạy tay 0,36 giây mỗi genome trên cây DENV1 1.733 tip; Auspice trên cùng cây 1,29 giây tới khi hiện, 1.173–2.767 ms main thread mỗi thao tác (VStrain 0,31 giây, 22–47 ms) |
| Z10 | Xem "Kiểm chứng" |

**Z8, đối chiếu với review 2026-11-17:**

| Mục của review | Chỗ sửa |
|---|---|
| Mục 1, khẳng định 1: "năm vấn đề đều được xử lý", tiêu chí 2 còn nguyên | `SPEC.md` (Objective, dòng tiêu chí 2) |
| Mục 1, khẳng định 2: "ngưỡng không được sửa sau khi đo" | `docs/KET-QUA.md`, đoạn mở đầu |
| Mục 1, khẳng định 3: baseline 4c có hai định nghĩa | `SPEC.md` (dòng 4c), `docs/KET-QUA.md` (Đọc lại sau review) |
| Mục 1, khẳng định 4: "tip tạm hiện công khai" | `docs/KET-QUA.md`, bảng tổng hợp |
| Mục 1, khẳng định 5: KHOANG-CACH dòng 12 thiếu clock, animation | `do-dac/bao-cao/KHOANG-CACH-VOI-NEXTSTRAIN.md` (ngoài repo) |
| Mục 1, khẳng định 6: lời hứa ở `i18n.ts:554` | Đã sửa ở Phase 52 (`specs/SPEC-mau-nop-vao-cay.md`) |
| Mục 5, so sánh 1: tiêu chí 4 | `docs/KET-QUA.md` (Đọc lại sau review) |
| Mục 5, so sánh 2: baseline tiêu chí 1 phải là Nextclade | `docs/KET-QUA.md` (đo mới), `SPEC.md` (dòng tiêu chí 1) |
| Mục 5, so sánh 3: lịch "dựng lại dù dữ liệu không đổi" | `docs/KET-QUA.md` (bảng bổ sung), docstring `app/scheduling/schedule.py`, `specs/SPEC-parity.md` T4, T5 |
| Mục 5, so sánh 4: báo cáo kỹ thuật chương 11 về Nextclade Web | `bao-cao-ky-thuat/noi-dung/11-nop-mau.js` (ngoài repo); chương 5 vốn viết đúng |
| Mục 5, so sánh 5: tiêu chí 3 chỉ đo ở 35 nghìn tip | `docs/KET-QUA.md`: bảng 1–35 nghìn tip và đo mới trên DENV1 thật |
| Mục 5, so sánh 6: điều kiện của tiêu chí 5, 5b | `docs/KET-QUA.md` (Đọc lại sau review) |

Báo cáo đồ án (bản đầy đủ và bản gọn) sửa theo cùng nguồn bằng `ban-chuyen-nghiep/p65_bao_cao.py` (ngoài repo): chương 5,
6, 7 (mục mới "Đọc lại sau review", ba bảng), 10.

## Điều cần biết

- Một mầm bệnh mới phải có dòng trong bảng `pathogen` trước khi có mẫu hay dataset: `init-db` làm việc đó từ registry.
  Test, script hay e2e chèn dataset của một mầm bệnh không có `pathogen.toml` phải tự thêm dòng (`tests/support.py:
  add_pathogen`, `e2e/operations.mjs: createUnbuildableDataset`). Database tạo mới bằng `schema.upgrade` mà không chạy
  `init-db` thì bảng rỗng.
- Bỏ một mầm bệnh khỏi registry không xoá dòng của nó; khoá ngoại `RESTRICT` chặn xoá khi còn mẫu hay dataset.
- Worker chạy bằng `python -m app.scheduling.worker` (trước: `app.jobs.worker`). Script ở `do-dac/` của các phase cũ
  dùng đường dẫn module cũ; chúng là bằng chứng lịch sử, không chạy lại.
- Số đo Auspice của Phase 65 chạy `auspice view` trong image worker; máy lúc đo chậm hơn giai đoạn đầu (cây tổng hợp
  1 nghìn tip 0,75 so với 0,37 giây), nên chỉ so với VStrain đo cùng buổi.
- Volume `vietstrain_pgdata`, `vietstrain_work` và các bản dump tên cũ đã xoá sau khi kiểm bản mới (người dùng cho phép).

## Kiểm chứng

- pytest api 1.722 passed / 24 skipped, worker 1.746 passed (pytest 9.0.3); `ruff check`, `ruff format --check` sạch.
- vitest 835; `npm run typecheck`, `npm run lint` sạch.
- `npm run e2e` 158 passed / 1 skipped (sau khi tách `DatasetView`, `TreeCanvas`); `npm run e2e:web` 167 passed /
  1 skipped (mã cuối, có migration 0025).
- `deploy/backup/test-backup.sh` 143/0 sau khi đổi tên.
- Mutation 10/10 (`do-dac/scripts/mutation/mutants_p65.py`, `mutants_p65_list.py`): cảnh báo sao lưu, tên cũ, hai vòng
  import, cỡ file, ghi tên mầm bệnh, `init-db`, migration, khoá ngoại của model, hook áp trạng thái từ link.
- Không mời reviewer: phần C đổi chỗ mã và thêm một bảng tra cứu (có downgrade, sao lưu trước khi lên); phần B đã diễn
  tập khôi phục và so số dòng.
