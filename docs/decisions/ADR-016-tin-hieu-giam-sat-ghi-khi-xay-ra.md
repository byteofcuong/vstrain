# ADR-016: Tín hiệu giám sát được ghi khi xảy ra, không tính lại khi có người hỏi

## Status
Accepted.

## Date
2026-12-03

## Context
Tới Phase 74 ứng dụng chỉ *cho xem*: ai muốn biết một genotype vừa xuất hiện ở một tỉnh thì phải tự mở cây, tự tô màu,
tự so với lần xem trước. Đó cũng là giới hạn của Nextstrain. Review lần ba kết luận phần "hơn Nextstrain" của đồ án còn
mỏng, và người dùng chốt rằng phần riêng cho Việt Nam phải đi sâu hơn.

Hai câu hỏi đáng cảnh báo được chọn (`specs/SPEC-tin-hieu-giam-sat.md`): một cặp (tỉnh, dòng) **lần đầu** có mẫu trong
một dataset, và một mẫu nộp gắn lên **cành dài** (dòng chưa có trong cây, hay chuỗi lỗi).

Có hai cách làm:

1. **Tính khi có người hỏi.** Một truy vấn chạy trên cây đang phát mỗi lần ai đó mở trang.
2. **Ghi khi xảy ra.** Một bảng tích luỹ những cặp đã thấy, và một bảng tín hiệu ghi đúng lúc một cặp mới xuất hiện.

Cách 1 đơn giản hơn, nhưng không trả lời được câu "lần đầu": "lần đầu" là một mệnh đề về **lịch sử**, mà bản publish chỉ
có trạng thái hiện tại. Mẫu bị ẩn, mẫu bị rút khỏi GenBank, mẫu bị bộ lọc của workflow loại ở lần dựng sau đều làm một
cặp đã thấy biến mất khỏi cây; tính lại mỗi lần sẽ gọi nó là "lần đầu" thêm một lần nữa. Thêm nữa, ngưỡng cành dài chỉ
tồn tại ở đúng thời điểm gắn tạm (`div - attach_div` của lần gắn ấy), không đọc lại được từ cây.

## Decision
1. **Ghi khi xảy ra, hai bảng (migration 0026).** `lineage_seen` là **tích luỹ**: một cặp (dataset, tỉnh, dòng) đã thấy
   thì vĩnh viễn là đã thấy, dù mẫu của nó sau này bị ẩn hay rút. `surveillance_signal` là các tín hiệu đã sinh, mỗi
   tín hiệu một lần, với hai chỉ mục duy nhất từng phần ép điều đó ở tầng database.
2. **Chỗ ghi là cuối bước publish**, trong cùng transaction đang giữ khoá publish, và chỉ khi build thành bản hiện hành;
   cộng với lúc gắn tạm một mẫu nộp, trong cùng transaction với dòng `sample_placement`. Không có job riêng, không có
   lịch riêng: tín hiệu sinh ra ở đúng chỗ dữ liệu đổi, nên không bao giờ lệch khỏi cây đang phát.
3. **Lần publish đầu tiên của một dataset chỉ ghi mốc**, không sinh tín hiệu. Nếu không, lần nâng cấp lên migration 0026
   sẽ biến mọi cặp đang có thành "lần đầu" — hàng chục tín hiệu vô nghĩa trong một ngày.
4. **Tín hiệu đi theo quyền thấy mẫu, không theo vai admin.** Tín hiệu của mẫu chưa công bố chỉ phòng đã nộp và admin
   thấy; đường đọc là `GET /api/datasets/{slug}/signals?scope=public|mine`, đi qua cùng `public_or` với mọi đường đọc
   mẫu khác (ADR-012, `specs/SPEC-rieng-tu.md`). Băng cảnh báo vận hành của Phase 56 là admin-only và cố ý **không**
   dùng lại cho việc này.
5. **Tín hiệu của mẫu chưa công bố không chặn tín hiệu công khai.** Hai phòng cùng gắn một cặp mới thì mỗi phòng có tín
   hiệu của mẫu mình (phòng khác không được vì thế mà mất tín hiệu). Đổi lại, lúc **công bố** một mẫu phải xét lại và
   xoá tín hiệu "lần đầu" của nó nếu cặp đã có mốc hay đã có tín hiệu công khai (`drop_shadowed_new_lineage`).
6. **Tín hiệu là phần thêm, không được làm hỏng việc chính.** Một nhãn dòng dài quá cột thì bị bỏ qua, không làm hỏng
   bước publish hay lần gắn tạm. Ngưỡng cành dài không phải số đoán: nó là `uncertain_branch_substitutions` đã chọn
   bằng phép đo 1b phân tầng ở Phase 55.
7. **Dòng là một cột khai theo mầm bệnh** (`[signals] lineage_column`), không viết cứng: dengue `major_lineage`, sởi và
   SARS-CoV-2 `clade`. Khoá này nằm trong `_TREE_IRRELEVANT`, nên khai nó **không** làm dựng lại cây nào.

## Consequences
- Bước publish chậm thêm 3,3% trên cây DENV1 thật (đo ở Phase 75, ngưỡng tự đặt là 10%).
- Tín hiệu không hồi tố: dữ liệu trước migration 0026 chỉ thành mốc. Lịch sử "cặp này xuất hiện ngày nào" vì thế bắt đầu
  từ 2026-12-03, không lùi về được. Đây là cái giá của quyết định 3.
- Mẫu bị ẩn, rút hay xoá thì tín hiệu của nó mất khỏi mọi đường đọc (khoá ngoại `sample_id` xoá theo), nhưng `lineage_seen`
  giữ cặp. Hai bảng cố ý không đối xứng: một bảng là lịch sử, một bảng là thứ đang hiện cho người dùng.
- Mầm bệnh mới muốn có tín hiệu `new_lineage` phải khai `[signals] lineage_column` và phải có mẫu có tỉnh; RSV-A hiện có
  một mẫu Việt Nam ghi tỉnh nên gần như không sinh tín hiệu (R4).
- Báo cáo theo tỉnh và tuần (Phase 76) đọc lại đúng đường đọc này, nên hai tính năng có cùng một cửa quyền.
