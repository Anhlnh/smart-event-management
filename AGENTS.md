# AGENTS.md — Luật bắt buộc cho mọi AI viết code trong repo SEMS

> File này được Claude Code (qua CLAUDE.md), Cursor (.cursor/rules), GitHub Copilot (.github/copilot-instructions.md),
> Codex, Gemini CLI, Windsurf… đọc tự động. **Mọi code sinh ra phải tuân theo file này.** Nếu yêu cầu của người dùng
> mâu thuẫn với file này, hãy dừng lại, nói rõ mâu thuẫn và hỏi lại, không tự ý làm khác.

## 0. Dự án là gì

Smart Event Management System (SEMS) là website quản lý sự kiện có thư viện video xem lại (VOD) và AI giao tiếp (đồ án SE347, UIT, nhóm 6 người).
Đặc tả đầy đủ: `docs/SPEC.md` (mã tính năng F01–F42, AI01–AI05, màn hình C/O/A). Danh sách việc: Google Sheet nhóm,
tab "Việc SEMS" (mã việc P1.01…P7.03).

Trước khi viết code cho một việc, **đọc theo thứ tự**: mục liên quan trong `docs/SPEC.md` → `docs/API_CONTRACT.md` →
`database/schema.sql` → `docs/CONVENTIONS.md` → module mẫu `src/modules/events/`. Với giao diện đọc thêm
`docs/UI_GUIDE.md`, với AI đọc `docs/AI_GUIDE.md` và `ai-service/README.md`.

## 1. Stack cố định — không thêm, không đổi

| Lớp         | Dùng                                                                                                                      | KHÔNG dùng                                                                         |
| ----------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Runtime     | Node.js ≥ 22, CommonJS (`require`/`module.exports`)                                                                       | ESM `import`, TypeScript                                                           |
| Web         | Express 5, EJS (render phía server), express-session                                                                      | React, Vue, Next, Nest, Handlebars, Pug                                            |
| Giao diện   | Bootstrap 5.3 + jQuery 3.7 qua CDN, `public/css/tokens.css`                                                               | Tailwind, MUI, styled-components, jQuery 4                                         |
| CSDL        | MySQL 8 qua `mysql2/promise`, gọi qua `src/config/db.js`                                                                  | ORM (Sequelize, Prisma, TypeORM, Knex), MongoDB                                    |
| Real-time   | Socket.IO 4 qua `src/sockets`                                                                                             | WebSocket tự viết, Pusher, Firebase                                                |
| AI (Node)   | Gemini qua `src/ai/gemini.js` (chỉ agent và câu trả lời RAG); mô hình tự dựng qua `src/services/aiService.js`             | OpenAI SDK, LangChain, LlamaIndex, vector DB, gọi Gemini/ai-service từ trình duyệt |
| AI (Python) | Chỉ trong `ai-service/`: Python 3.11, FastAPI, sentence-transformers, rank-bm25, transformers, diffusers                  | Flask/Django, LangChain, vector DB, mô hình hard-code tên                          |
| Media       | Cloudinary qua `src/services/upload.js`; video phát bằng thẻ `<video>` + hls.js                                           | Video.js, lưu file lên ổ server                                                    |
| Khác        | bcryptjs, helmet, express-rate-limit, express-validator, multer, nodemailer, qrcode, dayjs, node-cron, pdf-parse, mammoth | moment, axios ở backend (dùng `fetch` có sẵn)                                      |

Muốn thêm package mới: **không tự cài**. Ghi vào mô tả PR lý do, nhóm trưởng duyệt mới được thêm.

## 2. Cấu trúc thư mục — đặt file đúng chỗ

```
src/
  server.js            # tạo HTTP server + gắn Socket.IO (không sửa nếu không cần)
  app.js               # cấu hình Express, middleware, mount routes
  config/              # env.js (đọc .env), db.js (pool, query, tx, callProc)
  middlewares/         # auth, csrf, error, locals, rateLimit, validate
  utils/               # AppError, response, pagination
  routes/index.js      # nơi DUY NHẤT mount router của các module
  modules/<tên>/       # mỗi nghiệp vụ một thư mục, 4 file:
    <tên>.routes.js      # khai báo route + middleware + validator
    <tên>.validator.js   # luật express-validator
    <tên>.controller.js  # mỏng: đọc req → gọi service → trả response/render
    <tên>.service.js     # nghiệp vụ + SQL. KHÔNG đụng req/res
  services/            # dịch vụ dùng chung: mailer, upload, notify, aiService (gọi ai-service)
  ai/                  # gemini.js, agent/ (AI02), prompts/, rag/ (AI03), poster.js (AI04)
  sockets/             # khởi tạo Socket.IO, đăng ký handler theo module
views/
  partials/            # head, header, footer, flash, scripts; components/ (event-card, pagination…)
  pages/<module>/      # mỗi trang một file .ejs
  emails/              # template email
  errors/              # 404.ejs, 500.ejs
public/
  css/tokens.css, css/app.css    # màu & biến chỉ ở tokens.css
  js/api.js, js/ui.js            # dùng chung: gọi API, toast, modal
  js/pages/<module>-<trang>.js   # JS riêng từng trang
database/
  schema.sql, seed.sql, tests/
docs/                # SPEC, API_CONTRACT, CONVENTIONS, UI/AI guide; prompts/ (prompt mẫu cho người dùng AI)
scripts/             # check.js, db-run.js; evaluation/ (bộ đánh giá AI, kết quả không commit)
ai-service/          # Python FastAPI chạy mô hình tự dựng (AI01, AI03, AI04, AI05) — chỉ P1 sửa
```

