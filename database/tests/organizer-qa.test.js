// P5.10 — chạy JS màn hình MC với Socket.IO và các yêu cầu HTTP giả lập.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ejs = require('ejs');

const read = (file) => readFileSync(path.join(__dirname, '../..', file), 'utf8');
const script = new vm.Script(read('public/js/pages/organizer-qa.js'));
const template = read('views/pages/organizer/qa-mc.ejs');
const question = { id: 42, status: 'open', content: 'Khi nào có kết quả?', display_name: 'Lan', vote_count: 2 };

function page() {
  const elements = new Map();
  const joins = [];
  const listeners = {};
  const notices = [];
  const api = {};
  const ui = {
    confirm: async () => true,
    toast: (message) => notices.push(message),
    setLoading(button, state) {
      button.disabled = state;
    },
  };
  const node = () => ({
    dataset: {},
    children: [],
    setAttribute() {},
    append(...args) {
      this.children.push(...args.flat());
    },
    empty() {
      this.children = [];
      return this;
    },
    attr(key, value) {
      if (value === undefined) return this[key];
      this[key] = value;
      return this;
    },
    prop(key, value) {
      this[key] = value;
    },
    text(value) {
      this.textContent = value;
    },
    on(event, ...args) {
      this[event] = args.at(-1);
    },
  });
  function $(selector) {
    if (typeof selector !== 'string') return selector;
    if (!elements.has(selector)) elements.set(selector, node());
    return elements.get(selector);
  }
  const root = $('[data-qa-mc]');
  root.dataset = { qaId: '11', code: 'XYZ123', status: 'open' };
  const list = $('[data-qa-mc-list]');
  list.attr('data-initial', JSON.stringify([question]));
  const document = { createElement: node, querySelector: (key) => (key === '[data-qa-create]' ? null : $(key)) };
  const socket = {
    connected: true,
    on(event, fn) {
      listeners[event] = fn;
    },
    timeout() {
      return this;
    },
    emit(event, data, ack) {
      assert.equal(event, 'qa:join');
      assert.equal(data.code, root.dataset.code);
      joins.push(ack);
    },
  };
  script.runInNewContext({ jQuery: $, window: { ssNotifySocket: socket }, document, ui, api });
  return { $, joins, listeners, ui, api, notices, root, list, close: $('[data-qa-close]'), conn: $('[data-qa-conn]') };
}

test('Trang phiên đã đóng không mời khán giả gửi thêm câu hỏi', () => {
  const html = ejs.render(template, {
    title: 'MC',
    qa: { status: 'closed' },
    questions: [],
    url: '/qa/XYZ123',
    qr: '',
    include: () => '',
  });
  assert.match(html, /data-qa-close hidden/);
  assert.match(html, /Quét để xem câu hỏi/);
  assert.doesNotMatch(html, /Quét để đặt câu hỏi/);
});

test('Đóng ở tab khác trong lúc xác nhận không gửi yêu cầu đóng trùng hoặc bị phản hồi cũ mở lại', async () => {
  const { $, joins, listeners, ui, api, close, root, conn } = page();
  const pending = Promise.withResolvers();
  ui.confirm = () => pending.promise;
  let requests = 0;
  api.post = async () => requests++;
  const clicked = close.click();
  listeners['qa:status']({ status: 'closed' });
  joins[0](null, { qa_session_id: 11, status: 'open' });
  pending.resolve(true);
  await clicked;
  assert.equal(requests, 0);
  assert.equal(root.dataset.status, 'closed');
  assert.equal(close.hidden, true);
  assert.equal($('[data-qa-status]').textContent, 'Đã đóng');
  assert.equal($('#qaJoinHead').textContent, 'Quét để xem câu hỏi');
  assert.equal(conn.textContent, '');
});

test('Kết nối lại lấy trạng thái mới, không báo trực tiếp khi hết hạn, sai phòng hoặc lỗi', () => {
  const { listeners, joins, conn, close } = page();
  listeners.disconnect();
  joins[0](null, { qa_session_id: 11, status: 'open' });
  assert.match(conn.textContent, /Mất kết nối/);
  for (const args of [[new Error('timeout')], [null, { ok: false }], [null, { qa_session_id: 12, status: 'open' }]]) {
    listeners.connect();
    joins.at(-1)(...args);
    assert.match(conn.textContent, /Không thể vào phiên/);
  }
  listeners.connect();
  joins.at(-1)(null, { qa_session_id: 11, status: 'closed' });
  assert.equal(close.hidden, true);
  listeners['qa:status']({ status: 'open' });
  assert.equal(close.hidden, false);
  assert.equal(conn.textContent, 'Cập nhật trực tiếp');
});

test('Đóng phiên qua HTTP cập nhật ngay khi chưa nhận tín hiệu socket', async () => {
  const { joins, api, close, conn } = page();
  joins[0](null, { qa_session_id: 11, status: 'open' });
  const urls = [];
  api.post = async (url) => urls.push(url);
  await Promise.all([close.click(), close.click()]);
  assert.deepEqual(urls, ['/api/organizer/qa-sessions/11/close']);
  assert.equal(close.hidden, true);
  assert.equal(conn.textContent, '');
});

test('Giữ danh sách mới nhất cùng câu ẩn khi các phản hồi HTTP đến ngược thứ tự', async () => {
  const { $, listeners, api, list } = page();
  const old = Promise.withResolvers();
  api.get = () => old.promise;
  const pending = listeners['qa:questions']({ questions: [] });
  api.get = async () => [{ ...question, status: 'hidden' }];
  await listeners['qa:questions']({ questions: [] });
  old.resolve([question]);
  await pending;
  assert.equal(list.children.length, 0);
  const toggle = $('[data-qa-show-hidden]');
  toggle.checked = true;
  toggle.change();
  assert.equal(list.children.length, 1);
  assert.equal($('[data-qa-total]').textContent, '(1)');
});

test('Lỗi tải sau khi ẩn câu hỏi không làm câu hỏi hiện lại', async () => {
  const { api, list, notices } = page();
  api.put = async () => ({ ...question, status: 'hidden' });
  api.get = async () => {
    throw new Error('Lỗi tải');
  };
  await list.click.call({ dataset: { questionId: '42', setStatus: 'hidden' } });
  assert.equal(list.children.length, 0);
  assert.deepEqual(notices, ['Lỗi tải']);
});

test('Phản hồi ghim đến muộn không làm hiện lại câu vừa được ẩn ở tab khác', async () => {
  const { api, list, listeners } = page();
  const old = Promise.withResolvers();
  api.put = () => old.promise;
  const pending = list.click.call({ dataset: { questionId: '42', setStatus: 'pinned' } });
  api.get = async () => [{ ...question, status: 'hidden' }];
  await listeners['qa:questions']({ questions: [] });
  api.get = async () => {
    throw new Error('Lỗi tải');
  };
  old.resolve({ ...question, status: 'pinned' });
  await pending;
  assert.equal(list.children.length, 0);
});
