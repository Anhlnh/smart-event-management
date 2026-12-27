# Rà bảo mật SEMS (P6.11)

Ngày rà: 16/12/2026, trên `main` sau PR #50. Phạm vi: toàn bộ route Node (119 route), phiên đăng nhập, CSRF, phân quyền,
upload, AI và thư viện phụ thuộc. Phần lớn được kiểm tự động bằng `npm run test:security` để rà lại được sau mỗi lần merge.

## 1. Kiểm thử tự động (`database/tests/security.js`)

| Hạng mục          | Cách kiểm                                                                                                                                               | Kết quả                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| Ma trận quyền     | Duyệt mọi route đang mount (không liệt kê tay). Route cần đăng nhập: khách bị chuyển `/login` hoặc 401. Khu BTC: người tham gia 403. Khu admin: BTC 403 | 172 lần thử, đều chặn đúng    |
| CSRF              | Gửi mọi request ghi (55 route POST/PUT/DELETE) với đúng vai trò nhưng thiếu token                                                                       | Đều 403 `CSRF_INVALID`        |
| IDOR giữa hai BTC | BTC A mở 10 trang và gọi 16 API trên sự kiện, diễn giả, video, phiên Q&A, vé của BTC B (sửa, gửi duyệt, check-in, gửi email, sinh poster…)              | Đều 403/404, DB không đổi     |
| Phiên hỗ trợ      | Người dùng B đọc phiên chat hỗ trợ của A                                                                                                                | Bị chặn                       |
| Header            | CSP `default-src 'self'`, không cho script inline; `nosniff`; chống nhúng iframe; ẩn `X-Powered-By`                                                     | Đạt                           |
| Cookie phiên      | `HttpOnly`, `SameSite=Lax`, `Secure` khi production (có `trust proxy` cho Render/Railway)                                                               | Đạt                           |
| XSS               | Tên người dùng `<script>…</script><img onerror>` hiển thị lại trên trang                                                                                | Được escape                   |
| SQL injection     | Chuỗi `' OR 1=1 --`, `"; DROP TABLE users; --`, ký tự `%_\`, chuỗi 300 ký tự ở tìm kiếm; tham số sort lạ                                                | Không lỗi, bảng còn nguyên    |
| Brute force       | Sai mật khẩu 6 lần trong 15 phút từ một IP                                                                                                              | Lần 6 bị 429                  |
| Rate limit AI     | Gọi `/api/agent/chat` liên tục                                                                                                                          | Quá 10 lần/phút bị 429        |
| Khoá tài khoản    | Admin khoá người đang đăng nhập; admin tự khoá mình                                                                                                     | Phiên mất hiệu lực ngay; chặn |

Các bộ khác đã kiểm phần riêng: `test:auth` (khoá tạm sau 5 lần sai, token đặt lại mật khẩu băm SHA-256, dùng 1 lần, đổi session
id khi đăng nhập), `test:race` (100 người tranh 50 vé), `test:tickets` (người khác không xem/huỷ được vé), `test:upload`
(giới hạn định dạng, kích thước, chữ ký Cloudinary chỉ cho BTC sở hữu), `test:ai` (agent chỉ đọc, không chiếm phiên người khác,
chỉ chọn được poster vừa sinh, nội dung người khác viết đi qua `<data>`).

## 2. Lỗi tìm thấy và đã sửa

| #   | Lỗi                                                                                                                                                                                                                      | Mức        | Sửa                                                                                                                                    |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Trang có tham số đường dẫn sai (vd `/organizer/events/abc/edit`) chạy SQL với `NaN`, trả 500 và in lỗi SQL vào log                                                                                                       | Thấp       | `middlewares/validate.js`: tham số đường dẫn sai trên trang → 404 (PR #49)                                                             |
| 2   | Body JSON quá 1 MB hoặc JSON hỏng trả 500 `INTERNAL`                                                                                                                                                                     | Thấp       | `middlewares/error.js`: 413 / 400 `VALIDATION_ERROR` (PR #50)                                                                          |
| 3   | Giới hạn đăng nhập đếm cả lần đăng nhập **đúng**: 5 lần/15 phút/IP. Cả lớp dùng chung wifi trường (một IP) thì người thứ 6 không vào được, đúng lúc demo                                                                 | Trung bình | `middlewares/rateLimit.js`: chỉ đếm lần sai; quên mật khẩu vẫn đếm mọi lần để chống spam email                                         |
| 4   | `express-mysql-session` kéo theo `mysql2@3.10.2` có 2 lỗ hổng đã công bố (GHSA-3f6p-5ww8-9rcr lộ mật khẩu khi bị hạ cấp plugin xác thực, GHSA-rgwj-5xj2-c3m3 DoS giải nén). Bản `mysql2` chính của app (3.26.1) không bị | Cao        | `package.json` → `overrides` cho thư viện phiên dùng chung `mysql2` của app. `npm audit --omit=dev`: 0 lỗ hổng. Không thêm package mới |

## 3. Đã đúng từ đầu (giữ nguyên)

- SQL chỉ dùng `?`; tên cột sort đi qua whitelist; `npm run check` chặn template string chứa giá trị trong SQL.
- Mọi truy vấn khu BTC lọc theo `organizer_id` trong session; `user_id`, `role`, `price` không lấy từ client.
- Thao tác vé chỉ qua procedure có khoá dòng (`FOR UPDATE`), QR là 32 byte ngẫu nhiên, không chứa id.
- Mật khẩu bcrypt cost 10; thông báo đăng nhập sai dùng chung, không lộ email có tồn tại hay không.
- Upload kiểm MIME và kích thước bằng multer trước khi lên Cloudinary; video tải thẳng bằng chữ ký server có hạn.
- AI: agent không có tool ghi; tham số LLM sinh được kiểm như input người dùng; tài liệu, mô tả, nhận xét đưa vào prompt trong
  `<data>`; ảnh AI chỉ thành ảnh bìa khi BTC chọn và phải đúng ảnh vừa sinh; mọi route AI có `aiLimiter`; khoá API chỉ ở server.
- Trang `/dev/components` chỉ có khi `NODE_ENV=development`; trang lỗi production không in stack.

## 4. Lưu ý khi deploy (P6.10)

1. `NODE_ENV=production` (bật cookie `Secure`, tắt `/dev/components`, ẩn stack).
2. `SESSION_SECRET` ngẫu nhiên ≥ 32 ký tự, khác bản dev; không commit `.env`.
3. `DB_SSL=true` với Aiven; user DB chỉ cần quyền trên database của nhóm.
4. `AI_SERVICE_TOKEN` đặt giống nhau ở Node và ai-service, link ngrok/Colab không công khai ra ngoài.
5. Tài khoản demo mật khẩu `Demo@123` chỉ dùng cho buổi demo; đổi mật khẩu admin nếu để web chạy lâu.

## 5. Chưa làm (ngoài phạm vi đồ án)

- Xác thực 2 bước, chính sách mật khẩu theo danh sách mật khẩu lộ.
- Quét mã độc file tải lên (dựa vào Cloudinary lưu riêng, không chạy file trên server).
- Thanh toán trực tuyến nằm ngoài phạm vi. Hệ thống không nhận thông báo thanh toán và không miễn kiểm tra CSRF cho đường dẫn cũ.
