# Deploy SEMS (P6.10)

Web Node chạy trên **Render** (gói free, region Singapore), database **Aiven MySQL** (gói free), ảnh/video **Cloudinary**,
AI hội thoại **Gemini**. ai-service (mô hình tự dựng, cần GPU) chạy trên **Colab** khi demo và nối vào qua URL ngrok.

## 1. Aiven MySQL

1. Aiven Console → **Create service** → MySQL → gói Free → region gần Việt Nam (Singapore nếu có).
2. Đợi trạng thái **Running**, mở service → **Overview → Connection information**, ghi lại `Host`, `Port`, `User`
   (`avnadmin`), `Password`, `Database name` (`defaultdb`). Aiven bắt buộc SSL nên `DB_SSL=true`.

**Trước khi merge nếu bật tự triển khai**, xác nhận đúng DB và có bản sao lưu khôi phục được.
Bước build chạy SQL trực tiếp trên DB cấu hình cho service. Đọc các tệp trong `database/migrations` trước khi chạy.
Đặc biệt, nếu còn sự kiện Đoàn - Hội cũ trong danh sách, `002_rut_gon_du_lieu_demo.sql` có thể xoá đến 62 sự kiện
cùng vé, check-in, phản hồi và album liên quan rồi thêm dữ liệu demo. Nếu cần giữ chúng, dừng và thống nhất với nhóm.
Quay lại bản web cũ không tự khôi phục dữ liệu đã xoá.

`npm run db:init` khoá theo tên DB trong suốt lần chạy. Bỏ biến `DB_RESET` khỏi môi trường.

- DB trống hoặc chỉ có bảng `sessions` sẽ nhận phần tạo bảng của `schema.sql`, procedure, trigger và seed.
- Với DB SEMS đã có bảng, lệnh chạy migration theo thứ tự rồi nạp lại procedure và trigger. Migration 001 có thể
  bổ sung `event_photos`. Migration 003 thêm ràng buộc. Không nạp lại `seed.sql`.
- Thiếu bảng bắt buộc, thiếu quyền xem bảng, có lượt khởi tạo khác hoặc `DB_RESET=true` sẽ làm lệnh dừng.
  Kiểm tra tên DB, quyền và log lần chạy trước. Trên DB dùng chung, tránh `db:schema`, `db:seed` và `npm test`.

Sau mỗi lần deploy, tìm dấu `⚠` trong log build:

- `Chưa thêm được <bảng>.<luật>`: dữ liệu cũ đang vi phạm luật đó. Sửa dữ liệu rồi deploy lại; web vẫn chạy bình thường.
- `Máy chủ MySQL không cho tạo trigger` cho biết build đã bỏ qua bước này do quyền MySQL.
  Ghi nhận phần thiếu và nhờ quản trị DB kiểm tra. Build thành công chưa xác nhận đủ trigger.

## 2. Render

### Service nhóm đang dùng

1. Nhóm trưởng mở đúng workspace và service theo URL công khai. Đối chiếu repo `Anhlnh/smart-event-management`,
   nhánh `main`, trạng thái tự triển khai và commit của lần chạy gần nhất trong **Events**.
2. Kiểm tra cấu hình thực tế với `render.yaml`. Build dùng `npm ci && npm run db:init`, start dùng `npm start`,
   health check dùng `/healthz`. Đặt `NODE_ENV=production`, `APP_URL` đúng URL HTTPS, `DB_SSL=true`.
   Kiểm tra các biến DB và dịch vụ trong **Environment** mà không chia sẻ giá trị bí mật.
3. Sau khi hoàn tất bước sao lưu và merge, theo dõi lần deploy của commit mới. Nếu chưa có lượt chạy và nhóm
   đã sẵn sàng, chọn **Manual Deploy → Deploy latest commit**. Đọc log build và khởi động, đối chiếu mục 3.

### Tạo service lần đầu

1. Render Dashboard → **New → Blueprint** → kết nối GitHub, chọn repo `smart-event-management`, nhánh `main`.
   Render đọc `render.yaml` ở gốc repo.
2. Render hỏi các biến `sync: false`. Điền:

