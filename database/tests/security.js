#!/usr/bin/env node
// Rà bảo mật tự động (P6.11): npm run test:security
// 1. Ma trận quyền: duyệt MỌI route đang mount, kiểm khách / người tham gia / BTC / admin theo middleware khai báo.
// 2. CSRF: mọi request ghi (POST/PUT/DELETE) thiếu token đều bị chặn.
// 3. IDOR: BTC A không đọc/sửa được dữ liệu của BTC B; người dùng không xem được phiên hỗ trợ của người khác.
// 4. Rate limit đăng nhập và route AI; header bảo mật, cookie; XSS và chuỗi kiểu SQL injection; khoá tài khoản huỷ phiên.
// Kết quả và giải thích: docs/SECURITY_REVIEW.md.
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
process.env.AI_SERVICE_URL = 'http://127.0.0.1:9'; // ai-service "tắt": route AI trả nhanh AI_UNAVAILABLE
const db = require('../../src/config/db');
const router = require('../../src/routes/index');
const { Browser, startApp } = require('./_browser');

const stamp = Date.now();
const created = { users: [] };

/** Mọi route đang mount: [{ method, path, guards: ['requireLogin'|'organizer'|'admin'|'guestOnly'] }] */
function inventory() {
  const out = [];
  const walk = (stack) => {
    for (const l of stack) {
      if (l.route) {
        const names = l.route.stack.map((s) => s.name);
        for (const m of Object.keys(l.route.methods)) out.push({ method: m.toUpperCase(), path: l.route.path, names });
      } else if (l.handle && l.handle.stack) walk(l.handle.stack);
    }
  };
  walk(router.stack);
  return out;
}

const isApi = (p) => p.startsWith('/api/');
const needs = (r) => {
  if (/^\/(api\/)?admin(\/|$)/.test(r.path)) return 'admin';
  if (/^\/(api\/)?organizer(\/|$)/.test(r.path)) return 'organizer';
  if (r.names.includes('requireLogin')) return 'login';
  if (r.names.includes('guestOnly')) return 'guest';
  return 'public';
};

async function tempUser(role = 'attendee', name = 'Người Thử Bảo Mật') {
  const email = `sec-${stamp}-${created.users.length}@sems.local`;
  const r = await db.query('INSERT INTO users (full_name, email, password_hash, role) VALUES (?, ?, ?, ?)', [
    name,
    email,
    await bcrypt.hash('Demo@123', 10),
    role,
  ]);
  created.users.push(r.insertId);
  return { id: r.insertId, email };
}

