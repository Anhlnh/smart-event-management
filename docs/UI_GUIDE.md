# UI GUIDE — Giao diện SEMS

Phong cách: sạch, nhiều khoảng trắng, ít màu. Nền trắng ngà, chữ và nút chính navy, nhấn bằng xanh thép. Không gradient,
không bóng đổ đậm, không icon nhiều màu. Phụ trách: P2. Thay đổi token phải qua P2.

## Token (định nghĩa ở `public/css/tokens.css`)

| Token | Giá trị | Dùng cho |
| --- | --- | --- |
| `--ss-primary` | #1B2A4A navy | Nút chính, tiêu đề, logo, nền phần nhấn đậm |
| `--ss-secondary` | #3D5A80 xanh thép | Link, icon, nút phụ, badge chữ |
| `--ss-accent-soft` | #A9C1DE | Viền nhấn, trạng thái chọn |
| `--ss-surface-soft` | #E6ECF4 | Nền hero, nền khung chat agent, badge |
| `--ss-bg` | #F7F5EF trắng ngà | Nền trang |
| `--ss-surface` | #FFFFFF | Thẻ, form, modal |
| `--ss-danger` | #B4232C đỏ trầm | Lỗi, hết vé, nút huỷ |
| `--ss-success` / `--ss-warning` | #2E7D4F / #B7791F | Trạng thái thành công / cảnh báo |
| Font | Be Vietnam Pro 400/500/600/700 | Toàn site |
| Bo góc | 6 px (nút, input), 10 px (thẻ), 16 px (khối lớn) | |

## Thành phần dùng chung (`views/partials/components/`)

| Partial | Tham số | Dùng ở |
| --- | --- | --- |
| `event-card` | `event` (EventCard) | Trang chủ, danh sách, tìm kiếm, yêu thích |
| `pagination` | `meta`, `query` | Mọi danh sách |
| `empty-state` | `message`, `actionHref?`, `actionText?` | Mọi danh sách |
| `video-card` (P2.03) | `video` (VideoCard) | Thư viện VOD, trang sự kiện |
| `loading`, `error-state`, `confirm-modal` (P2.03) | | Danh sách tải bằng JS |
| `agent-chat` (P2.04) | — | Mọi trang (widget nổi) |
| `sidebar-organizer`, `sidebar-admin` (P2.02) | `active` | Khu O và A |

JS dùng chung: `ui.toast`, `ui.confirm`, `ui.setLoading`, `ui.escapeHtml` (`public/js/ui.js`); `api.*` (`public/js/api.js`).
Khi chèn chuỗi người dùng nhập vào HTML bằng JS, luôn qua `ui.escapeHtml` hoặc `textContent`.

## Bố cục

- Khung trang: `header` sticky → `<main class="container py-4">` → `footer`.
- Lưới thẻ: `row g-3`, cột `col-12 col-sm-6 col-lg-4` (3 thẻ/hàng trên desktop).
- Khu ban tổ chức/admin: sidebar trái 240 px (ẩn thành offcanvas dưới 992 px) + nội dung.
- Form: label trên input, lỗi bằng `is-invalid` + `invalid-feedback` ngay dưới ô; nút chính ở cuối, bên phải.
- Bảng quản trị: `table table-hover align-middle`, bọc `table-responsive`; hành động ở cột cuối bằng nút icon có `aria-label`.
- Trạng thái dạng badge: dùng `badge rounded-pill` + màu theo bảng dưới.

| Trạng thái | Class |
| --- | --- |
| draft, Chưa bắt đầu | `text-bg-secondary` |
| pending, Chờ duyệt | `text-bg-warning` |
| published, valid, paid, ready | `text-bg-success` |
| rejected, cancelled, failed | `text-bg-danger` |

## Thư viện frontend (CDN, đã cho phép trong CSP)

| Thư viện | Thẻ | Dùng ở |
| --- | --- | --- |
| Bootstrap 5.3.9, Bootstrap Icons 1.13.2, jQuery 3.7.1 | nạp sẵn ở `head`/`scripts` | mọi trang |
| hls.js 1.7.4 | `https://cdn.jsdelivr.net/npm/hls.js@1.7.4/dist/hls.min.js` | C13 |
| Chart.js 4.6.2 | `https://cdn.jsdelivr.net/npm/chart.js@4.6.2/dist/chart.umd.min.js` | O11, O12, A01 |
| html5-qrcode 2.3.8 | `https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/html5-qrcode.min.js` | O06 |
| Socket.IO client | `/socket.io/socket.io.js` (server tự phục vụ) | trang có real-time |

Thêm thư viện qua `pageScripts` của partial `scripts`, không sửa `head` cho thư viện chỉ một trang dùng.
Phát video: `<video controls playsinline>`; Safari phát HLS gốc, trình duyệt khác dùng `Hls.isSupported()`.

## Chữ hiển thị

- Tiếng Việt có dấu, câu ngắn, giọng thân thiện, không viết hoa toàn bộ.
- Ngày giờ dùng helper: `fmtDateTime` → `18:00 13/12/2026`; tiền `fmtMoney` → `50.000 ₫` hoặc `Miễn phí`.
- Nút dùng động từ: "Đăng ký vé", "Lưu nháp", "Gửi duyệt", không dùng "OK", "Submit".
