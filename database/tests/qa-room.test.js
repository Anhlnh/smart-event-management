// P5.10 — kiểm tra trạng thái trang khán giả khi kết nối và danh sách Q&A thay đổi.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const script = new vm.Script(readFileSync(path.join(__dirname, '../../public/js/pages/qa-room.js'), 'utf8'));
const question = { id: 42, status: 'open', display_name: 'Quân', content: 'Có tài liệu không?', vote_count: 5 };
const session = { qa_session_id: 11, status: 'open', voted: [] };

function guest() {
  const fields = new Map();
  const listeners = {};
  const requests = [];
  const messages = [];
  const node = () => ({
    dataset: {},
    classList: { toggle() {} },
    children: [],
    setAttribute(key, value) {
      this[key] = value;
    },
    append(...args) {
      this.children.push(...args.flat());
    },
    empty() {
      this.children = [];
      return this;
    },
    on(name, ...handlers) {
      this[name] = handlers.at(-1);
    },
    text(value) {
      this.label = value;
    },
    prop(name, value) {
      this[name] = value;
      return this;
    },
    find() {
      return this;
    },
    removeClass() {},
  });
  function $(key) {
    if (typeof key !== 'string') return key;
    if (!fields.has(key)) fields.set(key, node());
    return fields.get(key);
  }
  const list = $('[data-qa-list]');
  const buttons = () => list.children.map((row) => row.children[0]);
  const root = { dataset: { code: 'ABC123', qaId: '11' }, querySelectorAll: buttons };
  const submit = node();
  const form = { ...node(), hidden: false, querySelector: () => submit };
  const document = {
    createElement: node,
    querySelector: (key) => (key === '[data-qa-room]' ? root : form),
    getElementById: $,
  };
  const socket = {
    connected: true,
    on(name, fn) {
      listeners[name] = fn;
    },
    timeout() {
      return this;
    },
    emit(event, payload, ack) {
      requests.push({ event, payload, ack });
    },
  };
  const window = {
    ssNotifySocket: socket,
    get localStorage() {
      throw new Error('Không cho phép lưu trữ');
    },
  };
  const ui = {
    toast: (text) => messages.push(text),
    setLoading: (btn, state) => (btn.disabled = state),
  };
  script.runInNewContext({ window, document, jQuery: $, ui, setTimeout() {} });
  return {
    $,
    requests,
    messages,
    listeners,
    submit,
    form,
    buttons,
    send: () => form.submit({ preventDefault() {} }),
    refresh: () => listeners['qa:questions']({ questions: [question] }),
    vote: () => list.click.call(buttons()[0]),
  };
}

test('Danh sách đến trước xác nhận vào phòng, khôi phục lượt thích và bỏ qua phản hồi cũ sau khi mất mạng', async () => {
  const g = guest();
  g.refresh();
  assert.ok(g.buttons()[0].disabled && g.submit.disabled);
  g.listeners.disconnect();
  g.requests[0].ack(null, session);
  await Promise.resolve();
  assert.match(g.$('[data-qa-conn]').label, /Mất kết nối/);
  assert.ok(g.submit.disabled);
  const joined = g.listeners.connect();
  g.requests.at(-1).ack(null, { ...session, voted: [42] });
  await joined;
  assert.equal(g.submit.disabled, false);
  assert.equal(g.buttons()[0]['aria-pressed'], 'true');
  await g.vote();
  assert.equal(g.requests.length, 2);
});

test('Đóng phòng trong lúc chờ vào phòng vẫn khoá gửi và thích, kể cả khi danh sách cập nhật', async () => {
  const g = guest();
  g.listeners['qa:status']({ status: 'closed' });
  g.requests[0].ack(null, session);
  await Promise.resolve();
  g.refresh();
  assert.ok(g.form.hidden && g.submit.disabled && g.buttons()[0].disabled);
  await g.vote();
  await g.send();
  assert.equal(g.requests.length, 1);
});

test('Thích một lần khi danh sách vẽ lại giữa lúc chờ máy chủ, lỗi thì thử lại được', async () => {
  const g = guest();
  g.requests[0].ack(null, session);
  await Promise.resolve();
  g.refresh();
  const attempt = g.vote();
  g.requests.at(-1).ack(new Error('timeout'));
  await attempt;
  assert.equal(g.buttons()[0].disabled, false);
  const pending = g.vote();
  g.refresh();
  assert.ok(g.buttons()[0].disabled);
  await g.vote();
  assert.equal(g.requests.length, 3);
  g.requests.at(-1).ack(null, { ok: true, voted: true });
  await pending;
  assert.equal(g.buttons()[0]['aria-pressed'], 'true');
  assert.ok(g.buttons()[0].disabled);
});

test('Khách không dùng được localStorage vẫn gửi một lần và giữ bản nháp tiếp theo', async () => {
  const g = guest();
  g.requests[0].ack(null, session);
  await Promise.resolve();
  g.$('qaName').value = ' Mai ';
  g.$('qaContent').value = ' Học ở đâu? ';
  const pending = g.send();
  g.$('qaContent').value = 'Câu tiếp';
  await g.send();
  assert.equal(g.requests.length, 2);
  assert.deepEqual({ ...g.requests[1].payload }, { qa_session_id: 11, display_name: 'Mai', content: 'Học ở đâu?' });
  g.requests[1].ack(null, { ok: true });
  await pending;
  assert.deepEqual(g.messages, ['Đã gửi câu hỏi.']);
  assert.equal(g.$('qaContent').value, 'Câu tiếp');
  assert.equal(g.submit.disabled, false);
});
