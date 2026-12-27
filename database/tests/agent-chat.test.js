// P2.04 — chạy partial EJS và JS thật trên DOM tối thiểu, không cần MySQL hay Gemini.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ejs = require('ejs');

Object.assign(process.env, {
  SESSION_SECRET: randomUUID(),
  DB_HOST: '127.0.0.1',
  DB_USER: 'offline',
  DB_NAME: 'offline',
});
const locals = require('../../src/middlewares/locals');
const read = (file) => readFileSync(path.join(__dirname, '../..', file), 'utf8');
const partial = read('views/partials/components/agent-chat.ejs');
const script = new vm.Script(read('public/js/agent-chat.js'));
const support = new vm.Script(read('public/js/support-chat.js'));
const key = 'ssAgentChat';

function storage() {
  const data = new Map();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, value) => data.set(k, value),
    removeItem: (k) => data.delete(k),
  };
}

function page(session, sessionStorage) {
  const res = { locals: { currentUser: null } };
  if (session) locals({ session, sessionID: 'private-cookie', path: '/' }, res, () => {});
  const html = ejs.render(partial, res.locals);
  const elements = new Map();
  const events = {};
  const node = () => ({
    listeners: {},
    addEventListener(type, fn) {
      this.listeners[type] = fn;
    },
    dispatchEvent(event) {
      return this.listeners[event.type]?.(event);
    },
    style: {},
    querySelector,
    querySelectorAll(selector) {
      return selector === '.ss-chat-msg' ? this.children.slice() : [];
    },
    setAttribute() {},
    classList: { toggle() {} },
    focus() {},
    children: [],
    append(...children) {
      for (const child of children) {
        child.remove = () => this.children.splice(this.children.indexOf(child), 1);
      }
      this.children.push(...children);
    },
  });
  function querySelector(selector) {
    if (!elements.has(selector)) elements.set(selector, node());
    return elements.get(selector);
  }
  const root = querySelector('[data-agent-chat]');
  root.dataset = {
    chatScope: html.match(/data-chat-scope="([^"]*)"/)?.[1],
    loggedIn: html.match(/data-logged-in="(\d)"/)[1],
  };
  const window = {
    sessionStorage,
    api: {},
    location: {
      reload() {
        window.reloaded = true;
      },
    },
    addEventListener(name, fn) {
      events[name] = fn;
    },
  };
  const document = { ...node(), createElement: node };
  script.runInNewContext({ window, document, CustomEvent });
  return { root, window, document, chat: window.ssChat, rows: querySelector('[data-chat-log]').children, events };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

function mountSupport({ window, document }, get) {
  const listeners = {};
  const sent = [];
  window.api.get = get;
  window.ssNotifySocket = {
    connected: true,
    on(name, fn) {
      listeners[name] = fn;
    },
    timeout() {
      return this;
    },
    emit(name, payload, ack) {
      sent.push({ name, ...payload });
      ack(null, { ok: true });
    },
  };
  support.runInNewContext({ window, document, setTimeout, clearTimeout });
  return { listeners, sent };
}

function submit(view, text) {
  view.root.querySelector('textarea').value = text;
  view.root.querySelector('[data-chat-form]').dispatchEvent({ type: 'submit', preventDefault() {} });
}

function startChat(session, store) {
  const view = page(session, store);
  const state = view.chat.getState();
  state.session_id = 77;
  state.support = { id: 47, last_id: 20 };
  view.chat.push({ role: 'bot', text: 'Thông tin vé riêng' });
  view.chat.open();
  return view;
}

function assertEmpty(view) {
  const state = view.chat.getState();
  assert.equal(view.rows.length, 0);
  assert.equal(state.items.length, 0);
  assert.equal(state.session_id, null);
  assert.ok(!state.support);
  assert.equal(state.open, false);
}

test('Chuyển trang cùng phiên giữ hội thoại, mã hỗ trợ và tối đa 40 tin gần nhất', () => {
  const store = storage();
  const session = { user: { id: 7 }, csrfToken: 'private-csrf' };
  const first = startChat(session, store);
  for (let i = 1; i <= 41; i++) first.chat.push({ role: 'user', text: String(i) });
  const next = page(session, store);
  assert.ok(next.root.dataset.chatScope);
  assert.equal(next.root.dataset.chatScope, first.root.dataset.chatScope);
  assert.doesNotMatch(store.getItem(key), /private-cookie|private-csrf/);
  const state = next.chat.getState();
  assert.equal(next.rows.length, 40);
  assert.equal(state.items[0].text, '2');
  assert.equal(state.session_id, 77);
  assert.equal(state.support.id, 47);
  assert.equal(state.open, true);
});

