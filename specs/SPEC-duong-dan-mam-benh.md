# Đường dẫn theo từng mầm bệnh (Phase 60)

Plan: `PLAN-P51-P65-CAI-TIEN.md`, P60 (review 2026-11-17, mục I22). Quyết định: `docs/decisions/ADR-015-duong-dan-khai-trong-cau-hinh.md`, thay mục 2 của ADR-013. Đặc tả trước: `SPEC-duong-dan.md` (Phase 44).

## Objective

Từ Phase 44, đường dẫn của một cây luôn là `/<pathogen>/<serotype>/<gene>`, ghép từ ba trường của workflow. Dạng đó đúng với dengue, nhưng sai với hai mầm bệnh còn lại: sởi không có serotype nên đường dẫn là `/measles/global/n450`, SARS-CoV-2 có một cây nên là `/sars-cov-2/vietnam/genome`. Một mầm bệnh mới sẽ phải mượn tên `serotype` và `gene` cho thứ không phải serotype hay gen, và đường dẫn công khai đổi theo mỗi lần sửa workflow.

Từ phase này, mỗi dataset khai đường dẫn của nó trong `pathogen.toml`. Đường dẫn đã công bố là hợp đồng: đổi thì khai đường dẫn cũ, và link cũ được chuyển sang đường dẫn mới, giữ trạng thái xem (`?…`) và tip đang chỉ (`/t/S…`).

## Đường dẫn

| Dataset | Đến Phase 59 | Từ Phase 60 |
|---|---|---|
| `dengue-all`, `dengue-denv1`…`4` | `/dengue/all/genome`, `/dengue/denv1/genome`… | không đổi |
| `dengue-all-e`, `dengue-denv1-e`…`4-e` | `/dengue/all/e`, `/dengue/denv1/e`… | không đổi |
| `measles-n450` | `/measles/global/n450` | `/measles/n450` (như `nextstrain.org/measles/N450`) |
| `sars-cov-2-vietnam` | `/sars-cov-2/vietnam/genome` | `/sars-cov-2/vietnam` |

- **Cấu hình:** mỗi `[[datasets]]` có `url_path` (bắt buộc) và `old_url_paths` (không bắt buộc), ví dụ `url_path = "/measles/n450"`, `old_url_paths = ["/measles/global/n450"]`. Đoạn đầu của `url_path` là `id` của mầm bệnh. Sau nó là một hoặc hai đoạn chữ thường, số, `.`, `_`, `-`; đoạn `t` không được dùng vì nó dành cho `/t/S…`. Dạng này khớp regex của nginx và `route.ts`.
- **Luật trên mọi file cấu hình** (kiểm lúc khởi động; sai thì tiến trình không lên):
  1. Không hai dataset có cùng `url_path`.
  2. Không `url_path` nào là phần đầu của `url_path` khác. Nếu `/dengue/denv1` vừa là một cây vừa là phần đầu của `/dengue/denv1/genome`, đường dẫn ngắn sẽ có hai nghĩa.
  3. Một đường dẫn cũ không trùng, và không là phần đầu của, bất kỳ `url_path` hiện hành nào. Nếu trùng, link cũ sẽ mở cây khác.
  4. Không đường dẫn cũ nào khai hai lần.
  5. Đoạn đầu không phải một tên dành riêng (`login`, `submit`, `mine`, `account`, `admin`, `api`, `builds`, `assets`).
- **Hash:** `url_path` và `old_url_paths` không làm đổi hash cấu hình (`_TREE_IRRELEVANT`). 12 cây không phải dựng lại.
- **API** (`/api/datasets`, `/api/datasets/{slug}`) trả thêm:
  - `path`: đường dẫn của cây;
  - `oldPaths`: danh sách đường dẫn cũ.

  Hai trường này trung tính, không mang tên `serotype` hay `gene`. Dataset không có trong cấu hình (dataset tổng hợp của script đo, mầm bệnh đã bỏ) vẫn có `path` theo cách cũ, `/<pathogen>/<serotype>/<gene>` viết thường, và `oldPaths` rỗng. `serotype` và `gene` vẫn ở API, vì đó là đích của workflow.
