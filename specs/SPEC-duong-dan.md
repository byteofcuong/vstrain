# Đường dẫn của các trang, trang bộ dữ liệu gom theo mầm bệnh (Phase 44)

Plan: `do-dac/bao-cao/PLAN-P44-DUONG-DAN.md`. Quyết định: `docs/decisions/ADR-013-dinh-tuyen-bang-duong-dan.md`.

Từ Phase 60, đường dẫn của mỗi cây khai trong `pathogen.toml`, không ghép từ ba trường của workflow nữa. Sởi chuyển sang `/measles/n450`, SARS-CoV-2 sang `/sars-cov-2/vietnam`, còn link cũ vẫn mở được. Xem `SPEC-duong-dan-mam-benh.md` và ADR-015. Bảng dưới đây ghi đường dẫn như lúc Phase 44.

## Objective

Mỗi trang có một đường dẫn thật, như nextstrain.org: `/dengue/denv1/genome?c=country` thay cho `/#/d/dengue-denv1?c=country`. Đường dẫn mở thẳng được, tải lại được, gửi cho người khác được; link `#/…` cũ vẫn chạy. Trang "Bộ dữ liệu" gom các cây của một mầm bệnh thành một bảng serotype × gen, thay cho mười dòng dengue gần trùng tên. API không đổi; tham số sau `?` không đổi (`state/view.ts`, tên của Auspice).

## Đường dẫn

| Trang | Cũ | Mới |
|---|---|---|
| Danh sách | `/#/` | `/` |
| Cây | `/#/d/dengue-denv1[/t/S…][?…]` | `/dengue/denv1/genome[/t/S…][?…]` |
| | `/#/d/dengue-denv1-e` | `/dengue/denv1/e` |
| | `/#/d/measles-n450` | `/measles/global/n450` |
| | `/#/d/sars-cov-2-vietnam` | `/sars-cov-2/vietnam/genome` |
| Đăng nhập, nộp mẫu, mẫu của tôi, sửa mẫu, tài khoản | `/#/login`, `/#/submit`, `/#/mine`, `/#/mine/S…/edit`, `/#/account` | bỏ `/#` |
| Quản trị | `/#/admin/jobs` (và `datasets`, `places`, `users`) | `/admin/jobs` |

- Đường dẫn của một cây luôn là `/<pathogen>/<serotype>/<gene>` (gen viết thường), lấy từ ba trường cùng tên của `/api/datasets`. Thêm cây mới không đổi đường dẫn của cây cũ.
- Đường dẫn ngắn mở cây đầu tiên khớp theo thứ tự của API, rồi thay địa chỉ bằng đường dẫn đầy đủ (không thêm bước vào lịch sử): `/dengue` → `/dengue/all/genome`, `/dengue/denv1` → `/dengue/denv1/genome`.
- Đoạn đầu dành riêng, không bao giờ là mầm bệnh: `login`, `submit`, `mine`, `account`, `admin`, `api`, `builds`, `assets`.
- Link cũ: phần `#/…` được đổi sang đường dẫn mới, giữ nguyên phần sau `?`. Với `#/d/<slug>` trang phải hỏi API dataset đó thuộc mầm bệnh, serotype, gen nào, rồi mới thay địa chỉ.
- Đường dẫn không ứng với trang nào: trang "Không có trang này". Đường dẫn có dạng của một cây mà không có cây đó: "Không có bộ dữ liệu này" (đã có).

## Thiết kế

- **Router** (`src/route.ts`): `parseRoute(pathname, search, hash)`, `datasetPath`, `resolveDataset`, `legacyPath`, `navigate(to, { replace })` (History API, phát sự kiện `vstrain:navigate`). `App.tsx` nghe sự kiện đó và `popstate`. Không dùng thư viện định tuyến.
- **Link** (`components/Link.tsx`): thẻ `<a>` thường (mở tab mới, chép địa chỉ vẫn được); bấm chuột trái không kèm phím thì chuyển trang không tải lại.
- **Trang cây**: ghi trạng thái xem lên đường dẫn đầy đủ bằng `replaceState` như trước (không chuyển trang, không vẽ lại).
- **nginx**: trả `index.html` cho đường dẫn có dạng một trang của ứng dụng (danh sách cố định cộng dạng của một cây, trừ đoạn đầu dành riêng); mọi đường dẫn khác vẫn 404 như trước.
- **Trang danh sách** (`src/catalogue.ts`, `components/DatasetList.tsx`): mỗi mầm bệnh một khối. Có hơn một serotype hay hơn một gen thì là bảng: hàng là serotype ("Gộp các serotype", "DENV1"…), cột là gen ("Cả bộ gen", "Gen E"), ô là số mẫu và ngày dựng, hoặc "Chưa có bản dựng". Chỉ một cây thì là một dòng mang tên cây.
- **Chọn dataset trong viewer**: ô chọn theo mầm bệnh và serotype; cạnh đó nút "Cả bộ gen / Gen E" khi nhóm có hơn một gen. Đổi cây vẫn giữ cách tô màu nếu cây mới có cột đó.

## Tiêu chí nghiệm thu

