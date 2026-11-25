# Trạng thái xem trên URL và các lỗi nhỏ của viewer (Phase 61)

Plan: `PLAN-P51-P65-CAI-TIEN.md`, P61 (review 2026-11-17, mục C2–C4, C6–C10, Đ6). Đặc tả trước: `SPEC-viewer-chia-se.md` (tham số URL), `SPEC-duong-dan-mam-benh.md`.

## Objective

Từ Phase 28, trạng thái xem đi lên URL và đi ngược lại theo ba đoạn mã viết riêng:
- `viewQuery` và `parseViewQuery` trong `state/view.ts`;
- một effect trong `DatasetView.tsx` gom 30 giá trị của store thành một `ViewState`;
- một effect khác áp yêu cầu của URL vào store.

Thêm một tham số là sửa ba chỗ. Review 2026-11-17 tìm ra bốn chỗ hai chiều không khớp nhau:
- `area=` không được áp khi bản đồ đóng (C2);
- bộ lọc "thiếu giá trị" ghi `f_x=undefined` (C3);
- `label=clade:X` còn trên URL sau khi khung nhìn đã về cả cây (C4);
- giá trị của file người xem tự thả vào đi lên link chia sẻ (C9).

Ngoài ra còn các lỗi nhỏ:
- C6: một cột tên `constructor` làm trắng trang;
- C7: vòng so chồng nhãn O(L²) vẫn chạy khi đã chọn "Hiện mọi nhãn";
- C8: mỗi nhịp kéo thanh trượt gọi `replaceState` một lần;
- C9: `/t/S…` còn trên thanh địa chỉ sau khi đăng xuất;
- C10: thanh bên vẽ lại mỗi lần rê chuột trên bản đồ.

## Thiết kế

- **Một bảng tham số** (`state/view.ts`, `PARAMS`). Mỗi tham số khai:
  - tên;
  - cách ghi từ `ViewState`;
  - cách đọc vào `ViewRequest`.

  `viewQuery` và `parseViewQuery` chỉ duyệt bảng. `requestedView(request, defaultColor)` cho trạng thái mà một URL yêu cầu, các trường URL không nói tới lấy mặc định. Test round-trip đi qua từng trường của `DEFAULT_VIEW`: thêm một trường vào `ViewState` mà không thêm tham số thì test hỏng.
- **Store ↔ URL ra khỏi `DatasetView`** (`state/viewSync.ts`):
  - `viewOfStore(state, context)` gom trạng thái của store thành `ViewState`; cột từ file thả (`source: "drop"`) không lên URL;
  - `applyRequest(request, context)` áp yêu cầu vào store;
  - mã ↔ chuỗi của bộ lọc: giá trị thiếu (mã -1) là ô rỗng, ví dụ `f_country=` hay `f_country=Vietnam,`.

  `components/useViewUrl.ts` giữ phần ghi URL. Nó nghe store bằng `useUi.subscribe` thay cho 30 phụ thuộc của effect, và ghi bằng `throttledReplace`: nhiều nhất một lần mỗi 250 ms, lần cuối luôn được ghi.
- **C2:** có `area` thì hình học và các cột bản đồ vẫn được tải khi bảng bản đồ đóng, và bộ lọc được áp.
- **C4:** đổi bố cục hay trục khi đang phóng vào một clade thì khung nhìn phóng vào đúng clade đó trong bố cục mới, như Auspice giữ `label=clade:` khi đổi bố cục. Cây khác (bản publish khác) thì về cả cây và bỏ nhãn.
- **C6:**
  - `filters.values` thành `Map`;
  - bảng màu của cột đọc bằng `Object.hasOwn`;
  - bảng màu của file thả dựng bằng `Object.fromEntries`, để `__proto__` là một khoá thường.
- **C7:** `keepBranchLabels` không so chồng khi "Hiện mọi nhãn".
- **C9:** đăng xuất thì địa chỉ bỏ phần `/t/S…` (`withoutProvisionalTip`, `replaceState`).
- **C10:** thanh bên và thanh trượt ngày chọn state qua `useShallow`, bỏ các trường đổi theo chuột (`mapEmphasis`).
- **`eslint-plugin-react-hooks`** (người dùng duyệt 2026-11-21) bật hai luật gốc là `rules-of-hooks` và `exhaustive-deps`, cả hai ở mức error. Các luật của React Compiler (`set-state-in-effect`, `purity`, `refs`…) không bật, vì dự án không dùng React Compiler; `set-state-in-effect` báo cả cách tải dữ liệu thông thường trong effect.

