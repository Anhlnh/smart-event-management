# SPEC — Đặc tả tính năng SEMS (bản cho AI đọc trong repo)

Bản gốc có thể chỉnh sửa: doc "SEMS – Đặc tả tính năng" trên Claude. Khi doc đổi, nhóm trưởng cập nhật file này.
Mã: F = tính năng cơ bản, AI = tính năng AI, C/O/A = màn hình người tham gia / ban tổ chức / admin.
Ưu tiên: **B** = bắt buộc (phải chạy khi demo), **N** = nên có.

## 1. Vai trò và quyền

| Nhóm quyền                                                                                      | Khách                  | Người tham gia        | Ban tổ chức                 | Admin  |
| ----------------------------------------------------------------------------------------------- | ---------------------- | --------------------- | --------------------------- | ------ |
| Xem, tìm sự kiện; xem video công khai                                                           | Có                     | Có                    | Có                          | Có     |
| Tìm kiếm ngữ nghĩa, hỏi agent và trợ lý tài liệu (chỉ đọc)                                      | Có                     | Có                    | Có                          | Có     |
| Đăng ký vé, phản hồi, bình luận                                                                 | —                      | Có                    | Có (sự kiện của người khác) | —      |
| Xem video giới hạn                                                                              | —                      | Khi có vé hoặc đã mua | Video sự kiện của mình      | Tất cả |
| Gửi câu hỏi Q&A trực tiếp                                                                       | Có (nhập tên hiển thị) | Có                    | Có                          | —      |
| Tạo/sửa sự kiện, sinh poster AI, check-in, tài liệu, video, điều phối Q&A, xem cảm xúc phản hồi | —                      | —                     | Chỉ sự kiện của mình        | —      |
| Duyệt sự kiện và ban tổ chức; quản lý người dùng, danh mục; kiểm duyệt; hỗ trợ                  | —                      | —                     | —                           | Có     |

Một tài khoản có một vai trò (`users.role`). Ban tổ chức là người tham gia được admin duyệt (`organizer_profiles.status = 'approved'`).
Quyền luôn kiểm tra ở server (`requireLogin`, `requireRole`); dữ liệu ban tổ chức lọc theo `organizer_id` của session.

## 2. Tính năng cơ bản — khách và người tham gia

