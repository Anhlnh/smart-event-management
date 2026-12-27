// P4.06 — kiểm tra hai kênh báo vé, không kết nối SMTP hay MySQL.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');

Object.assign(process.env, {
  SESSION_SECRET: randomUUID(),
  DB_HOST: '127.0.0.1',
  DB_USER: 'offline',
  DB_NAME: 'offline',
  SMTP_HOST: '',
});
const db = require('../../src/config/db');
const notify = require('../../src/services/notify');
const mailer = require('../../src/services/mailer');
const { buildIcs, deliverTickets } = require('../../src/modules/tickets/tickets.service');

const ticket = {
  id: 42,
  user_id: 7,
  email: 'test@example.invalid',
  full_name: 'An',
  ticket_type: 'Thường',
  order_code: 'TEST42',
  title: 'Hội thảo',
  slug: 'hoi-thao',
  mode: 'online',
  online_url: 'https://example.invalid/join',
  start_at: '2026-12-24 19:00:00',
  end_at: '2026-12-24 20:30:00',
  qr_token: 'a'.repeat(64),
};

test('Lịch tiếng Việt giữ nguyên ký tự khi gấp dòng, đúng giờ Việt Nam và nhắc trước một giờ', () => {
  const title = 'Ngày hội sinh viên 🎫 '.repeat(7);
  const ics = buildIcs(
    {
      ...ticket,
      title: title + 'Đất, nước; kỹ năng\r\nPhần 2\rPhần 3',
      mode: 'offline',
      venue: 'Hội trường A',
      address: 'TP. Hồ Chí Minh',
      start_at: '2027-01-01 06:30:00',
      end_at: '2027-01-01 09:00:00',
    },
    ticket.order_code,
  );
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  assert.ok(
    ics.split('\r\n').every((line) => Buffer.byteLength(line) <= 75),
    'tối đa 75 byte mỗi dòng',
  );
  const lines = ics.replace(/\r\n /g, '').split('\r\n');
  assert.ok(lines.includes('SUMMARY:' + title + 'Đất\\, nước\\; kỹ năng\\nPhần 2\\nPhần 3'));
  assert.ok(lines.includes('LOCATION:Hội trường A\\, TP. Hồ Chí Minh'));
  assert.ok(lines.includes('DTSTART:20261231T233000Z'));
  assert.ok(lines.includes('DTEND:20270101T020000Z'));
  assert.ok(lines.includes('TRIGGER:-PT1H'));
});

function setup(t, rows = [ticket]) {
  t.mock.method(db, 'query', async () => rows);
  const web = t.mock.method(notify, 'send', async () => ({}));
  const log = t.mock.method(console, 'error', () => {});
  return { web, log };
}

test('Thông báo vé có ngay cả khi SMTP chưa phản hồi và sau đó gửi lỗi', async (t) => {
  const { web, log } = setup(t);
  const mail = Promise.withResolvers();
  const started = Promise.withResolvers();
  t.mock.method(mailer, 'sendMail', () => {
    started.resolve();
    return mail.promise;
  });
  const delivery = deliverTickets(1);
  await started.promise;
  assert.equal(web.mock.callCount(), 1);
  const [userId, change] = web.mock.calls[0].arguments;
  assert.equal(userId, 7);
  assert.equal(change.link, '/me/tickets/42');
  assert.doesNotMatch(change.body, /đã gửi/i);
  mail.reject(new Error('Lỗi SMTP'));
  assert.equal((await delivery).sent, false);
  assert.equal(log.mock.callCount(), 1);
  assert.equal(web.mock.callCount(), 1);
});

test('Lỗi thông báo web không làm sai kết quả gửi email có mã QR và lịch', async (t) => {
  const { web, log } = setup(t);
  web.mock.mockImplementation(async () => {
    throw new Error('Không ghi được thông báo');
  });
  const mail = t.mock.method(mailer, 'sendMail', async () => ({ messageId: 'test' }));
  assert.deepEqual(await deliverTickets(1), { sent: true, tickets: 1 });
  const [{ attachments }] = mail.mock.calls[0].arguments;
  assert.equal(attachments[0].cid, 'qr-42@sems');
  assert.match(attachments[1].content, /DTSTART:20261224T120000Z/);
  assert.equal(log.mock.callCount(), 1);
});

test('Bản xem trước có liên kết tới vé và file lịch, không được tính là gửi thật', async (t) => {
  setup(t);
  assert.deepEqual(await deliverTickets(1), { sent: false, preview: true, tickets: 1 });
  const preview = mailer.sentInDev.at(-1);
  assert.match(preview.html, /\/me\/tickets\/42/);
  assert.match(preview.html, /đường dẫn tham gia trực tuyến/);
  assert.doesNotMatch(preview.html, /example\.invalid\/join/);
  assert.deepEqual(preview.attachments, ['ve-1-TEST42.png', 'hoi-thao.ics']);
});

test('Không còn vé hợp lệ thì bỏ qua cả hai kênh', async (t) => {
  const { web } = setup(t, []);
  const mail = t.mock.method(mailer, 'sendMail', async () => ({}));
  assert.deepEqual(await deliverTickets(1), { sent: false });
  assert.equal(web.mock.callCount(), 0);
  assert.equal(mail.mock.callCount(), 0);
});
