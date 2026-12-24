# API CONTRACT — SEMS

Nguồn sự thật duy nhất cho route, format JSON, mã lỗi và sự kiện Socket.IO. **Không tự đổi.** Cần đổi → mở Issue
gắn nhãn `contract-change`, nhóm trưởng sửa file này trước, rồi mọi người code theo.

Quy ước chung:

- Route trang (render EJS) không có tiền tố; route JSON bắt đầu bằng `/api`.
- Khoá JSON và cột DB dùng `snake_case`; biến/hàm JS dùng `camelCase`.
- Thời gian trong JSON: chuỗi `YYYY-MM-DD HH:mm:ss` giờ Việt Nam (không có `Z`). Tiền: số nguyên VNĐ.
- Mọi request không phải GET cần header `X-CSRF-Token` (api.js tự gắn) hoặc trường `_csrf` trong form.
- Danh sách nhận `page` (mặc định 1), `limit` (mặc định 12, tối đa 50) và trả `meta: { page, limit, total, total_pages }`.

## 1. Format phản hồi

```json
// thành công
{ "ok": true, "data": { "...": "..." }, "meta": { "page": 1, "limit": 12, "total": 40, "total_pages": 4 } }
// lỗi
{ "ok": false, "error": { "code": "VALIDATION_ERROR", "message": "Email không hợp lệ", "details": [{ "field": "email", "message": "Email không hợp lệ" }] } }
```

| Mã lỗi             | HTTP | Khi nào                                                     |
| ------------------ | ---- | ----------------------------------------------------------- |
| `VALIDATION_ERROR` | 400  | Input sai; `details` là danh sách `{ field, message }`      |
| `UNAUTHORIZED`     | 401  | Chưa đăng nhập                                              |
| `FORBIDDEN`        | 403  | Sai vai trò hoặc không phải dữ liệu của mình                |
| `NOT_FOUND`        | 404  | Không tồn tại (hoặc chưa công bố với người ngoài)           |
| `CONFLICT`         | 409  | Hết vé, đã check-in, trùng email, trạng thái không cho phép |
| `CSRF_INVALID`     | 403  | Thiếu/sai CSRF token                                        |
| `RATE_LIMITED`     | 429  | Vượt giới hạn tần suất                                      |
| `AI_UNAVAILABLE`   | 503  | Gemini hoặc ai-service lỗi, chưa bật, hết hạn mức           |
| `PAYMENT_ERROR`    | 502  | VNPay trả lỗi / chữ ký sai                                  |
| `INTERNAL`         | 500  | Lỗi không lường trước (không lộ chi tiết ra client)         |

Lỗi trong procedure: dùng `SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CODE:Thông điệp'`
(vd `'CONFLICT:Loại vé đã hết'`). `db.callProc` tự đổi thành `AppError` với mã trước dấu `:`.

## 2. Route trang (EJS)

| Route                                                                               | Màn hình                                                              | Quyền                                       | Việc         |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------- | ------------ |
| `GET /`                                                                             | C01                                                                   | mọi người                                   | P3.01        |
| `GET /events`                                                                       | C02 (query: `category, from, to, mode, price, sort, time=past, page`) | mọi người                                   | P3.02        |
| `GET /search?q=`                                                                    | C03                                                                   | mọi người                                   | P3.03        |
| `GET /events/:slug`                                                                 | C04                                                                   | mọi người                                   | P3.04        |
| `GET /speakers/:id`, `GET /organizers/:slug`                                        | C05, C06                                                              | mọi người                                   | P3.05        |
| `GET /events/:slug/register`                                                        | C07                                                                   | đăng nhập                                   | P4.04        |
| `GET /checkout/:orderCode`, `GET /payments/vnpay/return`                            | C08, C09                                                              | đăng nhập                                   | P4.05        |
| `GET /me/tickets`, `GET /me/tickets/:id`                                            | C10, C11                                                              | đăng nhập                                   | P4.07        |
| `GET /videos`, `GET /videos/:id`                                                    | C12, C13                                                              | mọi người (quyền xem kiểm tra ở API stream) | P3.06, P3.07 |
| `GET /me/history`, `GET /me/favorites`                                              | C14, C15                                                              | đăng nhập                                   | P3.08        |
| `GET /me/notifications`                                                             | C16                                                                   | đăng nhập                                   | P4.11        |
| `GET /events/:slug/feedback`                                                        | C17                                                                   | đăng nhập, đã check-in                      | P4.10        |
| `GET /login`, `GET /register`, `GET /forgot-password`, `GET /reset-password/:token` | C20–C22                                                               | khách                                       | P4.01, P4.03 |
| `GET /me/profile`, `GET /me/password`                                               | C23, C24                                                              | đăng nhập                                   | P4.08        |
| `GET /become-organizer`                                                             | C25                                                                   | attendee                                    | P4.09        |
| `GET /about`, `/faq`, `/policy`                                                     | C26                                                                   | mọi người                                   | P2.05        |
| `GET /qa/:code`                                                                     | C27                                                                   | mọi người                                   | P6.07        |
| `GET /organizer` …                                                                  | O01–O14 (xem mục 4)                                                   | organizer                                   | P5.x         |
| `GET /admin` …                                                                      | A01–A08 (xem mục 5)                                                   | admin                                       | P6.08, P6.09 |

