#!/usr/bin/env node
// Kiểm thử vé, người đăng ký, check-in và thông báo (P4.04–P4.07, P5.06–P5.07, P5.13): npm run test:tickets
// Đăng nhập → trang chọn vé → đăng ký vé miễn phí (email QR + .ics + thông báo) → vé của tôi → huỷ; vé có phí → pending.
const assert = require('node:assert/strict');
process.env.SMTP_HOST = ''; // Luôn kiểm tra bản xem trước, kể cả khi máy lập trình có SMTP thật.
const db = require('../../src/config/db');
const mailer = require('../../src/services/mailer');
const tickets = require('../../src/modules/tickets/tickets.service');
const { Browser, startApp } = require('./_browser');

const created = { events: [], users: [] };

async function makeEvent({ price, quantity = 5, startInHours = 72, maxPerUser = 2 }) {
  const slug = `ve-thu-${Date.now()}-${created.events.length}`;
  const e = await db.query(
    `INSERT INTO events (organizer_id, category_id, venue_id, title, slug, mode, start_at, end_at, status, published_at)
     VALUES (1, 1, 1, ?, ?, 'offline', NOW() + INTERVAL ? HOUR, NOW() + INTERVAL ? HOUR, 'published', NOW())`,
    [`Sự kiện vé thử ${slug}`, slug, startInHours, startInHours + 2],
  );
  created.events.push(e.insertId);
  const t = await db.query(
    'INSERT INTO ticket_types (event_id, name, price, quantity, max_per_user) VALUES (?, ?, ?, ?, ?)',
    [e.insertId, price ? 'Vé có phí' : 'Vé miễn phí', price, quantity, maxPerUser],
  );
  return { id: e.insertId, slug, typeId: t.insertId };
}

const waitFor = async (fn, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
};

async function testCheckin(staff, holder, eventId, [cancelledId, ticketId], otherEventId, otherTicketId) {
  const scan = (event_id, qr_token, method) =>
    staff.api('POST', '/api/organizer/checkin', { event_id, qr_token, method });
  const tokenFor = async (id) => (await db.one('SELECT qr_token FROM tickets WHERE id = ?', [id])).qr_token;
  const token = await tokenFor(ticketId);
  const ticket = await holder.req(`/me/tickets/${ticketId}`);
  const code = ticket.html.match(/<code class="user-select-all">([a-f\d]{16})<\/code>/i)?.[1];
  assert.ok(code && code === token.slice(0, 16), 'sao chép được nguyên mã ngắn, không kèm dấu ba chấm');

  assert.equal((await scan(eventId, code, 'qr')).status, 400, 'không xử lý QR bị cắt như mã nhập tay');
  assert.equal((await scan([eventId, otherEventId], code, 'manual')).status, 400);
  assert.equal((await scan(eventId, [code], 'manual')).status, 400);
  assert.equal((await scan(eventId, code, ['manual'])).status, 400);
  assert.equal((await scan(otherEventId, code, 'manual')).status, 404);
  const wrong = await scan(otherEventId, token, 'qr');
  assert.equal(wrong.status, 409);
  assert.equal(wrong.data.error.message, 'Vé thuộc sự kiện khác', 'không kèm tên khách sự kiện khác');
  const cancelled = await scan(eventId, await tokenFor(cancelledId), 'qr');
  assert.equal(cancelled.status, 409);
  assert.match(cancelled.data.error.message, /Vé đã bị huỷ/);

  const manual = await scan(eventId, code.toUpperCase());
  assert.equal(manual.status, 200);
  assert.equal(manual.data.data.ticket_id, ticketId);
  assert.equal(manual.data.data.checked_in_count, 1);
  assert.equal(manual.data.data.total, 1);
  const early = await holder.req('/me/tickets/' + ticketId);
  assert.equal(early.status, 200);
  assert.doesNotMatch(early.html, /Gửi phản hồi/, 'check-in sớm chưa mở phản hồi trước giờ bắt đầu');
  const duplicate = await scan(eventId, token, 'qr');
  assert.equal(duplicate.status, 409);
  assert.match(duplicate.data.error.message, /Vé đã check-in lúc/);
  assert.ok(duplicate.data.error.message.includes(manual.data.data.attendee_name));
  const qr = await scan(otherEventId, await tokenFor(otherTicketId), 'qr');
  assert.equal(qr.status, 200);
  assert.equal(qr.data.data.ticket_id, otherTicketId);
  const records = await db.query('SELECT ticket_id, method FROM checkins WHERE event_id IN (?) ORDER BY ticket_id', [
    [eventId, otherEventId],
  ]);
  assert.deepEqual(records, [
    { ticket_id: ticketId, method: 'manual' },
    { ticket_id: otherTicketId, method: 'qr' },
  ]);
  const page = await staff.req(`/organizer/events/${eventId}/checkin`);
  assert.equal(page.status, 200);
  assert.match(page.html, /id="ciCount">1<\/span>/);
  assert.match(page.html, /id="ciTotal">1<\/span>/);
  assert.match(page.html, /id="scanFile"/);
  assert.match(page.html, /Chọn ảnh QR/);
  assert.match(page.html, /id="manualCode"/);
  console.info('  ✔ Check-in nhập tay và QR, chặn mã sai sự kiện, QR thiếu, vé huỷ và quét lặp');
}

