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
- Volume cũ được giữ tới khi người dùng cho xoá.
- `name.test.ts` bỏ các mẫu cho phép tên cũ. Từ đó tên cũ chỉ còn được nhắc trong tài liệu lịch sử, ADR-014 và hướng dẫn chuyển bản cài cũ.

**C.**
- Tách phần lịch ra gói `app/scheduling`, tách nhật ký hành động ra `app/audit`, để không còn vòng `jobs ↔ build` và `jobs ↔ submissions`. Có test quét import để giữ điều đó.
- Tách `DatasetView.tsx` và `TreeCanvas.tsx` theo phần việc, không đổi hành vi.
- Thêm bảng `pathogen` (mã, tên), khoá ngoại từ `dataset_def.pathogen` và `sample.pathogen`. `init-db` nạp bảng này từ registry.
- Script mutation cũ ở `do-dac/` mất chuỗi tìm khi module dời. Đây là rủi ro đã biết của plan: chúng là bằng chứng của các phase cũ, không chạy lại.

**D.**
- Sửa `SPEC.md`, `docs/KET-QUA.md`, `KHOANG-CACH-VOI-NEXTSTRAIN.md`, `SPEC-parity.md`, docstring `jobs/schedule.py`.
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