| Mã  | Tính năng                   | Tiêu chí chấp nhận                                                                                                                                                             | Màn hình | Ưu tiên |
| --- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- | ------- |
| F01 | Đăng ký                     | Họ tên, email, mật khẩu ≥ 8 ký tự có chữ và số; email trùng báo lỗi rõ; bcrypt; tạo xong tự đăng nhập                                                                          | C21      | B       |
| F02 | Đăng nhập, đăng xuất        | Session lưu MySQL; sai 5 lần/15 phút khoá tạm 15 phút; tài khoản bị khoá không đăng nhập được; quay lại trang đang xem                                                         | C20      | B       |
| F03 | Quên mật khẩu               | Email link token dùng 1 lần, hết hạn 30 phút; luôn báo "đã gửi nếu email tồn tại"                                                                                              | C22      | B       |
| F04 | Hồ sơ, đổi mật khẩu         | Sửa tên, SĐT, avatar (Cloudinary ≤ 2 MB jpg/png/webp); đổi mật khẩu phải nhập mật khẩu cũ                                                                                      | C23, C24 | B       |
| F05 | Đăng ký làm ban tổ chức     | Form tên tổ chức, mô tả, liên hệ, link minh chứng; trạng thái chờ/duyệt/từ chối kèm lý do; duyệt thì role → organizer                                                          | C25      | B       |
| F06 | Trang chủ                   | Sự kiện nổi bật, sắp diễn ra, theo danh mục, video mới; chỉ sự kiện published                                                                                                  | C01      | B       |
| F07 | Danh sách + bộ lọc          | Lọc danh mục, khoảng ngày, online/offline, miễn phí/có phí; sắp xếp; 12/trang; bộ lọc giữ trên URL                                                                             | C02      | B       |
| F08 | Tìm kiếm                    | Ô tìm kiếm bằng câu mô tả tự nhiên dùng AI01 (sự kiện, video, diễn giả); tab Sự kiện / Video; ai-service tắt thì tự chuyển sang từ khoá ; không có kết quả thì gợi ý hỏi agent | C03      | B       |
| F09 | Chi tiết sự kiện            | Thông tin, lịch trình phiên, diễn giả, bản đồ, loại vé còn lại, nút đăng ký, ô hỏi trợ lý (AI03), video các phiên                                                              | C04      | B       |
| F10 | Trang diễn giả, ban tổ chức | Giới thiệu, sự kiện và video liên quan                                                                                                                                         | C05, C06 | B       |
| F11 | Yêu thích                   | Bật/tắt tim trên thẻ sự kiện; trang danh sách yêu thích                                                                                                                        | C15      | N       |
| F12 | Đăng ký vé                  | Chọn loại vé, số lượng 1–5 (≤ max_per_user); qua `sp_register_ticket`; 100 người bấm cùng lúc không bán quá số vé; vé miễn phí phát hành ngay                                  | C07      | B       |
| F13 | Giữ chỗ vé có phí           | Đơn pending giữ chỗ 15 phút. Hệ thống không thu tiền hay phát vé cho đơn này. Hết hạn thì trả chỗ.                                                                              | C07, C10 | B       |
| F14 | Email vé                    | Mỗi vé có QR (qr_token 32 byte ngẫu nhiên, không chứa id) và file .ics                                                                                                         | —        | B       |
| F15 | Vé của tôi, huỷ vé          | Sắp tới / đã qua; QR lớn; huỷ trước giờ bắt đầu 24 giờ qua `sp_cancel_ticket`; vé có phí chỉ đánh dấu chờ hoàn tiền                                                            | C10, C11 | B       |
| F16 | Thư viện VOD                | Lọc theo sự kiện, danh mục; biểu tượng khoá nếu chưa có quyền xem                                                                                                              | C12      | B       |
| F17 | Trình xem video             | Thẻ `<video>` + hls.js; server kiểm tra quyền (public/attendees/paid) trước khi trả link; chương bấm để nhảy; lưu vị trí mỗi 15 giây; lịch sử xem                              | C13, C14 | B       |
| F18 | Bình luận theo mốc          | Bình luận gắn giây hiện tại, bấm mốc để tua; báo cáo bình luận xấu                                                                                                             | C13      | N       |
| F19 | Phản hồi sau sự kiện        | Chỉ người đã check-in, trong 7 ngày; 1–5 sao + nhận xét; mỗi người một lần mỗi sự kiện; nhận xét được AI05 gắn nhãn cảm xúc                                                    | C17      | B       |
| F20 | Thông báo                   | Chuông real-time (Socket.IO): vé phát hành, nhắc lịch trước 1 ngày, sự kiện đổi giờ/huỷ; đánh dấu đã đọc                                                                       | C16      | N       |

## 3. Tính năng cơ bản — ban tổ chức

| Mã  | Tính năng           | Tiêu chí chấp nhận                                                                                                                                                                                                                                        | Màn hình | Ưu tiên |
| --- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------- |
| F21 | Dashboard           | Số sự kiện theo trạng thái, vé bán 7 ngày qua, sự kiện sắp tới, lối tắt check-in và Q&A                                                                                                                                                                   | O01      | B       |
| F22 | Tạo/sửa sự kiện     | Form 4 bước: thông tin chung → lịch trình phiên → diễn giả → loại vé; lưu nháp mỗi bước; draft → pending → published → ended / rejected; đổi giờ sự kiện đã công bố thì thông báo người có vé; bước 1 có nút "Sinh poster bằng AI" (AI04) để chọn ảnh bìa | O02, O03 | B       |
| F23 | Diễn giả            | Thêm/sửa/xoá (tên, chức danh, ảnh, giới thiệu); gắn vào phiên                                                                                                                                                                                             | O04      | B       |
| F24 | Loại vé             | Tên, giá (0 = miễn phí), số lượng, giới hạn mỗi người, thời gian mở bán; không giảm số lượng dưới số đã bán                                                                                                                                               | O03      | B       |
| F25 | Người đăng ký       | Tìm theo tên/email, lọc loại vé và check-in; xuất CSV UTF-8 (có BOM)                                                                                                                                                                                      | O05      | B       |
| F26 | Check-in            | Quét QR bằng camera (html5-qrcode) hoặc nhập mã tay; kết quả xanh/đỏ < 1 giây kèm tên; từ chối vé đã check-in, vé huỷ, vé sự kiện khác (có lý do); bộ đếm                                                                                                 | O06      | B       |
| F27 | Email thông báo     | Tiêu đề, nội dung, nhóm nhận (tất cả, theo loại vé, chưa check-in); gửi theo lô                                                                                                                                                                           | O07      | N       |
| F28 | Video của sự kiện   | Upload Cloudinary theo phiên (≤ 500 MB); quyền xem public/attendees/paid; nhập chương (giây + tiêu đề); ẩn/hiện                                                                                                                                           | O08      | B       |
| F29 | Tài liệu cho trợ lý | PDF/DOCX ≤ 10 MB; trạng thái processing/ready/failed; xoá tài liệu xoá cả đoạn đã lập chỉ mục (AI03)                                                                                                                                                      | O09      | B       |
| F30 | Phiên Q&A           | Mở/đóng phiên cho một phiên trình bày, QR lớn để chiếu; màn hình MC: câu hỏi cập nhật real-time, xếp theo lượt thích; đã trả lời, ghim, ẩn (không dùng AI)                                                                                                | O10      | B       |
| F31 | Thống kê            | Chart.js: đăng ký theo ngày, tỉ lệ check-in, doanh thu theo loại vé, lượt xem video, điểm phản hồi TB, tỉ lệ cảm xúc phản hồi (AI05); trang danh sách phản hồi lọc theo cảm xúc                                                                           | O11, O12 | B       |
| F32 | Đơn hàng, doanh thu | Danh sách đơn, lọc trạng thái thanh toán, tổng doanh thu theo sự kiện                                                                                                                                                                                     | O13      | N       |
| F33 | Hồ sơ ban tổ chức   | Logo, mô tả, liên hệ; hiện trên trang công khai F10                                                                                                                                                                                                       | O14      | B       |