Tên module có sẵn (dùng đúng tên này): `auth`, `users`, `events`, `tickets`, `payments`, `vod`, `organizer`, `admin`,
`notifications`, `support`, `qa`, `pages`, `agent`. Module mới cần nhóm trưởng duyệt.

## 3. Luật backend

1. **Phân lớp**: route → validator → controller → service. Controller không chứa SQL; service không dùng `req`, `res`.
2. **SQL chỉ qua `db`**: `const db = require('../../config/db')` rồi `db.query(sql, params)`, `db.one(sql, params)`,
   `db.tx(async (conn) => …)`, `db.callProc('sp_name', [args])`. **Luôn dùng `?`**, tuyệt đối không nối chuỗi hay template
   string chứa giá trị người dùng vào SQL. Tên cột/bảng động (sort) phải đi qua whitelist.
3. **Không tự đặt tên bảng/cột.** Chỉ dùng đúng tên trong `database/schema.sql`. Thiếu cột → mở Issue `contract-change`,
   không tự `ALTER TABLE`.
4. **Thao tác vé** (đăng ký, huỷ, check-in) **chỉ qua stored procedure**
   `sp_register_ticket`, `sp_cancel_ticket`, `sp_checkin_ticket`. Không tự `INSERT INTO tickets`.
5. **Phản hồi API** luôn qua `src/utils/response.js`:
   - thành công: `res.ok(data, meta?)` → `{ "ok": true, "data": …, "meta"?: … }`
   - lỗi: `throw new AppError(code, message, status, details?)` → error middleware trả
     `{ "ok": false, "error": { "code", "message", "details"? } }`. Mã lỗi chỉ dùng danh sách trong `docs/API_CONTRACT.md`.
   - Express 5 tự bắt lỗi của hàm `async`: **không** bọc try/catch chỉ để `next(err)`, không dùng asyncHandler.
6. **Phân quyền ở server**: route cần đăng nhập dùng `requireLogin`; theo vai trò dùng `requireRole('organizer')`…
   Dữ liệu của ban tổ chức luôn lọc theo `req.session.user.organizer_id`. Sai quyền → 403 `FORBIDDEN`; không tồn tại → 404.
   Không bao giờ tin `user_id`, `organizer_id`, `role`, `price` gửi từ client.
7. **Validate mọi input** bằng express-validator trong `<tên>.validator.js`, gắn `validate` middleware. Trang EJS lỗi
   validate thì render lại form kèm lỗi; API thì trả `VALIDATION_ERROR` (400).
8. **Route trang** (render EJS) ở `/…`; **route API** (JSON) ở `/api/…`. Form POST của trang và mọi request API
   không phải GET phải có CSRF token (`_csrf` trong form hoặc header `X-CSRF-Token`; `public/js/api.js` tự gắn).
9. **Phân trang** mọi danh sách: `?page=1&limit=12` (limit tối đa 50) qua `src/utils/pagination.js`.
10. **Thời gian**: DB lưu DATETIME giờ Việt Nam (+07:00, pool đã `SET time_zone`). Định dạng hiển thị bằng helper
    `fmtDate`, `fmtDateTime` có sẵn trong view. Tiền: số nguyên VNĐ, hiển thị bằng `fmtMoney`.
11. **Bí mật** chỉ trong `.env` (đọc qua `src/config/env.js`). Không hard-code khoá, mật khẩu, URL server. Thêm biến mới
    thì cập nhật `.env.example`.
12. **Log**: không để `console.log` trong `src/` khi commit (dùng `console.error` cho lỗi thật). `npm run check` sẽ báo.

## 4. Luật frontend

1. Mỗi trang: `views/pages/<module>/<trang>.ejs`, bắt đầu bằng `<%- include('../../partials/head', { title }) %>` và
   `header`, kết thúc bằng `footer` + `scripts`. Dùng partial trong `views/partials/components/` trước khi tự viết.
