# UI GUIDE — Giao diện SEMS

Phong cách: áp phích và tờ lịch. Màu xanh làm chủ, mọi khối vuông góc (không bo), không đổ bóng, không gradient. Các mục
ngăn nhau bằng đường kẻ mảnh; chỉ đóng khung khi thật sự là một khối riêng (thẻ, form, hộp vé). Có hai chế độ sáng và tối.
Phụ trách: P2. Thay đổi token phải qua P2.

## Sáng và tối

- `public/js/theme.js` chạy ở `<head>`, gắn `data-bs-theme="light|dark"` vào `<html>` (Bootstrap 5.3 dùng chung thuộc tính này)
  và lưu lựa chọn ở `localStorage` khoá `ss-theme` (`light`, `dark`, `auto` = theo máy).
- Nút chọn là partial `theme-toggle`, đã có sẵn trên header và menu điện thoại.
- Viết CSS bằng token thì tự đúng ở cả hai chế độ. Thêm token màu phải khai báo ở **cả hai** khối trong `tokens.css`.
- Phần vẽ bằng canvas (Chart.js) không tự đổi màu: nghe sự kiện `ss:theme` trên `document` rồi vẽ lại (mẫu: `organizer-stats.js`).
- Trước khi mở PR giao diện, xem trang ở cả hai chế độ.

## Token (định nghĩa ở `public/css/tokens.css`)

| Token | Sáng | Tối | Dùng cho |
| --- | --- | --- | --- |
| `--ss-primary` | #1238E8 | #2D5BFF | **Nền** nút chính, mục đang chọn. Không dùng làm màu chữ |
| `--ss-secondary` | #1238E8 | #86AAFF | **Chữ** màu xanh: link, icon, giờ |
| `--ss-heading` | #0B1A44 | #EDF2FF | Tiêu đề, chữ nhấn, viền nút phụ |
| `--ss-display` | #1238E8 | #7BA2FF | Tiêu đề lớn bằng font Phudu |
| `--ss-bg` / `--ss-surface` | #FFFFFF | #060E22 / #0B1734 | Nền trang / thẻ, form, modal |
| `--ss-surface-soft` | #E9EFFD | #14244D | Khối nhấn, khung chat, nhãn |
| `--ss-border` / `--ss-border-strong` | #D3DCF0 / #8497C4 | #223765 / #5A74B3 | Đường kẻ / viền ô nhập |
| `--ss-success`, `--ss-warning`, `--ss-danger` (kèm `-soft`) | | | Chữ trạng thái (kèm nền nhạt) |
| `--ss-danger-fill` | #B4232C | #C2303A | Nền nút xoá, chữ trắng |
| `--ss-poster-1..4-*` | | | Bốn tông áp phích, dùng qua class `ss-tone-1..4` |

| Font | Dùng cho |
| --- | --- |
| Phudu 700/800/900 (`--ss-font-display`) | Tiêu đề lớn, tên sự kiện trên áp phích, số ngày. Font chỉ có chữ hoa; không dùng cho đoạn văn, nút, bảng |
| Barlow 400/500/600/700 (`--ss-font`) | Mọi chữ còn lại |

## Hình minh hoạ sự kiện

Sự kiện, video chưa có ảnh bìa được thay bằng hình vẽ theo nội dung (`public/img/poster-art.svg`, mỗi `<symbol>` một hình).

- Trong view: `include('components/art', { name: posterArt(event.title, event.category) })`, bọc ngoài bằng `ss-tone-<%= posterTone(event.id) %>`.
- Trong JS: `ssPosterArt.element(title, category)`.
- Luật chọn hình theo tên nằm ở `public/js/poster-art.js` (server và trình duyệt dùng chung). Muốn thêm hình: vẽ `<symbol>` khung
  400×400, tô bằng `var(--art-a)` … `var(--art-d)`, rồi thêm một dòng vào `RULES`.

## Thành phần dùng chung (`views/partials/components/`)

| Partial | Tham số | Dùng ở |
| --- | --- | --- |
| `event-card` | `event` (EventCard) | Danh sách, tìm kiếm, yêu thích |
| `poster` | `event`, `tone` 1–4, `size` (`big`, `wide`, `tall`, `full` hoặc rỗng) | Tường áp phích ở trang chủ |
| `art` | `name` | Hình minh hoạ khi chưa có ảnh bìa |
| `theme-toggle` | `showText?` | Header, menu điện thoại |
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
- `/events` mặc định là tờ lịch ba tuần (`?view=calendar&week=YYYY-MM-DD`), xem dạng thẻ bằng `?view=list`.
- Lưới thẻ: `row g-3`, cột `col-12 col-sm-6 col-lg-4` (3 thẻ/hàng trên desktop).
- Khu ban tổ chức/admin: sidebar trái 240 px (ẩn thành offcanvas dưới 992 px) + nội dung.
- Form: label trên input, lỗi bằng `is-invalid` + `invalid-feedback` ngay dưới ô; nút chính ở cuối, bên phải.
- Bảng quản trị: `table table-hover align-middle`, bọc `table-responsive`; hành động ở cột cuối bằng nút icon có `aria-label`.
- Trạng thái dạng badge: dùng `badge` hoặc `ss-badge` + màu theo bảng dưới.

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

- Tiếng Việt có dấu, câu ngắn, giọng thân thiện, không gõ hoa toàn bộ (tiêu đề Phudu tự hiện chữ hoa, trong code vẫn viết thường).
- Ngày giờ dùng helper: `fmtDateTime` → `18:00 13/12/2026`; tiền `fmtMoney` → `50.000 ₫` hoặc `Miễn phí`.
- Nút dùng động từ: "Đăng ký vé", "Lưu nháp", "Gửi duyệt", không dùng "OK", "Submit".