Form POST của trang (đăng nhập, đăng ký…) post về chính route đó, thành công thì `redirect`, lỗi thì render lại kèm
`errors` và `old` (giá trị cũ).

| Form                            | Route POST                                             |
| ------------------------------- | ------------------------------------------------------ |
| Đăng ký / đăng nhập / đăng xuất | `POST /register`, `POST /login`, `POST /logout`        |
| Quên / đặt lại mật khẩu         | `POST /forgot-password`, `POST /reset-password/:token` |
| Hồ sơ / đổi mật khẩu            | `POST /me/profile`, `POST /me/password`                |
| Đăng ký làm ban tổ chức         | `POST /become-organizer`                               |

## 3. API cho người tham gia

| Method & route                                                    | Body / query                           | `data` trả về                                                                                                                                          | Việc          |
| ----------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------- |
| `GET /api/events`                                                 | như `/events`                          | `[EventCard]` + meta                                                                                                                                   | P3.02         |
| `GET /api/search?q=&type=event\|video&category=&price=&from=&to=` | `q` là câu mô tả tự nhiên ≤ 300 ký tự  | `{ events: [EventCard & { score }], videos: [VideoCard & { score }], engine: "semantic"\|"fulltext" }` (AI01; ai-service lỗi thì `engine: "fulltext"`) | P3.03 / P1.05 |
| `POST /api/events/:id/ask`                                        | `{ question }`                         | `{ answer, citations: [{ document_id, title, page }], found }` (AI03)                                                                                  | P1.09         |
| `POST /api/favorites/:eventId`, `DELETE /api/favorites/:eventId`  |                                        | `{ favorited }`                                                                                                                                        | P3.08         |
| `POST /api/tickets/register`                                      | `{ ticket_type_id, quantity }`         | `{ order_code, status: "paid"\|"pending", payment_url? , ticket_ids }`                                                                                 | P4.04         |
| `POST /api/tickets/:id/cancel`                                    |                                        | `{ ticket_id, status: "cancelled"\|"refund_pending" }`                                                                                                 | P4.07         |
| `POST /api/payments/vnpay/ipn` (GET theo VNPay)                   | do VNPay gọi                           | theo chuẩn VNPay `{ RspCode, Message }`                                                                                                                | P4.05         |
| `GET /api/videos/:id/stream`                                      |                                        | `{ hls_url, chapters: [{ start_seconds, title }], resume_seconds }`                                                                                    | P3.07         |
| `PUT /api/videos/:id/progress`                                    | `{ position_seconds }`                 | `{ saved: true }`                                                                                                                                      | P3.07         |
| `GET /api/videos/:id/comments`, `POST /api/videos/:id/comments`   | `{ content, at_seconds }`              | `[Comment]` / `Comment`                                                                                                                                | P3.09         |
| `POST /api/comments/:id/report`                                   | `{ reason }`                           | `{ reported: true }`                                                                                                                                   | P3.09         |
| `POST /api/events/:id/feedback`                                   | `{ rating, comment }`                  | `Feedback` (server gọi AI05 gắn nhãn sau khi lưu; lỗi thì gán theo sao)                                                                                | P4.10         |
| `GET /api/notifications`, `POST /api/notifications/read`          | `{ ids? }` (không có = tất cả)         | `[Notification]` + meta `{ page, limit, total, total_pages, unread }` (query `page, limit, unread=1`) / `{ unread: 0 }`                                | P4.11         |
| `POST /api/me/avatar`                                             | multipart, field `avatar` (ảnh ≤ 2 MB) | `{ avatar_url }` (cập nhật cả session)                                                                                                                 | P4.08         |

