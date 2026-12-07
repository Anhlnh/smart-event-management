# Prompt tự soát trước khi mở PR

Dán vào cùng phiên AI sau khi code xong:

```
Hãy soát toàn bộ thay đổi của việc <mã việc> (dùng `git diff main...HEAD` nếu bạn chạy được lệnh) theo
docs/REVIEW_CHECKLIST.md và AGENTS.md. Với TỪNG mục trong checklist, trả lời Đạt / Không đạt / Không áp dụng
kèm file:dòng làm bằng chứng. Đặc biệt kiểm tra:
1. SQL nào không dùng tham số `?` hoặc dùng tên bảng/cột không có trong database/schema.sql.
2. Route nào thiếu requireLogin/requireRole, hoặc tin user_id/organizer_id/role/giá gửi từ client.
3. Response nào không theo format { ok, data } / AppError với mã trong docs/API_CONTRACT.md.
4. View nào có script inline, onclick=, <%- %> in dữ liệu, mã màu hex.
5. File nào bị sửa ngoài phạm vi việc này.
6. Tiêu chí chấp nhận nào trong docs/SPEC.md của các mã liên quan chưa đáp ứng.
Sau đó sửa các mục Không đạt (trừ mục 5: chỉ báo, không tự hoàn tác), chạy lại npm run lint và npm run check.
```
