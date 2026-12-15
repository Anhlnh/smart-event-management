# CONVENTIONS — Quy ước code và làm việc nhóm

Bổ sung chi tiết cho `AGENTS.md`. Khi hai file khác nhau, `AGENTS.md` thắng.

## Đặt tên

| Thứ                     | Quy ước                               | Ví dụ                                              |
| ----------------------- | ------------------------------------- | -------------------------------------------------- |
| Biến, hàm JS            | camelCase, động từ cho hàm            | `listPublished`, `ticketTypeId`                    |
| Hằng số                 | UPPER_SNAKE                           | `MAX_TOOL_CALLS_PER_TURN`                          |
| File trong module       | `<module>.<lớp>.js`                   | `tickets.service.js`                               |
| Bảng, cột DB, khoá JSON | snake_case                            | `ticket_types.max_per_user`, `{ "order_code": … }` |
| Route                   | kebab-case, danh từ số nhiều          | `/api/organizer/qa-sessions/:id/close`             |
| View                    | `views/pages/<module>/<trang>.ejs`    | `views/pages/tickets/my-tickets.ejs`               |
| JS trang                | `public/js/pages/<module>-<trang>.js` | `public/js/pages/organizer-checkin.js`             |
| Class CSS riêng         | tiền tố `ss-`                         | `.ss-card`, `.ss-chat-bubble`                      |
| Sự kiện socket          | `module:hành-động`                    | `support:message`, `qa:questions`                  |
| Procedure               | `sp_` + động từ                       | `sp_register_ticket`                               |

## Khuôn một tính năng (đi từ dưới lên)

1. **Service** (`<module>.service.js`): hàm thuần nhận tham số, trả dữ liệu. SQL qua `db`. Ném `AppError` khi sai nghiệp vụ.
2. **Validator** (`<module>.validator.js`): mảng luật express-validator cho từng route; thông điệp tiếng Việt.
3. **Controller** (`<module>.controller.js`): lấy `req.params/query/body`, `req.session.user`; gọi service; `res.render()` hoặc `res.ok()`.
4. **Routes** (`<module>.routes.js`): `router.METHOD(path, [requireRole…], rules, validate, controller.fn)`.
5. Mount router một dòng trong `src/routes/index.js` (nếu module mới).
6. **View + JS trang**, dùng partial có sẵn.

Xem `src/modules/events/` làm mẫu hoàn chỉnh.

## Mẫu nhanh

```js
// service
async function cancelTicket(userId, ticketId) {
  const [rows] = await db.callProc('sp_cancel_ticket', [userId, ticketId]);
  return rows[0];
}

// controller
async function cancelApi(req, res) {
  const result = await ticketsService.cancelTicket(req.session.user.id, Number(req.params.id));
  res.ok(result);
}

// routes
router.post('/api/tickets/:id/cancel', requireLogin, idParamRules, validate, controller.cancelApi);
```

```ejs
<%# view: luôn có head/header/footer/scripts, dữ liệu in bằng <%= %> %>
<%- include('../../partials/head', { title }) %>
<%- include('../../partials/header') %>
<main class="container py-4" data-ticket-id="<%= ticket.id %>"> … </main>
<%- include('../../partials/footer') %>
<%- include('../../partials/scripts', { pageScripts: ['/js/pages/tickets-detail.js'] }) %>
```

```js
// public/js/pages/tickets-detail.js
$(function () {
  $('#btnCancel').on('click', async function () {
    if (!(await ui.confirm('Huỷ vé này?', { okText: 'Huỷ vé', danger: true }))) return;
    ui.setLoading(this, true);
    try {
      await api.post(`/api/tickets/${$('main').data('ticket-id')}/cancel`);
      ui.toast('Đã huỷ vé', 'success');
      location.reload();
    } catch (err) {
      ui.toast(err.message, 'error');
    } finally {
      ui.setLoading(this, false);
    }
  });
});
```

## Git

- Nhánh: mỗi người một nhánh cố định `p1-hoang-anh`, `p2-van-anh`, `p3-phuc`, `p4-son`, `p5-tai`, `p6-thai-binh`; việc chung của nhóm trưởng: `chore/...`, `docs/...`.
  Nhánh không bị xoá sau khi merge; sau mỗi lần PR được merge chạy `git pull origin main` trên nhánh của mình rồi mới code tiếp.
  `main` được khoá trên GitHub: không push thẳng, cần CI xanh, không bắt buộc duyệt (chi tiết `docs/GITHUB_GUIDE.md` mục 5).
- Commit: `feat(tickets): huỷ vé trước 24 giờ [P4.07]`, `fix(auth): khoá tạm sau 5 lần sai [P4.01]`.
- PR nhỏ (lý tưởng < 400 dòng thay đổi), một việc một PR, tiêu đề `[P4.07] Vé của tôi và huỷ vé`. CI job `pr-format` kiểm tra tên nhánh và tiêu đề.
- Merge bằng squash: tiêu đề PR trở thành commit trên `main`.
- Lỗi và đổi contract mở Issue theo mẫu trong `.github/ISSUE_TEMPLATE/` (Báo lỗi, Đổi hợp đồng).
- Kéo `main` mới về trước khi mở PR: `git pull origin main` (merge, không dùng `--rebase` vì nhánh dùng lâu dài và merge kiểu squash).
- Xung đột ở file dùng chung (routes/index.js, schema.sql…): giữ thay đổi của cả hai bên, hỏi người kia nếu không chắc.

## Khi làm việc với AI

- Một phiên chat AI = một việc. Đầu phiên dán `docs/prompts/TASK_PROMPT.md` đã điền.
- Yêu cầu AI **liệt kê file sẽ tạo/sửa trước khi viết code**; từ chối nếu nó định sửa file ngoài phạm vi.
- Đọc lại code AI sinh: SQL có `?` không, có kiểm tra quyền không, có dùng đúng tên bảng không.
- AI đề xuất thêm package, đổi schema, đổi API → dừng, hỏi nhóm.
- Cuối phiên: dán `docs/prompts/SELF_REVIEW_PROMPT.md` để AI tự soát theo checklist trước khi mở PR.
