// P5.07 — mô phỏng mã trùng và các thao tác trên màn hình O06, không cần DB hoặc camera.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

Object.assign(process.env, {
  SESSION_SECRET: randomUUID(),
  DB_HOST: '127.0.0.1',
  DB_USER: 'offline',
  DB_NAME: 'offline',
  SMTP_HOST: '',
  CLOUDINARY_CLOUD_NAME: '',
  AI_SERVICE_URL: '',
});
const db = require('../../src/config/db');
const { checkin } = require('../../src/modules/organizer/organizer.service');
const script = new vm.Script(readFileSync(path.join(__dirname, '../../public/js/pages/organizer-checkin.js'), 'utf8'));

test('Mã ngắn trùng hai vé của sự kiện thì yêu cầu nhập thêm, không chọn vé đầu tiên', async (t) => {
  t.mock.method(db, 'one', async () => ({ id: 12 }));
  const read = t.mock.method(db, 'query', async () => [
    { qr_token: 'abcdef12'.padEnd(64, '0') },
    { qr_token: 'abcdef12'.padEnd(64, '1') },
  ]);
  const proc = t.mock.method(db, 'callProc', async () => []);
  await assert.rejects(checkin(3, 1, { event_id: 12, qr_token: 'ABCDEF12', method: 'manual' }), {
    code: 'CONFLICT',
    status: 409,
    message: /trùng nhiều vé/,
  });
  const [sql, params] = read.mock.calls[0].arguments;
  assert.match(sql, /WHERE event_id = \? AND qr_token LIKE \? LIMIT 2/i);
  assert.deepEqual(params, [12, 'abcdef12%']);
  assert.equal(proc.mock.callCount(), 0);
});

test('Không tra mã vé khi sự kiện không thuộc ban tổ chức', async (t) => {
  t.mock.method(db, 'one', async () => null);
  const read = t.mock.method(db, 'query', async () => []);
  const proc = t.mock.method(db, 'callProc', async () => []);
  await assert.rejects(checkin(3, 1, { event_id: 12, qr_token: 'abcdef12', method: 'manual' }), {
    code: 'NOT_FOUND',
  });
  assert.equal(read.mock.callCount(), 0);
  assert.equal(proc.mock.callCount(), 0);
});

function page(post) {
  const fields = new Map();
  function $(selector) {
    if (!fields.has(selector)) {
      const field = {
        on(name, handler) {
          this[name] = handler;
        },
        prop(name, value) {
          this[name] = value;
        },
        text(value) {
          this.label = value;
        },
      };
      // Các thao tác trang trí và nhật ký của jQuery không thay đổi dữ liệu form.
      for (const name of [
        'attr',
        'find',
        'remove',
        'addClass',
        'removeClass',
        'append',
        'prependTo',
        'children',
        'slice',
      ]) {
        field[name] = () => field;
      }
      fields.set(selector, field);
    }
    return fields.get(selector);
  }
  const document = {
    getElementById: () => ({ dataset: { eventId: '12' } }),
    createTextNode: (text) => text,
  };
  let scan;
  class Html5Qrcode {
    start(camera, config, onScan) {
      scan = onScan;
    }
  }
  const input = { value: 'abcdef12', focus() {} };
  const form = $('#manualForm');
  form.elements = { qr_token: input };
  script.runInNewContext({ jQuery: $, document, window: { Html5Qrcode }, api: { post } });
  return {
    input,
    button: $('#manualForm [type="submit"]'),
    detail: $('#ciDetail'),
    count: $('#ciCount'),
    submit: () => form.submit({ preventDefault() {} }),
    start: () => $('#scanStart').click(),
    scan: (text) => scan(text),
  };
}

const accepted = {
  attendee_name: 'An',
  ticket_type: 'Vé thường',
  checked_in_at: '2026-12-25 08:00:00',
  checked_in_count: 1,
  total: 2,
};

test('Nhập tay giữ mã khi lỗi, cho phép thử lại ngay và chỉ xoá mã đã được nhận', async () => {
  const calls = [];
  const view = page(async (url, body) => {
    calls.push({ url, ...body });
    if (calls.length === 1) throw new Error('Mất kết nối');
    return accepted;
  });
  await view.submit();
  assert.equal(view.detail.label, 'Mất kết nối');
  assert.equal(view.input.value, 'abcdef12');
  assert.equal(view.button.disabled, false);
  await view.submit();
  const request = { url: '/api/organizer/checkin', event_id: 12, qr_token: 'abcdef12', method: 'manual' };
  assert.deepEqual(calls, [request, request]);
  assert.equal(view.count.label, 1);
  assert.equal(view.input.value, '');
});

test('Khi đang chờ, không gửi lặp và không xoá mã tiếp theo người trực đã nhập', async (t) => {
  const pending = Promise.withResolvers();
  const post = t.mock.fn(() => pending.promise);
  const view = page(post);
  const first = view.submit();
  assert.equal(view.button.disabled, true);
  view.input.value = 'bbbbbbbb';
  await view.submit();
  assert.equal(post.mock.callCount(), 1);
  pending.resolve(accepted);
  await first;
  assert.equal(view.button.disabled, false);
  assert.equal(view.input.value, 'bbbbbbbb');
});

test('Camera đọc liên tiếp cùng QR chỉ gửi một lần, QR kế tiếp vẫn được nhận', async (t) => {
  const post = t.mock.fn(async () => accepted);
  const view = page(post);
  await view.start();
  await view.scan('a'.repeat(64));
  await view.scan('a'.repeat(64));
  await view.scan('b'.repeat(64));
  assert.equal(post.mock.callCount(), 2);
  assert.equal(post.mock.calls[0].arguments[1].method, 'qr');
  assert.equal(post.mock.calls[1].arguments[1].qr_token, 'b'.repeat(64));
  assert.equal(view.input.value, 'abcdef12');
});
