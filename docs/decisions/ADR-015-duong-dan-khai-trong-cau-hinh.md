# ADR-015: Đường dẫn của mỗi cây khai trong cấu hình mầm bệnh; đường dẫn đã công bố là hợp đồng

## Status
Accepted. Thay mục 2 của ADR-013.

## Date
2026-11-21

## Context
ADR-013 (Phase 44) ghép đường dẫn của một cây từ ba trường của workflow: `/<pathogen>/<serotype>/<gene>`. Dạng đó vừa với dengue (`/dengue/denv1/genome`, như nextstrain.org), nhưng không vừa với hai mầm bệnh thêm ở Phase 29. Sởi không có serotype nên thành `/measles/global/n450`; SARS-CoV-2 chỉ có một cây nên thành `/sars-cov-2/vietnam/genome`. Lần review 2026-11-17 (I22) xếp việc này vào nhóm "quyết định khó đảo ngược, nên chốt khi còn rẻ". Hai lẽ:
- đường dẫn công khai đang gắn với tên trường của workflow, nên sửa workflow là đổi link người dùng đã gửi nhau;
- một mầm bệnh mới phải mượn tên `serotype` và `gene` cho thứ không phải serotype hay gen.

## Decision
1. **Mỗi `[[datasets]]` của `pathogen.toml` khai `url_path`** (`/measles/n450`). Đoạn đầu là `id` của mầm bệnh; sau nó là một hay hai đoạn. API trả nó ở trường trung tính `path`. Viewer, trang danh sách và "Mẫu của tôi" chỉ dùng trường này.
2. **Đường dẫn đã công bố là hợp đồng.** Đổi `url_path` thì đường dẫn cũ phải vào `old_url_paths`; API trả chúng ở `oldPaths`. Trang mở cây ở đường dẫn cũ rồi thay địa chỉ bằng đường dẫn mới, giữ `?…` và `/t/S…`.
3. **Registry kiểm, trên mọi file, rằng mỗi đường dẫn mở đúng một cây.** Không hai cây trùng đường dẫn. Không đường dẫn nào là phần đầu của đường dẫn khác. Đường dẫn cũ không trùng, và không là phần đầu của, một đường dẫn hiện hành. Sai thì tiến trình không lên.
4. **`url_path` và `old_url_paths` không nằm trong hash cấu hình**, nên đổi đường dẫn không làm dựng lại cây.
5. **Mã đơn vị hành chính trên URL** (`area=province:vn63:khanh-hoa`) giữ mã nội bộ của ADR-002 và cũng là hợp đồng. Mã nội bộ là slug của tên trong một bộ đơn vị có ngày hiệu lực, nên không đổi khi danh mục đổi. Mã chính thức của Tổng cục Thống kê chưa có trong dữ liệu. Nếu sau này thêm, `area=` nhận cả hai dạng.

## Consequences
- Dengue giữ nguyên đường dẫn của Phase 44. Sởi chuyển sang `/measles/n450`, SARS-CoV-2 sang `/sars-cov-2/vietnam`. Link cũ của hai cây này vẫn mở được.
- Thêm cây mới phải khai đường dẫn của nó; không có giá trị mặc định ghép từ trường khác. Dataset không có trong cấu hình (dataset tổng hợp của script đo, mầm bệnh đã bỏ) vẫn có đường dẫn ghép theo ADR-013 để còn mở được.
- nginx không đổi: hai regex của ADR-013 đã nhận một đến ba đoạn. Regex của `UrlPath` trong registry, `TREE` trong `route.ts` và regex của nginx phải đổi cùng nhau.
- Đường dẫn vẫn chỉ có chữ thường. `/measles/N450` như trên nextstrain.org thì nginx trả 404.
