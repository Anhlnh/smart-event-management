#!/usr/bin/env node
// Kiểm thử tài khoản cá nhân qua HTTP: npm run test:account
// P1.11: thêm -- --expect-ai05-model <SENTIMENT_MODEL> để bắt buộc suy luận bằng mô hình vừa huấn luyện.
//   P4.08 hồ sơ + avatar + đổi mật khẩu · P4.09 đăng ký làm ban tổ chức · P4.10 phản hồi sau sự kiện (AI05) · P4.11 thông báo
// Dùng một tài khoản tạm (xoá khi xong); vé đi qua procedure như thật, chỉ dời giờ sự kiện về quá khứ để có "đã kết thúc".
const assert = require('node:assert/strict');
const { parseArgs } = require('node:util');
process.env.AI_EXTRAS = 'true'; // kiểm cả phần gắn nhãn AI05, trên web đang tắt
const bcrypt = require('bcryptjs');
const db = require('../../src/config/db');
const notify = require('../../src/services/notify');
const { Browser, startApp } = require('./_browser');

const stamp = Date.now();
const EMAIL = `acc-test-${stamp}@sems.local`;
const created = { userId: null, events: [] };

async function makeEndedEventWithCheckin(userId, endedDaysAgo, { checkin = true } = {}) {
  const slug = `phan-hoi-thu-${stamp}-${created.events.length}`;
  const e = await db.query(
    `INSERT INTO events (organizer_id, category_id, venue_id, title, slug, mode, start_at, end_at, status, published_at)
     VALUES (1, 1, 1, ?, ?, 'offline', NOW() + INTERVAL 3 DAY, NOW() + INTERVAL 3 DAY + INTERVAL 2 HOUR, 'published', NOW())`,
    [`Sự kiện phản hồi thử ${slug}`, slug],
  );
  created.events.push(e.insertId);
  const t = await db.query(
    "INSERT INTO ticket_types (event_id, name, price, quantity, max_per_user) VALUES (?, 'Vé miễn phí', 0, 10, 1)",
    [e.insertId],
  );
  const [[reg]] = await db.callProc('sp_register_ticket', [userId, t.insertId, 1, 'web']);
  // Dời sự kiện sang "đang diễn ra" để check-in, rồi về quá khứ.
  await db.query(
    'UPDATE events SET start_at = NOW() - INTERVAL 1 HOUR, end_at = NOW() + INTERVAL 1 HOUR WHERE id = ?',
    [e.insertId],
  );
  if (checkin) {
    const ticket = await db.one('SELECT qr_token FROM tickets WHERE id = ?', [String(reg.ticket_ids).split(',')[0]]);
    await db.callProc('sp_checkin_ticket', [e.insertId, ticket.qr_token, 1, 'manual']); // user 1 = admin
  }
  await db.query(
    `UPDATE events SET start_at = NOW() - INTERVAL ? DAY - INTERVAL 3 HOUR, end_at = NOW() - INTERVAL ? DAY
      WHERE id = ?`,
    [endedDaysAgo, endedDaysAgo, e.insertId],
  );
  return { id: e.insertId, slug, ticketId: Number(String(reg.ticket_ids).split(',')[0]) };
}

