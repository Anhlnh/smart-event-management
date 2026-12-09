# Hướng dẫn cho GitHub Copilot — dự án SEMS

Tuân thủ tuyệt đối file `AGENTS.md` ở gốc repo. Trước khi viết code cho một việc, đọc phần liên quan trong `docs/SPEC.md`,
`docs/API_CONTRACT.md`, `database/schema.sql`, `docs/CONVENTIONS.md` và module mẫu `src/modules/events/`.

Các luật hay bị vi phạm nhất:
- CommonJS (`require`), Express 5, EJS, Bootstrap 5 + jQuery 3.7 qua CDN. Không React, Tailwind, ORM, axios, moment. Không cài package mới.
- Phân lớp route → validator → controller → service. SQL chỉ qua `src/config/db.js` và luôn dùng tham số `?`. Tên bảng/cột đúng `schema.sql`.
- API trả `res.ok(data, meta)`; lỗi `throw new AppError(code, message, status)` với mã trong `API_CONTRACT.md`. Không cần try/catch chỉ để `next(err)`.
- Thao tác vé chỉ qua stored procedure. Quyền kiểm tra ở server bằng `requireLogin` / `requireRole`; không tin id, role, giá từ client.
- View EJS: không `<script>` inline, không `onclick=`, in dữ liệu bằng `<%= %>`; màu chỉ dùng biến trong `public/css/tokens.css`.
- Gemini chỉ gọi qua `src/ai/gemini.js`, mô hình tự dựng chỉ qua `src/services/aiService.js`; tên model đọc từ biến môi trường; agent chỉ có tool đọc; code Python chỉ trong `ai-service/`.
- Chỉ sửa file thuộc phạm vi việc đang làm. Xong chạy `npm run lint` và `npm run check`.