## Tiêu chí nghiệm thu

| ID | Tiêu chí | Kiểm |
|---|---|---|
| V1 | Mỗi trường của `ViewState` khác mặc định đi qua URL rồi trở về y hệt; trạng thái nhiều trường có dấu phẩy, chữ có dấu, khoá kiểu gen, giá trị thiếu cũng vậy | vitest `view.test.ts` |
| V2 | Mở link có `area=` và `d=tree` (bản đồ đóng): chỉ tip của địa bàn đó hiện | e2e |
| V3 | Lọc "thiếu giá trị" ghi ô rỗng lên URL; mở lại link thì bộ lọc còn | vitest + e2e |
| V4 | Đang phóng clade, đổi bố cục: khung nhìn vẫn là clade đó, URL giữ `label=clade:`, bấm "lùi" ra clade cha của nó | e2e |
| V5 | File thả có cột và giá trị `constructor`, `toString`, `__proto__`: trang không trắng, tô màu và lọc đúng | vitest + e2e |
| V6 | "Hiện mọi nhãn" không so chồng nhãn (0 phép so) | vitest |
| V7 | Ghi URL nhiều nhất một lần mỗi 250 ms, lần cuối luôn được ghi | vitest (đồng hồ giả) |
| V8 | Tô màu, lọc, nhãn tip, tách cây theo cột từ file thả không lên URL | vitest + e2e |
| V9 | Đăng xuất khi địa chỉ có `/t/S…` thì địa chỉ còn đường dẫn cây | vitest + e2e |
| V10 | Đổi `mapEmphasis` không đổi state mà thanh bên và thanh trượt chọn | vitest |
| V11 | `npm run lint` bật hai luật của `eslint-plugin-react-hooks` và sạch; dời một hook xuống sau `return` sớm thì lint hỏng | lint + mutation |
| V12 | W5 ở 35k tip: khung hình đầu, lọc, đổi màu và "Hiện mọi nhãn" không chậm hơn số của P42 quá 10% | harness W5 |
| V13 | Mọi e2e qua; mutation đủ; ảnh 1280, 390 px | `npm run e2e`, `e2e:web` |

## Kết quả (2026-11-21)

| ID | Kết quả |
|---|---|
| V1 | đạt: `view.test.ts` có 29 test mới (mỗi trường một test, mọi trường cùng lúc, URL trống, hai test giá trị thiếu), 33 test cũ vẫn qua; `viewSync.test.ts` có một vòng URL → store → URL cho mọi lựa chọn không phụ thuộc cột |
| V2 | đạt: `url-state.spec.ts`; link có `d=tree&area=macro:vnm%3Acentral` chỉ còn 16 trong 149 mẫu, bản đồ đóng |
| V3 | đạt: `f_vn_region=` lọc đúng các mẫu không có vùng, giữ sau khi tải lại; `filterStrings`/`filterCodes` |
| V4 | đạt: `url-state.spec.ts`; ảnh 03 (toả tròn, vẫn phóng vào DENV1/III, URL có `label=clade:DENV1%2FIII`) |
| V5 | đạt: `colors.test.ts` (hai test); e2e: file thả có cột và giá trị `constructor`, `toString`, `__proto__` tô màu và lọc được, không có lỗi trang |
| V6 | đạt: `branchLabels.test.ts` (0 phép so khi hiện mọi nhãn) |
| V7 | đạt: `viewSync.test.ts` (đồng hồ giả: 3 giây kéo liên tục ghi không quá 13 lần, lần cuối luôn được ghi; `flush`, `cancel`) |
| V8 | đạt: `viewSync.test.ts`; e2e X3 sửa theo (tô màu và lọc theo cột của file không làm đổi phần `?` của địa chỉ) |
| V9 | đạt: `route.test.ts`; e2e đăng nhập, mở tip tạm, đăng xuất: địa chỉ còn `/dengue/denv1/genome` |
| V10 | đạt: `viewSync.test.ts` (`sidebarSlice` không đổi khi `mapEmphasis` đổi) |
| V11 | đạt: `npm run lint` sạch với `rules-of-hooks`, `exhaustive-deps`; mutant P19 (hook sau `return` sớm) bị lint bắt |
| V12 | đạt một phần, xem `docs/KET-QUA.md`, mục "Đo lại viewer sau Phase 61". Khung hình đầu 837 và 942 ms (P42: 798; `main` cùng ngày: 787); các thao tác ngang hoặc nhanh hơn. Một nhịp animation 8,1–8,4 ms, chậm hơn `main` cùng ngày (7,6 ms) 7–11%, vẫn dưới ngưỡng A5 (30 ms) |
| V13 | đạt: `npm run e2e` 155 qua, 1 bỏ qua; `npm run e2e:web` 164 qua, 1 bỏ qua; mutation 19/19; ảnh 1280, 390 px ở `do-dac/results/P61-viewer-url/anh/`, không tràn ngang |

