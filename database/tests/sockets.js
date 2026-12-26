#!/usr/bin/env node
// Kiểm thử Socket.IO, thông báo và phiên hỏi đáp (P6.04, P6.06, P5.10): npm run test:sockets
// Dựng server giống src/server.js (Express + Socket.IO dùng chung session), kết nối bằng WebSocket có sẵn của Node
// theo giao thức Engine.IO v4 (không cần cài socket.io-client), rồi kiểm tra notify.send() tới đúng phòng user:<id>.
const assert = require('node:assert/strict');
const http = require('node:http');
const app = require('../../src/app');
const db = require('../../src/config/db');
const { initSockets } = require('../../src/sockets');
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
      async waitFor(name, ms = 2000) {
        const deadline = Date.now() + ms;
        while (Date.now() < deadline) {
          const hit = events.find((e) => e.name === name);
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
  const guest = await connect(base, null);
  let resumed;
  try {
    const page = await staff.req(`/organizer/qa/${id}`);
    assert.equal(page.status, 200);
    assert.match(page.html, /Quét để đặt câu hỏi/);
    assert.match(page.html, /data:image\/png;base64,/);
    const joined = await mc.emit('qa:join', { code });
    assert.equal(joined.qa_session_id, id);
    assert.equal(joined.status, 'open');
    assert.equal((await guest.emit('qa:join', { code })).status, 'open');

    const question = { qa_session_id: id, content: 'Có tài liệu không?', display_name: 'An' };
    assert.equal((await guest.emit('qa:ask', question)).ok, true);
    const questions = async () => (await staff.api('GET', `${path}/${id}/questions`)).data.data;
    const [first] = await questions();
    assert.equal(first.content, question.content);
    const change = (status) => staff.api('PUT', `/api/organizer/qa-questions/${first.id}`, { status });
    for (const status of ['pinned', 'answered', 'hidden']) {
      assert.equal((await change(status)).data.data.status, status);
    }
    assert.equal((await questions())[0].status, 'hidden');
    const close = await staff.api('POST', `${path}/${id}/close`);
    assert.equal(close.data.data.status, 'closed');
    for (const client of [mc, guest]) {
      assert.deepEqual(await client.waitFor('qa:status'), { status: 'closed' });
      const updates = client.events.filter((e) => e.name === 'qa:questions');
      assert.ok(updates.some((e) => e.payload.questions[0]?.status === 'pinned'));
      assert.deepEqual(updates.at(-1).payload.questions, [], 'không phát câu ẩn qua phòng công khai');
    }
    assert.equal((await guest.emit('qa:ask', question)).error.code, 'CONFLICT');
    mc.close();
    resumed = await connect(base, cookie);
    assert.equal((await resumed.emit('qa:join', { code })).status, 'closed');
    const closed = await staff.req(`/organizer/qa/${id}`);
    assert.match(closed.html, /Quét để xem câu hỏi/);
    assert.match(closed.html, /data-qa-close hidden/);
    console.info('  ✔ MC và khán giả nhận trạng thái đóng, kết nối lại đúng phiên và không nhận câu ẩn qua socket');
  } finally {
    guest.close();
    mc.close();
    resumed?.close();
  }
}

async function main() {
  const server = http.createServer(app);
  const io = initSockets(server, app.get('sessionMiddleware'));
  app.set('io', io);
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
    io.to('admins').emit('support:requested', { support_session_id: 0 });
    assert.ok(await adminSock.waitFor('support:requested'));
    assert.equal(await mine.waitFor('support:requested', 300), null);
    console.info('  ✔ Admin vào phòng admins và chỉ admin nhận sự kiện của phòng này');
    [mine, other, adminSock].forEach((c) => c.close());

    // Job nhắc lịch + huỷ đơn quá hạn.
    const jobs = require('../../src/services/jobs');
    const ev = await db.query(
      `INSERT INTO events (organizer_id, category_id, title, slug, mode, start_at, end_at, status, published_at)
       VALUES (1, 1, 'Sự kiện nhắc lịch (kiểm thử)', CONCAT('nhac-lich-', UUID_SHORT()), 'online',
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
    assert.equal(await jobs.sendTomorrowReminders(), 1);
    assert.equal(await jobs.sendTomorrowReminders(), 0, 'không nhắc trùng trong ngày');
    await db.query(
      "UPDATE orders SET expires_at = NOW() - INTERVAL 1 MINUTE WHERE event_id = ? AND status = 'pending'",
      [ev.insertId],
    );
    assert.ok((await jobs.expirePendingOrders()) >= 1);
    const sold = await db.one('SELECT sold FROM ticket_types WHERE id = ?', [tt.insertId]);
    assert.equal(sold.sold, 0, 'đơn quá hạn trả lại chỗ');
    console.info('  ✔ Job nhắc lịch ngày mai (không trùng) và huỷ đơn quá hạn 15 phút trả lại chỗ');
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