| Biến                                                                   | Giá trị                                                                     |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `APP_URL`                                                              | URL Render cấp, ví dụ `https://sems-xxxx.onrender.com` (sửa lại sau khi có) |
| `DB_HOST`, `DB_PORT`, `DB_PASSWORD`                                    | Lấy ở Aiven (mục 1)                                                         |
| `GEMINI_API_KEY`                                                       | Khoá ở aistudio.google.com → API keys                                       |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Cloudinary Dashboard → API Keys                                             |
| `AI_SERVICE_URL`                                                       | Để trống nếu chưa chạy Colab; có ngrok thì dán URL vào                      |
| `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD`                              | Để trống được (thư chỉ ghi log); Mailtrap hoặc Gmail app password nếu cần   |

`SESSION_SECRET` và `AI_SERVICE_TOKEN` Render tự sinh. Khi chạy ai-service trên Colab, copy `AI_SERVICE_TOKEN` từ Render
(service → Environment) sang biến cùng tên trong notebook.

3. Khi gửi thư thật, cấu hình thêm `SMTP_PORT` và `MAIL_FROM` theo nhà cung cấp, dùng địa chỉ gửi đã xác minh.
   Bấm **Apply** sau khi kiểm tra cấu hình. Theo dõi log khởi tạo, bảo vệ các tài khoản demo trước khi chia sẻ URL.

## 3. Sau khi deploy

Từ bản repo đã có lệnh `deploy:check`, thay `https://sems-xxxx.onrender.com` bằng URL của service.
Lấy SHA của `main` sau merge, vì squash tạo commit mới.

```bash
git fetch origin main
npm run deploy:check -- https://sems-xxxx.onrender.com $(git rev-parse origin/main)
```

Lệnh chỉ gửi GET công khai, không cần `.env`. Kết quả đạt khi `/healthz` báo `up`, `/api/events?limit=1` trả
danh sách hợp lệ và cả trang chủ lẫn `/login` dùng phiên bản CSS và JS khớp 8 ký tự đầu của SHA.
Đối chiếu thêm SHA trong **Events**. Nếu gặp 502 lúc khởi động, đợi service sẵn sàng và thử lại.
Nếu sai SHA hoặc vẫn lỗi, kiểm tra đúng URL, nhánh, commit đang phục vụ, log build và log khởi động.

- Kiểm tra bằng tài khoản thử của nhóm cho từng vai trò. Mở danh sách sự kiện và kiểm tra phiên sau khi tải lại.
  Xác nhận hiển thị Q&A từ điện thoại và màn hình MC trên phiên thử. Không tạo dữ liệu thử trên DB thật khi chưa được phép.
- Ghi nhận URL, SHA, thời điểm, kết quả từng bước và cảnh báo còn lại trước khi chốt P6.10. Giữ kín cookie và khoá.
- Camera check-in (P5.07) cần HTTPS: URL Render đã là HTTPS.
- Gói free của Render tạm ngủ sau 15 phút không có truy cập; lần mở đầu tiên chờ khoảng 30–60 giây. Trước buổi demo mở
  web trước vài phút.
- Đổi biến môi trường: Render → service → **Environment** → sửa → Render tự deploy lại.
- Xem lỗi: Render → service → **Logs**.

## 4. Lỗi thường gặp

| Hiện tượng                                         | Cách sửa                                                                                                              |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Build báo `[db:init] ... ECONNREFUSED / ETIMEDOUT` | Sai `DB_HOST`/`DB_PORT` hoặc service Aiven đang tắt (gói free tự tắt khi lâu không dùng: bật lại trong Aiven Console) |
| `Access denied for user 'avnadmin'`                | Sai `DB_PASSWORD`                                                                                                     |
| Trang báo "Trợ lý AI tạm thời không phản hồi"      | Sai `GEMINI_API_KEY` hoặc tên model; xem Logs                                                                         |
| Đăng nhập xong vẫn bị đẩy về trang đăng nhập       | `NODE_ENV=production` cần HTTPS cho cookie: mở bằng URL `https://`, không dùng `http://`                              |
| Upload ảnh báo lỗi                                 | Thiếu hoặc sai 3 biến Cloudinary                                                                                      |