### Tìm kiếm (AI01)

`GET /api/search` nhận thêm `time=upcoming|past` và trả thêm:

- Trong mỗi sự kiện: `is_past` (đã kết thúc), `topic` (khoá màu danh mục, xem `src/utils/topic.js`). `cover_url` luôn có giá trị.
- `applied: [string]`: ý lọc đọc được từ câu tìm và đang dùng, ví dụ `["Miễn phí", "Cuối tuần"]`.
- `dropped: [string]`: ý lọc đã bỏ vì không có sự kiện nào khớp.
- `corrected: string | null`: câu đã sửa lỗi gõ.

`engine: "fulltext"` nghĩa là tìm từ khoá BM25 trong Node (dùng khi ai-service tắt).

### Agent (AI02)

| Method & route            | Body                       | `data` trả về            |
| ------------------------- | -------------------------- | ------------------------ |
| `POST /api/agent/chat`    | `{ session_id?, message }` | `AgentReply`             |
| `POST /api/agent/handoff` | `{ session_id }`           | `{ support_session_id }` |

Agent chỉ đọc dữ liệu: muốn đặt vé thì thẻ sự kiện có nút dẫn tới `/events/:slug/register`. Khi agent tự gọi `handoff_to_staff`, `AgentReply` có thêm
`handoff: { support_session_id }` (giao diện nối luôn phiên hỗ trợ như khi bấm "Gặp nhân viên").

```json
// AgentReply
{
  "session_id": 12,
  "reply": "Tuần sau có 2 workshop AI miễn phí:",
  "cards": [
    {
      "type": "event",
      "id": 5,
      "slug": "workshop-llm",
      "title": "Workshop LLM",
      "start_at": "2026-12-19 18:00:00",
      "cover_url": "…",
      "price_from": 0
    }
  ]
}
```

## 4. API ban tổ chức (`requireRole('organizer')`, luôn lọc theo organizer của session)

| Route trang                                                                                             | Màn hình |
| ------------------------------------------------------------------------------------------------------- | -------- |
| `GET /organizer`                                                                                        | O01      |
| `GET /organizer/events`, `GET /organizer/events/new`, `GET /organizer/events/:id/edit`                  | O02, O03 |
| `GET /organizer/events/:id/speakers`                                                                    | O04      |
| `GET /organizer/events/:id/attendees` (`?export=csv`)                                                   | O05      |
| `GET /organizer/events/:id/checkin`                                                                     | O06      |
| `GET /organizer/events/:id/announcements`                                                               | O07      |
| `GET /organizer/events/:id/videos`                                                                      | O08      |
| `GET /organizer/events/:id/documents`                                                                   | O09      |
| `GET /organizer/events/:id/photos`, `GET /organizer/photos/import` (nhập hàng loạt)                     | O15      |
| `GET /organizer/qa/:qaSessionId`                                                                        | O10      |
| `GET /organizer/stats`, `GET /organizer/events/:id/feedback` (`?sentiment=positive\|neutral\|negative`) | O11, O12 |
| `GET /organizer/orders`, `GET /organizer/profile`                                                       | O13, O14 |