## 4. Tính năng cơ bản — admin và hỗ trợ

| Mã  | Tính năng                | Tiêu chí chấp nhận                                                                                                                                 | Màn hình | Ưu tiên |
| --- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------- |
| F34 | Dashboard hệ thống       | Tổng người dùng, sự kiện theo trạng thái, vé theo ngày, yêu cầu chờ duyệt, lượt gọi AI hôm nay                                                     | A01      | B       |
| F35 | Duyệt sự kiện            | Danh sách pending, xem trước như trang công khai, duyệt/từ chối kèm lý do; ban tổ chức nhận thông báo                                              | A02      | B       |
| F36 | Duyệt ban tổ chức        | Duyệt/từ chối yêu cầu F05 kèm lý do                                                                                                                | A03      | B       |
| F37 | Người dùng               | Tìm, lọc vai trò; khoá/mở (khoá thì huỷ session đang mở); không tự khoá chính mình                                                                 | A04      | B       |
| F38 | Danh mục                 | Thêm/sửa/ẩn; không xoá danh mục đang có sự kiện                                                                                                    | A05      | B       |
| F39 | Kiểm duyệt bình luận     | Bình luận bị báo cáo: ẩn hoặc giữ                                                                                                                  | A06      | N       |
| F40 | Chat hỗ trợ real-time    | Bấm "Gặp nhân viên" hoặc agent gọi `handoff_to_staff`; admin thấy ngay, bấm nhận; người dùng thấy "đã kết nối"; kèm lịch sử chat agent; đóng phiên | C19, A07 | B       |
| F41 | Kho tri thức, nhật ký AI | CRUD FAQ/quy định dùng chung cho agent; xem ai_logs (tính năng, hàm agent đã gọi, lỗi, thời gian)                                                  | A08      | N       |
| F42 | Trang tĩnh               | Giới thiệu, FAQ, chính sách vé và bảo mật; trang 404, 500                                                                                          | C26      | B       |

Mọi thao tác duyệt/khoá/xoá của admin ghi `audit_logs`.

## 5. Tính năng AI

Phần AI theo hướng Khoa học Máy tính: nhóm tự dựng và đánh giá mô hình (truy hồi, tạo sinh ảnh, phân loại văn bản) trong service
Python `ai-service/`; Gemini chỉ còn dùng cho phần hội thoại (agent, câu trả lời của trợ lý tài liệu). Node gọi ai-service qua
`src/services/aiService.js`, gọi Gemini qua `src/ai/gemini.js`. AI không ghi dữ liệu nghiệp vụ (agent chỉ có tool đọc); mọi lần gọi ghi
`ai_logs`; mỗi người tối đa 10 yêu cầu AI/phút. Mỗi tính năng có bộ đánh giá riêng trong `scripts/evaluation/` và bảng kết quả trong báo cáo.