Kiểm chứng trên mã cuối:
- vitest 814 qua; typecheck, lint sạch.
- `npm run e2e` 155 qua, 1 bỏ qua (150 cũ, 5 mới); `npm run e2e:web` 164 qua, 1 bỏ qua.
- Mutation 19/19 bị bắt (`do-dac/scripts/mutation/mutants_p61.py`, `mutants_p61_list.py`). Lượt đầu, ba mutant e2e (P16–P18) báo "bị bắt" giả: dấu `|` trong `-g` bị `cmd /c` hiểu là pipe. Chạy lại với `-g "V[234]"` thì cả ba bị bắt thật.
- Backend không đổi.

Không mời reviewer: chỉ giao diện, không đụng quyền hay dữ liệu.

## Điều cần biết

- Thêm một trường vào `ViewState` thì thêm một dòng vào `PARAMS` và một biến thể vào `VARIANTS` của `view.test.ts`. Thiếu biến thể thì test "có một biến thể cho mỗi trường" hỏng.
- `f_<cột>=` nay là bộ lọc "chỉ giá trị thiếu", không còn là tham số hỏng. Link cũ không ghi được giá trị thiếu: trước đây chữ `undefined` lên URL, và khi mở lại thì bộ lọc mất.
- Địa chỉ được ghi trễ tới 250 ms. Test hay script đọc `page.url()` ngay sau một thao tác phải dùng `expect.poll`. "Sao chép liên kết" gọi `flushViewUrl()` trước khi đọc địa chỉ.
- Đổi bố cục khi đang phóng vào một clade thì giữ clade đó, như Auspice. Bấm "Xem cả cây" vẫn về cả cây và bỏ `label=`.
- Cột từ file thả không lên URL. Link chia sẻ khi đang tô theo cột đó mang cách tô mặc định.
- `eslint-plugin-react-hooks` 7.1.1 kéo theo Babel (khoảng 500 dòng trong `package-lock.json`); nó chỉ là devDependency. Hai chỗ cũ vi phạm `exhaustive-deps` đã sửa: effect ghi URL được thay bằng `useViewUrl`, còn `GenotypePicker` chỉnh state ngay lúc render khi khoá đổi.
- Script `do-dac/scripts/p29-quy-mo/xuat_dataset_v2.py` đã cũ so với Phase 58 (`Row` thiếu `lab_name`). Đã sửa; lần tạo đầu lỗi để lại một thư mục `data/builds/synth-35000/b000276`, đã xoá.

## Phase 67: URL và độ bền của viewer (review 2026-11-23)

Plan: `PLAN-P66-P71-REVIEW-2.md`, P67. Review lần hai (`REVIEW-FABLE-2026-11-23.md`) tìm ra hai lỗi mức trung bình ở phần URL và mười lỗi nhỏ của viewer:
- #4: tách cây khi đang phóng vào clade thì khung nhìn vẫn theo clade, mà `label=` mất khỏi URL. Mở `?ex=…&label=clade:X` cũng mất `label`;
- #5: `gmin`, `gmax` lên URL, nhưng gen của panel đa dạng thì không;
- C3–C10 và hai chỗ sót (bảng dưới).

### Thiết kế