| Method & route                                 | Body                                                                                                                     | `data`                                                                              | Việc          |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- | ------------- |
| `POST /api/organizer/events`                   | bước 1                                                                                                                   | `Event` (status `draft`)                                                            | P5.03         |
| `PUT /api/organizer/events/:id`                | `{ step: "info"\|"sessions"\|"speakers"\|"tickets", ... }`                                                               | `Event`                                                                             | P5.03         |
| `POST /api/organizer/events/:id/submit`        |                                                                                                                          | `{ status: "pending" }`                                                             | P5.02         |
| `CRUD /api/organizer/speakers`                 |                                                                                                                          | `Speaker`                                                                           | P5.05         |
| `POST /api/organizer/checkin`                  | `{ event_id, qr_token }`                                                                                                 | `{ ticket_id, attendee_name, ticket_type, checked_in_at, checked_in_count, total }` | P5.07         |
| `POST /api/organizer/events/:id/announcements` | `{ subject, body, audience: "all"\|"not_checked_in"\|"ticket_type", ticket_type_id? }`                                   | `{ queued }`                                                                        | P5.13         |
| `POST /api/organizer/uploads/video-signature`  | `{ event_id }`                                                                                                           | `{ signature, timestamp, api_key, cloud_name, folder }`                             | P6.03         |
| `POST /api/organizer/events/:id/videos`        | `{ session_id?, title, cloudinary_public_id, duration_seconds, visibility, price? }`                                     | `Video`                                                                             | P5.08         |
| `PUT /api/organizer/videos/:id`                | `{ title?, visibility?, is_hidden?, chapters?: [{ start_seconds, title }] }`                                             | `Video`                                                                             | P5.08         |
| `POST /api/organizer/events/:id/documents`     | multipart `file`                                                                                                         | `{ id, status: "processing" }`                                                      | P5.09 / P1.08 |
| `DELETE /api/organizer/documents/:id`          |                                                                                                                          | `{ deleted: true }`                                                                 | P5.09         |
| `POST /api/organizer/events/:id/photos`        | multipart `file` (ảnh ≤ 2 MB), `caption?`                                                                                | `{ photo: { id, url, caption }, duplicate }` (201)                                  | O15           |
| `POST /api/organizer/events/:id/photos/import` | `{ urls: [1–20 link https], set_cover? }` — host: fbcdn.net, cdninstagram.com, googleusercontent.com, res.cloudinary.com | `{ added: [photo], duplicates, failed: [{ index, message }], cover_url }`           | O15           |
| `DELETE /api/organizer/photos/:id`             |                                                                                                                          | `{ id }`                                                                            | O15           |
| `POST /api/organizer/photos/:id/cover`         |                                                                                                                          | `{ cover_url }`                                                                     | O15           |
| `POST /api/organizer/qa-sessions`              | `{ event_id, session_id?, title }`                                                                                       | `{ id, code, status: "open" }`                                                      | P5.10         |
| `POST /api/organizer/qa-sessions/:id/close`    |                                                                                                                          | `{ status: "closed" }`                                                              | P5.10         |
| `PUT /api/organizer/qa-questions/:id`          | `{ status: "answered"\|"pinned"\|"hidden"\|"open" }`                                                                     | `QaQuestion`                                                                        | P5.10         |
| `POST /api/organizer/ai/posters`               | `{ event_id?, title, description, style?: "modern"\|"minimal"\|"vibrant"\|"academic", color? }`                          | `{ prompt, images: [{ index, data_url }] }` (AI04, 4 ảnh, tối đa ~60 giây)          | P1.10         |
| `POST /api/organizer/ai/posters/choose`        | `{ event_id, data_url }`                                                                                                 | `{ cover_url }` (tải lên Cloudinary, gán `events.cover_url`)                        | P1.10 / P5.04 |
| `GET /api/organizer/events/:id/feedback`       | `?sentiment=&page=`                                                                                                      | `[Feedback]` + meta `{ counts: { positive, neutral, negative } }` (AI05)            | P5.12         |

## 5. API admin (`requireRole('admin')`)

| Route trang                                  | Màn hình |
| -------------------------------------------- | -------- |
| `GET /admin`                                 | A01      |
| `GET /admin/events?status=pending`           | A02      |
| `GET /admin/organizers?status=pending`       | A03      |
| `GET /admin/users`                           | A04      |
| `GET /admin/categories`                      | A05      |
| `GET /admin/reports`                         | A06      |
| `GET /admin/support`                         | A07      |
| `GET /admin/knowledge`, `GET /admin/ai-logs` | A08      |

| Method & route                              | Body                                         | Việc  |
| ------------------------------------------- | -------------------------------------------- | ----- |
| `POST /api/admin/events/:id/review`         | `{ decision: "approve"\|"reject", reason? }` | P6.08 |
| `POST /api/admin/organizers/:id/review`     | `{ decision, reason? }`                      | P6.08 |
| `POST /api/admin/users/:id/lock`, `/unlock` |                                              | P6.08 |
| `CRUD /api/admin/categories`                | `{ name, slug, is_active }`                  | P6.09 |
| `POST /api/admin/comments/:id/moderate`     | `{ action: "hide"\|"keep" }`                 | P6.09 |
| `CRUD /api/admin/kb`                        | `{ title, content, is_active }`              | P6.09 |

## 6. Sự kiện Socket.IO

Kết nối dùng chung session với Express. Phòng: `user:<user_id>`, `admins`, `support:<support_session_id>`,
`qa:<qa_session_id>`. Tên sự kiện dạng `module:hành-động`.