async function testAttendees(staff, event, otherTypeId) {
  const email = `thu_50%-${event.id}@example.invalid`;
  const user = await db.query('INSERT INTO users (full_name, email, password_hash) VALUES (?, ?, ?)', [
    'Hà, "An"',
    email,
    'x',
  ]);
  created.users.push(user.insertId);
  await db.callProc('sp_register_ticket', [user.insertId, event.typeId, 1, 'web']);
  const path = `/organizer/events/${event.id}/attendees`;
  const list = (query) => staff.req(`${path}?${query}`);
  for (const q of ['_', '%', 'Hà, "An"', email]) {
    const page = await list(new URLSearchParams({ q }));
    assert.equal(page.status, 200);
    assert.ok(page.html.includes(email));
    assert.doesNotMatch(page.html, /attendee2@sems.local/);
    const href = page.html.match(/href="(\?export=csv[^"]*)"/)?.[1];
    assert.ok(href);
    const csv = await staff.req(path + href.replaceAll('&amp;', '&'));
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get('content-type'), /text\/csv; charset=utf-8/i);
    assert.match(csv.headers.get('content-disposition'), /^attachment;/);
    assert.match(csv.html, /"Hà, ""An"""/);
    assert.ok(csv.html.includes(email));
    assert.doesNotMatch(csv.html, /attendee2@sems.local/);
  }
  const filter = `ticket_type_id=${event.typeId}`;
  const page = await list(filter + '&limit=1');
  assert.match(page.html, /Có 2 vé khớp bộ lọc/);
  assert.match(page.html, /limit=1&amp;page=2/);
  const all = await list(filter + '&export=csv&limit=1&page=2');
  assert.equal(all.html.trim().split('\r\n').length, 3, 'CSV gồm cả hai trang và dòng tiêu đề');
  const checked = await list(filter + '&checked=yes&export=csv');
  assert.match(checked.html, /attendee2@sems.local/);
  assert.ok(!checked.html.includes(email));
  const missing = await list(filter + '&checked=no&export=csv');
  assert.ok(missing.html.includes(email));
  assert.doesNotMatch(missing.html, /attendee2@sems.local/);
  for (const invalid of [
    'q=a&q=b',
    'checked=yes&checked=no',
    'checked=wrong',
    'ticket_type_id=1abc',
    `ticket_type_id=${otherTypeId}`,
    'page=0',
    'limit=51',
    'export=csv',
  ]) {
    const error = await list('export=csv&' + invalid);
    assert.equal(error.status, 400, invalid);
    assert.equal(error.headers.has('content-disposition'), false);
    assert.match(error.html, /Đặt lại bộ lọc/);
    assert.doesNotMatch(error.html, /Xuất CSV|attendee2@sems.local/);
    assert.ok(!error.html.includes(email));
  }
  console.info('  ✔ Bảng và CSV lọc đúng tên/email, loại vé và check-in, từ chối bộ lọc sai');
}

