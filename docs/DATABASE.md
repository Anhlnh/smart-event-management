# DATABASE — Ràng buộc và kiểm tra dữ liệu

Nguồn sự thật: `database/schema.sql`. File này giải thích vì sao có từng nhóm luật và nên đặt luật mới ở đâu.

## 1. Ba lớp kiểm tra

| Lớp            | Ở đâu                                            | Vai trò                                                  |
| -------------- | ------------------------------------------------ | -------------------------------------------------------- |
| Validator      | `*.validator.js`, dùng `src/utils/inputRules.js` | Báo lỗi tiếng Việt đúng ô nhập                           |
| Service        | `*.service.js`, procedure vé                     | Luật cần đọc dữ liệu khác: còn vé không, có quyền không  |
| Ràng buộc CSDL | `schema.sql`, `triggers.sql`                     | Lớp chặn cuối, kể cả khi có người ghi thẳng vào database |

Dữ liệu lọt qua hai lớp đầu mà bị MySQL từ chối thì `src/middlewares/error.js` trả lỗi 4xx và ghi log
`CSDL từ chối dữ liệu`. Thấy dòng log này nghĩa là validator đang thiếu một luật.

## 2. Chọn loại ràng buộc

1. **Kiểu cột**: `NOT NULL`, `ENUM`, độ dài `VARCHAR`, `UNSIGNED`.
2. **Khoá duy nhất `uq_`**: không trùng email, tên loại vé trong một sự kiện, mỗi vé check-in một lần, mỗi người phản hồi một lần.
3. **Khoá ngoại `fk_`**: khoá kép khi hai bảng phải khớp nhiều cột (mục 3).
4. **CHECK `chk_`**: luật trong một dòng, vd sự kiện bị từ chối phải có lý do.
5. **Trigger `trg_`**: chỉ khi luật cần đọc bảng khác và bốn cách trên không làm được. Trigger ở dự án này chỉ từ chối, không tự
   sửa dữ liệu.

Tên ràng buộc: `<loại>_<bảng>_<luật>`. Đổi `schema.sql` thì thêm migration trong `database/migrations` và một dòng trong
`database/tests/constraints.js`.

## 3. Khoá ngoại kép

`tickets` lưu lại `user_id` và `event_id` để truy vấn nhanh, nên phải bảo đảm chúng không lệch với đơn hàng:

- `fk_tk_order_owner`: `(order_id, user_id, event_id)` → `orders`. Vé luôn cùng người mua và cùng sự kiện với đơn.
- `fk_tk_type_event`: `(ticket_type_id, event_id)` → `ticket_types`. Loại vé đúng sự kiện.
- `fk_ci_ticket_event`: `(ticket_id, event_id)` → `tickets`. Check-in đúng sự kiện của vé.
- `fk_chunks_doc_event`: `(document_id, event_id)` → `event_documents`.

## 4. Trigger

| Trigger                              | Từ chối khi                                                   |
| ------------------------------------ | ------------------------------------------------------------- |
| `trg_sessions_bi`, `trg_sessions_bu` | Phiên nằm ngoài giờ sự kiện, hoặc bị chuyển sang sự kiện khác |
| `trg_session_speakers_bi`            | Diễn giả thuộc ban tổ chức khác                               |
| `trg_order_items_bi`                 | Đơn chứa loại vé của sự kiện khác                             |
| `trg_tickets_bu`                     | Đổi mã QR hay chủ vé, dùng lại vé đã huỷ, huỷ vé đã check-in  |
| `trg_checkins_bi`                    | Check-in vé đã huỷ                                            |
| `trg_videos_bi`, `trg_videos_bu`     | Video gắn phiên của sự kiện khác                              |
| `trg_video_chapters_bi`              | Mốc chương vượt độ dài video                                  |
| `trg_qa_sessions_bi`                 | Phiên hỏi đáp gắn phiên của sự kiện khác                      |
| `trg_feedbacks_bi`                   | Người gửi phản hồi chưa check-in                              |
| `trg_audit_logs_bu`                  | Sửa nhật ký quản trị                                          |

Khi đổi giờ sự kiện, cập nhật `events` trước rồi mới tới `event_sessions` (xem `saveInfo` trong `organizer.service.js`).

## 5. Tranh chấp khi nhiều người đặt vé

`sp_register_ticket` khoá dòng loại vé, `sp_cancel_ticket` khoá vé rồi loại vé. Cả hai không khoá ghi sự kiện, vì khoá ngược thứ
tự gây deadlock. `npm run test:race` kiểm tra 100 người tranh 50 chỗ và 20 người vừa huỷ vừa đặt lại cùng lúc.
