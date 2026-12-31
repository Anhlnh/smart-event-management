# UI GUIDE — Giao diện SEMS

Phong cách (bố cục mới 24/12): vuông góc, nền trắng, vùng chia bằng đường kẻ 1 px, không bóng đổ, không gradient. Xanh cobalt
cho hành động chính, vàng cho điểm nhấn trên nền xanh, tím chỉ dành cho trợ lý AI. Mỗi danh mục sự kiện có một màu dùng giống nhau
ở mọi trang. Phụ trách: P2. Thay đổi token phải qua P2.

## Token (định nghĩa ở `public/css/tokens.css`)

| Token | Giá trị | Dùng cho |
| --- | --- | --- |
| `--ss-primary` | #1F4FD8 xanh cobalt | Nút chính, trạng thái chọn, nền khối đầu trang chủ |
| `--ss-secondary` | #163BA6 xanh đậm | Link, icon, badge chữ |
| `--ss-ink` | #0F1B33 navy đậm | Tiêu đề, logo chữ, footer |
| `--ss-highlight` | #FFC933 vàng | Nút tìm kiếm trên nền xanh, viền khung vé |
| `--ss-ai` | #6B3FD4 tím | Khung chat, ô hỏi tài liệu |
| `--ss-surface-soft` / `--ss-bg-deep` | #E8EEFC / #F2F5FD | Badge, nền section xen kẽ |
| `--ss-bg`, `--ss-surface` | #FFFFFF | Nền trang, thẻ, form |
| `--ss-danger` / `--ss-success` / `--ss-warning` | #B4232C / #0A6844 / #7A5200 | Lỗi / thành công, miễn phí / cảnh báo |
| Font | Be Vietnam Pro 400/500/600/700 | Toàn site |
| Bo góc, bóng đổ | 0, none | Vẫn dùng `var(--ss-radius…)`, `var(--ss-shadow…)`, không viết số trực tiếp |

## Màu theo danh mục

Gắn `<%= topicClass(danh mục) %>` (tên hoặc slug) lên khối cha, bên trong dùng `var(--tp)` (đậm), `var(--tp-soft)` (nền),
`var(--tp-deep)` (chữ trên nền nhạt) hoặc class `ss-badge-topic`. Ảnh bìa luôn lấy qua `coverOf(event)`: sự kiện chưa có ảnh dùng
hình minh hoạ của danh mục ở `public/img/covers/` (mỗi danh mục 3 hình, chọn theo tên rồi theo id). Quy tắc chọn màu ở `src/utils/topic.js`; danh mục mới tự nhận một màu.

| Danh mục | Khoá | Màu |
| --- | --- | --- |
| Công nghệ | `tech` | xanh cobalt |
| Khởi nghiệp | `start` | cam |
| Kỹ năng | `skill` | xanh ngọc |
| Văn hoá – Thể thao | `culture` | hồng |
| Học thuật | `acad` | tím |
| Tuyển dụng – Nghề nghiệp | `career` | vàng |
| Tình nguyện – Cộng đồng | `volunteer` | lục |
| Đoàn – Hội | `union` | đỏ |

## Thành phần dùng chung (`views/partials/components/`)

| Partial | Tham số | Dùng ở |
| --- | --- | --- |
| `event-card` | `event` (EventCard) | Trang chủ, danh sách, tìm kiếm, yêu thích |
| `event-row` | `event` (EventCard) | Trang chủ, mục Sắp diễn ra |
| `topic-strip` | — | Dải màu dưới header: trang chủ, danh sách, chi tiết |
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

## Kiểm tra bố cục toàn site (P2.06)

Dùng dữ liệu thử ở 360, 768 và 1280 px. Thử thêm 992 px khi sidebar xuất hiện và 1200 px khi lưới thống kê đổi số cột.
Kiểm tra cả sau khi tải xong phông chữ và mở menu, hộp thoại. Trang không được cuộn ngang.
Riêng dải gợi ý tìm kiếm và thanh mục của sự kiện có thể cuộn trong khung để chọn mục cuối.

### Trang công khai và tài khoản