async function verifySentiment(base, feedback, expectedModel) {
  const { id, event_id: eventId, sentiment, sentiment_score: score } = feedback;
  const saved = await db.one('SELECT sentiment, sentiment_score, sentiment_model FROM feedbacks WHERE id = ?', [id]);
  assert.ok(saved.sentiment_model, 'có ghi mô hình gắn nhãn');
  assert.equal(saved.sentiment, sentiment);
  assert.equal(saved.sentiment_score === null ? null : Number(saved.sentiment_score), score);
  if (saved.sentiment_model === 'rating') {
    assert.equal(sentiment, 'positive', '5 sao khi AI05 không khả dụng');
    assert.equal(score, null);
  } else {
    assert.ok(Number.isFinite(score) && score >= 0 && score <= 1, 'điểm tin cậy trên phản hồi');
  }
  if (expectedModel) {
    // Node lưu tối đa 80 ký tự, kể cả khi đường dẫn mô hình dài hơn.
    assert.equal(saved.sentiment_model, Array.from(expectedModel).slice(0, 80).join(''), 'sai mô hình AI05');
    const organizer = new Browser(base);
    await organizer.login('organizer@sems.local');
    const filter = await organizer.api('GET', `/api/organizer/events/${eventId}/feedback?sentiment=${sentiment}`);
    assert.equal(filter.status, 200);
    assert.deepEqual(
      filter.data.data.map((row) => row.id),
      [id],
    );
    assert.equal(filter.data.data[0].sentiment_model, saved.sentiment_model);
    const stats = await organizer.req(`/organizer/stats?event_id=${eventId}`);
    assert.equal(stats.status, 200);
    const raw = stats.html.match(/data-stats="([^"]+)"/)?.[1];
    assert.ok(raw, 'trang thống kê phải có dữ liệu biểu đồ');
    const chart = JSON.parse(raw.replaceAll('&#34;', '"'));
    assert.equal(chart.ratings.total, 1);
    assert.deepEqual(chart.sentiment, { positive: 0, neutral: 0, negative: 0, unlabeled: 0, [sentiment]: 1 });
  }
  return saved.sentiment_model;
}

