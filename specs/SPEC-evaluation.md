# Spec: module `evaluation` (mốc M7)

Trạng thái: **đã xong** (2026-10-13). Kết quả ở `docs/KET-QUA.md` và ở mục "Kết quả nghiệm thu (mốc M7)" ở cuối file này.

## Objective

Trả lời bằng số đo câu hỏi mà đồ án đặt ra: năm vấn đề đã đo được ở Nextstrain có được xử lý trong ứng dụng này không. Mỗi tiêu chí ở mục Success Criteria của `SPEC.md` phải có một kết quả, một file số liệu và một câu nói rõ giới hạn của phép đo. Người đọc repo (README) phải chạy được ứng dụng và tìm được các số đó.

Module này không thêm tính năng. Nó chỉ đo, và sửa lỗi nếu phép đo tìm ra lỗi.

## Việc phải làm

| # | Việc | Vì sao còn thiếu |
|---|---|---|
| E1 | Tiêu chí 1 trên một cây 5.000 tip: thời gian từ lúc nộp tới lúc tip tạm công khai | Mốc M5 mới đo ở cây 1.964 tip |
| E2 | Thời gian build ở 5.000 mẫu, từng bước, so với bảng P1 của Nextstrain | Lợi ích của việc gióng sẵn ở 5.000 mẫu chưa được đo (bước `align` của P1 mất 318 giây ở cỡ này) |
| E3 | Tiêu chí 1b trên ứng dụng: giấu 100 mẫu khỏi cây DENV1, dựng lại, gắn tạm từng mẫu bằng đúng hàm mà job nộp mẫu gọi, so hàng xóm gần nhất với cây đầy đủ. Kèm trần của chỉ số: hai lần dựng lại đầy đủ so với nhau | Mới có số của prototype (88–91%, trần 94–97%) |
| E4 | Chạy lại harness của viewer trên bản cuối, dataset 35 nghìn tip | Số của mốc M3 có trước khi thêm bản đồ, tip tạm và các trang quản trị |
| E5 | Chạy lại báo cáo địa danh và các test an toàn trên bản cuối | Xác nhận số của mốc M1 và M2 còn đúng |
| E6 | `docs/KET-QUA.md`: bảng trước và sau cho từng tiêu chí, kèm cách đo, file số liệu và giới hạn | |
| E7 | `README.md`: ứng dụng là gì, chạy thế nào, test thế nào, tài liệu ở đâu | Repo chưa có README |

## Tiêu chí nghiệm thu

- Mỗi dòng của bảng Success Criteria có kết quả đo trên ứng dụng, hoặc ghi rõ "chưa đo" kèm lý do.
- Mỗi số trong `docs/KET-QUA.md` và `README.md` tìm lại được trong một file số liệu hoặc một test có tên.
- Kết quả không đạt ngưỡng được ghi là không đạt; ngưỡng không được sửa sau khi đo.
- Các lệnh trong README đều đã được chạy thật trên stack này. (Chưa thử từ một bản clone mới trên máy khác: stack đang chạy giữ các cổng và volume mà một bản thứ hai cần.)
- Sau khi đo, database và thư mục build không còn dataset tạm, tài khoản tạm hay mẫu tạm.

## Ngoài phạm vi

- Đo dưới tải (nhiều người dùng cùng lúc), đo qua mạng chậm, đo trên máy khác.
- Đánh giá chất lượng khoa học của cây (cách chọn mẫu bối cảnh).
- Số liệu của ba serotype còn lại; mọi phép đo dùng DENV1.

## Kết quả nghiệm thu (mốc M7)

