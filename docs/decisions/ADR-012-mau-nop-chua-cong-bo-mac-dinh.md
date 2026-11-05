# ADR-012: Mẫu nộp chưa công bố cho tới khi phòng xét nghiệm công bố nó

## Status
Accepted

## Date
2026-10-27

## Context
Tới Phase 37, mẫu nộp đạt kiểm tra là công khai ngay: ai mở cây cũng thấy tip tạm, tên, ngày lấy mẫu và tỉnh của nó, và nó vào lần dựng cây kế tiếp (ADR-009, `SPEC-submission.md`). Phòng xét nghiệm thường phải giữ kết quả cho tới khi được phép công bố (báo cáo cho cơ quan quản lý trước, hay chờ bài báo). Báo cáo đồ án xếp điều này là chỗ yếu lớn nhất khi đưa ứng dụng cho một phòng xét nghiệm dùng.

`sample.status` đang mang hai nghĩa: kết quả kiểm tra (`received`, `accepted`, `rejected`) và lệnh ẩn của admin (`hidden`). Mọi chỗ công khai (API mẫu, tip tạm, FASTA, chọn mẫu cho build, câu trả lời về chuỗi giống hệt) kiểm `status = 'accepted'`, và mọi chỗ gắn tạm cũng vậy.

## Decision
1. **Mẫu nộp mặc định chưa công bố.** Form có lựa chọn "Công bố ngay khi đạt kiểm tra", không chọn sẵn. Người nộp hoặc admin công bố sau bằng một nút; không có lịch tự công bố. Người dùng chốt ba điều này ngày 2026-10-27.
2. **Biểu diễn bằng cột `sample.published_at`** (rỗng là chưa công bố), không bằng một giá trị `status` mới. "Chưa công bố" trực giao với kết quả kiểm tra và với lệnh ẩn: mẫu chưa công bố vẫn được kiểm tra, vẫn được gắn tạm, vẫn bị ẩn được, vẫn sửa được. Giữ `status` cho hai nghĩa cũ thì việc gắn tạm, ẩn, sửa không đổi; chỉ các chỗ công khai thêm một điều kiện. Cột có mặc định `now()`, nên bản ghi GenBank và mẫu có trước luôn công khai.
3. **Một điều kiện công khai duy nhất** (ở `app/samples/queries.py`; từ Phase 53 là `is_public()`, `public_sample()`, `public_or()`), dùng ở mọi chỗ người khác có thể thấy một mẫu.
4. **Mẫu chưa công bố vẫn được gắn tạm**, và người nộp (đã đăng nhập) cùng admin thấy tip của nó qua `GET /api/datasets/{slug}/placements?scope=mine`. Giá trị chính của việc nộp (biết ngay mẫu rơi vào đâu trên cây) vẫn còn khi chưa công bố.
5. **Không rút công bố.** Mẫu đã vào một build nằm trong file bất biến của build đó tới lần dựng kế tiếp (ADR-009), và người khác có thể đã tải file về. Hệ thống không hứa được việc rút lại nên không đưa ra; admin vẫn ẩn được mẫu khi khẩn cấp.

## Consequences
- Mẫu chưa công bố không bao giờ vào build. Thêm cột không đổi tập mẫu được chọn của dữ liệu có sẵn: hash đầu vào của 12 dataset với điều kiện mới và cũ y hệt nhau trên cùng dữ liệu.
- Mẫu chưa công bố vẫn chiếm chỗ trong trần mẫu tạm của một build (`max_placements_per_build`, 2.000). Một phòng khác chỉ biết được khi build đã đầy, và khi đó chỉ biết là có ít nhất từng ấy mẫu tạm, không biết của ai. (Phase 58 sửa: trần tính theo phòng, `max_placements_per_lab`; mẫu của phòng khác không chiếm chỗ của phòng này. Người được thấy mẫu chưa công bố là mọi người của phòng đã nộp: `specs/SPEC-quyen-lab.md`.)
- Hai phòng nộp cùng một chuỗi khi mẫu của phòng trước chưa công bố thì phòng sau không được hỏi lại (như trước với mẫu chưa kiểm tra xong): nói rằng chuỗi giống hệt là để lộ mẫu đó.
- Lùi migration `0016` bị từ chối khi còn mẫu chưa công bố: schema cũ sẽ làm chúng công khai.
- Ảnh hưởng tới ADR-009: mẫu "đạt kiểm tra mà chưa gắn được vẫn công khai" nay chỉ đúng với mẫu đã công bố.
