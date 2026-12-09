## [Mã việc] Tên việc

**Tính năng / màn hình:** F.., AI.., C/O/A..
**Link sheet:** (dòng của việc trong tab "Việc SEMS" trên Google Sheet nhóm)

### Đã làm
-

### Cách kiểm tra bằng tay
1. Đăng nhập tài khoản demo …
2. Vào …
3. Kết quả mong đợi …

### File dùng chung bị sửa (nếu có) và lý do
-

### Checklist (docs/REVIEW_CHECKLIST.md)
- [ ] `npm run lint` và `npm run check` sạch
- [ ] Chỉ sửa trong phạm vi việc; không thêm package; không đổi schema/API contract
- [ ] SQL dùng `?`, đúng tên bảng/cột; route có kiểm tra quyền; input được validate
- [ ] API theo format `{ ok, data }` / `AppError`
- [ ] View không script inline, in dữ liệu bằng `<%= %>`, màu từ tokens.css, ổn ở 360 px
- [ ] Đáp ứng tiêu chí chấp nhận trong docs/SPEC.md
- [ ] (AI) gọi qua gemini.js / aiService.js, có dự phòng khi ai-service tắt, route có aiLimiter; sửa ai-service thì `ruff check .` + `pytest` sạch