async function testAnnouncements(staff, otherTypeId) {
  const event = await makeEvent({ price: 0, quantity: 8 });
  const path = `/organizer/events/${event.id}/announcements`;
  const register = async (key, count) => {
    const email = `${key}-${event.id}@example.invalid`;
    const u = await db.query('INSERT INTO users (full_name, email, password_hash) VALUES (?, ?, ?)', [key, email, 'x']);
    created.users.push(u.insertId);
    const [[reg]] = await db.callProc('sp_register_ticket', [u.insertId, event.typeId, count, 'web']);
    return { id: u.insertId, email, ticketId: Number(reg.ticket_ids.split(',')[0]) };
  };
  const checked = await register('checked', 2);
  const absent = await register('absent', 2);
  const locked = await register('locked', 1);
  const cancelled = await register('cancelled', 1);
  const special = await db.query(
    "INSERT INTO ticket_types (event_id, name, price, quantity) VALUES (?, 'Vé khách mời', 0, 2)",
    [event.id],
  );
  await db.callProc('sp_register_ticket', [checked.id, special.insertId, 1, 'web']);
  const ticket = await db.one('SELECT qr_token FROM tickets WHERE id = ?', [checked.ticketId]);
  await db.callProc('sp_checkin_ticket', [event.id, ticket.qr_token, 1, 'qr']);
  await db.query('UPDATE users SET is_locked = 1 WHERE id = ?', [locked.id]);
  await db.callProc('sp_cancel_ticket', [cancelled.id, cancelled.ticketId]);
  const page = await staff.req(path);
  assert.equal(page.status, 200);
  assert.ok(/for="audAll".*\(2 người\)/.test(page.html), 'loại tài khoản bị khoá và vé huỷ khi đếm người');
  assert.ok(/for="audNo".*\(1 người\)/.test(page.html), 'người đã vào bằng một trong hai vé không còn vắng');
  assert.ok(page.html.includes('Vé miễn phí (2 người)'));
  assert.ok(page.html.includes('Vé khách mời (1 người)'));
  const send = (data) => staff.api('POST', '/api' + path, { subject: 'Lịch hội thảo', body: 'Thông tin mới', ...data });
  for (const bad of [
    { audience: ['all'] },
    { audience: 'ticket_type', ticket_type_id: [event.typeId] },
    { audience: 'ticket_type', ticket_type_id: otherTypeId },
    { audience: 'all', body: ['không phải chuỗi'] },
  ]) {
    assert.equal((await send(bad)).status, 400);
  }
  for (const [audience, expected] of [
    ['not_checked_in', [absent]],
    ['all', [checked, absent]],
    ['ticket_type', [checked]],
  ]) {
    const subject = `Thông báo ${audience} ${event.id}`;
    const response = await send({ audience, subject, ticket_type_id: special.insertId });
    assert.equal(response.status, 200);
    assert.equal(response.data.data.queued, expected.length);
    const web = await db.query(
      "SELECT user_id FROM notifications WHERE type='announcement' AND title=? ORDER BY user_id",
      [subject],
    );
    assert.deepEqual(
      web.map((n) => n.user_id),
      expected.map((r) => r.id),
    );
    const previews = () => mailer.sentInDev.filter((m) => m.subject === subject);
    assert.ok(await waitFor(() => previews().length >= expected.length));
    assert.deepEqual(
      previews()
        .map((m) => m.to)
        .sort(),
      expected.map((r) => r.email).sort(),
    );
  }
  console.info('  ✔ Ba nhóm thông báo đếm đúng người, chỉ một thư và một thông báo web cho mỗi tài khoản hợp lệ');
}