| Tiêu chí | Ngưỡng | Kết quả | Nguồn (`docs/so-lieu/`) |
|---|---|---|---|
| 1 | nộp tới tip tạm công khai ≤ 30 giây, cây ≤ 5.000 tip | đạt: trung vị 2,40 giây ở cây 4.949 tip (20 lần, 1,85–2,78); 1,07 giây ở cây 1.964 tip | `thoi_gian_nop_5000.json`, `thoi_gian_nop_2000.json` |
| 1b | hàng xóm gần nhất trùng cây dựng lại ≥ 85% | đạt: 95 trong 100 (mẫu Việt Nam 69 trong 74); trần đo được 100 trong 100 | `gan_tam.json` |
| 2 | build N = 2.000 không chậm hơn 771 giây; không có bước gióng; thời gian từng bước được ghi | đạt sát ngưỡng: 755, 770, 770 giây trên cùng tập mẫu. **Không nhanh hơn**: ở 5.000 mẫu 2.026 giây so với 2.020 giây | `build_tap_p1_lan*.json`, `job_build_denv1_5000.json` |
| 3 | 35 nghìn tip: khung hình đầu ≤ 1 giây | đạt: 0,47 giây qua nginx trên bản cuối | `viewer_35000_tip.json` |
| 3b | 35 nghìn tip: lọc hoặc đổi màu, main thread bận ≤ 100 ms | đạt: nhiều nhất 40 ms, task dài nhất 26 ms | `viewer_35000_tip.json` |
| 3c | rê chuột và bấm cho đúng mẫu | đạt: 100 tip ngẫu nhiên | `frontend/e2e/viewer.spec.ts` |
| 4, 4b | gán được tỉnh ≥ 781; tỉnh hoặc vùng 2.306 | đạt: 782 và 2.306 trên 4.305 | `dia_danh.json` |
| 4c | 331 cách viết ra đúng tỉnh ≥ 95% | đạt: 96,7% chỉ nhờ chuẩn hoá | `dia_danh_331_cach_viet.json` |
| 5, 5b | tên có dấu đi trọn luồng; chuỗi tấn công không được thực thi | đạt: 61 test của năm file liên quan qua với công cụ thật | `test_an_toan.txt` |

**Kiểm chứng lúc đóng checkpoint (2026-10-13):** backend `pytest` trong image api → 603 passed, 17 skipped; trong image worker (công cụ thật) → 620 passed; `ruff` sạch. Frontend không đổi từ Checkpoint H (277 passed); `npm run e2e` → 46 passed; `npm run e2e:web` → 52 passed, hai lần liền. Thay đổi mã duy nhất của mốc này là bản sửa lỗi 502 ở dưới (4 test mới, 4 chỗ sửa thử đều bị bắt).

**Lỗi tìm ra lúc đóng mốc, đã sửa:**
- **Request ghi bị API từ chối trước khi đọc thân có lúc thành 502 của nginx.** API trả lời rồi đóng kết nối trong lúc nginx còn đang gửi thân; với thân 4,5 MB, 2 trong 160 request nhận trang 502 thay cho lời từ chối 413 mà giao diện đọc được (102 lần nginx ghi nhận kết nối phía sau bị đứt). Test đầu-cuối của nginx hỏng một lần vì thế. Nay API đọc bỏ thân (tới 8 MB) rồi mới trả lời: 640 request liền đều nhận 413, không lần đứt kết nối nào. Thân khai dài hơn 8 MB thì không đọc.

**Điều tìm ra trong lúc đo:**
- **Dựng cây không nhanh hơn Nextstrain ở cả hai cỡ.** Bỏ bước gióng tiết kiệm 77 và 322 giây, nhưng `refine` chậm hơn 85 và 282 giây trên đầu vào của ứng dụng. Chưa tìm hiểu vì sao.
- **Ở lần build 5.000 mẫu, cộng thời gian các bước thiếu 37 giây so với tổng**, gần hết ở bước `refine`. Có thể hai đồng hồ của máy ảo lệch nhau trong lần chạy dài; chưa kiểm chứng. Ở 2.000 mẫu hai cách tính khớp nhau.
- **Trần của tiêu chí 1b ra 100 trong 100**, cao hơn prototype (94–97%). Chưa tìm hiểu vì sao.
- **Console của trình duyệt ghi một dòng 401 mỗi lần khách mở trang** (câu trả lời của `GET /api/auth/me`). Không phải lỗi JavaScript, nhưng harness đếm nó là một lỗi.

**Điều cần biết:**
- Mọi phép đo dùng DENV1, một máy, một người dùng tại một thời điểm.
- Cây 100 nghìn tip không được đo lại trên bản cuối; số của nó là số ở mốc M3.
- Các lệnh trong README đã được chạy trên stack này, ở mốc này hoặc các mốc trước; chưa thử làm theo README trên một máy khác từ một bản clone mới.
- Mấy file cấu hình dengue chép từ `nextstrain/dengue`, repo không có file giấy phép (`backend/app/pathogens/dengue/NGUON.md`).
- Còn mở: sửa mẫu đã nộp (S3 của mốc M5).
