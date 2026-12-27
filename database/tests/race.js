#!/usr/bin/env node
// Kiểm thử procedure vé (P1.02): npm run test:race
// Cần: đã chạy npm run db:schema, db:seed, db:procedures vào CSDL trong .env.
// Script tự tạo dữ liệu thử (sự kiện, 100 người dùng), chạy kiểm thử rồi xoá sạch dữ liệu đó.
//
// 1. Tranh chấp: 100 người bấm đăng ký cùng lúc vào loại vé 50 chỗ → đúng 50 vé, 50 lỗi CONFLICT, sold = 50.
// 2. Huỷ vé: trước 24 giờ được huỷ và trả chỗ; huỷ lần hai, huỷ vé người khác, huỷ sát giờ bị từ chối.
// 3. Check-in: lần đầu thành công; lần hai, vé đã huỷ, vé sự kiện khác, người không quản lý bị từ chối.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mysql = require('mysql2/promise');
const env = require('../../src/config/env');
const db = require('../../src/config/db');

const RUN = crypto.randomBytes(4).toString('hex');
const SEATS = 50;
const BUYERS = 100;

// Pool riêng 60 kết nối để các lệnh thật sự chạy song song (pool của app chỉ có 10).
const racePool = mysql.createPool({
  host: env.db.host,
  port: env.db.port,
  user: env.db.user,
  password: env.db.password,
  database: env.db.database,
  ssl: env.db.ssl ? { rejectUnauthorized: false } : undefined,
  allowPublicKeyRetrieval: !env.db.ssl && env.db.allowPublicKeyRetrieval,
  connectionLimit: 60,
  charset: 'utf8mb4',
  dateStrings: true,
});
racePool.pool.on('connection', (conn) => conn.query("SET time_zone = '+07:00'"));

const created = { users: [], events: [] };

async function expectError(promise, code, label) {
  try {
    await promise;
  } catch (err) {
    assert.equal(err.code, code, `${label}: mong lỗi ${code}, nhận ${err.code} (${err.message})`);
    return err;
  }
  assert.fail(`${label}: mong lỗi ${code} nhưng lệnh thành công`);
}

async function createUser(name, role = 'attendee') {
  const r = await db.query('INSERT INTO users (full_name, email, password_hash, role) VALUES (?, ?, ?, ?)', [
    name,
    `race-${RUN}-${created.users.length}@test.local`,
    'x',
    role,
  ]);
  created.users.push(r.insertId);
  return r.insertId;
}

async function createEvent(organizerId, { startInHours, price, quantity, maxPerUser = 5 }) {
  const slug = `race-${RUN}-${created.events.length}`;
  const e = await db.query(
    `INSERT INTO events (organizer_id, category_id, title, slug, mode, online_url, start_at, end_at, status, published_at)
     VALUES (?, 1, ?, ?, 'online', 'https://meet.example.com/thu', NOW() + INTERVAL ? HOUR, NOW() + INTERVAL ? HOUR, 'published', NOW())`,
    [organizerId, `Sự kiện kiểm thử ${slug}`, slug, startInHours, startInHours + 2],
  );
  created.events.push(e.insertId);
  const tt = await db.query(
    'INSERT INTO ticket_types (event_id, name, price, quantity, max_per_user) VALUES (?, ?, ?, ?, ?)',
    [e.insertId, 'Vé thử', price, quantity, maxPerUser],
  );
  return { eventId: e.insertId, typeId: tt.insertId };
}

async function cleanup() {
  if (created.events.length) {
    const ev = created.events;
    await db.query('DELETE FROM checkins WHERE event_id IN (?)', [ev]);
    await db.query('DELETE FROM tickets WHERE event_id IN (?)', [ev]);
    await db.query('DELETE FROM orders WHERE event_id IN (?)', [ev]); // order_items xoá theo CASCADE
    await db.query('DELETE FROM events WHERE id IN (?)', [ev]); // ticket_types xoá theo CASCADE
  }
  await db.query('DELETE FROM organizer_profiles WHERE slug LIKE ?', [`race-${RUN}-%`]);
  if (created.users.length) await db.query('DELETE FROM users WHERE id IN (?)', [created.users]);
}

