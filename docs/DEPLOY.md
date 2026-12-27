# Deploy SEMS (P6.10)

Web Node chạy trên **Render** (gói free, region Singapore), database **Aiven MySQL** (gói free), ảnh/video **Cloudinary**,
AI hội thoại **Gemini**. ai-service (mô hình tự dựng, cần GPU) chạy trên **Colab** khi demo và nối vào qua URL ngrok.

## 1. Aiven MySQL

1. Aiven Console → **Create service** → MySQL → gói Free → region gần Việt Nam (Singapore nếu có).
2. Đợi trạng thái **Running**, mở service → **Overview → Connection information**, ghi lại `Host`, `Port`, `User`
   (`avnadmin`), `Password`, `Database name` (`defaultdb`). Aiven bắt buộc SSL nên `DB_SSL=true`.

Không cần tạo bảng bằng tay: lần deploy đầu, `npm run db:init` (trong build command) thấy database trống sẽ tự chạy
`schema.sql`, `procedures.sql`, `triggers.sql`, `seed.sql`. Các lần deploy sau thấy đã có bảng `events` thì không nạp lại seed, chỉ chạy các file
trong `database/migrations`. Riêng `002_rut_gon_du_lieu_demo.sql` xoá 62 sự kiện cũ của Đoàn - Hội (kèm vé, phản hồi, album ảnh) và
thêm 10 sự kiện mẫu; file chỉ có tác dụng một lần. `003_rang_buoc.sql` chỉ thêm ràng buộc, không sửa hay xoá dòng nào.

Sau mỗi lần deploy, tìm dấu `⚠` trong log build:

- `Chưa thêm được <bảng>.<luật>`: dữ liệu cũ đang vi phạm luật đó. Sửa dữ liệu rồi deploy lại; web vẫn chạy bình thường.
- `Máy chủ MySQL không cho tạo trigger`: tài khoản không đủ quyền. Web vẫn chạy đúng vì service đã kiểm tra cùng các luật.

Muốn nạp lại từ đầu: thêm biến `DB_RESET=true`, deploy một lần, rồi **xoá biến đó**.

## 2. Render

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

3. Bấm **Apply**. Build lần đầu khoảng 3–5 phút (cài package + nạp seed). Xong mở URL, đăng nhập `admin@sems.local` /
   `Demo@123` để kiểm tra.

## 3. Sau khi deploy

- Kiểm tra nhanh: `<APP_URL>/healthz` trả `{ ok: true }`; trang chủ có sự kiện; đăng nhập 4 vai trò.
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
