# ADR-013: Các trang định tuyến bằng đường dẫn, cây có đường dẫn theo mầm bệnh, serotype, gen

## Status
Accepted. Mục 2 được thay bằng ADR-015 (Phase 60): đường dẫn của mỗi cây khai trong `pathogen.toml`.

## Date
2026-10-28

## Context
Từ mốc M3 các trang định tuyến bằng phần sau dấu `#` (`/#/d/dengue-denv1?c=country`): một trang HTML duy nhất, nginx không cần biết đường dẫn nào. Cách đó chạy được nhưng link khó đọc, khác hẳn nextstrain.org (`/dengue/denv1/genome?c=country`), và đặt slug nội bộ (`dengue-denv1-e`) vào link người dùng gửi nhau. API đã theo REST và không đổi.

## Decision
1. **Định tuyến bằng History API, tự viết** (`src/route.ts`, `components/Link.tsx`): `pushState`, `replaceState`, `popstate`. Không dùng react-router (chưa được duyệt; ứng dụng chỉ có chín loại trang).
2. **Đường dẫn của cây là `/<pathogen>/<serotype>/<gene>`**, lấy từ ba trường mà dataset đã có, không từ slug. Người dùng chọn dạng ba đoạn cố định (2026-10-28) thay vì rút gọn theo từng mầm bệnh: không phải khai thêm gì cho mỗi cây, và thêm cây mới không đổi đường dẫn của cây cũ. Đường dẫn ngắn (`/dengue`, `/dengue/denv1`) mở cây đầu tiên khớp, như nextstrain.org.
3. **nginx trả `index.html` cho đường dẫn có dạng một trang**, theo hai regex (các trang cố định; dạng của một cây trừ đoạn đầu dành riêng). Mọi đường dẫn khác vẫn 404.
4. **Link `#/…` cũ được chuyển**: trang đọc phần `#`, thay địa chỉ bằng đường dẫn mới, giữ phần sau `?`.

## Consequences
- nginx không biết danh sách dataset (không viết cứng tên mầm bệnh, giữ cách làm của P36b), nên một đường dẫn có dạng của một cây mà không có cây đó (`/khong-co`) nhận trang ứng dụng (200), và trang báo không có. Các đường dẫn khác dạng vẫn 404.
- Tên đầu tiên của đường dẫn không được trùng một trang của ứng dụng: `login`, `submit`, `mine`, `account`, `admin`, `api`, `builds`, `assets` không bao giờ là tên mầm bệnh.
- Mọi URL tài nguyên của frontend phải tuyệt đối (bắt đầu bằng `/`): đường dẫn tương đối sẽ tính từ `/dengue/denv1/`.
- Link cũ trong báo cáo, script đo và lịch sử trình duyệt vẫn mở được.