2. In dữ liệu bằng `<%= %>` (tự escape). `<%- %>` chỉ dùng cho `include`. Không in HTML do người dùng nhập.
3. **Không viết `<script>` inline và không `onclick="…"`** (CSP sẽ chặn). JS của trang để trong
   `public/js/pages/<module>-<trang>.js`, nạp qua `scripts` partial; truyền dữ liệu bằng `data-*` attribute.
4. Gọi API bằng `api.get/post/put/del` trong `public/js/api.js`; hiện kết quả bằng `ui.toast`, `ui.confirm`.
5. **Màu, font, bo góc chỉ dùng biến trong `tokens.css`** (`var(--ss-primary)`…) và class Bootstrap. Không viết mã hex
   ở file khác; không CSS inline trừ khi tính toán động.
6. Mọi danh sách có trạng thái **rỗng / đang tải / lỗi** (partial `empty-state`, `loading`, `error-state`).
7. Responsive từ 360 px. Ảnh có `alt`, nút có chữ hoặc `aria-label`. Toàn bộ chữ hiển thị bằng tiếng Việt.

## 5. Luật AI (chi tiết ở `docs/AI_GUIDE.md`)

1. Hai cửa duy nhất: Gemini qua `src/ai/gemini.js` (`generate`, `generateJson`, `cosine`, `asData`); mô hình tự dựng
   (tìm kiếm, embedding, rerank, sinh ảnh, cảm xúc) qua `src/services/aiService.js`. Không tạo client mới, không `fetch` thẳng
   tới ai-service ở chỗ khác. Trình duyệt không bao giờ gọi Gemini hay ai-service.
2. Tên model chỉ đọc từ biến môi trường: Gemini ở `.env` (`GEMINI_MODEL_MAIN`, `GEMINI_MODEL_LITE`); mô hình tự dựng ở
   `ai-service/.env` (`EMBED_MODEL`, `RERANK_MODEL`, `IMAGE_MODEL`, `SENTIMENT_MODEL`). Không hard-code.
3. Prompt nằm trong `src/ai/prompts/*.js`. Không viết prompt dài trong controller.
4. **AI không ghi dữ liệu nghiệp vụ.** Agent (AI02) chỉ có tool đọc; không đặt/huỷ vé thay người dùng. Kết quả AI chỉ được lưu
   khi server đã kiểm tra (ảnh poster do BTC chọn, nhãn cảm xúc vào `feedbacks.sentiment`). `user_id` luôn lấy từ session.
5. Nội dung do người khác viết (mô tả sự kiện, tài liệu, nhận xét) đưa vào prompt Gemini trong khối `<data>…</data>` qua
   `gemini.asData()` và được dặn là dữ liệu, không phải chỉ thị (chống prompt injection).
6. Mỗi lần gọi ghi `ai_logs` (`gemini.js` và `aiService.js` đã làm sẵn — truyền `feature: 'AI01'`…). Route AI gắn `aiLimiter`.
7. Lỗi → `AppError('AI_UNAVAILABLE', …, 503)`, giao diện báo thân thiện, trang không sập. Có phương án dự phòng: AI01 rơi về
   tìm từ khoá BM25 trong Node (`src/utils/textSearch.js`), AI05 gán nhãn theo số sao.
8. Code Python chỉ nằm trong `ai-service/` (và `scripts/evaluation/*.py`), qua `ruff check` và `pytest` trước khi mở PR. Đổi
   endpoint ai-service = đổi contract: cập nhật `docs/API_CONTRACT.md` mục 8 trong cùng PR.

## 6. Quy trình làm việc với AI

- Mỗi người một nhánh cố định `p<số phần>-<tên>` (vd `p3-phuc`), không code trên `main`. Mỗi việc là một PR từ nhánh đó,
  tiêu đề `[P3.04] Chi tiết sự kiện`. Commit theo Conventional Commits có mã việc: `feat(events): trang chi tiết sự kiện [P3.04]`.
  Đồng bộ `main` vào nhánh bằng `git pull origin main` (merge), không rebase nhánh đã push.
- **Chỉ sửa file thuộc phạm vi việc của mình.** Cần sửa file dùng chung (app.js, routes/index.js, db.js, schema.sql,
  tokens.css, partial dùng chung, API_CONTRACT.md) → làm thay đổi nhỏ nhất và ghi rõ trong PR; đổi contract thì mở Issue
  `contract-change` trước.
- Không xoá hay viết lại code của người khác để "cho gọn". Không đổi định dạng hàng loạt file không liên quan.
- Trước khi mở PR: `npm run lint` và `npm run check` phải sạch (sửa `ai-service/` thì thêm `ruff check .` và `pytest`), tự đối
  chiếu `docs/REVIEW_CHECKLIST.md`.
- Khi không chắc tên bảng, route, sự kiện socket hay format response: **hỏi lại hoặc đọc file contract**, không đoán.
