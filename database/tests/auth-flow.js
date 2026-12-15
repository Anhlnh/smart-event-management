#!/usr/bin/env node
// Kiểm thử luồng tài khoản (P4.01–P4.03): npm run test:auth
// Chạy app ngay trong tiến trình (cổng ngẫu nhiên), gọi bằng fetch như trình duyệt: lấy CSRF token, giữ cookie.
// Cần CSDL đã nạp schema + seed. Không cần SMTP: mailer giữ thư vừa "gửi" trong mailer.sentInDev.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const db = require('../../src/config/db');
const app = require('../../src/app');
const mailer = require('../../src/services/mailer');

const RUN = crypto.randomBytes(3).toString('hex');
const EMAIL = `auth-${RUN}@test.local`;
let base;

class Browser {
  constructor() {
    this.cookies = new Map();
  }
  async req(path, { method = 'GET', form } = {}) {
    const headers = { cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ') };
    let body;
    if (form) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(form).toString();
    }
    const res = await fetch(base + path, { method, headers, body, redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const [k, v] = pair.split('=');
      this.cookies.set(k, v);
    }
    return { status: res.status, location: res.headers.get('location'), html: await res.text() };
  }
  async csrf(path) {
    const page = await this.req(path);
    return page.html.match(/name="csrf-token" content="([a-f0-9]+)"/)[1];
  }
  async post(path, form) {
    const _csrf = await this.csrf(path.startsWith('/reset-password') ? path : path);
    return this.req(path, { method: 'POST', form: { ...form, _csrf } });
  }
}

async function main() {
  const server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  try {
    const b = new Browser();

    // Đăng ký: lỗi validate render lại form, giữ giá trị cũ.
    let r = await b.post('/register', { full_name: 'A', email: 'sai', password: '123', password_confirm: '1' });
    assert.equal(r.status, 400);
    assert.match(r.html, /Họ tên từ 2 đến 100 ký tự/);
    assert.match(r.html, /Email không hợp lệ/);
    // Thiếu CSRF → 403.
    r = await b.req('/register', { method: 'POST', form: { full_name: 'Abc' } });
    assert.equal(r.status, 403);

    r = await b.post('/register', {
      full_name: 'Người Thử',
      email: EMAIL,
      password: 'matkhau123',
      password_confirm: 'matkhau123',
    });
    assert.equal(r.status, 302, r.html.slice(0, 300));
    assert.equal(r.location, '/');
    r = await b.req('/');
    assert.match(r.html, /Người Thử/, 'header phải hiện tên người vừa đăng ký');
    const user = await db.one('SELECT id, role, password_hash FROM users WHERE email = ?', [EMAIL]);
    assert.equal(user.role, 'attendee');
    assert.match(user.password_hash, /^\$2[aby]\$10\$/, 'bcrypt cost 10');
    r = await b.req('/login');
    assert.equal(r.status, 302, 'đã đăng nhập thì không vào trang đăng nhập');
    console.info('  ✔ Đăng ký: validate, CSRF, bcrypt cost 10, tự đăng nhập');

    r = await b.post('/logout', {});
    assert.equal(r.status, 302);
    r = await b.req('/');
    assert.doesNotMatch(r.html, /Người Thử/);

    // Email trùng.
    r = await new Browser().post('/register', {
      full_name: 'Khác',
      email: EMAIL.toUpperCase(),
      password: 'matkhau123',
      password_confirm: 'matkhau123',
    });
    assert.equal(r.status, 409);
    assert.match(r.html, /Email này đã được đăng ký/);
    console.info('  ✔ Đăng xuất; email trùng (không phân biệt hoa thường) bị từ chối');

    // Đăng nhập: sai → cùng một thông báo; đúng → quay lại trang đang xem trước đó.
    const c = new Browser();
    r = await c.post('/login', { email: 'khong-co@test.local', password: 'x' });
    assert.equal(r.status, 401);
    assert.match(r.html, /Email hoặc mật khẩu không đúng/);
    c.cookies.clear();
    r = await c.post('/login', { email: EMAIL, password: 'matkhau123' });
    assert.equal(r.status, 302);
    assert.equal(r.location, '/'); // trang cần đăng nhập (requireLogin) ghi returnTo thì quay về đó
    console.info('  ✔ Đăng nhập: thông báo chung khi sai, đúng thì vào được');

    // Khoá tạm sau 5 lần sai (gọi thẳng service để không vướng giới hạn 5 request/15 phút theo IP).
    const auth = require('../../src/modules/auth/auth.service');
    for (let i = 0; i < 4; i += 1) {
      await assert.rejects(auth.login({ email: EMAIL, password: 'sai' }), { code: 'UNAUTHORIZED' });
    }
    await assert.rejects(auth.login({ email: EMAIL, password: 'sai' }), /tạm khoá 15 phút/);
    await assert.rejects(auth.login({ email: EMAIL, password: 'matkhau123' }), /Thử lại sau \d+ phút/);
    console.info('  ✔ Sai 5 lần → khoá tạm 15 phút, đúng mật khẩu cũng chưa vào được');

    // Quên mật khẩu → token dùng 1 lần → đổi mật khẩu → mở khoá.
    mailer.sentInDev.length = 0;
    await auth.requestPasswordReset(EMAIL);
    await auth.requestPasswordReset('khong-co@test.local'); // không lỗi, không gửi
    assert.equal(mailer.sentInDev.length, 1);
    const link = mailer.sentInDev[0].html.match(/\/reset-password\/([a-f0-9]{64})/)[1];
    const stored = await db.one('SELECT token_hash FROM password_resets WHERE user_id = ?', [user.id]);
    assert.notEqual(stored.token_hash, link, 'DB chỉ lưu hash của token');
    const d = new Browser();
    r = await d.req(`/reset-password/${'0'.repeat(64)}`);
    assert.equal(r.status, 404);
    r = await d.post(`/reset-password/${link}`, { password: 'moi12345', password_confirm: 'moi12345' });
    assert.equal(r.status, 302);
    assert.equal(r.location, '/login');
    r = await d.req(`/reset-password/${link}`);
    assert.equal(r.status, 404, 'token chỉ dùng một lần');
    const logged = await auth.login({ email: EMAIL, password: 'moi12345' });
    assert.equal(logged.email, EMAIL);
    r = await new Browser().post('/forgot-password', { email: 'ai-do@test.local' });
    assert.match(r.html, /Nếu email/);
    console.info('  ✔ Quên mật khẩu: token 32 byte lưu SHA-256, dùng 1 lần, đổi mật khẩu xong mở khoá');

    // Tài khoản BTC: session có organizer_id.
    const org = await auth.buildSessionUser(4);
    assert.equal(org.role, 'organizer');
    assert.equal(org.organizer_id, 1);
    console.info('  ✔ Session BTC có organizer_id của hồ sơ đã duyệt');
    console.info('Tất cả kiểm thử đều qua.');
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

main()
  .catch((err) => {
    console.error(`✘ ${err.stack}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.query('DELETE FROM users WHERE email = ?', [EMAIL]).catch(() => {});
    // Kho session MySQL giữ bộ hẹn giờ dọn session hết hạn nên tiến trình không tự thoát.
    process.exit(process.exitCode || 0);
  });
