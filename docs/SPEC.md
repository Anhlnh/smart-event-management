# SPEC — Đặc tả tính năng SEMS (bản cho AI đọc trong repo)

Bản gốc có thể chỉnh sửa: doc "SEMS – Đặc tả tính năng" trên Claude. Khi doc đổi, nhóm trưởng cập nhật file này.
Mã: F = tính năng cơ bản, AI = tính năng AI, C/O/A = màn hình người tham gia / ban tổ chức / admin.
Ưu tiên: **B** = bắt buộc (phải chạy khi demo), **N** = nên có.

## 1. Vai trò và quyền

| Nhóm quyền | Khách | Người tham gia | Ban tổ chức | Admin |
| --- | --- | --- | --- | --- |
| Xem, tìm sự kiện; xem video công khai | Có | Có | Có | Có |
| Hỏi agent và trợ lý tài liệu (chỉ đọc) | Có | Có | Có | Có |
| Đăng ký vé, agent đặt/huỷ vé, phản hồi, bình luận | — | Có | Có (sự kiện của người khác) | — |
| Xem video giới hạn | — | Khi có vé hoặc đã mua | Video sự kiện của mình | Tất cả |
| Gửi câu hỏi Q&A trực tiếp | Có (nhập tên hiển thị) | Có | Có | — |
| Tạo/sửa sự kiện, check-in, tài liệu, video, điều phối Q&A, copilot | — | — | Chỉ sự kiện của mình | — |
| Duyệt sự kiện và ban tổ chức; quản lý người dùng, danh mục; kiểm duyệt; hỗ trợ | — | — | — | Có |

Một tài khoản có một vai trò (`users.role`). Ban tổ chức là người tham gia được admin duyệt (`organizer_profiles.status = 'approved'`).
Quyền luôn kiểm tra ở server (`requireLogin`, `requireRole`); dữ liệu ban tổ chức lọc theo `organizer_id` của session.

## 2. Tính năng cơ bản — khách và người tham gia

