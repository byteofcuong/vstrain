# ADR-014: Sản phẩm mang tên VStrain; database và dữ liệu giữ tên cũ

## Status
Accepted

## Date
2026-10-28

## Context
Từ mốc M0 sản phẩm dùng tên tạm "VietStrain" (`SPEC.md`, mục câu hỏi mở). Repo trên GitHub đã tên `vstrain`. Tên cũ có ở 66 file: chữ người dùng thấy, tên trong mã, và tên của database, project Docker Compose, volume dữ liệu, file sao lưu.

## Decision
1. Tên hiển thị là **VStrain**; trong mã viết `vstrain` (hook debug, sự kiện, header, khoá localStorage, tên package, image Docker, thư mục cấu hình nginx, chứng chỉ dev). Người dùng chọn ngày 2026-10-28.
2. **Giữ tên cũ** cho user, mật khẩu, tên database PostgreSQL; tên project Compose; service `backup` và tên file dump; database của test; tên package trong `frontend/package.json` và `backend/pyproject.toml` (người dùng không đổi hai file này).
3. Khoá localStorage cũ được đọc khi chưa có khoá mới.

## Consequences
- Đổi tên project Compose hay tên database thì Docker tạo volume mới và rỗng: phải dump rồi khôi phục khoảng 95 nghìn mẫu cùng các build, và sửa lớp chặn khôi phục của `restore.sh` (`SPEC-operations.md`, H8–H11), thứ đã từng ghi đè database phát triển khi test sai (P22). Người dùng không thấy các tên này, nên cái giá không đáng.
- Người đọc mã sẽ thấy hai tên: `vstrain` cho phần mềm, tên cũ cho dữ liệu. `src/name.test.ts` khoá ranh giới đó.
- Image cũ được gắn tag mới bằng `docker tag`, không phải build lại; venv `/opt/vstrain` của image worker có ở lần build sau.