| ID | Tiêu chí | Kiểm |
|---|---|---|
| D1 | Mỗi trang có đường dẫn như bảng; đường dẫn của 12 dataset khác nhau | vitest `route.test.ts` + e2e |
| D2 | Mở thẳng và tải lại `/dengue/denv1/genome?c=country&f_country=Vietnam` qua nginx ra đúng góc nhìn | e2e `routes.spec.ts` |
| D3 | Link cũ `/#/d/dengue-denv1?…`, `/#/d/…/t/S…`, `/#/mine`, `/#/admin/jobs` chuyển sang đường dẫn mới, giữ phần sau `?` | vitest + e2e |
| D4 | `/dengue` → `/dengue/all/genome`, `/dengue/denv1` → `/dengue/denv1/genome`; Back không quay về đường dẫn ngắn | vitest + e2e |
| D5 | Bấm link trong ứng dụng không tải lại trang; Back, Forward giữa danh sách và cây đúng | e2e |
| D6 | Đường dẫn không có trang → "Không có trang này"; dạng cây mà không có cây → "Không có bộ dữ liệu này" | e2e |
| D7 | nginx: các trang trả `index.html` (200, `no-cache`, `nosniff`); `/.env`, `/index.html`, `/assets/khong-co.js`, `/builds/dengue-denv1/` vẫn 404 | e2e `deploy.spec.ts` |
| D8 | Trang danh sách: dengue là bảng 5 × 2, sởi và SARS-CoV-2 mỗi cái một dòng; bấm DENV1, Gen E mở `/dengue/denv1/e` | vitest `catalogue.test.ts` + e2e |
| D9 | Chọn dataset trong viewer theo serotype và gen, giữ cách tô màu | e2e `frame.spec.ts` |
| D10 | Mọi e2e cũ qua với đường dẫn mới; "Sao chép liên kết" chép đường dẫn mới; mutation đủ; ảnh 1280, 390 px | `npm run e2e`, `e2e:web`, script |

## Kết quả (2026-10-28)

| ID | Kết quả |
|---|---|
| D1 | đạt: `route.test.ts`; đường dẫn của 12 dataset khác nhau |
| D2 | đạt qua nginx (`routes.spec.ts`): mở thẳng và tải lại giữ bộ lọc, cách tô màu |
| D3 | đạt: `/#/d/dengue-denv1?c=region` thành `/dengue/denv1/genome?c=region` (ảnh, `ket-qua.json`); `/#/mine`, `/#/admin/jobs` trong `routes.spec.ts`; link cũ có `/t/S…` trong `route.test.ts` |
| D4 | đạt: `/dengue` thành `/dengue/all/genome`, `/dengue/denv3` thành `/dengue/denv3/genome`, bằng `replaceState` |
| D4 (Phase 51) | đường dẫn ngắn ưu tiên cây đã có bản dựng; không cây khớp nào có bản dựng thì vẫn là cây đầu tiên khớp. Trên stack e2e chỉ DENV1 có cây, nên `/dengue` mở `/dengue/denv1/genome` (vitest `route.test.ts`) |
| D5 | đạt: dấu đặt trên `window` còn sau khi bấm link; Back, Forward đúng |
| D6 | đạt: `/dengue/denv9` báo "Không có bộ dữ liệu này"; đường dẫn khác dạng nginx trả 404 |
| D7 | đạt (`deploy.spec.ts`) |
| D8 | đạt: bảng 5 × 2 cho dengue, một dòng cho sởi và SARS-CoV-2; ở 390 px trang không cuộn ngang |
| D9 | đạt (`frame.spec.ts`): đổi DENV1 sang DENV2 giữ `?c=country` và giữ gen |
| D10 | đạt: `npm run e2e` 121 passed (114 cũ cộng 7 mới), `npm run e2e:web` 130 passed (122 cũ cộng 8 mới), cả hai với `--workers=1`; mutation 14/14 bị bắt (`do-dac/scripts/mutation/mutants_p44.py`); ảnh `do-dac/results/P44-duong-dan/anh/` |

Test cũ phải sửa: mọi đường dẫn `#/…` trong e2e đổi sang đường dẫn mới (helper `TREE` ở `e2e/support.ts`); danh sách 404 của `deploy.spec.ts` bỏ `/khong-co` (nay là một đường dẫn có dạng cây, xem ADR-013) và bỏ `/api` (nginx trả 301 sang `/api/` từ trước P44). Các đặc tả của phase trước vẫn ghi `#/login`, `#/mine`, `#/admin/…` như lúc viết; link đó vẫn mở được nhờ chuyển hướng.

## Điều cần biết

- Xem ảnh tìm ra một lỗi e2e chưa kiểm: ô "1.705 mẫu · 26 thg 10, 2026" không xuống dòng làm bảng dengue tràn 94 px ở 390 px. Nay ô xuống dòng được giữa số mẫu và ngày (`.catalogue__part`), có test ở `viewer.spec.ts`.
- Link cũ `#/d/<slug>` chỉ đổi được sau khi biết dataset, nên DatasetView đổi địa chỉ (giữ phần sau `?`); các trang khác đổi ngay ở `App.tsx`.
- Ghi trạng thái xem lên đường dẫn vẫn dùng `replaceState` và không phát `vstrain:navigate`: phát sự kiện thì `App` dựng lại trang cây ở mỗi lần đổi bộ lọc.
- Ô chọn của `DatasetPicker` ẩn nhãn bằng `.dataset-picker > label`; viết không có `>` thì nhãn của nút "Cả bộ gen / Gen E" cũng bị ẩn.