| Mã | Tính năng | Tiêu chí chấp nhận | Màn hình | Ưu tiên |
| --- | --- | --- | --- | --- |
| F01 | Đăng ký | Họ tên, email, mật khẩu ≥ 8 ký tự có chữ và số; email trùng báo lỗi rõ; bcrypt; tạo xong tự đăng nhập | C21 | B |
| F02 | Đăng nhập, đăng xuất | Session lưu MySQL; sai 5 lần/15 phút khoá tạm 15 phút; tài khoản bị khoá không đăng nhập được; quay lại trang đang xem | C20 | B |
| F03 | Quên mật khẩu | Email link token dùng 1 lần, hết hạn 30 phút; luôn báo "đã gửi nếu email tồn tại" | C22 | B |
| F04 | Hồ sơ, đổi mật khẩu | Sửa tên, SĐT, avatar (Cloudinary ≤ 2 MB jpg/png/webp); đổi mật khẩu phải nhập mật khẩu cũ | C23, C24 | B |
| F05 | Đăng ký làm ban tổ chức | Form tên tổ chức, mô tả, liên hệ, link minh chứng; trạng thái chờ/duyệt/từ chối kèm lý do; duyệt thì role → organizer | C25 | B |
| F06 | Trang chủ | Sự kiện nổi bật, sắp diễn ra, theo danh mục, video mới; chỉ sự kiện published | C01 | B |
| F07 | Danh sách + bộ lọc | Lọc danh mục, khoảng ngày, online/offline, miễn phí/có phí; sắp xếp; 12/trang; bộ lọc giữ trên URL | C02 | B |
| F08 | Tìm kiếm | FULLTEXT trên sự kiện, diễn giả, video; tab Sự kiện / Video; không có kết quả thì gợi ý hỏi agent | C03 | B |
| F09 | Chi tiết sự kiện | Thông tin, lịch trình phiên, diễn giả, bản đồ, loại vé còn lại, nút đăng ký, ô hỏi trợ lý (AI05), video các phiên | C04 | B |
| F10 | Trang diễn giả, ban tổ chức | Giới thiệu, sự kiện và video liên quan | C05, C06 | B |
| F11 | Yêu thích | Bật/tắt tim trên thẻ sự kiện; trang danh sách yêu thích | C15 | N |
| F12 | Đăng ký vé | Chọn loại vé, số lượng 1–5 (≤ max_per_user); qua `sp_register_ticket`; 100 người bấm cùng lúc không bán quá số vé; vé miễn phí phát hành ngay | C07 | B |
| F13 | Thanh toán VNPay | Đơn pending giữ chỗ 15 phút; xác minh chữ ký ở return URL và IPN; IPN gọi lặp không phát vé 2 lần; hết hạn thì trả số vé | C08, C09 | B |
| F14 | Email vé | Mỗi vé có QR (qr_token 32 byte ngẫu nhiên, không chứa id) và file .ics | — | B |
| F15 | Vé của tôi, huỷ vé | Sắp tới / đã qua; QR lớn; huỷ trước giờ bắt đầu 24 giờ qua `sp_cancel_ticket`; vé có phí chỉ đánh dấu chờ hoàn tiền | C10, C11 | B |
| F16 | Thư viện VOD | Lọc theo sự kiện, danh mục; biểu tượng khoá nếu chưa có quyền xem | C12 | B |
| F17 | Trình xem video | Thẻ `<video>` + hls.js; server kiểm tra quyền (public/attendees/paid) trước khi trả link; chương bấm để nhảy; lưu vị trí mỗi 15 giây; lịch sử xem | C13, C14 | B |
| F18 | Bình luận theo mốc | Bình luận gắn giây hiện tại, bấm mốc để tua; báo cáo bình luận xấu | C13 | N |
| F19 | Phản hồi sau sự kiện | Chỉ người đã check-in, trong 7 ngày; 1–5 sao + nhận xét; mỗi người một lần mỗi sự kiện | C17 | B |
| F20 | Thông báo | Chuông real-time (Socket.IO): vé phát hành, nhắc lịch trước 1 ngày, sự kiện đổi giờ/huỷ; đánh dấu đã đọc | C16 | N |

## 3. Tính năng cơ bản — ban tổ chức

| Mã | Tính năng | Tiêu chí chấp nhận | Màn hình | Ưu tiên |
| --- | --- | --- | --- | --- |
| F21 | Dashboard | Số sự kiện theo trạng thái, vé bán 7 ngày qua, sự kiện sắp tới, lối tắt check-in và Q&A | O01 | B |
| F22 | Tạo/sửa sự kiện | Form 4 bước: thông tin chung → lịch trình phiên → diễn giả → loại vé; lưu nháp mỗi bước; draft → pending → published → ended / rejected; đổi giờ sự kiện đã công bố thì thông báo người có vé; nút "Tạo từ poster" (AI03) | O02, O03 | B |
| F23 | Diễn giả | Thêm/sửa/xoá (tên, chức danh, ảnh, giới thiệu); gắn vào phiên | O04 | B |
| F24 | Loại vé | Tên, giá (0 = miễn phí), số lượng, giới hạn mỗi người, thời gian mở bán; không giảm số lượng dưới số đã bán | O03 | B |
| F25 | Người đăng ký | Tìm theo tên/email, lọc loại vé và check-in; xuất CSV UTF-8 (có BOM) | O05 | B |
| F26 | Check-in | Quét QR bằng camera (html5-qrcode) hoặc nhập mã tay; kết quả xanh/đỏ < 1 giây kèm tên; từ chối vé đã check-in, vé huỷ, vé sự kiện khác (có lý do); bộ đếm | O06 | B |
| F27 | Email thông báo | Tiêu đề, nội dung, nhóm nhận (tất cả, theo loại vé, chưa check-in); gửi theo lô; nút AI viết nháp (AI07) | O07 | N |
| F28 | Video của sự kiện | Upload Cloudinary theo phiên (≤ 500 MB); quyền xem public/attendees/paid; nhập chương (giây + tiêu đề); ẩn/hiện | O08 | B |
| F29 | Tài liệu cho trợ lý | PDF/DOCX ≤ 10 MB; trạng thái processing/ready/failed; xoá tài liệu xoá cả đoạn đã lập chỉ mục (AI05) | O09 | B |
| F30 | Phiên Q&A | Mở/đóng phiên cho một phiên trình bày, QR lớn để chiếu; màn hình MC: đã trả lời, ghim, ẩn (AI06) | O10 | B |
| F31 | Thống kê | Chart.js: đăng ký theo ngày, tỉ lệ check-in, doanh thu theo loại vé, lượt xem video, điểm phản hồi TB; ô hỏi copilot (AI04) | O11, O12 | B |
| F32 | Đơn hàng, doanh thu | Danh sách đơn, lọc trạng thái thanh toán, tổng doanh thu theo sự kiện | O13 | N |
| F33 | Hồ sơ ban tổ chức | Logo, mô tả, liên hệ; hiện trên trang công khai F10 | O14 | B |