| Sự kiện                            | Chiều                           | Payload                                                                              | Việc  |
| ---------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------ | ----- |
| `notification:new`                 | server → `user:<id>`            | `Notification`                                                                       | P6.06 |
| `support:requested`                | server → `admins`               | `{ support_session_id, user, last_messages }`                                        | P6.05 |
| `support:accept`                   | admin → server                  | `{ support_session_id }`                                                             | P6.05 |
| `support:accepted`                 | server → `user:<id>`            | `{ support_session_id, staff_name }`                                                 | P6.05 |
| `support:message`                  | hai chiều trong `support:<id>`  | `{ support_session_id, content }` → server phát lại kèm `{ id, sender, created_at }` | P6.05 |
| `support:close` / `support:closed` | admin → server / server → phòng | `{ support_session_id }`                                                             | P6.05 |
| `qa:join`                          | client → server                 | `{ code }` (trả ack `{ qa_session_id, title, status }`)                              | P6.07 |
| `qa:ask`                           | client → server                 | `{ qa_session_id, content, display_name? }` (ack `{ ok, error? }`)                   | P6.07 |
| `qa:vote`                          | client → server                 | `{ question_id }`                                                                    | P6.07 |
| `qa:questions`                     | server → `qa:<id>`              | `{ questions: [QaQuestion] }` (toàn bộ danh sách, ghim trước rồi theo lượt thích)    | P6.07 |
| `qa:status`                        | server → `qa:<id>`              | `{ status: "open"\|"closed" }`                                                       | P5.10 |

```json
// QaQuestion
{
  "id": 31,
  "content": "Khi nào có slide?",
  "display_name": "Lan",
  "vote_count": 9,
  "status": "open",
  "created_at": "…"
}
```

## 7. Đối tượng dùng chung

```json
// EventCard
{ "id": 5, "slug": "workshop-llm", "title": "…", "cover_url": "…", "category": "Công nghệ", "mode": "offline",
  "venue": "Hội trường E", "start_at": "…", "end_at": "…", "price_from": 0, "organizer_name": "CLB AI" }
// VideoCard
{ "id": 3, "title": "…", "thumbnail_url": "…", "duration_seconds": 1520, "event_title": "…", "visibility": "attendees", "can_watch": false }
// Feedback
{ "id": 4, "event_id": 5, "user_name": "…", "rating": 4, "comment": "…", "sentiment": "positive", "sentiment_score": 0.93, "created_at": "…" }
// Notification
{ "id": 1, "type": "ticket_issued", "title": "…", "body": "…", "link": "/me/tickets/9", "is_read": false, "created_at": "…" }
```

## 8. ai-service (chỉ server Node gọi, qua `src/services/aiService.js`)

Base URL `AI_SERVICE_URL`, header `X-AI-Token: <AI_SERVICE_TOKEN>`. Lỗi bất kỳ → Node ném `AI_UNAVAILABLE` (503) và dùng
phương án dự phòng nếu có. Tài liệu tương tác: `<AI_SERVICE_URL>/docs`.

| Method & route          | Body                                                                                         | Trả về                                                                       | Tính năng |
| ----------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | --------- |
| `GET /health`           |                                                                                              | `{ ok, indexed, embed_model, rerank_model, image_backend, sentiment_model }` | –         |
| `POST /embed`           | `{ texts: [string] (≤ 256), kind: "query"\|"passage" }`                                      | `{ model, vectors: [[number]] }` (đã chuẩn hoá L2)                           | AI03      |
| `POST /rerank`          | `{ query, passages: [string] (≤ 100) }`                                                      | `{ model, scores: [0..1] }` cùng thứ tự                                      | AI03      |
| `POST /search/index`    | `{ documents: [{ id: "event:12", type: "event"\|"video"\|"speaker", title, text, meta? }] }` | `{ indexed }` (thay toàn bộ kho)                                             | AI01      |
| `POST /search`          | `{ query, types?, top_k (≤ 50), mode: "bm25"\|"dense"\|"hybrid"\|"hybrid_rerank" }`          | `{ mode, results: [{ id, type, score }] }`                                   | AI01      |
| `POST /generate/poster` | `{ prompt, negative_prompt?, n (1–4), width, height, seed? }`                                | `{ model, images: [{ data_url }] }`                                          | AI04      |
| `POST /sentiment`       | `{ texts: [string] (≤ 128) }`                                                                | `{ model, results: [{ label: "positive"\|"neutral"\|"negative", score }] }`  | AI05      |
