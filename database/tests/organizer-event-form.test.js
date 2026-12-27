// P5.03 — chạy JS biểu mẫu sự kiện với jQuery mô phỏng, không gửi yêu cầu qua mạng.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const script = new vm.Script(
  readFileSync(path.join(__dirname, '../../public/js/pages/organizer-event-form.js'), 'utf8'),
);

function page(step, api, { eventId = '12', data = '[]', channel } = {}) {
  const nextStep = { info: 'sessions', sessions: 'speakers', speakers: 'tickets' }[step];
  const dataset = { step, nextStep, eventId, sessions: 'lỗi', tickets: 'lỗi', [step]: data };
  const stay = { dataset: { then: 'stay' } };
  const next = { dataset: { then: 'next' } };
  const buttons = nextStep ? [stay, next] : [stay];
  const session = { dataset: { sessionId: '23' }, 'input:checked': [{ value: '4' }] };
  const rows = [];
  const form = {
    elements: { mode: { value: 'offline' } },
    '[type="submit"]': buttons,
    button: buttons,
    '[data-session-id]': [session],
    '[data-row]': rows,
  };
  const fields = {
    eventForm: { dataset },
    eventFormConflict: { hidden: true },
    [step + 'Form']: form,
    sessionRows: { '[data-row]': rows, appendChild: (row) => rows.push(row) },
    sessionTpl: { content: { firstElementChild: { cloneNode: () => sessionRow() } } },
  };
  function sessionRow() {
    const id = { dataset: { f: 'id' } };
    return {
      '[data-row-error]': [{}],
      querySelector: (selector) => (selector === '[data-f="id"]' ? id : null),
      querySelectorAll: () => [id],
    };
  }
  function $(value) {
    const nodes = Array.isArray(value) ? value : [typeof value === 'string' ? {} : value];
    const first = nodes[0];
    return {
      length: nodes.length,
      find: (selector) => $(first?.[selector] || []),
      eq: (i) => $(nodes.slice(i, i + 1)),
      toArray: () => nodes,
      on: (name, ...args) => (first[name] = args.at(-1)),
      prop: (name, val) => nodes.forEach((node) => (node[name] = val)),
      each() {},
      addClass() {},
      removeClass() {},
      text(val) {
        if (val === undefined) return first?.text;
        nodes.forEach((node) => (node.text = val));
        return this;
      },
      prependTo: (target) => (target.alert = first.text),
      appendTo(target) {
        target.toArray()[0]['[data-row-error]'] = nodes;
        return this;
      },
    };
  }
  const location = {
    href: '',
    replace(url) {
      this.href = url;
    },
  };
  const toasts = [];
  const ui = {
    toast: (message) => toasts.push(message),
    setLoading(button, busy) {
      if (button) button.disabled = busy;
    },
  };
  const document = { getElementById: (id) => fields[id] };
  class FormData {
    entries() {
      return [['title', 'Hội thảo']];
    }
  }
  const listeners = {};
  const window = { location, BroadcastChannel: channel, addEventListener: (name, fn) => (listeners[name] = fn) };
  script.runInNewContext({ jQuery: $, window, document, api, ui, FormData });
  return {
    form,
    dataset,
    conflict: fields.eventFormConflict,
    listeners,
    stay,
    next,
    session,
    rows,
    location,
    toasts,
    submit: (submitter) => form.submit({ preventDefault() {}, originalEvent: { submitter } }),
  };
}

test('Hai tab chung sự kiện nhận thông báo lưu, không ghi đè thay đổi ở tab trước', async (t) => {
  const channels = [];
  class Channel extends BroadcastChannel {
    constructor(name) {
      super(name);
      channels.push(this);
    }
  }
  t.after(() => channels.forEach((channel) => channel.close()));
  const put = t.mock.fn(async () => ({}));
  const first = page('info', { put }, { channel: Channel });
  const stale = page('info', { put }, { channel: Channel });
  const other = page('info', { put }, { channel: Channel, eventId: '13' });
  const received = new Promise((resolve) => channels[1].addEventListener('message', resolve, { once: true }));
  await first.submit(first.stay);
  await received;
  assert.equal(stale.conflict.hidden, false);
  await stale.submit(stale.next);
  assert.match(stale.toasts[0], /tab khác/);
  assert.equal(put.mock.callCount(), 1);
  assert.equal(other.conflict.hidden, true);
  await other.submit(other.stay);
  assert.equal(put.mock.callCount(), 2);
});