test('Đổi tài khoản, đăng xuất hoặc đăng nhập lại đều bỏ dữ liệu của phiên cũ', () => {
  for (const next of [{ user: { id: 8 } }, {}, { user: { id: 7 } }]) {
    const store = storage();
    startChat({ user: { id: 7 } }, store);
    assertEmpty(page(next, store));
    assert.doesNotMatch(store.getItem(key) || '', /Thông tin vé riêng/);
  }
});

test('Sau khi đổi tài khoản chỉ đồng bộ tin hỗ trợ của người mới, không lặp tin khi chuyển trang', async () => {
  const store = storage();
  startChat({ user: { id: 7 } }, store);
  const session = { user: { id: 8 } };
  for (let i = 0; i < 2; i++) {
    const { window, document, chat, rows } = page(session, store);
    window.api.get = async () => ({
      id: 48,
      status: 'connected',
      messages: [{ id: 21, sender: 'staff', content: 'Chào người dùng mới' }],
    });
    support.runInNewContext({ window, document, setTimeout, clearTimeout });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(rows.length, 1);
    assert.equal(chat.getState().items[0].text, 'Chào người dùng mới');
    assert.equal(chat.getState().support.id, 48);
    assert.equal(chat.getState().session_id, null);
  }
});

test('Khách giữ tin khi chuyển trang, bắt đầu lại khi đổi phiên khách hoặc đăng nhập', () => {
  const store = storage();
  const session = {};
  page(session, store).chat.push({ role: 'user', text: 'Tìm hội thảo' });
  assert.equal(page(session, store).rows.length, 1);
  assertEmpty(page({}, store));
  page(session, store).chat.push({ role: 'user', text: 'Vé' });
  assertEmpty(page({ user: { id: 7 } }, store));
});

test('Không phục hồi lịch sử thiếu mã phiên hoặc bị hỏng, vẫn chat được khi chặn bộ nhớ', () => {
  const session = {};
  const store = storage();
  const scope = page(session, store).root.dataset.chatScope;
  for (const raw of [
    '{',
    JSON.stringify({ items: [{ role: 'bot', text: 'Cũ' }] }),
    JSON.stringify({ scope, items: [null] }),
  ]) {
    store.setItem(key, raw);
    assertEmpty(page(session, store));
  }
  startChat(session, store);
  assertEmpty(page(null, store)); // Trang lỗi render trước middleware locals.
  const blocked = {
    getItem() {
      throw new Error('Bị chặn');
    },
    setItem() {
      throw new Error('Bị chặn');
    },
  };
  assert.equal(startChat(session, blocked).rows.length, 1);
});

test('Quay lại trang lưu trong bộ nhớ đệm sau khi đổi phiên không hiện tin cũ hoặc ghi đè tin mới', () => {
  const store = storage();
  const old = startChat({ user: { id: 7 } }, store);
  old.events.pagehide({ persisted: true });
  assert.equal(old.root.hidden, true);
  page({ user: { id: 8 } }, store).chat.push({ role: 'user', text: 'Tin của phiên mới' });
  const fresh = store.getItem(key);
  old.chat.push({ role: 'bot', text: 'Phản hồi trễ' });
  old.events.pageshow({ persisted: true });
  assert.equal(old.window.reloaded, true);
  assert.equal(old.root.hidden, true);
  assert.equal(store.getItem(key), fresh);
});

test('Quay lại trong cùng phiên không ghi đè tin đã thêm ở trang sau', () => {
  const store = storage();
  const session = { user: { id: 7 } };
  const old = startChat(session, store);
  old.events.pagehide({ persisted: true });
  page(session, store).chat.push({ role: 'user', text: 'Nội dung mới' });
  old.events.pageshow({ persisted: true });
  assert.equal(old.window.reloaded, true);
  old.chat.open();
  assert.equal(JSON.parse(store.getItem(key)).items.length, 2);
});

