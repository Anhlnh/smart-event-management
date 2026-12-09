# REVIEW CHECKLIST — Soát trước khi mở PR và khi review

Người mở PR tự đánh dấu trong mô tả PR; người review kiểm lại.

## Tự động

- [ ] `npm run lint` sạch
- [ ] `npm run check` sạch
- [ ] `npm run dev` chạy được, không lỗi console server khi mở các trang đã sửa

## Phạm vi

- [ ] Chỉ làm đúng mã việc trong tiêu đề; không sửa file ngoài phạm vi (hoặc đã ghi rõ lý do)
- [ ] Không thêm package mới (hoặc đã được nhóm trưởng duyệt)
- [ ] Không đổi schema / API contract (hoặc đã có Issue `contract-change` được duyệt và file contract đã cập nhật)
- [ ] Đối chiếu đủ tiêu chí chấp nhận của các mã F/AI liên quan trong `docs/SPEC.md`

## Backend

- [ ] Route → validator → controller → service; controller không có SQL
- [ ] Mọi SQL dùng `?`; sort/cột động qua whitelist
- [ ] Tên bảng/cột đúng `database/schema.sql`
- [ ] Route cần quyền có `requireLogin` / `requireRole`; dữ liệu BTC lọc theo session; không tin id/role/giá từ client
- [ ] Input được validate, thông điệp lỗi tiếng Việt
- [ ] API trả `res.ok()` / ném `AppError` với mã trong API_CONTRACT
- [ ] Thao tác vé chỉ qua procedure
- [ ] Không `console.log`, không hard-code khoá/URL

## Frontend

- [ ] View có head/header/footer/scripts; in dữ liệu bằng `<%= %>`
- [ ] Không script inline, không `onclick=`; JS trang ở `public/js/pages/`
- [ ] Gọi API bằng `api.*`; lỗi hiện bằng `ui.toast`
- [ ] Màu chỉ từ `tokens.css` / class Bootstrap
- [ ] Có trạng thái rỗng / đang tải / lỗi; hiển thị ổn ở 360 px

## AI (nếu có)

- [ ] Gọi qua `src/ai/gemini.js`, có `feature`; prompt ở `src/ai/prompts`
- [ ] Không tin tham số LLM; agent chỉ có tool đọc; kết quả tìm kiếm lọc lại quyền/trạng thái ở Node
- [ ] Dữ liệu ngoài bọc `asData`; route có `aiLimiter`
- [ ] Lỗi Gemini không làm sập trang