async function main() {
  const { values } = parseArgs({ options: { 'expect-ai05-model': { type: 'string' } } });
  const expectedModel = values['expect-ai05-model']?.trim();
  if (expectedModel !== undefined) {
    assert.ok(expectedModel && !/^(rating|keyword)(\s|$)/i.test(expectedModel), 'cần tên mô hình AI05 thật');
  }
  const hash = await bcrypt.hash('Demo@123', 10);
  const u = await db.query("INSERT INTO users (full_name, email, password_hash, role) VALUES (?, ?, ?, 'attendee')", [
    'Người Thử Tài Khoản',
    EMAIL,
    hash,
  ]);
  created.userId = u.insertId;
  const app = startApp();
  try {
    const guest = new Browser(app.base);
    for (const path of ['/me/profile', '/me/password', '/become-organizer', '/me/notifications']) {
      const r = await guest.req(path);
      assert.equal(r.status, 302, `${path} cần đăng nhập`);
    }
    assert.equal((await guest.req('/api/notifications')).status, 401);

    // ----- P4.08 -----
    const b = new Browser(app.base);
    await b.login(EMAIL);
    let r = await b.req('/me/profile');
    assert.equal(r.status, 200);
    assert.match(r.html, /Người Thử Tài Khoản/);
    r = await b.post('/me/profile', { full_name: 'A', phone: 'abc' });
    assert.equal(r.status, 400);
    assert.match(r.html, /Họ tên từ 2 đến 100 ký tự/);
    assert.match(r.html, /Số điện thoại không hợp lệ/);
    r = await b.post('/me/profile', { full_name: 'Tên Mới Đã Sửa', phone: '0901 234 567' });
    assert.equal(r.status, 302);
    r = await b.req('/me/profile');
    assert.match(r.html, /Đã lưu hồ sơ/);
    assert.match(r.html, /class="ss-user-name">Tên Mới Đã Sửa</, 'header đọc tên mới từ session');
    const row = await db.one('SELECT full_name, phone FROM users WHERE id = ?', [created.userId]);
    assert.deepEqual(row, { full_name: 'Tên Mới Đã Sửa', phone: '0901 234 567' });
    console.info('  ✔ Hồ sơ: validate tên/SĐT, lưu DB, session và header cập nhật tên mới');

    await b.csrf('/me/profile');
    const form = new FormData();
    form.append('avatar', new Blob(['khong phai anh'], { type: 'text/plain' }), 'a.txt');
    r = await b.req('/api/me/avatar', { method: 'POST', body: form, headers: { 'X-CSRF-Token': b.token } });
    assert.equal(r.status, 400);
    assert.equal(r.data.error.code, 'VALIDATION_ERROR');
    assert.equal(r.data.error.details[0].field, 'avatar');
    const big = new FormData();
    big.append('avatar', new Blob([Buffer.alloc(2 * 1024 * 1024 + 10)], { type: 'image/png' }), 'big.png');
    r = await b.req('/api/me/avatar', { method: 'POST', body: big, headers: { 'X-CSRF-Token': b.token } });
    assert.equal(r.status, 400);
    assert.match(r.data.error.message, /tối đa 2 MB/);
    r = await b.req('/api/me/avatar', { method: 'POST', body: new FormData() });
    assert.equal(r.data.error.code, 'CSRF_INVALID', 'upload thiếu CSRF bị chặn');
    console.info('  ✔ Avatar: chặn sai định dạng, quá 2 MB, thiếu CSRF');

    r = await b.post('/me/password', {
      current_password: 'Sai@1234',
      password: 'Moi@12345',
      password_confirm: 'Moi@12345',
    });
    assert.equal(r.status, 400);
    assert.match(r.html, /Mật khẩu hiện tại không đúng/);
    r = await b.post('/me/password', {
      current_password: 'Demo@123',
      password: 'Demo@123',
      password_confirm: 'Demo@123',
    });
    assert.match(r.html, /phải khác mật khẩu hiện tại/);
    r = await b.post('/me/password', {
      current_password: 'Demo@123',
      password: 'Moi@12345',
      password_confirm: 'Khac@123',
    });
    assert.match(r.html, /không khớp/);
    const sidBefore = b.cookies.get('ss.sid');
    r = await b.post('/me/password', {
      current_password: 'Demo@123',
      password: 'Moi@12345',
      password_confirm: 'Moi@12345',
    });
    assert.equal(r.status, 302);
    assert.notEqual(b.cookies.get('ss.sid'), sidBefore, 'đổi mật khẩu thì đổi session id');
    r = await b.req('/me/profile');
    assert.equal(r.status, 200, 'vẫn đăng nhập sau khi đổi mật khẩu');
    assert.match(r.html, /Đã đổi mật khẩu/);
    const other = new Browser(app.base);
    r = await other.post('/login', { email: EMAIL, password: 'Demo@123' });
    assert.notEqual(r.status, 302, 'mật khẩu cũ không còn đăng nhập được');
    await other.login(EMAIL, 'Moi@12345');
    console.info(
      '  ✔ Đổi mật khẩu: kiểm tra mật khẩu cũ, khác mật khẩu cũ, khớp nhập lại; đổi session id; mật khẩu mới dùng được',
    );

    // ----- P4.09 -----
    r = await b.req('/become-organizer');
    assert.equal(r.status, 200);
    assert.match(r.html, new RegExp(`value="${EMAIL.replace(/[.]/g, '\\.')}"`), 'điền sẵn email liên hệ');
    r = await b.post('/become-organizer', {
      name: 'AB',
      contact_name: 'X',
      contact_email: 'sai',
      proof_url: 'ftp://x',
    });
    assert.equal(r.status, 400);
    assert.match(r.html, /Tên tổ chức từ 3 đến 150 ký tự/);
    assert.match(r.html, /Email liên hệ không hợp lệ/);
    assert.match(r.html, /http:\/\/ hoặc https:\/\//);
    const orgForm = {
      name: 'CLB Kiểm Thử Đặc Biệt',
      description: 'CLB chuyên tổ chức workshop kiểm thử phần mềm.',
      contact_name: 'Tên Mới Đã Sửa',
      contact_email: EMAIL,
      contact_phone: '0901234567',
      proof_url: 'https://example.com/clb',
    };
    r = await b.post('/become-organizer', orgForm);
    assert.equal(r.status, 302);
    let op = await db.one('SELECT id, slug, status FROM organizer_profiles WHERE user_id = ?', [created.userId]);
    assert.equal(op.status, 'pending');
    assert.equal(op.slug, 'clb-kiem-thu-dac-biet');
    r = await b.req('/become-organizer');
    assert.match(r.html, /Đang chờ duyệt/);
    assert.doesNotMatch(r.html, /action="\/become-organizer"/, 'đang chờ thì không hiện form');
    r = await b.post('/become-organizer', orgForm);
    assert.equal(r.status, 409);
    assert.match(r.html, /đang chờ duyệt/);
    await db.query(
      "UPDATE organizer_profiles SET status = 'rejected', reject_reason = ?, reviewed_at = NOW() WHERE id = ?",
      ['Thiếu minh chứng thành lập', op.id],
    );
    r = await b.req('/become-organizer');
    assert.match(r.html, /Lý do: Thiếu minh chứng thành lập/);
    assert.match(r.html, /Gửi lại yêu cầu/);
    r = await b.post('/become-organizer', { ...orgForm, proof_url: 'https://example.com/quyet-dinh.pdf' });
    assert.equal(r.status, 302);
    op = await db.one('SELECT status, reject_reason, proof_url FROM organizer_profiles WHERE user_id = ?', [
      created.userId,
    ]);
    assert.deepEqual(op, { status: 'pending', reject_reason: null, proof_url: 'https://example.com/quyet-dinh.pdf' });
    const org = new Browser(app.base);
    await org.login('organizer@sems.local');
    r = await org.req('/become-organizer');
    assert.equal(r.status, 302);
    assert.equal(r.location, '/organizer', 'ban tổ chức vào trang này thì chuyển về khu BTC');
    console.info(
      '  ✔ Làm ban tổ chức: validate, tạo pending + slug, chặn gửi trùng, hiện lý do từ chối, gửi lại về pending',
    );

    // ----- P4.10 -----
    const noCheckin = await makeEndedEventWithCheckin(created.userId, 1, { checkin: false });
    r = await b.req(`/events/${noCheckin.slug}/feedback`);
    assert.equal(r.status, 200);
    assert.match(r.html, /Chỉ người đã check-in/);
    r = await b.api('POST', `/api/events/${noCheckin.id}/feedback`, { rating: 5 });
    assert.equal(r.status, 403);

    const late = await makeEndedEventWithCheckin(created.userId, 10);
    r = await b.api('POST', `/api/events/${late.id}/feedback`, { rating: 4 });
    assert.equal(r.status, 403);
    assert.match(r.data.error.message, /quá 7 ngày/);
    r = await b.req(`/me/tickets/${late.ticketId}`);
    assert.doesNotMatch(r.html, /Gửi phản hồi/);

    const ok = await makeEndedEventWithCheckin(created.userId, 2);
    r = await b.req(`/me/tickets/${ok.ticketId}`);
    assert.match(r.html, new RegExp(`href="/events/${ok.slug}/feedback"`), 'vé đã check-in có nút gửi phản hồi');
    r = await b.req(`/events/${ok.slug}/feedback`);
    assert.match(r.html, /data-feedback-form/);
    r = await b.api('POST', `/api/events/${ok.id}/feedback`, { rating: 6 });
    assert.equal(r.data.error.code, 'VALIDATION_ERROR');
    r = await b.api('POST', `/api/events/${ok.id}/feedback`, {
      rating: 5,
      comment: '  Diễn giả rất hay, tổ chức chu đáo!  ',
    });
    assert.equal(r.status, 200);
    const fb = r.data.data;
    assert.equal(fb.event_id, ok.id);
    assert.equal(fb.rating, 5);
    assert.equal(fb.comment, 'Diễn giả rất hay, tổ chức chu đáo!');
    assert.equal(fb.user_name, 'Tên Mới Đã Sửa');
    assert.ok(['positive', 'neutral', 'negative'].includes(fb.sentiment), 'AI05 (hoặc dự phòng theo sao) đã gắn nhãn');
    const model = await verifySentiment(app.base, fb, expectedModel);
    r = await b.api('POST', `/api/events/${ok.id}/feedback`, { rating: 1 });
    assert.equal(r.status, 409, 'mỗi người một lần');
    r = await b.req('/me/tickets/' + ok.ticketId);
    assert.equal(r.status, 200);
    assert.doesNotMatch(r.html, /Gửi phản hồi/, 'vé không mời người dùng gửi phản hồi lần thứ hai');
    r = await b.req(`/events/${ok.slug}/feedback`);
    assert.match(r.html, /Cảm ơn bạn đã gửi phản hồi/);
    assert.doesNotMatch(r.html, /data-feedback-form/);
    r = await b.api('POST', '/api/events/999999999/feedback', { rating: 5 });
    assert.equal(r.status, 404);
    console.info(`  ✔ Phản hồi: chặn chưa check-in, quá 7 ngày, trùng; lưu + gắn nhãn "${fb.sentiment}" (${model})`);

    const starsOnly = await makeEndedEventWithCheckin(created.userId, 1);
    r = await b.api('POST', `/api/events/${starsOnly.id}/feedback`, { rating: 3 });
    assert.equal(r.status, 200);
    assert.equal(r.data.data.sentiment, 'neutral');
    assert.equal(r.data.data.sentiment_score, null);
    const stars = await db.one('SELECT sentiment_model FROM feedbacks WHERE id = ?', [r.data.data.id]);
    assert.equal(stars.sentiment_model, 'rating', 'phản hồi không nhận xét chỉ dùng số sao');

    // ----- P4.11 -----
    for (let i = 1; i <= 3; i += 1) {
      await notify.send(created.userId, { type: 'announcement', title: `Thông báo thử ${i}`, link: '/me/tickets' });
    }
    r = await b.api('GET', '/api/notifications?limit=2');
    assert.equal(r.data.data.length, 2);
    assert.equal(r.data.data[0].title, 'Thông báo thử 3', 'mới nhất trước');
    assert.equal(r.data.meta.unread, 3);
    assert.equal(r.data.meta.total, 3);
    const ids = (await b.api('GET', '/api/notifications')).data.data.map((n) => n.id);
    r = await b.api('POST', '/api/notifications/read', { ids: [ids[0]] });
    assert.deepEqual(r.data.data, { unread: 2 });
    r = await b.api('GET', '/api/notifications?unread=1');
    assert.equal(r.data.data.length, 2);
    r = await org.api('POST', '/api/notifications/read', { ids });
    assert.equal(r.status, 200);
    assert.equal(await notify.unreadCount(created.userId), 2, 'người khác không đánh dấu được thông báo của mình');
    r = await b.api('POST', '/api/notifications/read', { ids: ['x'] });
    assert.equal(r.data.error.code, 'VALIDATION_ERROR');
    r = await b.req('/me/notifications');
    assert.match(r.html, /Thông báo thử 2/);
    assert.match(r.html, /ss-notif-unread/);
    assert.match(r.html, /src="\/socket\.io\/socket\.io\.js"/, 'người đăng nhập có nạp socket cho chuông');
    r = await b.api('POST', '/api/notifications/read', {});
    assert.deepEqual(r.data.data, { unread: 0 });
    r = await b.req('/me/notifications?unread=1');
    assert.match(r.html, /Bạn đã đọc hết thông báo/);
    assert.doesNotMatch((await guest.req('/')).html, /socket\.io\.js/, 'khách không nạp socket');
    console.info('  ✔ Thông báo: phân trang, meta.unread, lọc chưa đọc, đánh dấu một/tất cả, chặn đánh dấu hộ');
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
      const ev = created.events;
      if (ev.length) {
        await db.query('DELETE FROM feedbacks WHERE event_id IN (?)', [ev]);
        await db.query('DELETE FROM checkins WHERE event_id IN (?)', [ev]);
        await db.query('DELETE FROM tickets WHERE event_id IN (?)', [ev]);
        await db.query('DELETE FROM orders WHERE event_id IN (?)', [ev]);
        await db.query('DELETE FROM events WHERE id IN (?)', [ev]);
      }
      if (created.userId) await db.query('DELETE FROM users WHERE id = ?', [created.userId]);
    } finally {
      process.exit(process.exitCode || 0);
    }
  });