- **Tìm cây theo đường dẫn** (`resolveDataset`) đi theo thứ tự:
  1. Cây có `path` bắt đầu bằng các đoạn đã cho. Ví dụ `/dengue/denv1` khớp `/dengue/denv1/genome` và `/dengue/denv1/e`.
  2. Không có cây nào thì xét cây có một đường dẫn cũ bắt đầu bằng các đoạn đó.
  3. Trong các cây khớp, cây đã có bản dựng được ưu tiên như từ Phase 51; không cây nào có bản dựng thì lấy cây đầu tiên theo thứ tự của API.

  Sau khi tìm được, trang thay địa chỉ bằng `path` đầy đủ bằng `replaceState`, nên không thêm bước vào lịch sử. Phần `/t/S…` và `?…` được giữ.
- **Không đổi:** link `#/d/<slug>` cũ, các trang khác, tham số sau `?`, nginx. nginx đã nhận một đến ba đoạn, nên đường dẫn mới và cũ đều được trả `index.html`.

## Không làm ở phase này

- **Mã tỉnh chính thức trên URL** (phần thứ hai của I22). Tham số `area=province:vn63:khanh-hoa` giữ mã nội bộ (ADR-002), vì hai lẽ:
  - mã nội bộ là slug của tên trong bộ 63 và bộ 34, không đổi khi danh mục đổi;
  - `app/geo/data` chưa có mã của Tổng cục Thống kê (`NGUON.md`, mục "Chưa có trong dữ liệu"). Thêm mã đó cần một nguồn dữ liệu ngoài, và nguồn ngoài phải được người dùng duyệt.

  Nếu sau này thêm mã chính thức, `area=` nhận được cả hai dạng mà không làm hỏng link cũ. ADR-015 ghi quyết định giữ dạng này làm hợp đồng.
- **Chữ hoa trong đường dẫn** (`/measles/N450`): nginx chỉ nhận chữ thường, như từ Phase 44.

## Tiêu chí nghiệm thu

| ID | Tiêu chí | Kiểm |
|---|---|---|
| L1 | 12 dataset của cấu hình có `url_path` như bảng; sởi `/measles/n450`, SARS-CoV-2 `/sars-cov-2/vietnam`; dengue không đổi | pytest `test_pathogen_registry.py` |
| L2 | Cấu hình vi phạm một trong năm luật trên, hoặc `url_path` sai dạng (không bắt đầu bằng `/<id>/`, đoạn `t`, chữ hoa, quá ba đoạn), bị từ chối, lỗi nêu file và trường | pytest |
| L3 | Đổi `url_path` hay `old_url_paths` không đổi `config_sha256`; hash của dengue y hệt; 12 hash đầu vào y hệt | pytest + `hash_dau_vao.py` |
| L4 | API trả `path`, `oldPaths` cho dataset trong cấu hình; dataset ngoài cấu hình có `path` theo cách cũ, `oldPaths` rỗng | pytest `test_datasets_api.py` |
| L5 | `resolveDataset`: khớp theo phần đầu của `path`, rồi theo đường dẫn cũ; ưu tiên cây đã có bản dựng. `datasetPath` trả `path` | vitest `route.test.ts` |
| L6 | Mở `/measles/global/n450?c=country` thì địa chỉ thành `/measles/n450?c=country`, `/sars-cov-2/vietnam/genome` thành `/sars-cov-2/vietnam`; Back không quay về đường dẫn cũ; `/measles` thành `/measles/n450` | e2e `routes.spec.ts` |
| L7 | Link cũ có tip, `/dengue/denv1/genome/t/S…` và `#/d/dengue-denv1/t/S…`, vẫn mở đúng tip | e2e |
| L8 | Trang danh sách, ô chọn dataset, "Mẫu của tôi" và "Sao chép liên kết" dùng `path` | vitest + e2e |
| L9 | nginx trả `index.html` cho `/measles/n450`, `/sars-cov-2/vietnam` và cho hai đường dẫn cũ | e2e `deploy.spec.ts` |
| L10 | Mọi e2e qua; mutation đủ; ảnh 1280, 390 px; script ở `do-dac` không còn dùng đường dẫn đã bỏ | `npm run e2e`, `e2e:web`, script |

## Kết quả (2026-11-21)

