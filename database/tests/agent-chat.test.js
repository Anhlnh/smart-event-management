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
    addEventListener() {},
    querySelector,
    querySelectorAll: () => [],
    setAttribute() {},
    classList: { toggle() {} },
    focus() {},
    children: [],
    append(...children) {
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
  script.runInNewContext({ window, document });
  return { root, window, document, chat: window.ssChat, rows: querySelector('[data-chat-log]').children, events };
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
    support.runInNewContext({ window, document });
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
