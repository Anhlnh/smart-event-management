// P5.09 — khi lập chỉ mục nền, không được làm mất tệp mới đang chọn hoặc đang tải.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const script = new vm.Script(
  readFileSync(path.join(__dirname, '../../public/js/pages/organizer-documents.js'), 'utf8'),
);

function page(ids, api) {
  const rows = ids.map((id) => ({
    dataset: { docId: String(id), status: 'processing' },
    isConnected: true,
    badge: {},
    meta: { classList: { add() {} } },
    querySelector(key) {
      return key === '[data-doc-badge]' ? this.badge : this.meta;
    },
    remove() {
      this.isConnected = false;
    },
  }));
  const statuses = { ready: { label: 'Sẵn sàng' }, failed: { label: 'Lỗi' } };
  const pending = () => rows.filter((r) => r.isConnected && r.dataset.status === 'processing');
  const root = {
    dataset: { eventId: '17', statuses: JSON.stringify(statuses) },
    querySelectorAll: pending,
    querySelector: (key) => (key === '[data-doc-id]' ? rows.find((r) => r.isConnected) : pending()[0]),
  };
  const fields = { docsPage: root, docRefresh: { hidden: true }, docsEmpty: { hidden: true } };
  const document = { getElementById: (id) => fields[id] };
  const timers = [];
  const handlers = {};
  const jQuery = () => ({ on: (name, ...args) => (handlers[name] = args.at(-1)) });
  const ui = { setLoading: (btn, loading) => (btn.disabled = loading), toast() {} };
  let reloads = 0;
  script.runInNewContext({
    jQuery,
    document,
    api,
    ui,
    FormData,
    window: { location: { reload: () => reloads++ } },
    setTimeout: (fn, ms) => {
      assert.equal(ms, 4000);
      timers.push(fn);
    },
  });
  return { rows, fields, timers, handlers, reloads: () => reloads, poll: () => timers.shift()() };
}

test('Tự cập nhật từng dòng, không ngắt lượt tải mới và không tiếp tục hỏi khi tất cả đã xong', async (t) => {
  const pending = Promise.withResolvers();
  const upload = t.mock.fn(() => pending.promise);
  const view = page([1, 2], {
    upload,
    get: async () => [
      { id: 1, status: 'ready', page_count: 3, chunk_count: 7 },
      { id: 2, status: 'failed', error_message: 'Không đọc được tệp' },
    ],
  });
  const file = { files: [new Blob(['test'])] };
  const btn = {};
  const send = () =>
    view.handlers.submit.call({ elements: { file }, querySelector: () => btn }, { preventDefault() {} });
  const uploading = send();
  await send();
  assert.equal(upload.mock.callCount(), 1);
  await view.poll();
  assert.equal(view.rows[0].badge.textContent, 'Sẵn sàng');
  assert.equal(view.rows[0].meta.textContent, '3 trang · 7 đoạn đã lập chỉ mục');
  assert.equal(view.rows[1].meta.textContent, 'Không đọc được tệp');
  assert.equal(view.timers.length, 0);
  assert.equal(view.reloads(), 0);
  assert.equal(file.disabled, true);
  pending.reject(new Error('Lỗi kết nối'));
  await uploading;
  assert.equal(file.disabled, false);
  assert.equal(btn.disabled, false);
  assert.equal(view.reloads(), 0);
});

test('Lỗi mạng thì thử lại, nhận biết tài liệu đã bị xoá từ tab khác và dừng tự làm mới', async () => {
  let calls = 0;
  const view = page([7], {
    get: async () => {
      if (++calls === 1) throw new Error('Mất kết nối');
      return [];
    },
  });
  await view.poll();
  assert.equal(view.fields.docRefresh.hidden, false);
  await view.poll();
  assert.equal(view.rows[0].isConnected, false);
  assert.equal(view.fields.docsEmpty.hidden, false);
  assert.equal(view.fields.docRefresh.hidden, true);
  assert.equal(view.timers.length, 0);
  assert.equal(view.reloads(), 0);
});