test('Quay lại cùng phiên khi hội thoại không thay đổi thì hiện lại ngay', () => {
  const store = storage();
  const session = {};
  const view = startChat(session, store);
  view.events.pagehide({ persisted: true });
  page(session, store);
  view.events.pageshow({ persisted: true });
  assert.ok(!view.window.reloaded);
  assert.equal(view.root.hidden, false);
  view.chat.push({ role: 'user', text: 'Hỏi tiếp' });
  assert.equal(JSON.parse(store.getItem(key)).items.length, 2);
});

test('Chờ trợ lý trả lời xong mới cho bắt đầu cuộc trò chuyện mới', async () => {
  const view = page({}, storage());
  const reset = view.root.querySelector('[data-chat-reset]');
  const reply = Promise.withResolvers();
  view.window.api.post = () => reply.promise;
  submit(view, 'Có sự kiện nào?');
  assert.equal(reset.disabled, true);
  reset.dispatchEvent({ type: 'click' });
  assert.equal(view.chat.getState().items.length, 1);
  reply.resolve({ session_id: 88, reply: 'Có hội thảo ngày mai.' });
  await tick();
  assert.equal(view.chat.getState().session_id, 88);
  assert.equal(reset.disabled, false);
  reset.dispatchEvent({ type: 'click' });
  assert.equal(view.rows.length, 0);
  assert.equal(view.chat.getState().session_id, null);
});

test('Đang khôi phục phiên hỗ trợ thì giữ tin nháp, không gửi sang AI kể cả khi nhấn Enter', async () => {
  const session = { user: { id: 7 } };
  const store = storage();
  startChat(session, store);
  const view = page(session, store);
  const input = view.root.querySelector('textarea');
  const current = Promise.withResolvers();
  const calls = [];
  view.window.api.post = (url) => calls.push(url);
  const { sent } = mountSupport(view, () => current.promise);
  submit(view, 'Chờ hỗ trợ');
  input.dispatchEvent({ type: 'keydown', key: 'Enter', preventDefault() {} });
  assert.deepEqual(calls, []);
  assert.equal(input.value, 'Chờ hỗ trợ');
  assert.equal(view.root.querySelector('[data-chat-reset]').disabled, true);
  current.reject(new Error('Mất mạng'));
  await tick();
  input.dispatchEvent({ type: 'keydown', key: 'Enter', preventDefault() {} });
  assert.deepEqual(sent, [{ name: 'support:message', support_session_id: 47, content: 'Chờ hỗ trợ' }]);
  assert.deepEqual(calls, []);
});

test('Chuyển qua nút hoặc qua AI đều gửi đúng phiên nhân viên ngay khi có mã, không tạo phiên trùng', async () => {
  for (const auto of [false, true]) {
    const view = page({ user: { id: 7 } }, storage());
    const handoff = view.root.querySelector('[data-chat-handoff]');
    const reset = view.root.querySelector('[data-chat-reset]');
    const current = Promise.withResolvers();
    const calls = [];
    view.window.api.post = async (url) => {
      calls.push(url);
      const result = { support_session_id: 51 };
      return auto ? { session_id: 7, reply: 'Đã chuyển', handoff: result } : result;
    };
    const { sent, listeners } = mountSupport(view, async () => null);
    await tick();
    view.window.api.get = () => current.promise;
    if (auto) submit(view, 'Gặp nhân viên');
    else handoff.dispatchEvent({ type: 'click' });
    await tick();
    assert.equal(reset.disabled, true);
    assert.equal(handoff.disabled, true);
    handoff.dispatchEvent({ type: 'click' });
    reset.dispatchEvent({ type: 'click' });
    submit(view, 'Kiểm tra vé');
    assert.deepEqual(sent, [{ name: 'support:message', support_session_id: 51, content: 'Kiểm tra vé' }]);
    assert.deepEqual(calls, [auto ? '/api/agent/chat' : '/api/agent/handoff']);
    current.resolve({ id: 51, status: 'connected', messages: [] });
    await tick();
    reset.dispatchEvent({ type: 'click' });
    listeners['support:message']({ id: 2, support_session_id: 51, sender: 'staff', content: 'Tôi đã nhận' });
    assert.equal(view.chat.getState().items.at(-1).text, 'Tôi đã nhận');
    assert.equal(view.chat.getState().support.id, 51);
  }
});