async function main() {
  const app = startApp();
  try {
    const ids = {
      ownEvent: await db.one(
        "SELECT id, slug FROM events WHERE organizer_id = 1 AND status = 'published' ORDER BY id LIMIT 1",
      ),
      otherEvent: (await db.one('SELECT id FROM events WHERE organizer_id = 2 ORDER BY id LIMIT 1')).id,
      otherSpeaker: (await db.one('SELECT id FROM speakers WHERE organizer_id = 2 ORDER BY id LIMIT 1')).id,
      otherVideo: (
        await db.one('SELECT v.id FROM videos v JOIN events e ON e.id = v.event_id WHERE e.organizer_id = 2 LIMIT 1')
      ).id,
      otherQa: await db.one(
        'SELECT q.id FROM qa_sessions q JOIN events e ON e.id = q.event_id WHERE e.organizer_id = 2 LIMIT 1',
      ),
      otherQr: (
        await db.one(
          "SELECT t.qr_token FROM tickets t JOIN events e ON e.id = t.event_id WHERE e.organizer_id = 2 AND t.status = 'valid' LIMIT 1",
        )
      ).qr_token,
    };
    const fill = (p) =>
      p
        .replace(':slug', ids.ownEvent.slug)
        .replace(':token', 'x'.repeat(64))
        .replace(':code', 'RT2026')
        .replace(':eventId', String(ids.ownEvent.id))
        .replace(':id', String(ids.ownEvent.id));

    const guest = new Browser(app.base);
    await guest.csrf('/');
    const attendee = new Browser(app.base);
    await attendee.login('attendee@sems.local');
    const organizer = new Browser(app.base); // organizer_id 1
    await organizer.login('organizer@sems.local');
    const admin = new Browser(app.base);
    await admin.login('admin@sems.local');

    // ------------------------------------------------------------ 1. ma trận quyền
    const routes = inventory();
    const problems = [];
    let checked = 0;
    // Gửi kèm CSRF token để chỉ đo phân quyền (CSRF kiểm riêng ở mục 2).
    const call = (b, r) => {
      const p = fill(r.path);
      if (isApi(p)) return b.api(r.method, p, r.method === 'GET' ? undefined : {});
      if (r.method === 'GET') return b.req(p);
      return b.req(p, { method: r.method, form: { _csrf: b.token } });
    };
    for (const r of routes) {
      const need = needs(r);
      const p = fill(r.path);
      const expectations = [];
      if (need === 'login' || need === 'organizer' || need === 'admin') expectations.push(['guest', guest]);
      if (need === 'organizer' || need === 'admin') expectations.push(['attendee', attendee]);
      if (need === 'admin') expectations.push(['organizer', organizer]);
      for (const [who, b] of expectations) {
        const res = await call(b, r);
        checked += 1;
        const ok =
          who === 'guest'
            ? isApi(p)
              ? res.status === 401
              : res.status === 302 && /\/login/.test(res.location || '')
            : res.status === 403;
        if (!ok) problems.push(`${who} ${r.method} ${p} → ${res.status}`);
      }
    }
    assert.deepEqual(problems, [], `Sai phân quyền:\n${problems.join('\n')}`);
    const count = (n) => routes.filter((r) => needs(r) === n).length;
    console.info(
      `  ✔ Ma trận quyền: ${routes.length} route (${count('public')} công khai, ${count('login')} cần đăng nhập, ` +
        `${count('organizer')} BTC, ${count('admin')} admin), ${checked} lần thử đều bị chặn đúng`,
    );

    // ------------------------------------------------------------ 2. CSRF
    const writes = routes.filter((r) => r.method !== 'GET');
    const noCsrf = [];
    const bySide = (r) => ({ organizer: organizer, admin: admin })[needs(r)] || attendee;
    for (const r of writes) {
      const b = bySide(r);
      const res = await b.req(fill(r.path), {
        method: r.method,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: '{}',
      });
      const code = res.data && res.data.error && res.data.error.code;
      if (!(res.status === 403 && (code === 'CSRF_INVALID' || !isApi(r.path))))
        noCsrf.push(`${r.method} ${r.path} → ${res.status}`);
    }
    assert.deepEqual(noCsrf, [], `Thiếu kiểm CSRF:\n${noCsrf.join('\n')}`);
    console.info(`  ✔ CSRF: ${writes.length} route ghi (POST/PUT/DELETE) đều trả 403 khi thiếu token`);

    // ------------------------------------------------------------ 3. IDOR giữa hai BTC
    const ev = ids.otherEvent;
    const pages = [
      'edit',
      'speakers',
      'attendees',
      'attendees?export=csv',
      'checkin',
      'videos',
      'documents',
      'feedback',
      'announcements',
      'qa',
    ];
    for (const p of pages) {
      const res = await organizer.req(`/organizer/events/${ev}/${p}`);
      assert.ok([403, 404].includes(res.status), `BTC A xem /organizer/events/${ev}/${p} của BTC B → ${res.status}`);
    }
    const before = await db.one('SELECT title, status, cover_url FROM events WHERE id = ?', [ev]);
    const idor = [
      ['PUT', `/api/organizer/events/${ev}`, { step: 'info', title: 'Bị sửa trộm' }],
      ['POST', `/api/organizer/events/${ev}/submit`, {}],
      ['GET', `/api/organizer/events/${ev}/documents`],
      ['GET', `/api/organizer/events/${ev}/feedback`],
      ['POST', `/api/organizer/events/${ev}/videos`, { title: 'x', cloudinary_public_id: 'x', visibility: 'public' }],
      [
        'POST',
        `/api/organizer/events/${ev}/announcements`,
        { audience: 'all', subject: 'Spam', body: 'Spam spam spam' },
      ],
      ['PUT', `/api/organizer/speakers/${ids.otherSpeaker}`, { full_name: 'Bị sửa trộm' }],
      ['DELETE', `/api/organizer/speakers/${ids.otherSpeaker}`],
      ['PUT', `/api/organizer/videos/${ids.otherVideo}`, { title: 'Bị sửa trộm', visibility: 'public' }],
      ['POST', '/api/organizer/checkin', { event_id: ev, qr_token: ids.otherQr }],
      ['POST', '/api/organizer/qa-sessions', { event_id: ev, title: 'Phiên trộm' }],
      ['POST', '/api/organizer/ai/posters', { event_id: ev, title: 'Trộm', description: 'mô tả đủ mười ký tự' }],
      ['POST', '/api/organizer/ai/posters/choose', { event_id: ev, data_url: 'data:image/png;base64,AAAA' }],
      ['POST', '/api/organizer/uploads/video-signature', { event_id: ev }],
    ];
    if (ids.otherQa) {
      idor.push(['POST', `/api/organizer/qa-sessions/${ids.otherQa.id}/close`, {}]);
      idor.push(['GET', `/api/organizer/qa-sessions/${ids.otherQa.id}/questions`]);
    }
    const leaks = [];
    for (const [m, p, body] of idor) {
      const res = await organizer.api(m, p, body);
      if (![400, 403, 404].includes(res.status)) leaks.push(`${m} ${p} → ${res.status}`);
    }
    assert.deepEqual(leaks, [], `BTC A đụng được dữ liệu BTC B:\n${leaks.join('\n')}`);
    const after = await db.one('SELECT title, status, cover_url FROM events WHERE id = ?', [ev]);
    assert.deepEqual(after, before, 'sự kiện của BTC B không đổi');
    const sp = await db.one('SELECT full_name FROM speakers WHERE id = ?', [ids.otherSpeaker]);
    assert.notEqual(sp && sp.full_name, 'Bị sửa trộm');
    const ck = await db.one(
      'SELECT COUNT(*) AS n FROM checkins c JOIN tickets t ON t.id = c.ticket_id WHERE t.qr_token = ?',
      [ids.otherQr],
    );
    assert.equal(ck.n, 0, 'BTC A không check-in được vé của BTC B');
    console.info(
      `  ✔ IDOR: BTC A thử ${pages.length} trang + ${idor.length} API trên dữ liệu BTC B, tất cả bị chặn, DB không đổi`,
    );

    // Phiên hỗ trợ của người khác
    const u1 = await tempUser();
    const u2 = await tempUser();
    const b1 = new Browser(app.base);
    await b1.login(u1.email);
    const b2 = new Browser(app.base);
    await b2.login(u2.email);
    const sup = (await b1.api('POST', '/api/support/request', {})).data.data;
    let res = await b2.api('GET', `/api/support/sessions/${sup.support_session_id}`);
    assert.ok([403, 404].includes(res.status), 'không xem được phiên hỗ trợ của người khác');
    res = await b1.api('GET', `/api/support/sessions/${sup.support_session_id}`);
    assert.equal(res.status, 200);
    console.info('  ✔ Phiên hỗ trợ: chủ phiên xem được, người khác bị chặn');

    // ------------------------------------------------------------ 4. header, cookie, XSS, injection
    res = await guest.req('/');
    const h = res.headers;
    assert.match(h.get('content-security-policy') || '', /default-src 'self'/);
    assert.match(h.get('content-security-policy') || '', /script-src[^;]*'self'/);
    assert.doesNotMatch(
      h.get('content-security-policy') || '',
      /script-src[^;]*'unsafe-inline'/,
      'không cho script inline',
    );
    assert.equal(h.get('x-content-type-options'), 'nosniff');
    assert.ok(
      h.get('x-frame-options') || /frame-ancestors/.test(h.get('content-security-policy')),
      'chống clickjacking',
    );
    assert.equal(h.get('x-powered-by'), null, 'không lộ Express');
    const fresh = new Browser(app.base);
    const lr = await fresh.req('/login'); // trang có form → tạo session để giữ CSRF token
    const setCookie = lr.headers.getSetCookie().join('\n');
    assert.match(setCookie, /ss\.sid=/);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    console.info(
      '  ✔ Header: CSP không cho script inline, nosniff, chống nhúng iframe, ẩn X-Powered-By; cookie HttpOnly + SameSite=Lax',
    );

    const xss = '<script>alert("xss")</script><img src=x onerror=alert(1)>';
    await db.query('UPDATE users SET full_name = ? WHERE id = ?', [xss, u1.id]);
    await b1.post('/me/profile', { full_name: xss, phone: '' });
    res = await b1.req('/me/profile');
    assert.doesNotMatch(res.html, /<script>alert\("xss"\)<\/script>/);
    assert.doesNotMatch(res.html, /<img src=x onerror/);
    assert.match(res.html, /&lt;script&gt;/);
    for (const q of ["' OR 1=1 -- ", '"; DROP TABLE users; --', '%_%\\', 'x'.repeat(300)]) {
      const s = await guest.req(`/search?q=${encodeURIComponent(q)}`);
      assert.equal(s.status, 200, `tìm "${q.slice(0, 20)}" không lỗi`);
      const e = await guest.req(`/events?q=${encodeURIComponent(q)}&sort=${encodeURIComponent('title; DROP TABLE x')}`);
      assert.ok(e.status < 500, 'sort lạ không gây lỗi 500');
    }
    assert.ok((await db.one('SELECT COUNT(*) AS n FROM users')).n > 0, 'bảng users vẫn còn');
    console.info(
      '  ✔ XSS: tên người dùng chứa <script> được escape; chuỗi kiểu SQL injection và sort lạ không gây lỗi',
    );

    // ------------------------------------------------------------ 5. rate limit
    const brute = new Browser(app.base);
    await brute.csrf('/login');
    let last;
    for (let i = 0; i < 6; i += 1) {
      last = await brute.req('/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Forwarded-For': '203.0.113.9' },
        body: new URLSearchParams({
          email: 'khong-ton-tai@sems.local',
          password: 'Sai@1234',
          _csrf: brute.token,
        }).toString(),
      });
    }
    assert.equal(last.status, 429, 'lần đăng nhập thứ 6 trong 15 phút bị chặn');
    const spam = new Browser(app.base);
    await spam.login(u2.email);
    const codes = [];
    for (let i = 0; i < 12; i += 1)
      codes.push((await spam.api('POST', '/api/agent/chat', { message: 'xin chào' })).status);
    assert.ok(codes.includes(429), `route AI bị giới hạn theo người dùng (${codes.join(',')})`);
    console.info(`  ✔ Rate limit: đăng nhập sai lần 6 → 429; route AI quá ${codes.indexOf(429)} lần/phút → 429`);

    // ------------------------------------------------------------ 6. khoá tài khoản huỷ phiên
    res = await b1.req('/me/profile');
    assert.equal(res.status, 200);
    res = await admin.api('POST', `/api/admin/users/${u1.id}/lock`, { reason: 'Kiểm thử bảo mật' });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    res = await b1.req('/me/profile');
    assert.equal(res.status, 302, 'bị khoá thì phiên đang mở mất hiệu lực ngay');
    const relog = new Browser(app.base);
    await relog.csrf('/login');
    res = await relog.post('/login', { email: u1.email, password: 'Demo@123' });
    assert.notEqual(res.status, 302, 'tài khoản bị khoá không đăng nhập được');
    res = await admin.api('POST', `/api/admin/users/${admin.userId || 1}/lock`, { reason: 'tự khoá' });
    assert.ok(res.status >= 400, 'admin không tự khoá chính mình');
    console.info('  ✔ Khoá tài khoản: huỷ phiên đang mở, không đăng nhập lại được; admin không tự khoá mình');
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
      if (created.users.length) {
        await db.query('DELETE FROM chat_sessions WHERE user_id IN (?)', [created.users]);
        await db
          .query('DELETE FROM audit_logs WHERE target_id IN (?) AND action LIKE ?', [created.users, '%user%'])
          .catch(() => {});
        await db.query('DELETE FROM users WHERE id IN (?)', [created.users]);
      }
    } finally {
      process.exit(process.exitCode || 0);
    }
  });