| ID | Kết quả |
|---|---|
| L1 | đạt: `test_each_tree_has_the_address_its_config_declares`; API của stack chính trả `/measles/n450`, `/sars-cov-2/vietnam`, mười đường dẫn dengue như cũ |
| L2 | đạt: 16 ca hỏng mới trong `BROKEN`, cộng ba test cho luật trên mọi file (hai cây cùng đường dẫn cũ; hai file; đường dẫn chỉ chung chữ cái, không chung đoạn, thì được nhận) |
| L3 | đạt: hash cấu hình dengue y hệt (`a52fd835…`); đổi `url_path` hay thêm `old_url_paths` không đổi hash; 12 hash đầu vào y hệt giữa `main` và nhánh (`hash_dau_vao.py`) |
| L4 | đạt: `test_datasets_api.py` (dataset trong cấu hình, dataset tổng hợp `synth-35000`, mầm bệnh đã bỏ) |
| L5 | đạt: `route.test.ts`, 2 test mới |
| L6 | đạt: `routes.spec.ts`, test mới; Back từ cây sởi về trang danh sách, không về đường dẫn cũ |
| L7 | đạt: dengue không đổi đường dẫn, các test có `/t/S…` của Phase 34, 44 vẫn qua |
| L8 | đạt: `viewer.spec.ts` kiểm link sởi của trang danh sách là `/measles/n450`; ô chọn, "Mẫu của tôi" dùng `datasetPath`, nay trả `path` |
| L9 | đạt: `deploy.spec.ts` thêm hai đường dẫn mới, giữ hai đường dẫn cũ |
| L10 | xem dưới |

Kiểm chứng trên mã cuối:
- pytest api 1.681 qua, 24 bỏ qua; worker 1.707 qua. Sau lượt đầy đủ có thêm hai test registry và bỏ một lần kiểm thừa; chạy lại `test_pathogen_registry.py` và `test_datasets_api.py`: 141 qua. ruff sạch.
- vitest 768 qua; typecheck, lint sạch.
- `npm run e2e` 150 qua, 1 bỏ qua (149 cũ, 1 mới).
- `npm run e2e:web` 159 qua, 1 bỏ qua.
- Ảnh 1280 px và 390 px ở `do-dac/results/P60-duong-dan/anh/` (script `do-dac/scripts/p60-duong-dan/chup_p60.mjs`, stack e2e). Ba trang không tràn ngang ở 390 px, và không có lỗi trong trang.
- Mutation 20/20 bị bắt (`do-dac/scripts/mutation/mutants_p60.py`, `mutants_p60_list.py`). Mutant U05 (bỏ lần kiểm "một cây khai hai lần cùng đường dẫn cũ") sống sót ở lượt đầu vì tương đương: `check_addresses` đã bắt trường hợp đó. Lần kiểm thừa ấy đã xoá khỏi mã.
- Không script nào ở `do-dac/scripts` dùng hai đường dẫn đã dời. Script đo mở cây bằng `#/d/<slug>` hay đường dẫn dengue, cả hai vẫn chạy.

Không mời reviewer: không đụng quyền, dữ liệu hay migration. Đường dẫn công khai đổi, nhưng link cũ vẫn mở được (L6).

## Điều cần biết

- `url_path` không nằm trong database. API tìm nó trong registry theo slug. Dataset không có trong cấu hình thì ghép đường dẫn theo Phase 44. Nhiều dataset tổng hợp cùng `serotype = "synthetic"` vì vậy có chung một đường dẫn: tải lại trang thì mở dataset tổng hợp đầu tiên. Lỗi này có từ Phase 44; script đo mở chúng bằng `#/d/<slug>`.
- pydantic-core không hỗ trợ lookahead trong `pattern`. Vì vậy hai luật (đoạn `t`, tên dành riêng) nằm ở `_address`, không ở regex `UrlPath`.
- "Phần đầu" tính theo đoạn ở cả backend (`_starts`) và frontend (`startsWith`). `/dengue/al` không phải phần đầu của `/dengue/all/e`.
- Đổi `url_path` của một cây đã công bố thì thêm đường dẫn cũ vào `old_url_paths` trong cùng commit. Registry chỉ kiểm được các đường dẫn cũ đã khai; nó không biết đường dẫn nào từng được công bố.