test('Đóng hỗ trợ mở lại trợ lý, phản hồi đồng bộ cũ không làm sống lại phiên đã đóng', async () => {
  const view = page({ user: { id: 7 } }, storage());
  const reset = view.root.querySelector('[data-chat-reset]');
  const session = { id: 34, status: 'waiting', messages: [] };
  const { listeners } = mountSupport(view, async () => session);
  await tick();
  const older = Promise.withResolvers();
  view.window.api.get = () => older.promise;
  listeners['support:accepted']({ support_session_id: 34, staff_name: 'Lan' });
  listeners['support:closed']({ support_session_id: 34 });
  await tick();
  assert.equal(reset.disabled, false);
  reset.dispatchEvent({ type: 'click' });
  older.resolve({ ...session, status: 'connected' });
  await tick();
  assert.ok(!view.chat.getState().support);
  assert.equal(view.chat.getState().items.length, 0);
  assert.equal(view.root.querySelector('[data-chat-handoff]').disabled, false);
  const calls = [];
  view.window.api.post = async (url) => {
    calls.push(url);
    return { session_id: 92, reply: 'Xin chào' };
  };
  submit(view, 'Chào trợ lý');
  await tick();
  assert.deepEqual(calls, ['/api/agent/chat']);
});

test('Tin Socket.IO đến trước lịch sử vẫn hiện theo thứ tự và không lặp lại', async () => {
  const view = page({ user: { id: 7 } }, storage());
  const { listeners } = mountSupport(view, async () => null);
  await tick();
  const current = Promise.withResolvers();
  view.window.api.get = () => current.promise;
  view.document.dispatchEvent({ type: 'ss:support-requested', detail: { support_session_id: 51 } });
  const messages = [1, 2, 3].map((id) => ({ id, sender: 'staff', content: String(id), support_session_id: 51 }));
  listeners['support:message'](messages[1]);
  listeners['support:message'](messages[2]);
  current.resolve({ id: 51, status: 'connected', messages: messages.slice(0, 2) });
  await tick();
  assert.deepEqual(
    Array.from(view.chat.getState().items, (m) => m.text),
    ['1', '2', '3'],
  );
});

test('Bản nháp cho nhân viên chỉ được gửi sang trợ lý sau khi người dùng xác nhận', async () => {
  const view = page({ user: { id: 7 } }, storage());
  const { listeners } = mountSupport(view, async () => ({ id: 14, status: 'connected', messages: [] }));
  await tick();
  const input = view.root.querySelector('textarea');
  input.value = 'Câu hỏi riêng';
  input.dispatchEvent({ type: 'input' });
  listeners['support:closed']({ support_session_id: 14 });
  const calls = [];
  view.window.api.post = async (url) => {
    calls.push(url);
    return { reply: 'Đã nhận' };
  };
  let prompts = 0;
  view.window.ui = { confirm: async () => ++prompts === 2 };
  input.dispatchEvent({ type: 'keydown', key: 'Enter', preventDefault() {} });
  await tick();
  assert.equal(prompts, 1);
  assert.deepEqual(calls, []);
  assert.equal(input.value, 'Câu hỏi riêng');
  submit(view, input.value);
  await tick();
  assert.deepEqual(calls, ['/api/agent/chat']);
});

test('Lỗi gửi đến muộn không ghi đè bản nháp hoặc chèn tin của phiên hỗ trợ vào cuộc trò chuyện mới', async () => {
  const view = page({ user: { id: 7 } }, storage());
  const { listeners } = mountSupport(view, async () => ({ id: 14, status: 'waiting', messages: [] }));
  await tick();
  let acknowledge;
  view.window.ssNotifySocket.emit = (_name, _payload, ack) => {
    acknowledge = ack;
  };
  submit(view, 'Tin riêng cho nhân viên');
  listeners['support:closed']({ support_session_id: 14 });
  view.root.querySelector('[data-chat-reset]').dispatchEvent({ type: 'click' });
  const input = view.root.querySelector('textarea');
  input.value = 'Tìm sự kiện trực tuyến';
  input.dispatchEvent({ type: 'input' });
  acknowledge(new Error('Quá thời gian chờ'));
  await tick();
  assert.equal(input.value, 'Tìm sự kiện trực tuyến');
  assert.equal(view.chat.getState().items.length, 0);
});