async function main() {
  const app = startApp();
  try {
    const guest = new Browser(app.base);
    const free = await makeEvent({ price: 0 });
    let r = await guest.req(`/events/${free.slug}/register`);
    assert.equal(r.status, 302);
    assert.equal(r.location, '/login', 'khách bị chuyển tới đăng nhập');
    r = await guest.api('POST', '/api/tickets/register', { ticket_type_id: free.typeId, quantity: 1 });
    assert.equal(r.status, 401);

    const b = new Browser(app.base);
    await b.login('attendee2@sems.local'); // id 8
    r = await b.req(`/events/${free.slug}/register`);
    assert.equal(r.status, 200);
    assert.match(r.html, /Còn 5 vé · tối đa 2 vé\/người/);
    r = await b.req('/events/khong-ton-tai/register');
    assert.equal(r.status, 404);
    console.info('  ✔ Trang chọn vé: cần đăng nhập, hiện số vé còn và giới hạn mỗi người, sự kiện lạ 404');

    mailer.sentInDev.length = 0;
    r = await b.api('POST', '/api/tickets/register', { ticket_type_id: free.typeId, quantity: 3 });
    assert.equal(r.data.error.code, 'CONFLICT', 'vượt giới hạn 2 vé/người');
    r = await b.api('POST', '/api/tickets/register', { ticket_type_id: free.typeId, quantity: 9 });
    assert.equal(r.data.error.code, 'VALIDATION_ERROR');
    r = await b.api('POST', '/api/tickets/register', { ticket_type_id: free.typeId, quantity: 2 });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const reg = r.data.data;
    assert.equal(reg.status, 'paid');
    assert.equal(reg.ticket_ids.length, 2);
    const mail = await waitFor(() => mailer.sentInDev.find((m) => m.template === 'tickets'));
    assert.ok(mail, 'phải gửi email vé');
    assert.equal(mail.to, 'attendee2@sems.local');
    assert.equal(mail.attachments.filter((a) => a.endsWith('.png')).length, 2, 'mỗi vé một ảnh QR');
    assert.ok(
      mail.attachments.some((a) => a.endsWith('.ics')),
      'kèm file .ics',
    );
    assert.match(mail.html, /cid:qr-\d+@sems/);
    const noti = await waitFor(() =>
      db.one("SELECT body, link FROM notifications WHERE user_id = 8 AND type = 'ticket_issued' AND title LIKE ?", [
        `%${free.slug}%`,
      ]),
    );
    assert.ok(noti, 'phải có thông báo vé phát hành');
    assert.equal(noti.link, '/me/tickets');
    assert.match(noti.body, /Vé của tôi/);
    assert.doesNotMatch(noti.body, /đã gửi/i);
    console.info(
      '  ✔ Đăng ký vé miễn phí: chặn vượt giới hạn, phát vé ngay, email 2 mã QR + .ics, thông báo trong web',
    );

    const ev = await db.one(
      'SELECT e.title, e.start_at, e.end_at, e.slug, e.mode, v.name AS venue, v.address FROM events e LEFT JOIN venues v ON v.id = e.venue_id WHERE e.id = ?',
      [free.id],
    );
    const ics = tickets.buildIcs(ev, 'TEST1');
    assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
    assert.match(ics, /DTSTART:\d{8}T\d{6}Z\r\n/);
    assert.match(ics, /SUMMARY:Sự kiện vé thử/);

    r = await b.req('/me/tickets');
    assert.equal(r.status, 200);
    assert.match(r.html, new RegExp(`/me/tickets/${reg.ticket_ids[0]}`));
    r = await b.req(`/me/tickets/${reg.ticket_ids[0]}`);
    assert.equal(r.status, 200);
    assert.match(r.html, /src="data:image\/png;base64,/, 'chi tiết vé có ảnh QR');
    assert.match(r.html, /id="cancelBtn"/);
    const other = new Browser(app.base);
    await other.login('attendee3@sems.local');
    r = await other.req(`/me/tickets/${reg.ticket_ids[0]}`);
    assert.equal(r.status, 404, 'không xem được vé người khác');
    r = await other.api('POST', `/api/tickets/${reg.ticket_ids[0]}/cancel`);
    assert.equal(r.data.error.code, 'FORBIDDEN');
    console.info('  ✔ Vé của tôi + chi tiết có QR; người khác không xem/huỷ được (404/403)');

    r = await b.api('POST', `/api/tickets/${reg.ticket_ids[0]}/cancel`);
    assert.deepEqual(r.data.data, { ticket_id: reg.ticket_ids[0], status: 'cancelled' });
    r = await b.req(`/me/tickets/${reg.ticket_ids[0]}`);
    assert.match(r.html, /Vé đã huỷ/);
    assert.doesNotMatch(r.html, /data:image\/png/, 'vé huỷ không còn hiện QR');
    const soon = await makeEvent({ price: 0, startInHours: 5 });
    r = await b.api('POST', '/api/tickets/register', { ticket_type_id: soon.typeId, quantity: 1 });
    const soonId = r.data.data.ticket_ids[0];
    r = await b.req(`/me/tickets/${soonId}`);
    assert.doesNotMatch(r.html, /id="cancelBtn"/);
    assert.match(r.html, /trước giờ bắt đầu 24 giờ/);
    r = await b.api('POST', `/api/tickets/${soonId}/cancel`);
    assert.equal(r.data.error.code, 'CONFLICT');
    console.info('  ✔ Huỷ vé: trả trạng thái cancelled, ẩn QR; sát giờ thì ẩn nút và API từ chối');

    const staff = new Browser(app.base);
    await staff.login('organizer@sems.local');
    await testCheckin(staff, b, free.id, reg.ticket_ids, soon.id, soonId);
    await testAttendees(staff, free, soon.typeId);
    await testAnnouncements(staff, soon.typeId);

    const callback = '/api/payments/vnpay/ipn';
    r = await b.req(callback, { method: 'POST', json: {} });
    assert.equal(r.status, 403, 'đường dẫn thanh toán cũ cũng phải kiểm tra CSRF');
    assert.equal(r.data.error.code, 'CSRF_INVALID');
    const malformed = await b.req(callback, { method: 'POST', form: { _csrf: 'ế'.repeat(b.token.length) } });
    assert.equal(malformed.status, 403, 'token cùng số ký tự nhưng khác số byte cũng bị từ chối');
    assert.equal((await b.api('POST', callback, {})).status, 404);
    assert.equal((await b.req(callback)).status, 404);
    const paid = await makeEvent({ price: 75000 });
    r = await b.req(`/events/${paid.slug}/register`);
    assert.equal(r.status, 200);
    assert.match(r.html, /SEMS không thu tiền và không phát vé cho đơn giữ chỗ/);
    assert.doesNotMatch(r.html, /tạm dừng|vnpay/i);
    assert.match(r.html, /Giữ chỗ 15 phút/);
    r = await b.api('POST', '/api/tickets/register', { ticket_type_id: paid.typeId, quantity: 2 });
    const hold = r.data.data;
    assert.equal(hold.status, 'pending');
    assert.equal(hold.payment_url, undefined);
    assert.deepEqual(hold.ticket_ids, []);
    const order = await db.one(
      `SELECT total_amount, expires_at, TIMESTAMPDIFF(SECOND, created_at, expires_at) AS seconds,
              (SELECT COUNT(*) FROM tickets WHERE order_id = o.id) AS issued
         FROM orders o WHERE order_code = ?`,
      [hold.order_code],
    );
    assert.equal(order.total_amount, 150000);
    assert.equal(order.expires_at, hold.expires_at);
    assert.equal(order.seconds, 900);
    assert.equal(order.issued, 0);
    r = await b.req('/me/tickets');
    assert.equal(r.status, 200);
    assert.match(r.html, /Đơn đang giữ chỗ/);
    assert.ok(r.html.includes(hold.order_code));
    assert.ok(r.html.includes(`href="/events/${paid.slug}"`));
    assert.doesNotMatch(r.html, /\/checkout\/|tạm dừng|vnpay/i);
    assert.equal((await b.req('/checkout/' + hold.order_code)).status, 404);
    assert.equal((await b.req('/payments/vnpay/return')).status, 404);
    const orders = await staff.req(`/organizer/orders?event_id=${paid.id}&status=pending`);
    assert.equal(orders.status, 200);
    assert.ok(orders.html.includes(hold.order_code));
    assert.doesNotMatch(orders.html, /Chờ thanh toán/);
    assert.ok(!orders.html.includes(reg.order_code));
    assert.doesNotMatch(orders.html, /id="revHead"/, 'đơn giữ chỗ không phải doanh thu');
    const issued = await staff.req(`/organizer/orders?event_id=${free.id}&status=paid&limit=1`);
    assert.equal(issued.status, 200);
    assert.match(issued.html, /limit=1&amp;page=2/);
    assert.ok(!(await other.req('/me/tickets')).html.includes(hold.order_code));
    console.info('  ✔ Vé có phí chỉ giữ chỗ 15 phút, không phát vé, không có cổng thanh toán hay ngoại lệ CSRF');
    console.info('Tất cả kiểm thử đều qua.');
  } finally {
    app.close();
  }
}

main()
  .catch((err) => {
    console.error(`✘ ${err.stack}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      if (created.events.length) {
        const ev = created.events;
        await db.query('DELETE FROM notifications WHERE user_id = 8 AND type = ? AND title LIKE ?', [
          'ticket_issued',
          '%ve-thu-%',
        ]);
        await db.query('DELETE FROM checkins WHERE event_id IN (?)', [ev]);
        await db.query('DELETE FROM tickets WHERE event_id IN (?)', [ev]);
        await db.query('DELETE FROM orders WHERE event_id IN (?)', [ev]);
        await db.query('DELETE FROM events WHERE id IN (?)', [ev]);
      }
      if (created.users.length) await db.query('DELETE FROM users WHERE id IN (?)', [created.users]);
    } finally {
      process.exit(process.exitCode || 0);
    }
  });