- **#4:** tách hay gộp cây được coi là cây khác, như `explodeTree` của Auspice: khung nhìn về cả cây, clade đang phóng và nhãn `label=` bị bỏ. Effect khung nhìn của `TreeCanvas` so cả `explosion`. Khi URL có `ex=` mà cột tách chưa tải (`explosionPending`), yêu cầu phóng clade của URL chờ. Cây tách xong thì clade mới được áp, nên lần tách đầu không xoá nó.
- **#5:** tham số mới `gene=<gen>` (`entropyGene` của `ViewState`), ghi trước `gmin`. Khi áp, gen được đặt trước khoảng phóng, vì `setEntropyGene` đặt lại khoảng phóng. **Khác Auspice:** Auspice không có tham số gen. Nó chỉ ghi `gmin`, `gmax` khi gen của panel là `nuc` hoặc trùng gen của màu kiểu gen, còn không thì bỏ khoảng phóng.
- **C3:** chỉ lần hỏi tip tạm đầu tiên của một bản publish bị giới hạn 3 giây, vì lần đó giữ cây lại chờ. Hỏi lại (bấm "Thử lại", ẩn mẫu, đăng nhập) được chờ 30 giây.
- **C4:** `tips.json` tải riêng sau cây (`about: "tips"`). Hỏng thì thanh bên báo và có nút "Thử lại" (`DatasetSession.retryTips`), còn cây vẫn dùng được.
- **C5:** legend thang ngày chỉ có một dòng (mọi tip cùng ngày) thì ghi chính ngày đó, không gọi `isoDate(±Infinity)`.
- **C6:** `wantedSelection` chọn mẫu của `/t/S…` một lần cho mỗi cặp (mẫu, cây). Tải lại tip tạm (công bố, ẩn) không kéo lựa chọn của người xem về mẫu đó.
- **C7:** phóng tới mẫu từ ô tìm đặt clade đang phóng về 0, nên đổi bố cục sau đó về cả cây.
- **C8:** worker vẽ hỏng (lỗi khung hình hay worker chết) thì:
  - khung cây hiện "Không vẽ được cây nữa";
  - mọi lời hỏi `pixelAt` đang chờ bị từ chối, và các lời hỏi sau cũng vậy.
- **C9:** `area=` chỉ được áp khi dataset có cột `unit` hoặc `vn_region`, cùng điều kiện với việc có bản đồ.
- **C10:** cột từ file thả đã bị xoá thì bảng lọc quay về cột đầu (`shownFilterKey`).
- **Phiên hết hạn** (C9 cũ, sót ở Phase 61): `App` bỏ `/t/S…` mỗi khi một tài khoản thành khách (`sessionEnded`). Có hai đường: nút đăng xuất, và lần hỏi lại server sau một câu trả lời 401.
- **Nexus** (`tree/export.ts`): regex của Auspice bỏ mọi ký tự trong dải U+0250–U+E007. Dải đó có chữ Việt dựng sẵn (U+1EA0–U+1EF9) và dấu tổ hợp, nên "Hồ Chí Minh" thành "H Chí Minh". **Khác Auspice:** VStrain giữ dải U+0300–U+036F và U+1E00–U+1EFF. Regex viết bằng escape, vì dải cũ có một ký tự dùng riêng vô hình (U+E007).

### Tiêu chí nghiệm thu

| ID | Tiêu chí | Kiểm |
|---|---|---|
| W1 | Đang phóng clade mà tách cây: khung nhìn về cả cây, URL không còn `label=` | e2e |
| W2 | Mở link có `ex=` và `label=clade:X`: cây tách, khung nhìn phóng vào X, URL giữ cả hai | e2e |
| W3 | `gene=` đi qua URL rồi trở về; link có `gene=nuc&gmin&gmax` mở đúng gen và đúng khoảng | vitest (`view.test.ts`, `viewSync.test.ts`) |
| W4 | Tip tạm trả sau 4 giây: cây không chờ quá 3 giây, "Thử lại" có tip tạm | e2e |
| W5 | `tips.json` hỏng: cây vẫn vẽ, có lời báo và nút "Thử lại", thử lại thì hết lỗi | e2e |
| W6 | Legend ngày một dòng không ném lỗi | vitest |
| W7 | Tip tạm tải lại không chọn lại mẫu của `/t/S…` trên cùng cây | vitest |
| W8 | Phóng tới mẫu từ ô tìm rồi đổi bố cục: về cả cây, không về clade cũ | e2e |
| W9 | Worker vẽ hỏng: khung cây báo lỗi; `pixelAt` đang chờ bị từ chối | vitest + e2e |
| W10 | `area=` bị bỏ qua với dataset không có `unit`, `vn_region` | vitest |
| W11 | Bảng lọc quay về cột đầu khi cột thả không còn; phiên kết thúc (đăng xuất hay hết hạn) bỏ `/t/S…` | vitest + e2e |
| W12 | Nexus giữ chữ Việt có dấu, bỏ chữ ngoài Latin như Auspice | vitest |
| W13 | Mọi bộ test qua; mutation đủ; ảnh 1280, 390 px | `npm run e2e`, `e2e:web`, mutation |