| Mã   | Tính năng                    | Loại mô hình                                                        | Người dùng  | Màn hình            | Ưu tiên |
| ---- | ---------------------------- | ------------------------------------------------------------------- | ----------- | ------------------- | ------- |
| AI01 | Tìm kiếm ngữ nghĩa           | Truy hồi hai tầng: BM25 + bi-encoder (hybrid), cross-encoder rerank | Mọi người   | C03, thanh tìm kiếm | B       |
| AI02 | Agent hỏi đáp và tra cứu     | LLM (Gemini) + function calling, tool đọc dùng AI01, AI03           | Mọi người   | C18                 | B       |
| AI03 | Trợ lý theo tài liệu sự kiện | RAG: chia đoạn, embedding, rerank, LLM trả lời có trích dẫn         | Mọi người   | C04, C18            | B       |
| AI04 | Sinh poster/banner từ mô tả  | Text-to-image (diffusion), tuỳ chọn LoRA                            | Ban tổ chức | O03                 | B       |
| AI05 | Phân tích cảm xúc phản hồi   | Fine-tune PhoBERT/ViSoBERT phân loại 3 lớp                          | Ban tổ chức | O11, O12            | B       |

**AI01 — Tìm kiếm ngữ nghĩa.** Kho tìm kiếm gồm sự kiện đã công bố (tên, mô tả, danh mục, địa điểm, diễn giả), video và diễn giả; Node
gửi toàn bộ tài liệu tới `POST /search/index` khi khởi động và mỗi khi sự kiện/video được công bố hoặc sửa. Truy vấn: câu tiếng Việt tự
nhiên ≤ 300 ký tự + bộ lọc (loại, danh mục, miễn phí, khoảng ngày). Tầng 1 lấy top 50 bằng BM25 và top 50 bằng bi-encoder
(`EMBED_MODEL`, mặc định Qwen3-Embedding-0.6B), gộp bằng Reciprocal Rank Fusion; tầng 2 cross-encoder (`RERANK_MODEL`) xếp lại top 20,
trả top 10 kèm điểm. Tham số `mode` = `bm25` | `dense` | `hybrid` | `hybrid_rerank` để chạy ablation. ai-service lỗi thì Node tự chuyển
sang tìm từ khoá BM25 trong bộ nhớ (`src/utils/textSearch.js`), cùng kho tài liệu. Ý lọc trong câu ("miễn phí", "cuối tuần", "năm 2024") được
tách ra trước khi tìm (`events.intent.js`). Chấp nhận: trên bộ 100 truy vấn có nhãn, `hybrid_rerank` đạt Recall@5 ≥ 0,80 và nDCG@10 cao hơn BM25 thuần; thời gian
phản hồi ≤ 1,5 giây trên CPU.

**AI02 — Agent hỏi đáp.** Đầu vào: tin nhắn + 10 tin gần nhất (`chat_messages`). Gemini Flash + function calling với tool chỉ đọc
`search_events` (gọi AI01), `get_event_detail`, `get_my_tickets`, `ask_event_docs` (gọi AI03), `search_faq` (F41), `handoff_to_staff`
(F40) — khai báo ở `src/ai/agent/tools.js`. Không có tool ghi: muốn đặt vé thì agent trả thẻ sự kiện có nút dẫn tới trang chọn vé.
Đầu ra: `AgentReply { session_id, reply, cards[] }`. Tối đa 5 lần gọi hàm/lượt; chỉ nói về sự kiện có trong kết quả tool; câu ngoài phạm
vi thì từ chối lịch sự; khách chưa đăng nhập gọi `get_my_tickets` thì nhắc đăng nhập. Chấp nhận: ≥ 85% chọn đúng hàm trên bộ 40 câu;
không bịa sự kiện không có trong CSDL.

**AI03 — Trợ lý theo tài liệu.** Lập chỉ mục khi F29 tải lên: pdf-parse (giữ số trang) / mammoth; đoạn ~800 ký tự chồng 150; embedding
từ ai-service `POST /embed` (cùng mô hình AI01) lưu `document_chunks`. Trả lời: embed câu hỏi → cosine với đoạn của đúng sự kiện → top 10
→ ai-service `POST /rerank` → top 5 ≥ `RAG_MIN_SCORE` → Gemini Flash trả lời chỉ từ các đoạn, trích dẫn `[tên tài liệu, trang]`. Không
đoạn nào đạt ngưỡng → "tài liệu chưa đề cập" + gợi ý liên hệ BTC. Chấp nhận: ≥ 80% đúng và trích đúng trang trên 35 câu; ≥ 4/5 câu ngoài
tài liệu bị từ chối; so sánh có/không rerank trong báo cáo.

