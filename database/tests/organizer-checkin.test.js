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

function page(post, hardware = {}) {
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
        'toggleClass',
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
    getElementById: (id) => (id === 'ciResult' ? hardware.result : { dataset: { eventId: '12' } }),
    createTextNode: (text) => text,
    addEventListener(name, handler) {
      this[name] = handler;
    },
    querySelector: () => hardware.video,
  };
  let scan;
  class Html5Qrcode {
    start(camera, config, onScan) {
      scan = onScan;
      return hardware.start?.(camera, config);
    }
    stop() {
      return hardware.stop?.();
    }
    scanFile(file, showImage) {
      return hardware.scanFile(file, showImage);
    }
  }
  const window = {
    Html5Qrcode,
    isSecureContext: true,
    matchMedia: () => ({ matches: false }),
    navigator: { mediaDevices: { getUserMedia() {} } },
    addEventListener(name, handler) {
      this[name] = handler;
    },
    ...hardware.window,
  };
  const input = { value: 'abcdef12', focus() {} };
  const form = $('#manualForm');
  form.elements = { qr_token: input };
  script.runInNewContext({ jQuery: $, document, window, api: { post }, Date });
  return {
    input,
    button: $('#manualForm [type="submit"]'),
    detail: $('#ciDetail'),
    count: $('#ciCount'),
    hint: $('#scanHint'),
    title: $('#ciTitle'),
    imageButton: $('#scanImage'),
    submit: () => form.submit({ preventDefault() {} }),
    start: () => $('#scanStart').click(),
    stop: () => $('#scanStop').click(),
    hide: () => {
      document.hidden = true;
      document.visibilitychange();
    },
    leave: () => window.pagehide(),
    image: (file) => $('#scanFile').change.call({ files: [file] }),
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

test('Giữ vé trong khung không ghi đè kết quả, đưa vé trở lại sau 3 giây thì kiểm tra lại', async (t) => {
  let now = 10000;
  t.mock.method(Date, 'now', () => now);
  const post = t.mock.fn(async () => {
    if (post.mock.callCount()) throw new Error('Vé đã check-in');
    return accepted;
  });
  const view = page(post);
  await view.start();
  const code = 'a'.repeat(64);
  for (let frame = 0; frame < 12; frame++) {
    await view.scan(code);
    now += 500;
  }
  assert.equal(post.mock.callCount(), 1);
  assert.equal(view.title.label, 'Hợp lệ: An');
  now += 3000;
  await view.scan(code);
  assert.equal(post.mock.callCount(), 2);
  assert.equal(view.detail.label, 'Vé đã check-in');
  assert.equal(view.count.label, 1);
});

test('Bật lại camera cho phép quét lại ngay cả khi chưa hết thời gian lọc mã trùng', async (t) => {
  const post = t.mock.fn(async () => accepted);
  const view = page(post);
  await view.start();
  await view.scan('b'.repeat(64));
  await view.stop();
  await view.start();
  await view.scan('b'.repeat(64));
  assert.equal(post.mock.callCount(), 2);
});

test('Chỉ đưa kết quả vào tầm nhìn một lần khi mở camera trên màn hình nhỏ', async (t) => {
  for (const mobile of [true, false]) {
    const scrollIntoView = t.mock.fn();
    const view = page(async () => accepted, {
      result: { scrollIntoView },
      window: { matchMedia: () => ({ matches: mobile }) },
    });
    await view.start();
    await view.scan('a'.repeat(64));
    await view.scan('b'.repeat(64));
    assert.equal(scrollIntoView.mock.callCount(), mobile ? 1 : 0);
    assert.equal(view.count.label, 1);
  }
});

test('Mở camera lỗi sau khi đã có luồng video vẫn trả lại camera cho thiết bị', async (t) => {
  const stop = t.mock.fn();
  const view = page(t.mock.fn(), {
    start: async () => {
      throw new Error('Không khởi tạo được khung quét');
    },
    video: { srcObject: { getTracks: () => [{ stop }] } },
  });
  await view.start();
  assert.equal(stop.mock.callCount(), 1);
  assert.equal(view.imageButton.disabled, false);
  assert.match(view.hint.label, /Không mở được camera/);
});

test('Không mở hai camera và tắt ngay khi quay lại từ hộp thoại quyền sau khi ẩn trang', async (t) => {
  const permission = Promise.withResolvers();
  const start = t.mock.fn(() => permission.promise);
  const stop = t.mock.fn(async () => {});
  const post = t.mock.fn(async () => accepted);
  const view = page(post, { start, stop });
  const opening = view.start();
  await view.start();
  assert.equal(start.mock.callCount(), 1);
  assert.equal(view.imageButton.disabled, true);
  const [, config] = start.mock.calls[0].arguments;
  const box = config.qrbox(286, 161);
  assert.ok(box.width === box.height && box.height <= 161);
  view.hide();
  await view.leave();
  permission.resolve();
  await opening;
  await view.scan('a'.repeat(64));
  assert.equal(post.mock.callCount(), 0);
  assert.equal(stop.mock.callCount(), 1);
  assert.equal(view.imageButton.disabled, false);
});

test('Tắt camera chặn kết quả cũ, trả luồng video ngay cả khi thư viện báo lỗi', async (t) => {
  const post = t.mock.fn(async () => accepted);
  const stopTrack = t.mock.fn();
  const view = page(post, {
    stop: async () => {
      throw new Error('Camera lỗi');
    },
    video: { srcObject: { getTracks: () => [{ stop: stopTrack }] } },
  });
  await view.start();
  await view.scan('https://example.invalid/');
  await view.scan('a'.repeat(16));
  assert.equal(view.title.label, 'Mã QR không hợp lệ');
  await view.stop();
  await view.scan('a'.repeat(64));
  assert.equal(stopTrack.mock.callCount(), 1);
  assert.equal(post.mock.callCount(), 0);
  await view.start();
  await view.leave();
  assert.equal(stopTrack.mock.callCount(), 2);
});

test('Thiếu HTTPS, không tải được thư viện hoặc từ chối camera vẫn cho nhập mã tay', async (t) => {
  for (const [hardware, hint] of [
    [{ window: { isSecureContext: false } }, /HTTPS/],
    [{ window: { Html5Qrcode: undefined } }, /thư viện/],
    [{ start: () => Promise.reject(new Error('NotAllowedError')) }, /quyền truy cập/],
  ]) {
    const post = t.mock.fn(async () => accepted);
    const view = page(post, hardware);
    await view.start();
    assert.match(view.hint.label, hint);
    await view.submit();
    assert.equal(post.mock.calls[0].arguments[1].method, 'manual');
  }
});

test('Đọc ảnh tại chỗ, chặn ảnh lỗi và chỉ gửi mã vé khi camera đã tắt', async (t) => {
  const post = t.mock.fn(async () => accepted);
  const scanFile = t.mock.fn(async (file) => {
    if (!file.code) throw new Error('Không đọc được');
    return file.code;
  });
  const view = page(post, { scanFile });
  await view.start();
  await view.image({ code: 'a'.repeat(64) });
  assert.equal(scanFile.mock.callCount(), 0);
  await view.stop();
  await view.image({});
  assert.equal(view.title.label, 'Không đọc được ảnh QR');
  await view.image({ code: 'https://example.invalid/' });
  assert.equal(post.mock.callCount(), 0);
  const file = { code: 'C'.repeat(64), name: 've.png' };
  await view.image(file);
  assert.deepEqual(scanFile.mock.calls.at(-1).arguments, [file, false]);
  assert.equal(post.mock.callCount(), 1);
  assert.deepEqual({ ...post.mock.calls[0].arguments[1] }, { event_id: 12, qr_token: 'c'.repeat(64), method: 'qr' });
  assert.equal(view.count.label, 1);
  assert.equal(view.imageButton.disabled, false);
});
