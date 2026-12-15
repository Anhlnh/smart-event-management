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
npm install
cp .env.example .env            # Windows: copy .env.example .env  — rồi điền DB_*, SESSION_SECRET
# Tạo database rỗng tên sems (MySQL Workbench hoặc: CREATE DATABASE sems CHARACTER SET utf8mb4;)
npm run db:schema               # tạo 33 bảng
npm run db:procedures           # 3 procedure vé (đăng ký, huỷ, check-in)
npm run db:seed                 # dữ liệu demo: 30 sự kiện, 15 diễn giả, vé, video, phản hồi
npm run dev                     # http://localhost:3000
```

Tài khoản demo (mật khẩu `Demo@123`): `admin@`, `admin2@`, `admin3@`, `organizer@`, `organizer2@`, `organizer3@`,
`attendee@`, `attendee2@`, `attendee3@` (đuôi `sems.local`); thêm `sv01@` … `sv27@` là người tham dự để có dữ liệu phản hồi
(đăng nhập dùng được từ P4.01).

## 2. Cấu trúc thư mục

```
smart-event-management/
├── src/          # Backend Express: config, middlewares, modules/<nghiệp vụ>, ai/, sockets/
├── views/        # Giao diện EJS: partials/, pages/<module>/, emails/, errors/
├── public/       # CSS (tokens.css), JS dùng chung và JS từng trang, ảnh
├── database/     # schema.sql (33 bảng), seed.sql; procedures.sql và tests/ do P1 bổ sung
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
| `database/schema.sql`                                                    | 33 bảng — **nguồn sự thật** tên bảng/cột                                                    | Mọi người                   |
| `docs/CONVENTIONS.md`                                                    | Đặt tên, khuôn một tính năng, Git, cách làm việc với AI                                     | Mọi người                   |
| `docs/UI_GUIDE.md`                                                       | Màu, font, component, thư viện frontend                                                     | P2, P3, P4, P5              |
| `docs/AI_GUIDE.md`                                                       | Kiến trúc AI, cách gọi Gemini và ai-service, bộ đánh giá                                    | P1 (và ai đụng AI)          |
| `docs/GITHUB_GUIDE.md`                                                   | Git từ A–Z: clone, nhánh cá nhân, PR, xử lý conflict, luật repo                                | Mọi người (đọc trước tiên)  |
| `docs/REVIEW_CHECKLIST.md`                                               | Checklist trước khi mở PR / khi review                                                      | Mọi người                   |
| `docs/prompts/TASK_PROMPT.md`                                            | **Prompt dán vào AI đầu mỗi việc** (điền mã việc từ sheet)                                  | Mọi người                   |
| `docs/prompts/SELF_REVIEW_PROMPT.md`, `docs/prompts/BUGFIX_PROMPT.md`    | Prompt tự soát trước PR, prompt sửa lỗi                                                     | Mọi người                   |
| `src/modules/events/`                                                    | **Module mẫu** đủ 4 lớp — AI bắt chước khuôn này                                            | AI                          |
| `scripts/check.js` (`npm run check`)                                     | Tự bắt vi phạm luật: SQL nối chuỗi, script inline, màu hex, sai stack, sai cấu trúc module… | CI + mọi người              |
| `.github/workflows/ci.yml`, `pull_request_template.md`                   | CI chạy lint + check + kiểm tra tên nhánh/tiêu đề mỗi PR; mẫu mô tả PR                      | GitHub                      |
| `.github/CODEOWNERS`, `.github/ISSUE_TEMPLATE/`                          | Tự gán nhóm trưởng xem PR; mẫu Issue Báo lỗi và Đổi hợp đồng                                 | GitHub                      |

## 4. Quy trình mỗi người (tóm tắt)

1. Nhận việc trên Google Sheet nhóm, tab **"Việc SEMS"** (trạng thái Đang làm), tick từng bước ở tab **"Checklist SEMS"**. Chưa quen Git: đọc `docs/GITHUB_GUIDE.md`.
2. Làm trên nhánh của mình (`git switch p<số phần>-<tên>`, vd `p3-phuc`), trước mỗi việc chạy `git pull origin main`.
3. Mở repo bằng công cụ AI của bạn → dán `docs/prompts/TASK_PROMPT.md` đã điền → duyệt danh sách file AI định sửa → cho viết code.
4. `npm run lint && npm run check` → tự test theo tiêu chí trong `docs/SPEC.md` → dán `docs/prompts/SELF_REVIEW_PROMPT.md`.
5. Mở PR `[<mã việc>] <tên việc>`, điền template, đổi trạng thái sheet sang Chờ review. Nhóm trưởng merge và chuyển Hoàn thành.

Cần đổi schema, API contract hoặc thêm package → mở Issue mẫu **Đổi hợp đồng**, **không tự đổi**.
`main` được khoá: không push thẳng, PR cần CI xanh (không bắt buộc duyệt), merge kiểu squash (xem `docs/GITHUB_GUIDE.md` mục 5).

## 5. Lệnh

| Lệnh                                    | Việc                                                      |
| --------------------------------------- | --------------------------------------------------------- |
| `npm run dev`                           | Chạy có tự khởi động lại (nodemon)                        |
| `npm start`                             | Chạy production                                           |
| `npm run lint`                          | ESLint                                                    |
| `npm run check`                         | Kiểm tra luật dự án                                       |
| `npm run format`                        | Prettier cho file JS/CSS/JSON                             |
| `npm run db:schema` / `npm run db:seed` | Tạo bảng / nạp seed vào DB trong `.env` (xoá dữ liệu cũ!) |
| `npm run db:procedures`                 | Nạp lại procedure vé (chạy sau mỗi lần `db:schema`)       |
| `npm run test:race`                     | Kiểm thử procedure vé: 100 người tranh 50 chỗ, huỷ, check-in |
| `npm run test:rag`                      | Kiểm thử lập chỉ mục tài liệu AI03 (PDF/DOCX mẫu)            |
| `npm run test:auth`                     | Kiểm thử đăng ký, đăng nhập, khoá tạm, quên mật khẩu         |
| `npm run test:upload`, `test:sockets`   | Kiểm thử upload/chữ ký Cloudinary, Socket.IO + thông báo + job |
| `npm test`                              | Chạy tất cả kiểm thử (cần MySQL đã nạp schema, procedure, seed) |

## 6. Ghi chú

- MySQL cài trên máy (localhost) được tự cho phép lấy public key khi đăng nhập; Aiven thì đặt `DB_SSL=true`.
- Tên model Gemini trong `.env.example` theo lựa chọn của nhóm; kiểm tra lại đúng tên trong Google AI Studio trước khi dùng.
- Procedure vé thuộc việc P1.02 (file `database/procedures.sql`, chạy bằng Workbench vì có DELIMITER).
