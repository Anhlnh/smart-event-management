// A07, P6.05 — mô phỏng phản hồi chậm khi nhân viên chuyển qua lại giữa các phiên.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const script = new vm.Script(readFileSync(path.join(__dirname, '../../public/js/pages/support-admin.js'), 'utf8'));
function page() {
  const elements = new Map();
  const handlers = {};
  const pending = [];
  const sent = [];
  const node = () => ({
    dataset: {},
    children: [],
    value: '',
    on(name, ...args) {
      this[name] = args.at(-1);
    },
    addEventListener() {},
    find: (selector) => $(selector),
    querySelector: (selector) => $(selector),
    addClass() {},
    removeClass() {},
    attr() {
      return this;
    },
    text(value) {
      this.textContent = value;
    },
    prop(key, value) {
      this[key] = value;
    },
    replaceChildren(...args) {
      this.children = args;
    },
    append(...args) {
      this.children.push(...args);
    },
  });
  function $(selector) {
    if (!elements.has(selector)) elements.set(selector, node());
    return elements.get(selector);
  }
  const document = { querySelector: $, getElementById: $, createElement: node };
  $('[data-support-admin]').dataset.me = '1';
  const api = {
    get(url) {
      const deferred = Promise.withResolvers();
      pending.push({ url, ...deferred });
      return deferred.promise;
    },
  };
  const socket = {
    connected: true,
    on(event, handler) {
      handlers[event] = handler;
    },
    timeout() {
      return this;
    },
    emit(event, data, ack) {
      sent.push({ event, ...data, ack });
    },
  };
  const ui = { toast() {}, setLoading() {} };
  script.runInNewContext({ jQuery: $, window: { ssNotifySocket: socket }, document, ui, api });
  const select = (id) => $('[data-support-list]').click.call({ dataset: { sessionId: id } });
  async function show(id, status = 'connected') {
    select(id);
    pending.at(-1).resolve(session(id, status));
    await new Promise(setImmediate);
  }
  const form = $('[data-chat-form]');
  return {
    $,
    handlers,
    pending,
    sent,
    ui,
    select,
    show,
    input: $('supInput'),
    send: () => form.submit({ preventDefault() {} }),
  };
}

function session(id, status = 'connected') {
  return { id, user: { full_name: 'Khách ' + id }, status, staff_id: 1, messages: [], agent_history: [] };
}

test('Không gửi vào phiên cũ trong lúc chuyển, kể cả khi tải lỗi hoặc dữ liệu về ngược thứ tự', async () => {
  const p = page();
  await p.show(11);
  p.input.value = 'Nháp thứ nhất';
  p.select(12);
  assert.ok(p.$('[data-chat-form]').hidden);
  await p.send();
  assert.equal(p.sent.length, 0);
  await p.show(13);
  p.pending[1].resolve(session(12));
  await new Promise(setImmediate);
  assert.equal(p.$('[data-chat-title]').textContent, 'Khách 13');
  assert.equal(p.input.value, '');
  p.select(14);
  p.pending.at(-1).reject(new Error('Lỗi tải'));
  await new Promise(setImmediate);
  assert.ok(p.$('[data-chat-form]').hidden);
  await p.show(11);
  assert.equal(p.input.value, 'Nháp thứ nhất');
});

test('Huỷ thao tác đóng khi đã chọn người khác trong lúc hộp xác nhận mở', async () => {
  const p = page();
  await p.show(11);
  const answer = Promise.withResolvers();
  p.ui.confirm = () => answer.promise;
  const closing = p.$('[data-chat-close]').click();
  await p.show(12);
  answer.resolve(true);
  await new Promise(setImmediate);
  assert.equal(p.sent.length, 0);
  await closing;
});

test('Lỗi gửi muộn trả nháp về đúng phiên, không ghi đè tin đang soạn', async () => {
  const p = page();
  await p.show(11);
  p.input.value = 'Nháp cho 11';
  const sending = p.send();
  assert.equal(p.sent[0].support_session_id, 11);
  await p.show(12);
  p.input.value = 'Nháp cho 12';
  p.sent[0].ack(new Error('timeout'));
  await sending;
  assert.equal(p.input.value, 'Nháp cho 12');
  await p.show(11);
  assert.equal(p.input.value, 'Nháp cho 11');
  const retry = p.send();
  p.input.value = 'Nội dung mới hơn';
  p.sent[1].ack(new Error('timeout'));
  await retry;
  assert.equal(p.input.value, 'Nội dung mới hơn');
});

test('Xác nhận nhận phiên về muộn không tải lại phiên khác', async () => {
  const p = page();
  await p.show(11, 'waiting');
  const accepting = p.$('[data-chat-accept]').click();
  await p.show(12);
  p.sent[0].ack(null, { ok: true });
  await new Promise(setImmediate);
  assert.equal(p.pending.length, 2);
  await accepting;
});

test('Tin đến trong lúc tải không mất hoặc hiện hai lần và thông báo đóng không bị ghi đè', async () => {
  const p = page();
  p.select(11);
  const first = { id: 1, sender: 'user', content: 'Xin chào', support_session_id: 11 };
  p.handlers['support:message'](first);
  p.handlers['support:message']({ ...first, id: 2, content: 'Có ai ở đó không?' });
  p.pending[0].resolve({ ...session(11), messages: [first] });
  await new Promise(setImmediate);
  p.handlers['support:message'](first);
  assert.equal(p.$('[data-chat-log]').children.length, 2);
  p.select(12);
  p.handlers['support:closed']({ support_session_id: 12 });
  p.pending[1].resolve(session(12));
  await new Promise(setImmediate);
  assert.ok(p.$('[data-chat-form]').hidden && p.$('[data-chat-close]').hidden);
});

test('Kết nối lại lấy tin đã bỏ lỡ và giữ nháp riêng của nhân viên', async () => {
  const p = page();
  await p.show(11);
  p.input.value = 'Đang tra cứu';
  p.handlers.connect();
  assert.equal(p.pending.at(-1).url, '/api/support/sessions/11');
  p.pending.at(-1).resolve({ ...session(11), messages: [{ id: 3, sender: 'user', content: 'Tôi chờ được' }] });
  await new Promise(setImmediate);
  assert.equal(p.$('[data-chat-log]').children.length, 1);
  assert.equal(p.input.value, 'Đang tra cứu');
});