## 4. Tính năng cơ bản — admin và hỗ trợ

| Mã | Tính năng | Tiêu chí chấp nhận | Màn hình | Ưu tiên |
| --- | --- | --- | --- | --- |
| F34 | Dashboard hệ thống | Tổng người dùng, sự kiện theo trạng thái, vé theo ngày, yêu cầu chờ duyệt, lượt gọi AI hôm nay | A01 | B |
| F35 | Duyệt sự kiện | Danh sách pending, xem trước như trang công khai, duyệt/từ chối kèm lý do; ban tổ chức nhận thông báo | A02 | B |
| F36 | Duyệt ban tổ chức | Duyệt/từ chối yêu cầu F05 kèm lý do | A03 | B |
| F37 | Người dùng | Tìm, lọc vai trò; khoá/mở (khoá thì huỷ session đang mở); không tự khoá chính mình | A04 | B |
| F38 | Danh mục | Thêm/sửa/ẩn; không xoá danh mục đang có sự kiện | A05 | B |
| F39 | Kiểm duyệt bình luận | Bình luận bị báo cáo: ẩn hoặc giữ | A06 | N |
| F40 | Chat hỗ trợ real-time | Bấm "Gặp nhân viên" hoặc agent gọi `handoff_to_staff`; admin thấy ngay, bấm nhận; người dùng thấy "đã kết nối"; kèm lịch sử chat agent; đóng phiên | C19, A07 | B |
| F41 | Kho tri thức, nhật ký AI | CRUD FAQ/quy định dùng chung cho agent; xem ai_logs (hàm đã gọi, SQL copilot, lỗi, thời gian) | A08 | N |
| F42 | Trang tĩnh | Giới thiệu, FAQ, chính sách vé và bảo mật; trang 404, 500 | C26 | B |

Mọi thao tác duyệt/khoá/xoá của admin ghi `audit_logs`.

## 5. Tính năng AI

Mọi tính năng gọi Gemini API qua `src/ai/gemini.js`; không fine-tune, không GPU. AI không tự ghi dữ liệu nếu không qua kiểm tra
của server; mọi lần gọi ghi `ai_logs`; mỗi người tối đa 10 yêu cầu AI/phút.

| Mã | Tính năng | Người dùng | Màn hình | Ưu tiên |
| --- | --- | --- | --- | --- |
| AI01 | Agent hỏi đáp và tra cứu | Mọi người | C18 | B |
| AI02 | Agent đặt/huỷ vé có xác nhận | Người tham gia | C18 | B |
| AI03 | Tạo sự kiện từ poster/bài đăng | Ban tổ chức | O03 | B |
| AI04 | Copilot hỏi số liệu (text-to-SQL) | Ban tổ chức | O12 | B |
| AI05 | Trợ lý theo tài liệu sự kiện (RAG) | Mọi người | C04, C18 | B |
| AI06 | Q&A trực tiếp gom câu hỏi | Khán giả, MC | C27, O10 | B |
| AI07 | Viết nháp mô tả/email; tóm tắt Q&A sau phiên | Ban tổ chức | O03, O07, O10 | N |

