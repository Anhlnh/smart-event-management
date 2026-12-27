#!/usr/bin/env node
// Người dùng cố tình nhập sai: npm run test:input trên MySQL thử đã nạp seed.
// Mỗi trường hợp phải bị từ chối bằng lỗi 4xx có thông báo tiếng Việt, không bao giờ là lỗi 500, và không ghi gì vào CSDL.
const assert = require('node:assert/strict');
const db = require('../../src/config/db');
const { Browser, startApp } = require('./_browser');

const HEART = '\u2764\uFE0F'; // "❤️" là 2 ký tự trong MySQL nhưng nhiều thư viện chỉ đếm 1
const stamp = Date.now();
const long = (n, c = 'a') => c.repeat(n);

const INFO = {
  title: 'Sự kiện thử dữ liệu sai',
  category_id: 1,
  mode: 'online',
  online_url: 'https://meet.example.com/thu',
  start_at: '2027-06-01T08:00',
  end_at: '2027-06-01T11:00',
};
const TICKET = { name: 'Vé thường', price: 0, quantity: 10, max_per_user: 2 };

async function main() {
  const app = startApp();
  const failures = [];
  let total = 0;
  const check = (label, r, allowed = [400, 403, 404, 409, 413]) => {
    total += 1;
    if (!allowed.includes(r.status)) failures.push(`${label} → ${r.status}`);
    else if (r.status >= 400 && r.data && !(r.data.error && r.data.error.message))
      failures.push(`${label} → thiếu thông báo lỗi`);
  };
  const cleanup = [];
  try {
    const org = new Browser(app.base);
    await org.login('organizer@sems.local');
    const admin = new Browser(app.base);
    await admin.login('admin@sems.local');
    const user = new Browser(app.base);
    await user.login('attendee@sems.local');
    const guest = new Browser(app.base);

    // ---- Tạo sự kiện (bước 1) ----
    const before = await db.one('SELECT COUNT(*) AS n FROM events');
    const badInfo = {
      'tên chỉ có khoảng trắng': { title: '      ' },
      'tên 201 ký tự': { title: long(201) },
      'tên 200 biểu tượng cảm xúc ghép': { title: HEART.repeat(200) },
      'tên là mảng': { title: ['Sự kiện một', 'Sự kiện hai'] },
      'tên là object': { title: { a: 'Sự kiện một' } },
      'tóm tắt 301 ký tự': { summary: long(301) },
      'tóm tắt 300 biểu tượng ghép': { summary: HEART.repeat(300) },
      'tóm tắt là mảng': { summary: ['a', 'b'] },
      'mô tả vượt 65.535 byte': { description: '😀'.repeat(19000) },
      'link dài 800 ký tự': { online_url: 'https://meet.example.com/' + long(800) },
      'link javascript': { online_url: 'javascript:alert(1)' },
      'danh mục không tồn tại': { category_id: 999999 },
      'danh mục số khổng lồ': { category_id: '99999999999999999999999' },
      'danh mục là mảng': { category_id: [1, 2] },
      'hình thức lạ': { mode: 'vr' },
      'giờ kết thúc trước giờ bắt đầu': { end_at: '2027-05-01T08:00' },
      'ngày 31/02': { start_at: '2027-02-31T08:00', end_at: '2027-03-05T08:00' },
      'ngày dạng tuần ISO': { start_at: '2027-W10-1', end_at: '2027-W11-1' },
      'năm 0001': { start_at: '0001-01-01T08:00', end_at: '0001-01-02T08:00' },
      'năm 9999': { start_at: '9999-01-01T08:00', end_at: '9999-01-02T08:00' },
      'đã qua': { start_at: '2020-01-01T08:00', end_at: '2020-01-01T10:00' },
      'kéo dài 50 năm': { end_at: '2077-06-01T08:00' },
      'giờ là mảng': { start_at: ['2027-06-01T08:00', '2027-06-02T08:00'] },
    };
    for (const [label, patch] of Object.entries(badInfo)) {
      check(`Tạo sự kiện, ${label}`, await org.api('POST', '/api/organizer/events', { ...INFO, ...patch }));
    }
    const after = await db.one('SELECT COUNT(*) AS n FROM events');
    if (after.n !== before.n) failures.push(`Tạo sự kiện sai vẫn ghi ${after.n - before.n} dòng`);

    // ---- Các bước sau của form ----
    const made = await org.api('POST', '/api/organizer/events', INFO);
    assert.ok(made.status < 300, JSON.stringify(made.data));
    const tmp = made.data.data.event.id;
    cleanup.push(tmp);
    const url = `/api/organizer/events/${tmp}`;
    const SESSION = { title: 'Khai mạc', start_at: '2027-06-01T08:00', end_at: '2027-06-01T09:00' };
    const badSessions = {
      'ngoài giờ sự kiện': { start_at: '2027-06-02T08:00', end_at: '2027-06-02T09:00' },
      'kết thúc trước bắt đầu': { end_at: '2027-06-01T07:00' },
      'tên là mảng': { title: ['a', 'b'] },
      'tên 200 biểu tượng ghép': { title: HEART.repeat(200) },
      'phòng 100 biểu tượng ghép': { room: HEART.repeat(100) },
      'ngày dạng tuần ISO': { start_at: '2027-W22-2', end_at: '2027-W22-3' },
    };
    for (const [label, patch] of Object.entries(badSessions)) {
      check(
        `Lịch trình, ${label}`,
        await org.api('PUT', url, { step: 'sessions', sessions: [{ ...SESSION, ...patch }] }),
      );
    }
    const badTickets = {
      'giá âm': { price: -1 },
      'giá lẻ': { price: 1000.5 },
      'giá 10 tỉ': { price: 1e10 },
      'giá 500đ': { price: 500 },
      'số lượng 0': { quantity: 0 },
      'số lượng 1 triệu': { quantity: 1000000 },
      'mỗi người 6 vé': { max_per_user: 6 },
      'tên là mảng': { name: ['a', 'b'] },
      'tên 100 biểu tượng ghép': { name: HEART.repeat(100) },
      'hạn bán trước lúc mở bán': { sale_start_at: '2027-05-02T08:00', sale_end_at: '2027-05-01T08:00' },
      'bán vé sau khi sự kiện kết thúc': { sale_end_at: '2027-07-01T08:00' },
      'mở bán ngày dạng tuần': { sale_start_at: '2027-W10-1' },
      'số lượng là mảng': { quantity: [5, 6] },
    };
    for (const [label, patch] of Object.entries(badTickets)) {
      check(`Loại vé, ${label}`, await org.api('PUT', url, { step: 'tickets', tickets: [{ ...TICKET, ...patch }] }));
    }
    check(
      'Loại vé, hai loại trùng tên',
      await org.api('PUT', url, { step: 'tickets', tickets: [TICKET, { ...TICKET, name: 'VÉ THƯỜNG ' }] }),
    );
    const okSession = await org.api('PUT', url, { step: 'sessions', sessions: [SESSION] });
    assert.equal(okSession.status, 200);
    check(
      'Rút ngắn sự kiện còn 30 phút khi đang có phiên một tiếng',
      await org.api('PUT', url, { step: 'info', ...INFO, start_at: '2027-06-01T10:00', end_at: '2027-06-01T10:30' }),
    );
    const moved = await org.api('PUT', url, {
      step: 'info',
      ...INFO,
      start_at: '2027-06-08T08:00',
      end_at: '2027-06-08T11:00',
    });
    assert.equal(moved.status, 200, JSON.stringify(moved.data));
    assert.equal(moved.data.data.sessions[0].start_at, '2027-06-08T08:00', 'dời sự kiện một tuần thì phiên dời theo');

    // Đổi tên hai loại vé cho nhau không phải là trùng tên.
    const two = await org.api('PUT', url, { step: 'tickets', tickets: [TICKET, { ...TICKET, name: 'Vé VIP' }] });
    assert.equal(two.status, 200, JSON.stringify(two.data));
    const swapped = two.data.data.tickets.map((t) => ({ ...t, name: t.name === 'Vé VIP' ? 'Vé thường' : 'Vé VIP' }));
    const swap = await org.api('PUT', url, { step: 'tickets', tickets: swapped });
    assert.equal(swap.status, 200, JSON.stringify(swap.data));

    // ---- Diễn giả, hồ sơ BTC, Q&A, thông báo ----
    for (const [label, body] of Object.entries({
      'tên là mảng': { full_name: ['Nguyễn A', 'Trần B'] },
      'tên 100 biểu tượng ghép': { full_name: HEART.repeat(100) },
      'giới thiệu là object': { full_name: 'Nguyễn A', bio: { x: 1 } },
      'chức danh 151 ký tự': { full_name: 'Nguyễn A', title: long(151) },
    }))
      check(`Diễn giả, ${label}`, await org.api('POST', '/api/organizer/speakers', body));
    const own = await db.one("SELECT id FROM events WHERE organizer_id = 1 AND status = 'published' LIMIT 1");
    for (const [label, title] of Object.entries({
      'tiêu đề là mảng': ['Hỏi', 'Đáp'],
      'tiêu đề 200 biểu tượng ghép': HEART.repeat(200),
      'tiêu đề rỗng': '   ',
    }))
      check(`Mở Q&A, ${label}`, await org.api('POST', '/api/organizer/qa-sessions', { event_id: own.id, title }));

    // ---- Tài khoản ----
    const reg = (patch) => ({
      full_name: 'Người Thử',
      email: `bad-${stamp}@sems.local`,
      password: 'Demo@123',
      password_confirm: 'Demo@123',
      ...patch,
    });
    for (const [label, patch] of Object.entries({
      'tên trắng': { full_name: '    ' },
      'tên 100 biểu tượng ghép': { full_name: HEART.repeat(100) },
      'email thiếu tên miền': { email: 'abc@' },
      'email có khoảng trắng': { email: 'a b@c.vn' },
      'email 300 ký tự': { email: long(300) + '@a.vn' },
      'mật khẩu ngắn': { password: 'a1', password_confirm: 'a1' },
      'mật khẩu quá 72 byte': { password: 'ề'.repeat(40) + '1a', password_confirm: 'ề'.repeat(40) + '1a' },
      'mật khẩu nhập lại khác': { password_confirm: 'Demo@124' },
    }))
      check(`Đăng ký, ${label}`, await guest.post('/register', reg(patch)));
    const repeated = async (b, path, pairs) => {
      const _csrf = await b.csrf(path);
      return b.req(path, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams([...pairs, ['_csrf', _csrf]]).toString(),
      });
    };
    check(
      'Đăng ký, gửi hai ô mật khẩu',
      await repeated(guest, '/register', [
        ['full_name', 'Người Thử'],
        ['email', `bad2-${stamp}@sems.local`],
        ['password', 'Demo@123'],
        ['password', 'Demo@124'],
        ['password_confirm', 'Demo@123'],
      ]),
    );
    check(
      'Đăng ký, gửi hai ô họ tên',
      await repeated(guest, '/register', [
        ['full_name', 'Người A'],
        ['full_name', 'Người B'],
        ['email', `bad3-${stamp}@sems.local`],
        ['password', 'Demo@123'],
        ['password_confirm', 'Demo@123'],
      ]),
    );
    check(
      'Đăng nhập, gửi hai ô mật khẩu',
      await repeated(new Browser(app.base), '/login', [
        ['email', 'attendee@sems.local'],
        ['password', 'Demo@123'],
        ['password', 'x'],
      ]),
      [400, 401, 422],
    );
    for (const [label, form] of Object.entries({
      'tên 100 biểu tượng ghép': { full_name: HEART.repeat(100), phone: '' },
      'SĐT toàn dấu chấm': { full_name: 'Nguyễn Văn Sinh Viên', phone: '..........' },
      'SĐT là chữ': { full_name: 'Nguyễn Văn Sinh Viên', phone: 'khongcoso1' },
      'SĐT 3 chữ số': { full_name: 'Nguyễn Văn Sinh Viên', phone: '1 . - . - 23' },
    }))
      check(`Hồ sơ, ${label}`, await user.post('/me/profile', form));

    // ---- Vé, phản hồi, bình luận ----
    const tt = await db.one(
      `SELECT tt.id, e.id AS event_id FROM ticket_types tt JOIN events e ON e.id = tt.event_id
        WHERE e.status = 'published' AND e.start_at > NOW() LIMIT 1`,
    );
    for (const [label, body] of Object.entries({
      'số lượng 0': { quantity: 0 },
      'số lượng -1': { quantity: -1 },
      'số lượng 6': { quantity: 6 },
      'số lượng 1.5': { quantity: 1.5 },
      'số lượng chữ': { quantity: 'hai' },
      'số lượng là mảng': { quantity: [1, 2] },
      'loại vé không tồn tại': { ticket_type_id: 99999999 },
      'loại vé khổng lồ': { ticket_type_id: '99999999999999999999999' },
      'loại vé là mảng': { ticket_type_id: [tt.id, tt.id] },
    }))
      check(
        `Đặt vé, ${label}`,
        await user.api('POST', '/api/tickets/register', { ticket_type_id: tt.id, quantity: 1, ...body }),
      );
    for (const [label, body] of Object.entries({
      '0 sao': { rating: 0 },
      '6 sao': { rating: 6 },
      '4.5 sao': { rating: 4.5 },
      'chưa check-in': { rating: 5 },
      'nhận xét 2001 ký tự': { rating: 5, comment: long(2001) },
      'nhận xét là mảng': { rating: 5, comment: ['a', 'b'] },
    }))
      check(`Phản hồi, ${label}`, await user.api('POST', `/api/events/${tt.event_id}/feedback`, body));
    const vid = await db.one("SELECT id FROM videos WHERE visibility = 'public' AND is_hidden = 0 LIMIT 1");
    for (const [label, body] of Object.entries({
      rỗng: { content: '  ' },
      '1001 ký tự': { content: long(1001) },
      '1000 biểu tượng ghép': { content: HEART.repeat(1000) },
      'mốc giây âm': { content: 'hay', at_seconds: -5 },
      'mốc giây là mảng': { content: 'hay', at_seconds: [1, 2] },
      'nội dung là mảng': { content: ['a', 'b'] },
    }))
      check(`Bình luận, ${label}`, await user.api('POST', `/api/videos/${vid.id}/comments`, body));

    // ---- Quản trị ----
    for (const [label, body] of Object.entries({
      'tên là mảng': { name: ['a', 'b'] },
      'tên 80 biểu tượng ghép': { name: HEART.repeat(80) },
      'trùng tên danh mục có sẵn': { name: 'Công nghệ', slug: `khac-${stamp}` },
      'thứ tự -5': { name: `Thử ${stamp}`, sort_order: -5 },
    }))
      check(`Danh mục, ${label}`, await admin.api('POST', '/api/admin/categories', body));
    for (const [label, body] of Object.entries({
      'nội dung vượt 65.535 byte': { title: 'a', content: '😀'.repeat(19000) },
      'tiêu đề là mảng': { title: ['a', 'b'], content: 'c' },
      'tiêu đề 200 biểu tượng ghép': { title: HEART.repeat(200), content: 'c' },
    }))
      check(`Kho tri thức, ${label}`, await admin.api('POST', '/api/admin/kb', body));
    for (const path of [
      '/events?page=99999999999999999999',
      '/events?category[]=a&category[]=b',
      '/events?q=%00',
      '/events/%00',
      '/videos/99999999999999999999',
      '/api/search?q=' + long(301),
      '/api/search?q=a&q=b',
    ])
      check(`GET ${path.slice(0, 50)}`, await guest.req(path), [200, 302, 400, 404]);
  } finally {
    if (cleanup.length) await db.query('DELETE FROM events WHERE id IN (?)', [cleanup]);
    await db.query('DELETE FROM users WHERE email LIKE ?', [`bad%-${stamp}@sems.local`]);
    app.close();
  }
  if (failures.length) {
    console.error(`${failures.length}/${total} trường hợp chưa bị chặn đúng cách:\n- ${failures.join('\n- ')}`);
    process.exitCode = 1;
  } else console.info(`✔ ${total}/${total} dữ liệu nhập sai đều bị từ chối đúng cách`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => process.exit(process.exitCode || 0));