test('Tạo nháp khoá cả hai nút, chỉ gửi một lần rồi mở lại bước thông tin của bản nháp', async (t) => {
  const pending = Promise.withResolvers();
  const post = t.mock.fn(() => pending.promise);
  const view = page('info', { post }, { eventId: '' });
  const first = view.submit(view.stay);
  assert.ok(view.stay.disabled && view.next.disabled);
  await view.submit(view.next);
  assert.equal(post.mock.callCount(), 1);
  pending.resolve({ event: { id: 27 } });
  await first;
  assert.equal(view.location.href, '/organizer/events/27/edit?step=info');
  await view.submit(view.stay);
  assert.equal(post.mock.callCount(), 1);
});

test('Tạo lỗi cho phép thử lại bằng nút sang bước tiếp, tạo thành công mở lịch trình', async () => {
  let attempts = 0;
  const view = page(
    'info',
    {
      post: async () => {
        if (++attempts === 1) throw new Error('Lỗi kết nối');
        return { event: { id: 28 } };
      },
    },
    { eventId: '' },
  );
  await view.submit(view.stay);
  assert.equal(view.stay.disabled, false);
  assert.equal(view.next.disabled, false);
  assert.deepEqual(view.toasts, ['Lỗi kết nối']);
  await view.submit(view.next);
  assert.equal(view.location.href, '/organizer/events/28/edit?step=sessions');
});

test('Sửa bước thông tin không phụ thuộc JSON ở bước khác, lưu tại chỗ rồi sang bước tiếp', async (t) => {
  const put = t.mock.fn(async () => ({}));
  const view = page('info', { put });
  await view.submit();
  assert.equal(view.location.href, '');
  assert.equal(view.next.disabled, false);
  await view.submit(view.next);
  assert.equal(put.mock.callCount(), 2);
  assert.equal(view.location.href, '/organizer/events/12/edit?step=sessions');
  view.listeners.pageshow({ persisted: true });
  assert.equal(view.location.href, '/organizer/events/12/edit?step=info');
  assert.equal(put.mock.callCount(), 2);
});

test('Đổi giờ làm lịch trình dời theo thì báo cho ban tổ chức, không dời thì chỉ báo đã lưu', async () => {
  const view = page('info', { put: async () => ({ sessions: [{ id: 5, start_at: '2027-06-08T08:00' }] }) });
  view.dataset.sessions = JSON.stringify([{ id: 5, start_at: '2027-06-01T08:00' }]);
  await view.submit();
  assert.match(view.toasts.at(-1), /dời theo giờ mới/);
  await view.submit();
  assert.equal(view.toasts.at(-1), 'Đã lưu.');
});

test('Lỗi đọc dữ liệu phiên hoặc vé chặn lưu, danh sách phiên rỗng hợp lệ vẫn lưu được', async (t) => {
  const put = t.mock.fn(async () => ({}));
  for (const step of ['sessions', 'tickets']) {
    for (const data of ['{', '', 'null', null, '{}', '[null]', '[{}]']) {
      const view = page(step, { put }, { data });
      assert.ok(view.stay.disabled);
      assert.match(view.form.alert, /tải lại trang/);
      await view.submit(view.stay);
    }
  }
  assert.equal(put.mock.callCount(), 0);
  const view = page('sessions', { put });
  await view.submit(view.next);
  assert.equal(put.mock.callCount(), 1);
  assert.equal(put.mock.calls[0].arguments[1].sessions.length, 0);
  assert.equal(view.location.href, '/organizer/events/12/edit?step=speakers');
});

test('Lỗi theo dòng hiện tại phiên tương ứng, dòng không còn trên form vẫn báo chi tiết', async () => {
  for (const step of ['sessions', 'speakers']) {
    const field = step === 'sessions' ? 'sessions' : 'assignments';
    const put = async () => {
      throw Object.assign(new Error('Dữ liệu chưa hợp lệ'), {
        details: [
          { field: `${field}[0].id`, message: 'Mã bị lặp' },
          { field: `${field}[1].id`, message: 'Phiên không còn tồn tại' },
        ],
      });
    };
    const view = page(step, { put }, { data: '[{"id":23}]' });
    await view.submit(view.stay);
    const row = step === 'sessions' ? view.rows[0] : view.session;
    assert.equal(row['[data-row-error]'][0].text, 'Mã bị lặp');
    assert.match(view.toasts[0], /Phiên không còn tồn tại/);
    assert.equal(view.stay.disabled, false);
  }
});