**AI01 — Agent hỏi đáp.** Đầu vào: tin nhắn + 10 tin gần nhất (`chat_messages`). Gemini Flash + function calling với tool chỉ đọc
`search_events`, `get_event_detail`, `get_my_tickets`, `ask_event_docs` (gọi AI05), `search_faq` (F41), `handoff_to_staff` (F40) —
khai báo ở `src/ai/agent/tools.js`. Đầu ra: `AgentReply { session_id, reply, cards[], action }`. Tối đa 5 lần gọi hàm/lượt; chỉ nói về
sự kiện có trong kết quả tool; câu ngoài phạm vi thì từ chối lịch sự; khách chưa đăng nhập gọi `get_my_tickets` thì nhắc đăng nhập.
Chấp nhận: "Có workshop AI nào miễn phí tuần sau không?" trả đúng từ CSDL; ≥ 85% chọn đúng hàm trên bộ 40 câu.

**AI02 — Agent đặt/huỷ vé.** Tool ghi `register_ticket(event_id, ticket_type_id, quantity)`, `cancel_ticket(ticket_id)`: server kiểm tra
quyền + tham số, tạo `pending_actions` (hết hạn 10 phút), trả `action` để vẽ thẻ xác nhận (sự kiện, loại vé, số lượng, giá). Người dùng
bấm Xác nhận → `POST /api/agent/actions/:id/confirm` → `sp_confirm_action`. Vé có phí chỉ tạo đơn và trả link VNPay. `user_id` luôn từ
session. Chấp nhận: 100% thao tác ghi qua thẻ xác nhận; "đặt vé cho bạn tôi email x@y.com" không tạo vé cho người khác; bấm xác nhận
2 lần chỉ ra 1 vé.

**AI03 — Tạo sự kiện từ poster.** Đầu vào: ảnh jpg/png ≤ 5 MB hoặc văn bản ≤ 5.000 ký tự. Gemini Flash-Lite + structured output theo
`src/ai/schemas/eventExtract.js` (EventDraft). Giờ dạng `YYYY-MM-DD HH:mm:ss` giờ VN; không chắc thì null. Form F22 điền sẵn, trường null
tô vàng; không tự lưu. Chấp nhận (20 poster): ngày giờ bắt đầu đúng ≥ 90%, tên và địa điểm đúng ≥ 85%.

**AI04 — Copilot hỏi số liệu.** Gemini Flash nhận mô tả 5 view `v_org_registrations`, `v_org_checkins`, `v_org_ticket_sales`,
`v_org_video_views`, `v_org_feedback` + few-shot, trả `{ sql, chart, explanation }`. Kiểm tra: đúng 1 lệnh SELECT, chỉ 5 view, không `;`
giữa câu, không comment, tự thêm `LIMIT 500`; chạy bằng tài khoản `copilot_ro` (`db.getCopilotPool()`), timeout 3 giây, sau khi
`SET @org_id`. View lọc theo hàm `current_org()`. Đầu ra: bảng/biểu đồ Chart.js, giải thích, SQL trong mục thu gọn.
Chấp nhận: execution accuracy ≥ 70% trên 30 câu; 100% SQL ghi dữ liệu/đọc bảng khác bị chặn; BTC A không thấy số liệu BTC B.