### Kết quả (ghi ngày 2026-11-25)

| ID | Kết quả |
|---|---|
| W1 | đạt: `url-state.spec.ts` (tách theo nước khi đang phóng clade: cả cây trên màn hình, URL không còn `label=`) |
| W2 | đạt: `url-state.spec.ts`. Test làm `col.country.json` về chậm 1,5 giây để clade luôn được hỏi trước khi cột tách về. Ảnh 01: `?ex=country&label=clade:DENV1%2FIII`, 29 trong 149 tip trên màn hình |
| W3 | đạt: `view.test.ts` (biến thể `entropyGene`), `viewSync.test.ts` (`gene=nuc&gmin=12&gmax=345` qua store rồi ra y hệt). Ảnh 02: panel ở `nt`, phóng 9.000–10.000 |
| W4 | đạt: `errors.spec.ts` (server trả sau 4 giây: lần đầu báo lỗi, "Thử lại" có tip tạm) |
| W5 | đạt: `errors.spec.ts`. Ảnh 03: lời báo nằm ngay dưới ô tìm. Ở lượt chụp đầu, lời báo nằm dưới bảng lọc, khuất khỏi màn hình, nên đã dời lên |
| W6 | đạt: `Legend.test.ts` |
| W7 | đạt: `useProvisionalView.test.ts` (`wantedSelection`) |
| W8 | đạt: `url-state.spec.ts` |
| W9 | đạt: `renderer.test.ts` (hai test); `errors.spec.ts`: worker trả script ném lỗi, khung cây báo "Không vẽ được cây nữa" (ảnh 04) |
| W10 | đạt: `viewSync.test.ts` |
| W11 | đạt: `FilterPanel.test.ts`, `auth.test.ts`; e2e đăng xuất của Phase 61 vẫn qua, nay đi qua `sessionEnded` |
| W12 | đạt: `export.test.ts`. Test đỏ trên regex cũ: "Hồ Chí Minh" mất chữ "ồ" |
| W13 | đạt. vitest 850 qua (836 trước P67); typecheck, lint sạch. `npm run e2e` 164 qua, 1 bỏ qua; `npm run e2e:web` 173 qua, 1 bỏ qua (mỗi bộ thêm 6 test). Mutation 26/26 bị bắt. Ảnh ở 1280 px và 390 px: `do-dac/results/P67-viewer/anh/`, không tràn ngang |

Mutation 26/26 (`do-dac/scripts/mutation/mutants_p67.py`, `mutants_p67_list.py`). Lượt đầu có bốn mutant không đo được gì, đã viết lại rồi chạy lại:
- hai mutant tương đương:
  - M01: tách từ cây nguyên thì `explosion` cũ là `null`;
  - M15: `zoomNode = -1` cũng về cả cây.
- hai mutant "bị bắt" giả vì `tsc` hỏng (M04, M11).

Mutant M04 viết lại thì sống sót, vì cột tách có thể về trước khi clade được áp. Đã sửa test W2 cho cột về chậm, rồi chạy lại: M02 và M04 đều bị bắt.

Backend không đổi. Không mời reviewer: chỉ giao diện, không đụng quyền hay dữ liệu.

### Điều cần biết

- Tham số mới `gene=` không có ở Auspice; link của VStrain mở trên Auspice thì bỏ qua nó.
- Trên cây đã tách, "phóng vào clade" vừa khung với mọi node của clade đó. Các node này có thể nằm rải ở nhiều cây con.
- Hook debug có thêm `exploded`. Test e2e muốn biết cột tách đã về thì chờ `window.__vstrain.exploded`.
- `TreeCanvas.tsx` sát trần 600 dòng của `size.test.ts`. Effect tách cây đã chuyển sang `useZoomRequests.ts`.
- Lỗi của worker vẽ là vĩnh viễn trong phiên trang: mọi `pixelAt` sau đó bị từ chối, và người xem phải tải lại trang.