**AI04 — Sinh poster/banner.** Ở bước 1 form F22, BTC nhập mô tả ngắn (tên, chủ đề, phong cách, màu chủ đạo) → Node dựng prompt tiếng
Anh từ thông tin sự kiện (`src/ai/prompts/poster.js`) → ai-service `POST /generate/poster` (mô hình `IMAGE_MODEL`, mặc định
SDXL-Turbo; tuỳ chọn LoRA phong cách poster) sinh 4 ảnh 1024×576 → BTC chọn 1 ảnh, Node tải lên Cloudinary làm ảnh bìa. Chữ trên poster
(tên, ngày giờ) do giao diện chồng lên ảnh, không bắt mô hình vẽ chữ. Cần GPU: chạy ai-service trên Colab/Kaggle khi demo hoặc dùng
`IMAGE_BACKEND=hf_inference`. Chấp nhận: 4 ảnh trong ≤ 20 giây trên GPU T4; CLIPScore trung bình ≥ 0,28 trên 20 mô tả mẫu; khảo sát
≥ 10 người, điểm trung bình ≥ 3,5/5.

**AI05 — Phân tích cảm xúc phản hồi.** Mỗi phản hồi F19 có nhận xét → ai-service `POST /sentiment` → lưu `feedbacks.sentiment`
(`positive` | `neutral` | `negative`) và `feedbacks.sentiment_score`. Mô hình: fine-tune PhoBERT/ViSoBERT (`SENTIMENT_MODEL`) trên dữ
liệu đánh giá tiếng Việt công khai (ví dụ UIT-VSFC) + 300 phản hồi nhóm tự gán nhãn; trước khi có mô hình thì gán theo số sao.
O11 hiện tỉ lệ 3 nhãn theo sự kiện; O12 liệt kê phản hồi lọc theo nhãn. Chấp nhận: macro-F1 ≥ 0,80 trên tập test; so sánh với baseline
TF-IDF + Logistic Regression trong báo cáo.

## 6. Yêu cầu phi chức năng

| Nhóm               | Yêu cầu                                                                                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bảo mật            | bcrypt cost 10; SQL luôn dùng `?`; express-validator; helmet + CSP; cookie httpOnly, sameSite=lax; CSRF cho mọi request ghi; EJS in bằng `<%= %>`; khoá chỉ trong `.env`                    |
| Phân quyền         | `requireLogin`, `requireRole`; dữ liệu BTC lọc theo session; 403 sai quyền, 404 không tồn tại                                                                                               |
| Giới hạn tần suất  | Đăng nhập 5 lần/15 phút; AI 10 lần/phút/người; Q&A 3 câu/5 phút                                                                                                                             |
| Hiệu năng          | Trang < 2 giây với dữ liệu seed; API không-AI < 500 ms; AI có trạng thái "đang trả lời", timeout 30 giây; danh sách luôn phân trang                                                         |
| Dữ liệu, thời gian | MySQL 8 utf8mb4; `SET time_zone = '+07:00'`; tiền là số nguyên VNĐ; thao tác vé chỉ qua stored procedure                                                                                    |
| Giao diện          | Tiếng Việt; responsive từ 360 px; Bootstrap 5 + `tokens.css`; mọi danh sách có trạng thái rỗng/đang tải/lỗi                                                                                 |
| Trình duyệt        | Chrome, Edge, Firefox mới; Safari iOS cho trang vé, check-in, Q&A                                                                                                                           |
| AI                 | Gemini và ai-service chỉ gọi từ server Node; prompt ở `src/ai/prompts`; ai-service hoặc Gemini lỗi thì báo thân thiện và có phương án dự phòng (FULLTEXT, gán theo sao), không sập trang    |
| Triển khai         | 1 server Node (Render/Railway) + MySQL Aiven + ai-service Python (CPU cho AI01, AI03, AI05; GPU Colab/Kaggle hoặc HF Inference cho AI04); biến môi trường theo `.env.example`; có seed demo |

## 7. Ngoài phạm vi — KHÔNG làm, AI không tự sinh

- Livestream trực tiếp (chỉ nhúng link YouTube Live nếu cần) và mọi xử lý AI trên nội dung video (transcript, phụ đề tự động).
- Agent tự đặt/huỷ vé, copilot text-to-SQL, gom câu hỏi Q&A bằng AI, AI viết nháp email (đã cân nhắc và bỏ để tập trung 5 tính năng AI ở mục 5).
- Hoàn tiền thật, xuất hoá đơn, tích hợp cổng thanh toán (kể cả sandbox). C08, C09 và các đường dẫn thanh toán dự kiến trong hợp đồng API không được triển khai.
- Đăng nhập Google/Facebook, xác thực hai lớp.
- Ứng dụng di động, sơ đồ chọn ghế, đa ngôn ngữ.
- Vector database riêng (Pinecone, Milvus…), LangChain/LlamaIndex, server GPU thuê riêng.