| Trang | Cách thử và kết quả cần thấy |
| --- | --- |
| Sự kiện, diễn giả, ban tổ chức, FAQ, vé và lịch sử xem | Dùng tên hoặc đường dẫn dài liền mạch trong giới hạn của trường. Chữ xuống dòng trong khung, không đẩy nút thao tác ra ngoài. Thẻ có giới hạn hai dòng vẫn giữ giới hạn đó. |
| C13 khi chưa có quyền | Mở video dành cho người có vé khi chưa đăng nhập ở 360 px. Thử thêm cỡ chữ 125%. Đọc được cả lý do, thấy và bấm được hai nút Đăng nhập và Xem sự kiện. |
| C13 khi có quyền | Khung phát giữ tỷ lệ 16:9. Thử mất kết nối khi tải để kiểm tra nút Thử lại. Tên chương dài được xuống dòng cạnh mốc thời gian, không cần cuộn ngang. |

### Ban tổ chức và quản trị

| Trang | Cách thử và kết quả cần thấy |
| --- | --- |
| Các trang dùng sidebar | Dưới 992 px, mở và đóng menu của từng vai trò. Từ 992 px, sidebar rộng 240 px và không che nội dung. |
| O01, A01, A08 | Kiểm tra cả nhóm 3, 4 và 6 thẻ. Ở 1280 px, mỗi nhóm chiếm trọn một hàng. Ở 360 px, hai cột không đè nhau và ngày trên biểu đồ 7 ngày đọc được. |
| O11, O13 | Chọn sự kiện có tên dài và doanh thu 1.234.567.890 ₫. Đọc đủ số tiền và đơn vị, kể cả khi tên sự kiện xuống dòng. |
| A03, A06 | Thử email dài hơn 80 ký tự. Nội dung phải xuống dòng trong khung và các nút duyệt, từ chối, ẩn, giữ vẫn nhìn thấy. |
| O05, O13, A04, A05, A08 | Thử bảng người tham gia, đơn hàng, người dùng, danh mục và nhật ký AI ở 360, 767 và 768 px. Dưới 768 px, mỗi dòng phải đọc được theo từng trường, không cần cuộn ngang để thấy trạng thái, nút khoá, sửa hoặc xoá. Từ 768 px, giữ bố cục bảng và chỉ cuộn ngang trong `table-responsive` nếu cần. |
| O02, O12, A02, A03, A06 | Chọn bộ lọc cuối cùng. Các lựa chọn và trạng thái đang chọn phải hiển thị đủ trong khung. |
| Diễn giả, video, danh mục và kho tri thức | Mở rồi đóng hộp thoại thêm hoặc sửa ở cả ba chiều rộng. Trong hộp thoại sửa video, thêm một chương và kiểm tra ô mốc thời gian, tên chương, nút xoá và nút lưu. |

Năm bảng này dùng `ss-record-table`. Giữ `th scope="col"` và thêm `data-label` tiếng Việt cho từng
`td` để có nhãn trên điện thoại. Dùng `ss-table-text` cho nội dung dài, `ss-record-wide` cho ô cần cả
hàng trên màn hình nhỏ. Cả hai bố cục dùng chung dữ liệu và nút thao tác. Chạy
`node --test database/tests/responsive-tables.test.js` để kiểm tra nhãn và nội dung mẫu.

## Thư viện frontend (CDN, đã cho phép trong CSP)

| Thư viện | Thẻ | Dùng ở |
| --- | --- | --- |
| Bootstrap 5.3.9, Bootstrap Icons 1.13.2, jQuery 3.7.1 | nạp sẵn ở `head`/`scripts` | mọi trang |
| hls.js 1.7.4 | `https://cdn.jsdelivr.net/npm/hls.js@1.7.4/dist/hls.min.js` | C13 |
| Chart.js 4.4.7 | `https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js` | O11, O12, A01 |
| html5-qrcode 2.3.8 | `https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/html5-qrcode.min.js` | O06 |
| Socket.IO client | `/socket.io/socket.io.js` (server tự phục vụ) | trang có real-time |

Thêm thư viện qua `pageScripts` của partial `scripts`, không sửa `head` cho thư viện chỉ một trang dùng.
Phát video: `<video controls playsinline>`; Safari phát HLS gốc, trình duyệt khác dùng `Hls.isSupported()`.

## Chữ hiển thị

- Tiếng Việt có dấu, câu ngắn, giọng thân thiện, không viết hoa toàn bộ.
- Ngày giờ dùng helper: `fmtDateTime` → `18:00 13/12/2026`; tiền `fmtMoney` → `50.000 ₫` hoặc `Miễn phí`.
- Nút dùng động từ: "Đăng ký vé", "Lưu nháp", "Gửi duyệt", không dùng "OK", "Submit".
