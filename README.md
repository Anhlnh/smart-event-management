# Smart Event Management System (SEMS)

> Website quản lý sự kiện có thư viện video xem lại (VOD) và trợ lý AI

Đồ án SE347 Công nghệ Web và ứng dụng (UIT). Express 5 + EJS + Bootstrap 5 + MySQL 8 + Socket.IO; phần AI gồm service Python `ai-service/` (mô hình tự dựng: tìm kiếm ngữ nghĩa, sinh poster, phân tích cảm xúc) và Gemini API cho hội thoại.

Repo này là **bộ kit khởi đầu**: khung code chạy được, luật chung cho AI (vibe code), hợp đồng API, schema CSDL và prompt mẫu.
Mục tiêu: 6 người dùng 6 công cụ AI khác nhau vẫn ra code cùng một kiểu, ghép vào là chạy.

> **Thành viên mới bắt đầu ở đây**
>
> 1. Mở [Google Sheet phân công & tiến độ](https://docs.google.com/spreadsheets/d/1r6fKR7DBqcdkxb1nnNExUaMGgupTFUM0YtJdmb-Ppww/edit),
>    đọc tab **Hướng dẫn SEMS**, điền tên mình ở tab **Tổng hợp SEMS**.
> 2. Cài đặt và chạy thử theo mục 1 bên dưới (chưa quen Git: `docs/GITHUB_GUIDE.md`). File `.env` xin nhóm trưởng gửi riêng.
> 3. Đọc `AGENTS.md` và phần của mình trong `docs/SPEC.md`, rồi nhận việc đầu tiên trên tab **Việc SEMS**.
>
> `main` đã khoá: mọi thay đổi qua Pull Request, CI xanh là tự merge được (luật ở `docs/GITHUB_GUIDE.md` mục 5).

## 1. Cài đặt (10 phút)

Cần: Node.js ≥ 22, MySQL 8 (cài máy hoặc dùng chung Aiven), Git.

```bash
git clone https://github.com/Anhlnh/smart-event-management.git && cd smart-event-management
npm ci
```

Nếu chưa có `.env`, chạy `cp .env.example .env` (Windows dùng `copy .env.example .env`).
Điền `SESSION_SECRET` và các biến `DB_*`, sau đó chọn **một** trong hai cách sau.

### A. Kiểm tra Aiven dùng chung (P6.02)

1. Nhận riêng `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` của nhóm. Đặt `DB_SSL=true`.
2. Chạy `npm run db:check` từ thư mục gốc. Lệnh kiểm tra phiên MySQL có dùng TLS, múi giờ `+07:00`, bảng mã
   `utf8mb4`, tên bảng và thủ tục, rồi đọc thử danh sách sự kiện qua service của SEMS. Lệnh không ghi dữ liệu,
   gọi thủ tục hay chạy tác vụ nền. Kiểm tra TLS ở đây chỉ xác nhận đường truyền được mã hóa.
3. Khi cả bốn bước đạt, gửi kết quả cho nhóm để xác nhận máy đã kết nối được. Nếu lỗi, gửi tên bước hoặc mã lỗi,
   giữ kín `.env`. Thiếu tên bảng hoặc thủ tục có thể do chọn sai DB hoặc thiếu quyền xem. Nhờ người quản lý DB kiểm tra.

**Dừng tại đây nếu chỉ cần kiểm tra kết nối.** Tránh chạy các lệnh khởi tạo, nạp dữ liệu hoặc `npm test` trên Aiven chung.
`npm run dev` khởi động cả tác vụ hủy đơn quá hạn và nhắc lịch. Dùng DB riêng khi phát triển và kiểm thử có ghi dữ liệu.

### B. Khởi tạo MySQL riêng trên máy

Nếu đã cấu hình Aiven, dùng bản sao repo riêng cho MySQL cục bộ để tránh ghi nhầm hoặc ghi đè `.env`.
Kiểm tra `NODE_ENV=development`, `DB_HOST=127.0.0.1`, `DB_PORT` và tài khoản MySQL **trên máy**,
`DB_SSL=false` và `DB_NAME` trỏ tới DB thử riêng có thể xóa dữ liệu. Bỏ `DB_RESET`.
Tạo DB rỗng bằng MySQL Workbench với `CREATE DATABASE sems CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;` nếu chưa có.

```bash
npm run db:init                 # tạo bảng, procedure, trigger và dữ liệu mẫu cho DB trống
npm run dev                     # http://localhost:3000
```

### C. Xác nhận chạy được trên từng máy (P6.02)

Giữ server ở mục B chạy, mở terminal thứ hai tại thư mục dự án. Chạy `npm run deploy:check -- http://localhost:3000`
(đổi cổng nếu cần), rồi mở web và đăng nhập bằng tài khoản thử bên dưới. Kiểm tra mở được danh sách sự kiện
và khi tải lại trang vẫn đăng nhập. `db:check` ở mục A chỉ xác nhận kết nối Aiven.

Mỗi thành viên gửi nhóm trưởng một dòng, chẳng hạn
`Tên | hệ điều hành | node -v | git rev-parse --short=8 HEAD | Aiven 4/4 | web local đạt | đăng nhập đạt`.
Thay từng trường bằng kết quả thật, ghi rõ bước chưa thử hoặc mã lỗi. Giữ kín tệp cấu hình, cookie và mật khẩu.
Nhóm trưởng đối chiếu đủ 6 máy trước khi chốt bước này.

Tài khoản demo (mật khẩu `Demo@123`): `admin@`, `admin2@`, `admin3@`, `organizer@`, `organizer2@`, `organizer3@`,
`attendee@`, `attendee2@`, `attendee3@` (đuôi `sems.local`); thêm `sv01@` … `sv27@` là người tham dự để có dữ liệu phản hồi
(đăng nhập dùng được từ P4.01).

`doanhoi@sems.local` là ban tổ chức **Đoàn - Hội Khoa học Máy tính UIT** với 10 sự kiện thật nổi bật (Mùa Hè Xanh,
Xuân Tình Nguyện, Hội trại CS2, CS League, UCPC, Trainee Program, CS Alumni Day…), tổng hợp từ fanpage
[facebook.com/DoanHoiKHMT](https://www.facebook.com/DoanHoiKHMT). Ngày giờ của sự kiện không ghi rõ trong bài đăng là ước lượng.
Seed còn có 10 sự kiện mẫu từ 01 đến 05/2027 để lúc demo luôn có lịch sắp tới. Bản đủ 72 sự kiện chỉ dùng để đánh giá AI
(`npm run db:seed:eval`, xem `scripts/evaluation/datasets/README.md`).

## 2. Cấu trúc thư mục

```
smart-event-management/
├── src/          # Backend Express: config, middlewares, modules/<nghiệp vụ>, ai/, sockets/
├── views/        # Giao diện EJS: partials/, pages/<module>/, emails/, errors/
├── public/       # CSS (tokens.css), JS dùng chung và JS từng trang, ảnh
├── database/     # schema.sql, seed.sql, procedures.sql và tests/
├── docs/         # Đặc tả, API contract, quy ước, hướng dẫn Git/UI/AI, prompts/ mẫu
├── scripts/      # npm run check, nạp DB, evaluation/ (bộ đánh giá AI)
├── ai-service/   # Python FastAPI chạy mô hình AI tự dựng (xem ai-service/README.md)
├── .github/      # CI, CODEOWNERS, mẫu Issue và PR, hướng dẫn cho Copilot
├── AGENTS.md     # Luật bắt buộc cho mọi công cụ AI (Claude, Cursor, Copilot… tự nạp)
└── README.md
```

Các file cấu hình còn lại ở thư mục gốc (`package.json`, `eslint.config.js`, `.env.example`, `CLAUDE.md`, `.cursor/`,
`.vscode/`) phải nằm đúng chỗ đó để npm, ESLint và các công cụ AI tự nhận, không gom vào thư mục con được.

## 3. Bộ kit gồm những gì

| File                                                                     | Để làm gì                                                                                   | Ai đọc                      |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- | --------------------------- |
| `AGENTS.md`                                                              | **Luật bắt buộc** cho mọi AI: stack, cấu trúc thư mục, luật backend/frontend/AI, quy trình  | Mọi AI (tự nạp) + mọi người |
| `CLAUDE.md`, `.cursor/rules/sems.mdc`, `.github/copilot-instructions.md` | Trỏ Claude Code / Cursor / Copilot về AGENTS.md, để AI **tự nạp luật** khi mở repo          | Công cụ AI                  |
| `docs/SPEC.md`                                                           | Đặc tả tính năng F01–F42, AI01–AI05 kèm tiêu chí chấp nhận                                  | Mọi người                   |
| `docs/API_CONTRACT.md`                                                   | Route, format JSON, mã lỗi, sự kiện Socket.IO — **nguồn sự thật** để FE/BE khớp nhau        | Mọi người                   |
| `database/schema.sql`                                                    | Định nghĩa bảng và cột để đối chiếu khi viết SQL                                           | Mọi người                   |
| `docs/CONVENTIONS.md`                                                    | Đặt tên, khuôn một tính năng, Git, cách làm việc với AI                                     | Mọi người                   |
| `docs/UI_GUIDE.md`                                                       | Màu, font, component, thư viện frontend                                                     | P2, P3, P4, P5              |
| `docs/AI_GUIDE.md`                                                       | Kiến trúc AI, cách gọi Gemini và ai-service, bộ đánh giá                                    | P1 (và ai đụng AI)          |
| `docs/GITHUB_GUIDE.md`                                                   | Git từ A–Z: clone, nhánh cá nhân, PR, xử lý conflict, luật repo                             | Mọi người (đọc trước tiên)  |
| `docs/REVIEW_CHECKLIST.md`                                               | Checklist trước khi mở PR / khi review                                                      | Mọi người                   |
| `docs/prompts/TASK_PROMPT.md`                                            | **Prompt dán vào AI đầu mỗi việc** (điền mã việc từ sheet)                                  | Mọi người                   |
| `docs/prompts/SELF_REVIEW_PROMPT.md`, `docs/prompts/BUGFIX_PROMPT.md`    | Prompt tự soát trước PR, prompt sửa lỗi                                                     | Mọi người                   |
| `src/modules/events/`                                                    | **Module mẫu** đủ 4 lớp — AI bắt chước khuôn này                                            | AI                          |
| `scripts/check.js` (`npm run check`)                                     | Tự bắt vi phạm luật: SQL nối chuỗi, script inline, màu hex, sai stack, sai cấu trúc module… | CI + mọi người              |
| `.github/workflows/ci.yml`, `pull_request_template.md`                   | CI chạy lint + check + kiểm tra tên nhánh/tiêu đề mỗi PR; mẫu mô tả PR                      | GitHub                      |
| `.github/CODEOWNERS`, `.github/ISSUE_TEMPLATE/`                          | Tự gán nhóm trưởng xem PR; mẫu Issue Báo lỗi và Đổi hợp đồng                                | GitHub                      |

## 4. Quy trình mỗi người (tóm tắt)

1. Nhận việc trên Google Sheet nhóm, tab **"Việc SEMS"** (trạng thái Đang làm), tick từng bước ở tab **"Checklist SEMS"**. Chưa quen Git: đọc `docs/GITHUB_GUIDE.md`.
2. Làm trên nhánh của mình (`git switch p<số phần>-<tên>`, vd `p3-phuc`), trước mỗi việc chạy `git pull origin main`.
3. Mở repo bằng công cụ AI của bạn → dán `docs/prompts/TASK_PROMPT.md` đã điền → duyệt danh sách file AI định sửa → cho viết code.
4. `npm run lint && npm run check` → tự test theo tiêu chí trong `docs/SPEC.md` → dán `docs/prompts/SELF_REVIEW_PROMPT.md`.
5. Mở PR `[<mã việc>] <tên việc>`, điền template, đổi trạng thái sheet sang Chờ review. Nhóm trưởng merge và chuyển Hoàn thành.

Cần đổi schema, API contract hoặc thêm package → mở Issue mẫu **Đổi hợp đồng**, **không tự đổi**.
`main` được khoá: không push thẳng, PR cần CI xanh (không bắt buộc duyệt), merge kiểu squash (xem `docs/GITHUB_GUIDE.md` mục 5).

## 5. Lệnh

| Lệnh                                    | Việc                                                                                       |
| --------------------------------------- | ------------------------------------------------------------------------------------------ |
| `npm run dev`                           | Chạy có tự khởi động lại (nodemon)                                                         |
| `npm start`                             | Chạy production                                                                            |
| `npm run lint`                          | ESLint                                                                                     |
| `npm run check`                         | Kiểm tra luật dự án                                                                        |
| `npm run format`                        | Prettier cho file JS/CSS/JSON                                                              |
| `npm run db:check`                      | Kiểm tra kết nối Aiven qua TLS và đọc thử danh sách sự kiện                                |
| `npm run db:init`                       | Khởi tạo DB trống hoặc chạy migration trên DB cũ. [Xem cảnh báo dữ liệu](docs/DEPLOY.md) |
| `npm run deploy:check -- URL SHA`       | Kiểm tra web và phiên bản triển khai. Có thể bỏ SHA khi thử trên máy cá nhân              |
| `npm run db:schema` / `npm run db:seed` | Tạo bảng / nạp seed vào DB trong `.env` (xoá dữ liệu cũ!)                                  |
| `npm run db:procedures`                 | Nạp lại procedure vé và trigger (chạy sau mỗi lần `db:schema`)                             |
| `npm run test:constraints`              | Ghi thẳng 61 dữ liệu vô lý vào DB thử, mỗi cái phải bị đúng ràng buộc chặn                 |
| `npm run test:input`                    | Gửi 101 form/API nhập sai, không cái nào được lỗi 500 hay ghi vào DB                       |
| `npm run test:unit`                     | Kiểm thử đơn vị (`*.test.js`): chat, form, poster, tìm kiếm, script đánh giá               |
| `npm run test:race`                     | Kiểm thử procedure vé: 100 người tranh 50 chỗ, huỷ, check-in                               |
| `npm run test:rag`                      | Kiểm thử lập chỉ mục tài liệu AI03 (PDF/DOCX mẫu)                                          |
| `npm run test:auth`                     | Kiểm thử đăng ký, đăng nhập, khoá tạm, quên mật khẩu                                       |
| `npm run test:upload`, `test:sockets`   | Kiểm thử upload/chữ ký Cloudinary, Socket.IO + thông báo + job                             |
| `npm run test:tickets`, `test:account`  | Kiểm thử vé, email QR + .ics, huỷ vé; hồ sơ, làm BTC, phản hồi, thông báo                  |
| `npm run test:ai`                       | Kiểm thử agent AI02, trợ lý tài liệu AI03, poster AI04 (Gemini và ai-service giả)          |
| `node --test database/tests/poster.test.js` | Kiểm thử tạo 4 poster và chọn 1 ảnh bìa AI04 bằng dịch vụ giả                           |
| `npm run test:photos`                   | Kiểm thử album ảnh kỷ niệm (O15), nhập ảnh từ link, bộ lọc "Đã diễn ra"                    |
| `npm run test:security`                 | Rà bảo mật: ma trận quyền mọi route, CSRF, IDOR, rate limit, XSS (docs/SECURITY_REVIEW.md) |
| `npm run ai:check`                      | Kiểm tra khoá Gemini, tên model và ai-service trên máy thật                                |
| `npm run ai:check -- --service-only`     | Kiểm tra kết nối Node → ai-service với token, bỏ qua Gemini                                |
| `npm test`                              | Chạy tất cả kiểm thử (cần MySQL đã nạp schema, procedure, seed)                            |

### Kiểm tra kết nối Node → ai-service (P1.03)

1. Đặt cùng một `AI_SERVICE_TOKEN` cho Node (`.env` ở thư mục gốc) và FastAPI (`ai-service/.env`).
   Trỏ `AI_SERVICE_URL` của Node tới dịch vụ. Chọn MySQL thử nghiệm vì các lần gọi mô hình có ghi `ai_logs`.
2. Khởi động FastAPI theo [hướng dẫn ai-service](ai-service/README.md). Có thể dùng `EMBED_BACKEND=hash`
   và `RERANK_ENABLED=false` để thử kết nối trên CPU.
3. Tại thư mục gốc, chạy `npm run ai:check -- --service-only`. Lệnh trả mã 0 khi `/health` báo sẵn sàng,
   `/rerank` từ chối yêu cầu thiếu token (401), sau đó `/embed` trả một vector chuẩn hóa L2 và
   `/rerank` trả hai điểm trong khoảng 0–1 với token của Node.

`/health` công khai. Nếu FastAPI cho phép yêu cầu thiếu token, lệnh dừng trước khi gửi `X-AI-Token`.
Kiểm tra `AI_SERVICE_TOKEN` phía Python. Nếu `/embed` lỗi, kiểm tra token ở cả hai phía và thời gian tải mô hình
lần đầu. Để kiểm thử riêng logic của lệnh bằng dữ liệu giả, chạy `node --test scripts/ai-check.test.js`.

## 6. Ghi chú

- MySQL cài trên máy (localhost) được tự cho phép lấy public key khi đăng nhập; Aiven thì đặt `DB_SSL=true`.
- Tên model Gemini trong `.env.example` theo lựa chọn của nhóm; kiểm tra lại đúng tên trong Google AI Studio trước khi dùng.
- Procedure vé (`database/procedures.sql`) và trigger (`database/triggers.sql`) nạp bằng `npm run db:procedures`. Ràng buộc
  của database giải thích ở `docs/DATABASE.md`.

## 7. Lỗi cài đặt thường gặp

Nếu đang dùng Aiven, đối chiếu cấu hình với mục 1A trước. Các cách tạo lại DB hoặc nạp lại dữ liệu bên dưới
chỉ dành cho DB thử riêng trên máy.

| Hiện tượng                                                                 | Nguyên nhân và cách sửa                                                                                                                                                                                |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Thiếu biến môi trường SESSION_SECRET` khi `npm run dev`                   | Chưa có `.env` hoặc để trống. Chép `.env.example` thành `.env`, điền `SESSION_SECRET` (chuỗi ngẫu nhiên ≥ 32 ký tự, ví dụ `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`). |
| `ER_ACCESS_DENIED_ERROR`                                                   | Sai `DB_USER`/`DB_PASSWORD`. Thử đăng nhập bằng MySQL Workbench với đúng thông tin đó trước.                                                                                                           |
| `ER_BAD_DB_ERROR: Unknown database`                                        | Chưa tạo database tên trong `DB_NAME`: `CREATE DATABASE sems CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`                                                                                        |
| `ECONNREFUSED 127.0.0.1:3306`                                              | MySQL chưa chạy. Windows: Services → MySQL80 → Start. Mac: `brew services start mysql`.                                                                                                                |
| `RSA public key is not available` / `caching_sha2_password`                | Tài khoản MySQL 8 dùng plugin mới. Với localhost kit đã tự bật; với server khác đặt `DB_SSL=true` hoặc đổi user sang `mysql_native_password`.                                                          |
| Aiven báo `self-signed certificate` hoặc `HANDSHAKE_SSL_ERROR`             | Đặt `DB_SSL=true`. Aiven bắt buộc SSL.                                                                                                                                                                 |
| `Table 'sessions' doesn't exist`                                           | Bảng phiên do express-mysql-session tự tạo lần chạy đầu; user DB cần quyền `CREATE`. Chạy lại `npm run dev` một lần.                                                                                   |
| `PROCEDURE sp_register_ticket does not exist`                              | Chạy `npm run db:procedures` sau mỗi lần `npm run db:schema` (schema xoá cả procedure).                                                                                                                |
| Chữ tiếng Việt thành dấu `?` trong DB                                      | Database tạo sai bảng mã. Tạo lại bằng `utf8mb4` như trên rồi chạy lại `db:schema` và `db:seed`.                                                                                                       |
| Bấm nút không có gì xảy ra, console báo `Refused to execute inline script` | Có `<script>` inline hoặc `onclick=` trong view. CSP chặn: chuyển JS sang `public/js/pages/<module>-<trang>.js`.                                                                                       |
| API trả `CSRF_INVALID` (403)                                               | Gọi API bằng `fetch` tự viết. Dùng `api.get/post/put/del` trong `public/js/api.js` (tự gắn `X-CSRF-Token`); form trang thêm `<input type="hidden" name="_csrf" value="<%= csrfToken %>">`.             |
| Đăng nhập báo "thử quá nhiều lần"                                          | Sai mật khẩu 5 lần trong 15 phút từ một IP (đăng nhập đúng không bị tính). Chờ 15 phút hoặc khởi động lại server khi đang dev.                                                                         |
| AI báo "Trợ lý đang bận" / `AI_UNAVAILABLE`                                | Chưa có `GEMINI_API_KEY` hoặc ai-service chưa chạy. Chạy `npm run ai:check` để biết thiếu gì. Tìm kiếm tự rơi về FULLTEXT, cảm xúc tự gán theo số sao.                                                 |
| `npm install` lỗi `EACCES` (Mac/Linux)                                     | Không dùng `sudo npm`. Cài Node qua nvm, xoá `node_modules` rồi cài lại.                                                                                                                               |
| Cổng 3000 đang bận (`EADDRINUSE`)                                          | Đặt `PORT=3001` trong `.env` hoặc tắt chương trình đang dùng cổng.                                                                                                                                     |