async function testRace(organizerProfileId) {
  const { typeId } = await createEvent(organizerProfileId, { startInHours: 72, price: 0, quantity: SEATS });
  const buyers = [];
  for (let i = 0; i < BUYERS; i += 1) buyers.push(await createUser(`Người mua ${i}`));

  const t0 = Date.now();
  const results = await Promise.allSettled(
    buyers.map((uid) => db.callProc('sp_register_ticket', [uid, typeId, 1, 'web'], racePool)),
  );
  const ms = Date.now() - t0;

  const ok = results.filter((r) => r.status === 'fulfilled');
  const conflicts = results.filter((r) => r.status === 'rejected' && r.reason.code === 'CONFLICT');
  const others = results.filter((r) => r.status === 'rejected' && r.reason.code !== 'CONFLICT');
  assert.equal(others.length, 0, `Lỗi lạ: ${others.map((r) => r.reason.message).join(' | ')}`);
  assert.equal(ok.length, SEATS, `Phải có đúng ${SEATS} lệnh thành công`);
  assert.equal(conflicts.length, BUYERS - SEATS, 'Số lệnh còn lại phải bị từ chối CONFLICT');

  const tt = await db.one('SELECT sold, quantity FROM ticket_types WHERE id = ?', [typeId]);
  const tk = await db.one("SELECT COUNT(*) AS n FROM tickets WHERE ticket_type_id = ? AND status = 'valid'", [typeId]);
  assert.equal(tt.sold, SEATS, 'ticket_types.sold phải bằng số chỗ');
  assert.equal(tk.n, SEATS, 'Số vé phát hành phải bằng số chỗ');

  const first = ok[0].value[0][0];
  assert.equal(first.status, 'paid');
  assert.match(first.order_code, /^SE\d{12}$/);
  console.info(
    `  ✔ ${BUYERS} lệnh song song vào ${SEATS} chỗ: ${ok.length} vé, ${conflicts.length} CONFLICT (${ms} ms)`,
  );
}

async function testRules(organizerProfileId, organizerUserId) {
  const alice = await createUser('Alice');
  const bob = await createUser('Bob');
  const stranger = await createUser('Người lạ', 'organizer');

  // Số lượng và giới hạn mỗi người.
  const free = await createEvent(organizerProfileId, { startInHours: 72, price: 0, quantity: 10, maxPerUser: 2 });
  await expectError(
    db.callProc('sp_register_ticket', [alice, free.typeId, 6, 'web']),
    'VALIDATION_ERROR',
    'Số lượng 6',
  );
  await expectError(db.callProc('sp_register_ticket', [alice, free.typeId, 3, 'web']), 'CONFLICT', 'Vượt max_per_user');
  const [[reg]] = await db.callProc('sp_register_ticket', [alice, free.typeId, 2, 'web']);
  const [ticketA, ticketA2] = reg.ticket_ids.split(',').map(Number);
  console.info('  ✔ Kiểm tra số lượng 1–5 và số vé tối đa mỗi người');

  // Vé có phí: đơn pending giữ chỗ, chưa phát vé.
  const paid = await createEvent(organizerProfileId, { startInHours: 72, price: 50000, quantity: 5 });
  const [[pending]] = await db.callProc('sp_register_ticket', [bob, paid.typeId, 2, 'web']);
  assert.equal(pending.status, 'pending');
  assert.equal(pending.total_amount, 100000);
  assert.equal(pending.ticket_ids, null);
  assert.ok(pending.expires_at, 'Đơn có phí phải có hạn giữ chỗ');
  console.info('  ✔ Vé có phí tạo đơn pending, giữ chỗ 15 phút, chưa phát vé');

  // Huỷ vé.
  await expectError(db.callProc('sp_cancel_ticket', [bob, ticketA]), 'FORBIDDEN', 'Huỷ vé người khác');
  const [[cancel]] = await db.callProc('sp_cancel_ticket', [alice, ticketA]);
  assert.equal(cancel.status, 'cancelled');
  await expectError(db.callProc('sp_cancel_ticket', [alice, ticketA]), 'CONFLICT', 'Huỷ lần hai');
  const afterCancel = await db.one('SELECT sold FROM ticket_types WHERE id = ?', [free.typeId]);
  assert.equal(afterCancel.sold, 1, 'Huỷ vé phải trả lại một chỗ');

  const soon = await createEvent(organizerProfileId, { startInHours: 10, price: 0, quantity: 5 });
  const [[soonReg]] = await db.callProc('sp_register_ticket', [alice, soon.typeId, 1, 'web']);
  await expectError(
    db.callProc('sp_cancel_ticket', [alice, Number(soonReg.ticket_ids)]),
    'CONFLICT',
    'Huỷ khi còn dưới 24 giờ',
  );
  console.info('  ✔ Huỷ vé: đúng chủ, một lần, trả chỗ, từ chối khi còn dưới 24 giờ');

  // Check-in.
  const tokenOf = async (id) => (await db.one('SELECT qr_token FROM tickets WHERE id = ?', [id])).qr_token;
  const tokenA2 = await tokenOf(ticketA2);
  await expectError(
    db.callProc('sp_checkin_ticket', [free.eventId, tokenA2, stranger, 'qr']),
    'FORBIDDEN',
    'Người không quản lý check-in',
  );
  const [[ci]] = await db.callProc('sp_checkin_ticket', [free.eventId, tokenA2, organizerUserId, 'qr']);
  assert.equal(ci.ticket_id, ticketA2);
  assert.equal(ci.attendee_name, 'Alice');
  assert.equal(ci.checked_in_count, 1);
  assert.equal(ci.total, 1);
  const dup = await expectError(
    db.callProc('sp_checkin_ticket', [free.eventId, tokenA2, organizerUserId, 'qr']),
    'CONFLICT',
    'Check-in lần hai',
  );
  assert.match(dup.message, /đã check-in lúc/);
  await expectError(
    db.callProc('sp_checkin_ticket', [free.eventId, await tokenOf(ticketA), organizerUserId, 'qr']),
    'CONFLICT',
    'Check-in vé đã huỷ',
  );
  await expectError(
    db.callProc('sp_checkin_ticket', [soon.eventId, tokenA2, organizerUserId, 'manual']),
    'CONFLICT',
    'Check-in vé sự kiện khác',
  );
  await expectError(
    db.callProc('sp_checkin_ticket', [free.eventId, 'f'.repeat(64), organizerUserId, 'qr']),
    'NOT_FOUND',
    'Mã vé sai',
  );
  await expectError(db.callProc('sp_cancel_ticket', [alice, ticketA2]), 'CONFLICT', 'Huỷ vé đã check-in');
  console.info('  ✔ Check-in: một lần, đúng sự kiện, đúng người quản lý; từ chối vé huỷ và mã sai');
}

