#!/usr/bin/env node
// Kiểm thử Socket.IO, hỗ trợ, thông báo, khoá tài khoản và hỏi đáp (P6.04–08, P5.10): npm run test:sockets
// Dựng server giống src/server.js (Express + Socket.IO dùng chung session), kết nối bằng WebSocket có sẵn của Node
// theo giao thức Engine.IO v4 (không cần cài socket.io-client), rồi kiểm tra notify.send() tới đúng phòng user:<id>.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const http = require('node:http');
const bcrypt = require('bcryptjs');
const app = require('../../src/app');
const db = require('../../src/config/db');
const { initSockets } = require('../../src/sockets');
const qaService = require('../../src/modules/qa/qa.service');
const notify = require('../../src/services/notify');
const { Browser } = require('./_browser');

/** Client Socket.IO tối giản: kết nối namespace '/', nhận '42[...]' thành sự kiện. */
function connect(base, cookie) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/socket.io/?EIO=4&transport=websocket`, {
      headers: cookie ? { cookie } : {},
    });
    const events = [];
    const waiters = [];
    let ackId = 0;
    ws.onmessage = ({ data }) => {
      const msg = String(data);
      if (msg.startsWith('0'))
        ws.send('40'); // open → connect namespace
      else if (msg === '2')
        ws.send('3'); // ping → pong
      else if (msg.startsWith('40')) resolve(client);
      else if (msg.startsWith('42') || msg.startsWith('43')) {
        // Socket.IO gửi sự kiện 42[...] hoặc xác nhận 43<id>[kết quả].
        const start = msg.indexOf('[');
        const data = JSON.parse(msg.slice(start));
        const [name, payload] = msg.startsWith('43') ? [`ack:${msg.slice(2, start)}`, data[0]] : data;
        events.push({ name, payload });
        waiters.splice(0).forEach((w) => w());
      }
    };
    ws.onerror = (e) => reject(new Error(`WebSocket lỗi: ${e.message || e.type}`));
    const client = {
      events,
      close: () => ws.close(),
      async emit(name, payload) {
        const id = ++ackId;
        ws.send(`42${id}${JSON.stringify([name, payload])}`);
        const ack = await this.waitFor(`ack:${id}`);
        assert.ok(ack, `Không nhận được phản hồi ${name}`);
        return ack;
      },
      async waitFor(name, ms = 2000, matches = () => true) {
        const deadline = Date.now() + ms;
        while (Date.now() < deadline) {
          const hit = events.findLast((e) => e.name === name && matches(e.payload));
          if (hit) return hit.payload;
          await new Promise((r) => {
            waiters.push(r);
            setTimeout(r, 50);
          });
        }
        return null;
      },
    };
  });
}

async function testQa(base, eventId) {
  const staff = new Browser(base);
  await staff.login('organizer@sems.local');
  const path = '/api/organizer/qa-sessions';
  const result = await staff.api('POST', path, { event_id: eventId, title: 'Hỏi đáp trực tiếp' });
  assert.equal(result.status, 201);
  const { id, code } = result.data.data;
  const cookie = `ss.sid=${staff.cookies.get('ss.sid')}`;
  const mc = await connect(base, cookie);
  const guests = [];
  let resumed;
  try {
    const page = await staff.req(`/organizer/qa/${id}`);
    assert.equal(page.status, 200);
    assert.match(page.html, /Quét để đặt câu hỏi/);
    assert.match(page.html, /data:image\/png;base64,/);
    const joined = await mc.emit('qa:join', { code });
    assert.equal(joined.qa_session_id, id);
    assert.equal(joined.status, 'open');
    // Mỗi máy mở trang QR trước để lấy cookie. Kết nối lại phải nhận đúng lượt thích của máy đó.
    const cookies = await Promise.all(
      Array.from({ length: 5 }, async () => {
        const visitor = new Browser(base);
        const room = await visitor.req(`/qa/${code}`);
        assert.equal(room.status, 200);
        assert.ok(visitor.cookies.get('ss.sid'));
        return `ss.sid=${visitor.cookies.get('ss.sid')}`;
      }),
    );
    assert.equal(new Set(cookies).size, 5);
    for (const sid of cookies) guests.push(await connect(base, sid));
    const question = { qa_session_id: id, content: 'Có tài liệu không?', display_name: 'An' };
    assert.equal((await guests[0].emit('qa:ask', question)).error?.code, 'FORBIDDEN');
    const eachGuest = (fn) => Promise.all(guests.map(fn));
    const joins = await eachGuest((g) => g.emit('qa:join', { code }));
    assert.ok(joins.every((j) => j.qa_session_id === id && j.status === 'open'));
    const invalid = await guests[0].emit('qa:ask', { ...question, content: ['không phải chuỗi'] });
    assert.equal(invalid.error?.code, 'VALIDATION_ERROR');
    const asks = await eachGuest((g, i) =>
      g.emit('qa:ask', { ...question, display_name: `Khách ${i + 1}`, content: `Câu hỏi ${i + 1}` }),
    );
    assert.ok(asks.every((q) => q.ok));
    const questions = async () => (await staff.api('GET', `${path}/${id}/questions`)).data.data;
    const list = await questions();
    assert.equal(list.length, 5);
    assert.equal(new Set(list.map((q) => q.display_name)).size, 5);
    const [first, popular] = list;
    const like = (g) => g.emit('qa:vote', { question_id: popular.id });
    const votes = await eachGuest(like);
    assert.deepEqual(
      votes,
      guests.map(() => ({ ok: true, voted: true })),
      '5 khách cùng thích một câu',
    );
    assert.ok((await eachGuest(like)).every((v) => v.ok && !v.voted));
    const expectList = async (matches) => {
      await Promise.all(
        [mc, ...guests].map(async (client) => {
          const event = await client.waitFor('qa:questions', 3000, (p) => matches(p.questions));
          assert.ok(event, 'MC và cả 5 khách đều nhận danh sách mới');
          assert.ok(matches(client.events.findLast((e) => e.name === 'qa:questions').payload.questions));
        }),
      );
    };
    await expectList((qs) => qs.length === 5 && qs[0].id === popular.id && qs[0].vote_count === 5);
    guests[0].close();
    guests[0] = await connect(base, cookies[0]);
    const rejoined = await guests[0].emit('qa:join', { code });
    assert.deepEqual(rejoined.voted, [popular.id]);
    assert.deepEqual(await like(guests[0]), { ok: true, voted: false });
    console.info('  ✔ 5 phiên khách cùng hỏi, cùng thích, chống đếm trùng và khôi phục lượt thích khi kết nối lại');
    const change = (status) => staff.api('PUT', `/api/organizer/qa-questions/${first.id}`, { status });
    assert.equal((await change('pinned')).data.data.status, 'pinned');
    await expectList((qs) => qs[0]?.id === first.id && qs[0].status === 'pinned');
    assert.equal((await change('answered')).data.data.status, 'answered');
    await expectList((qs) => qs.some((q) => q.id === first.id && q.status === 'answered'));
    // MC ẩn câu hỏi sau khi máy khách kết nối lại đã đọc danh sách, nhưng trước khi gửi kết quả.
    guests[0].close();
    guests[0] = await connect(base, cookies[0]);
    const read = qaService.listQuestions;
    try {
      qaService.listQuestions = async (...args) => {
        qaService.listQuestions = read;
        const snapshot = await read(...args);
        assert.ok(snapshot.some((q) => q.id === first.id));
        assert.equal((await change('hidden')).data.data.status, 'hidden');
        return snapshot;
      };
      const ack = await guests[0].emit('qa:join', { code });
      assert.deepEqual(ack.voted, [popular.id]);
    } finally {
      qaService.listQuestions = read;
    }
    const snapshots = guests[0].events.filter((e) => e.name === 'qa:questions');
    assert.ok(snapshots.length > 0);
    assert.ok(
      snapshots.every((e) => !e.payload.questions.some((q) => q.id === first.id)),
      'Không phát lại câu vừa bị ẩn khi khách kết nối lại',
    );
    await expectList((qs) => qs.length === 4 && !qs.some((q) => q.id === first.id));
    assert.equal((await questions()).find((q) => q.id === first.id).status, 'hidden');
    assert.equal((await guests[0].emit('qa:vote', { question_id: first.id })).error.code, 'NOT_FOUND');
    const second = await staff.api('POST', path, { event_id: eventId, title: 'Phiên riêng' });
    assert.equal(second.status, 201);
    const other = second.data.data;
    assert.equal((await guests[0].emit('qa:ask', { ...question, qa_session_id: other.id })).error?.code, 'FORBIDDEN');
    await guests[0].emit('qa:join', { code: other.code });
    assert.equal((await like(guests[0])).error?.code, 'NOT_FOUND');
    const askOther = () => guests[0].emit('qa:ask', { ...question, qa_session_id: other.id });
    assert.ok((await askOther()).ok);
    assert.ok((await askOther()).ok);
    assert.equal((await askOther()).error?.code, 'RATE_LIMITED', 'giữ giới hạn ba câu sau khi kết nối lại');
    await guests[0].emit('qa:join', { code });
    assert.equal((await staff.api('POST', `${path}/${other.id}/close`)).data.data.status, 'closed');
    const close = await staff.api('POST', `${path}/${id}/close`);
    assert.equal(close.data.data.status, 'closed');
    for (const client of [mc, ...guests]) {
      assert.deepEqual(await client.waitFor('qa:status'), { status: 'closed' });
      const latest = client.events.findLast((e) => e.name === 'qa:questions').payload.questions;
      assert.equal(latest.length, 4);
      assert.ok(!latest.some((q) => q.id === first.id), 'không phát câu ẩn qua phòng công khai');
    }
    assert.ok((await eachGuest((g) => g.emit('qa:ask', question))).every((r) => r.error?.code === 'CONFLICT'));
    assert.ok((await eachGuest(like)).every((r) => r.error?.code === 'CONFLICT'));
    assert.equal(guests[0].events.filter((e) => e.name === 'qa:status').length, 1, 'đã rời phòng cũ');
    assert.equal((await questions()).length, 5);
    mc.close();
    resumed = await connect(base, cookie);
    assert.equal((await resumed.emit('qa:join', { code })).status, 'closed');
    const closed = await staff.req(`/organizer/qa/${id}`);
    assert.match(closed.html, /Quét để xem câu hỏi/);
    assert.match(closed.html, /data-qa-close hidden/);
    console.info('  ✔ MC và khán giả nhận trạng thái đóng, kết nối lại đúng phiên và không nhận câu ẩn qua socket');
  } finally {
    guests.forEach((g) => g.close());
    mc.close();
    resumed?.close();
  }
}

async function testSupport(browsers, clients, adminSock, outsider) {
  const requests = await Promise.all(browsers.map((b) => b.api('POST', '/api/support/request', {})));
  const id = requests[0].data.data.support_session_id;
  assert.ok(id && requests.every((r) => r.data.data.support_session_id === id));
  const session = { support_session_id: id };
  assert.equal((await adminSock.waitFor('support:requested'))?.support_session_id, id);
  assert.ok((await adminSock.emit('support:accept', session)).ok);
  assert.equal((await clients[1].waitFor('support:accepted'))?.support_session_id, id);
  const message = { ...session, content: 'Kiểm tra thông tin vé' };
  assert.equal((await outsider.emit('support:message', message)).error.code, 'FORBIDDEN');
  assert.ok((await clients[0].emit('support:message', message)).ok);
  assert.equal((await adminSock.waitFor('support:message'))?.content, message.content);
  const reply = { ...session, content: 'Bạn kiểm tra mục Vé của tôi nhé' };
  assert.ok((await adminSock.emit('support:message', reply)).ok);
  for (const client of clients) {
    const received = await client.waitFor('support:message', 2000, (m) => m.sender === 'staff');
    assert.equal(received?.content, reply.content);
  }
  assert.ok((await adminSock.emit('support:close', session)).ok);
  assert.equal((await clients[1].waitFor('support:closed'))?.support_session_id, id);
  assert.equal((await clients[0].emit('support:message', message)).error.code, 'CONFLICT');
  assert.equal(adminSock.events.filter((e) => e.name === 'support:requested').length, 1);
  assert.ok(!outsider.events.some((e) => e.name.startsWith('support:')));
  console.info('  ✔ Hai tab cùng yêu cầu chỉ tạo một phiên, đúng người nhận tin, chặn tin sau khi đóng');
}

async function testSupportAndLock(base, io, admin, adminSock, outsider) {
  const email = `socket-${randomUUID()}@sems.local`;
  const password = randomUUID();
  const { insertId: id } = await db.query('INSERT INTO users (full_name, email, password_hash) VALUES (?, ?, ?)', [
    'Thử khoá tài khoản',
    email,
    await bcrypt.hash(password, 10),
  ]);
  const clients = [];
  try {
    const browsers = [new Browser(base), new Browser(base)];
    for (const browser of browsers) {
      await browser.login(email, password);
      clients.push(await connect(base, `ss.sid=${browser.cookies.get('ss.sid')}`));
    }
    const room = `user:${id}`;
    const sockets = await io.in(room).fetchSockets();
    assert.equal(sockets.length, 2);
    assert.notEqual(browsers[0].cookies.get('ss.sid'), browsers[1].cookies.get('ss.sid'));
    await testSupport(browsers, clients, adminSock, outsider);
    const result = await admin.api('POST', `/api/admin/users/${id}/lock`, {});
    assert.equal(result.status, 200);
    assert.ok(
      sockets.every((s) => !s.connected),
      'phải ngắt mọi socket của người bị khoá',
    );
    clients.push(await connect(base, `ss.sid=${browsers[0].cookies.get('ss.sid')}`));
    assert.equal((await io.in(room).fetchSockets()).length, 0, 'cookie cũ không được vào lại phòng người dùng');
    for (const browser of browsers) {
      const profile = await browser.req('/me/profile');
      assert.equal(profile.status, 302);
      assert.equal(profile.location, '/login');
    }
  } finally {
    clients.forEach((client) => client.close());
    await db.query('DELETE FROM chat_sessions WHERE user_id = ?', [id]);
    await db.query("DELETE FROM audit_logs WHERE target_type = 'user' AND target_id = ? AND action = 'user.lock'", [
      id,
    ]);
    await db.query('DELETE FROM users WHERE id = ? AND email = ?', [id, email]);
  }
}

async function main() {
  const server = http.createServer(app);
  const io = initSockets(server, app.get('sessionMiddleware'));
  app.set('io', io);
  await app.get('sessionStore').onReady();
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const created = [];
  const createdEvents = [];
  try {
    const b = new Browser(base);
    await b.login('attendee@sems.local'); // id 7
    const cookie = `ss.sid=${b.cookies.get('ss.sid')}`;
    const mine = await connect(base, cookie);
    const other = await connect(base, null); // khách chưa đăng nhập

    const sockets = [...io.sockets.sockets.values()];
    const userSocket = sockets.find((s) => s.data.user?.id === 7);
    assert.ok(userSocket, 'socket phải đọc được session đăng nhập');
    assert.ok(userSocket.rooms.has('user:7'), 'người đăng nhập vào phòng user:<id>');
    assert.ok(
      sockets.some((s) => !s.data.user),
      'khách vẫn kết nối được, không có phòng user',
    );
    console.info('  ✔ Socket.IO dùng chung session Express: vào phòng user:7, khách kết nối không có phòng');

    const n = await notify.send(7, {
      type: 'ticket_issued',
      title: 'Thử thông báo',
      body: 'Nội dung',
      link: '/me/tickets',
    });
    created.push(n.id);
    const got = await mine.waitFor('notification:new');
    assert.equal(got?.id, n.id, 'người nhận phải nhận được notification:new');
    assert.equal(got.is_read, false);
    assert.equal(await other.waitFor('notification:new', 300), null, 'khách không được nhận thông báo của người khác');
    assert.ok((await notify.unreadCount(7)) >= 1);
    await assert.rejects(notify.send(7, { type: 'linh-tinh', title: 'x' }), /Loại thông báo không hợp lệ/);
    console.info('  ✔ notify.send() ghi notifications và phát notification:new đúng phòng; loại lạ bị chặn');

    const admin = new Browser(base);
    await admin.login('admin@sems.local');
    const adminSock = await connect(base, `ss.sid=${admin.cookies.get('ss.sid')}`);
    const s = [...io.sockets.sockets.values()].find((x) => x.data.user?.role === 'admin');
    assert.ok(s.rooms.has('admins'));
    await testSupportAndLock(base, io, admin, adminSock, mine);
    assert.ok(userSocket.connected && s.connected, 'tài khoản khác và admin phải giữ kết nối');
    assert.equal((await b.req('/me/profile')).status, 200);
    console.info('  ✔ Khoá tài khoản thu hồi cả hai phiên HTTP và socket, giữ kết nối tài khoản khác');
    [mine, other, adminSock].forEach((c) => c.close());

    // Job nhắc lịch + huỷ đơn quá hạn.
    const jobs = require('../../src/services/jobs');
    const ev = await db.query(
      `INSERT INTO events (organizer_id, category_id, title, slug, mode, online_url, start_at, end_at, status, published_at)
       VALUES (1, 1, 'Sự kiện nhắc lịch (kiểm thử)', CONCAT('nhac-lich-', UUID_SHORT()), 'online', 'https://meet.example.com/thu',
               CURDATE() + INTERVAL 1 DAY + INTERVAL 9 HOUR, CURDATE() + INTERVAL 1 DAY + INTERVAL 11 HOUR, 'published', NOW())`,
    );
    createdEvents.push(ev.insertId);
    await testQa(base, ev.insertId);
    const tt = await db.query("INSERT INTO ticket_types (event_id, name, price, quantity) VALUES (?, 'Vé', 10000, 5)", [
      ev.insertId,
    ]);
    await db.callProc('sp_register_ticket', [8, tt.insertId, 2, 'web']); // đơn có phí → pending
    const free = await db.query(
      "INSERT INTO ticket_types (event_id, name, price, quantity) VALUES (?, 'Vé 0đ', 0, 5)",
      [ev.insertId],
    );
    await db.callProc('sp_register_ticket', [7, free.insertId, 1, 'web']);
    const reminders = await Promise.all([jobs.sendTomorrowReminders(), jobs.sendTomorrowReminders()]);
    assert.deepEqual(reminders.sort(), [0, 1], 'hai lượt chạy đồng thời chỉ gửi một lần');
    const { n: reminderCount } = await db.one(
      `SELECT COUNT(*) AS n FROM notifications n JOIN events e ON n.link = CONCAT('/events/', e.slug)
       WHERE n.type = 'event_reminder' AND e.id = ? AND n.user_id = ?`,
      [ev.insertId, 7],
    );
    assert.equal(reminderCount, 1);
    assert.equal(await jobs.sendTomorrowReminders(), 0, 'không nhắc trùng trong ngày');
    await db.query(
      "UPDATE orders SET expires_at = NOW() - INTERVAL 1 MINUTE WHERE event_id = ? AND status = 'pending'",
      [ev.insertId],
    );
    assert.ok((await jobs.expirePendingOrders()) >= 1);
    const sold = await db.one('SELECT sold FROM ticket_types WHERE id = ?', [tt.insertId]);
    assert.equal(sold.sold, 0, 'đơn quá hạn trả lại chỗ');
    console.info('  ✔ Job nhắc lịch ngày mai (không trùng) và huỷ đơn quá hạn 15 phút trả lại chỗ');

    // Vòng đời F22: sự kiện published đã qua giờ kết thúc rời danh sách "Sắp diễn ra" ngay, rồi job đổi sang ended.
    const eventsService = require('../../src/modules/events/events.service');
    const addEvent = async (from, to) => {
      const { insertId } = await db.query(
        `INSERT INTO events (organizer_id, category_id, title, slug, mode, online_url, start_at, end_at, status, published_at)
         VALUES (1, 1, 'Sự kiện vòng đời (kiểm thử)', CONCAT('vong-doi-', UUID_SHORT()), 'online', 'https://meet.example.com/thu',
                 NOW() + INTERVAL ? MINUTE, NOW() + INTERVAL ? MINUTE, 'published', NOW())`,
        [from, to],
      );
      createdEvents.push(insertId);
      return insertId;
    };
    const statusOf = async (id) => (await db.one('SELECT status FROM events WHERE id = ?', [id])).status;
    const finished = await addEvent(-120, -1);
    const running = await addEvent(-60, 60);
    const listed = async (filters) => {
      const { items } = await eventsService.listPublished(filters, { page: 1, limit: 500, offset: 0 });
      return items.map((e) => e.id);
    };
    const current = await listed({});
    assert.ok(!current.includes(finished), 'sự kiện đã qua không nằm trong Sắp diễn ra');
    assert.ok(current.includes(running), 'sự kiện đang diễn ra vẫn nằm trong danh sách');
    assert.ok((await listed({ time: 'past' })).includes(finished));
    assert.ok((await jobs.endFinishedEvents()) >= 1);
    assert.equal(await statusOf(finished), 'ended');
    assert.equal(await statusOf(running), 'published');
    assert.equal(await jobs.endFinishedEvents(), 0, 'chạy lại không đổi thêm');
    assert.ok((await listed({ time: 'past' })).includes(finished), 'ended vẫn xem được ở Đã diễn ra');
    console.info('  ✔ Sự kiện đã qua rời danh sách sắp diễn ra và được chuyển sang ended');
    console.info('Tất cả kiểm thử đều qua.');
  } finally {
    if (created.length) await db.query('DELETE FROM notifications WHERE id IN (?)', [created]);
    if (createdEvents.length) {
      await db.query("DELETE FROM notifications WHERE type = 'event_reminder' AND link LIKE '/events/nhac-lich-%'");
      await db.query('DELETE FROM tickets WHERE event_id IN (?)', [createdEvents]);
      await db.query('DELETE FROM orders WHERE event_id IN (?)', [createdEvents]);
      await db.query('DELETE FROM events WHERE id IN (?)', [createdEvents]);
    }
    io.close();
    server.closeAllConnections();
    server.close();
  }
}

main()
  .catch((err) => {
    console.error(`✘ ${err.stack}`);
    process.exitCode = 1;
  })
  .finally(() => process.exit(process.exitCode || 0));
