# Prompt bắt đầu một việc (dán vào AI ở đầu MỖI phiên làm việc)

Sao chép khối dưới, điền phần trong `<…>` lấy từ tab "Việc SEMS" trên Google Sheet nhóm, rồi gửi cho AI
(Claude Code, Cursor, Copilot Chat, Gemini CLI, ChatGPT…). Mở AI ngay trong thư mục repo để nó đọc được file.

---

```
Bạn đang làm việc trong repo SEMS (đồ án SE347, Express 5 + EJS + MySQL 8 + Socket.IO + Gemini).

## Việc của tôi
- Mã việc: <P3.04>
- Tên việc: <Chi tiết sự kiện>
- Tính năng / màn hình: <F09, AI05, C04>
- Phụ thuộc: <P3.02, P1.09> — trạng thái: <đã xong / chưa xong → dùng dữ liệu giả>
- Mô tả từ sheet: <dán nguyên cột "Mô tả chi tiết">

## Bắt buộc trước khi viết code
1. Đọc và tuân thủ tuyệt đối AGENTS.md.
2. Đọc phần liên quan trong: docs/SPEC.md (mã ở trên), docs/API_CONTRACT.md, database/schema.sql,
   docs/CONVENTIONS.md, module mẫu src/modules/events/. Giao diện: docs/UI_GUIDE.md. AI: docs/AI_GUIDE.md.
3. Trả lời tôi TRƯỚC (chưa viết code):
   a. Tóm tắt việc cần làm và tiêu chí chấp nhận bạn sẽ đáp ứng.
   b. Danh sách file sẽ TẠO và file sẽ SỬA (đường dẫn đầy đủ). Không sửa file ngoài phạm vi việc này.
   c. Route, bảng/cột, sự kiện socket sẽ dùng — chỉ những gì có trong API_CONTRACT.md và schema.sql.
   d. Điểm nào contract/schema chưa có hoặc mâu thuẫn → liệt kê để tôi hỏi nhóm, KHÔNG tự bịa.
4. Chờ tôi đồng ý rồi mới viết code.

## Khi viết code
- Theo đúng khuôn route → validator → controller → service; SQL luôn dùng `?`; trả lời API bằng res.ok / AppError.
- Không cài package mới, không đổi schema, không đổi API contract, không đụng code của việc khác.
- View không có script inline; JS trang ở public/js/pages/; màu chỉ từ tokens.css.
- Comment tiếng Việt ngắn gọn ở chỗ logic khó.

## Khi xong
- Chạy `npm run lint` và `npm run check`, sửa đến khi sạch.
- Liệt kê cách tôi tự kiểm tra bằng tay (URL nào, tài khoản demo nào, thao tác gì) cho từng tiêu chí chấp nhận.
- Gợi ý tiêu đề PR dạng "[<mã việc>] <tên việc>" và commit message dạng Conventional Commits có mã việc.
```