/** Nhiều người vừa huỷ vừa đặt lại cùng lúc: không được deadlock, số vé vẫn khớp. */
async function testRegisterCancel(organizerId) {
  const { typeId } = await createEvent(organizerId, { startInHours: 72, price: 0, quantity: 500 });
  const users = [];
  for (let i = 0; i < 20; i += 1) users.push(await createUser(`Người đổi ý ${i}`));
  const register = (u) => db.callProc('sp_register_ticket', [u, typeId, 1, 'web']);
  for (let round = 0; round < 3; round += 1) {
    const rows = await Promise.all(users.map(async (u) => [u, (await register(u))[0][0].ticket_ids]));
    const jobs = rows.flatMap(([u, id]) => [db.callProc('sp_cancel_ticket', [u, id]), register(u)]);
    const failed = (await Promise.allSettled(jobs)).filter((r) => r.status === 'rejected');
    assert.deepEqual(
      failed.map((r) => r.reason.message),
      [],
      'đặt và huỷ cùng lúc không được lỗi',
    );
    const left = await db.query("SELECT id, user_id FROM tickets WHERE ticket_type_id = ? AND status = 'valid'", [
      typeId,
    ]);
    assert.equal(left.length, users.length);
    await Promise.all(left.map((t) => db.callProc('sp_cancel_ticket', [t.user_id, t.id])));
  }
  const { sold } = await db.one('SELECT sold FROM ticket_types WHERE id = ?', [typeId]);
  assert.equal(sold, 0);
  console.info('  ✔ 20 người vừa huỷ vừa đặt lại cùng lúc: không deadlock, số vé khớp');
}

async function main() {
  console.info(`Kiểm thử procedure vé trên CSDL ${env.db.database} (mã chạy ${RUN})`);
  const organizerUserId = await createUser('BTC kiểm thử', 'organizer');
  const op = await db.query(
    `INSERT INTO organizer_profiles (user_id, name, slug, contact_name, contact_email, status, reviewed_at)
     VALUES (?, ?, ?, 'BTC', 'btc@test.local', 'approved', NOW())`,
    [organizerUserId, `BTC kiểm thử ${RUN}`, `race-${RUN}-org`],
  );
  await testRace(op.insertId);
  await testRules(op.insertId, organizerUserId);
  await testRegisterCancel(op.insertId);
  console.info('Tất cả kiểm thử đều qua.');
}

main()
  .catch((err) => {
    console.error(`✘ ${err.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      await cleanup();
    } catch (err) {
      console.error(`Không dọn được dữ liệu thử: ${err.message}`);
    }
    await racePool.end();
    await db.pool.end();
  });