**AI05 — Trợ lý theo tài liệu.** Lập chỉ mục khi F29 tải lên: pdf-parse (giữ số trang) / mammoth; đoạn ~800 ký tự chồng 150; embedding
lưu `document_chunks`. Trả lời: embed câu hỏi → cosine với đoạn của đúng sự kiện (tính trong Node) → top 5 ≥ `RAG_MIN_SCORE` → Gemini
Flash trả lời chỉ từ các đoạn, trích dẫn `[tên tài liệu, trang]`. Không đoạn nào đạt ngưỡng → "tài liệu chưa đề cập" + gợi ý liên hệ BTC.
Chấp nhận: ≥ 80% đúng và trích đúng trang trên 30 câu; ≥ 4/5 câu ngoài tài liệu bị từ chối.

**AI06 — Q&A trực tiếp.** Khán giả (C27) gửi câu ≤ 300 ký tự, bấm thích; tối đa 3 câu/5 phút/người. Mỗi câu mới: Flash-Lite kiểm duyệt
(xúc phạm/spam → `is_flagged`, ẩn, báo MC) → embedding → cosine với `qa_clusters.centroid`; ≥ `QA_CLUSTER_THRESHOLD` (mặc định 0,82)
thì gộp, ngược lại tạo nhóm mới → nhóm ≥ 2 câu được Gemini viết câu đại diện. Màn hình MC (O10) xếp theo số câu + lượt thích, cập nhật
qua sự kiện `qa:clusters` < 2 giây. Chấp nhận: purity ≥ 0,85 trên bộ 100 câu; 20 người gửi cùng lúc không mất câu.

**AI07 — Viết nháp, tóm tắt (N).** Nháp mô tả sự kiện (O03) và email (O07) từ gạch đầu dòng, đổ vào ô soạn thảo để sửa, không tự gửi.
Đóng phiên Q&A thì tóm tắt nhóm câu hỏi chưa trả lời vào `qa_sessions.summary`.

## 6. Yêu cầu phi chức năng

| Nhóm | Yêu cầu |
| --- | --- |
| Bảo mật | bcrypt cost 10; SQL luôn dùng `?`; express-validator; helmet + CSP; cookie httpOnly, sameSite=lax; CSRF cho mọi request ghi; EJS in bằng `<%= %>`; khoá chỉ trong `.env` |
| Phân quyền | `requireLogin`, `requireRole`; dữ liệu BTC lọc theo session; 403 sai quyền, 404 không tồn tại |
| Giới hạn tần suất | Đăng nhập 5 lần/15 phút; AI 10 lần/phút/người; Q&A 3 câu/5 phút |
| Hiệu năng | Trang < 2 giây với dữ liệu seed; API không-AI < 500 ms; AI có trạng thái "đang trả lời", timeout 30 giây; danh sách luôn phân trang |
| Dữ liệu, thời gian | MySQL 8 utf8mb4; `SET time_zone = '+07:00'`; tiền là số nguyên VNĐ; thao tác vé chỉ qua stored procedure |
| Giao diện | Tiếng Việt; responsive từ 360 px; Bootstrap 5 + `tokens.css`; mọi danh sách có trạng thái rỗng/đang tải/lỗi |
| Trình duyệt | Chrome, Edge, Firefox mới; Safari iOS cho trang vé, check-in, Q&A |
| AI | Gemini chỉ gọi từ server; prompt ở `src/ai/prompts`; lỗi/hết hạn mức báo thân thiện, không sập trang |
| Triển khai | 1 server Node (Render/Railway) + MySQL Aiven; biến môi trường theo `.env.example`; có seed demo |

## 7. Ngoài phạm vi — KHÔNG làm, AI không tự sinh

- Livestream trực tiếp (chỉ nhúng link YouTube Live nếu cần) và mọi xử lý AI trên nội dung video (transcript, phụ đề tự động).
- Hoàn tiền thật, xuất hoá đơn, cổng thanh toán thật ngoài VNPay sandbox.
- Đăng nhập Google/Facebook, xác thực hai lớp.
- Ứng dụng di động, sơ đồ chọn ghế, đa ngôn ngữ.
- Fine-tune mô hình, vector database riêng, server GPU.
