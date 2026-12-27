// P4.05 — chạy JS trang C07 với jQuery tối thiểu, không gọi máy chủ.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const script = new vm.Script(readFileSync(path.join(__dirname, '../../public/js/pages/tickets-register.js'), 'utf8'));

function field() {
  return {
    length: 1,
    0: {},
    on(event, ...args) {
      this[event] = args.at(-1);
    },
    val(value) {
      if (value === undefined) return this.value;
      this.value = value;
      return this;
    },
    prop(name, value) {
      this[0][name] = value;
      return this;
    },
    text(value) {
      this.label = value;
      return this;
    },
    toggleClass(name, enabled) {
      this[name] = enabled;
      return this;
    },
    addClass(name) {
      return this.toggleClass(name, true);
    },
    removeClass(name) {
      return this.toggleClass(name, false);
    },
    empty() {},
    append() {},
  };
}

function page(post) {
  const form = field();
  const ticket = field().val(17);
  ticket.data = (name) => ({ price: ticket.price, max: 3 })[name];
  ticket.price = 0;
  form.find = () => ticket;
  const fields = { registerForm: form };
  for (const id of ['quantity', 'total', 'registerBtn', 'holdNotice', 'registerError', 'ticketChoices']) {
    fields[id] = field();
  }
  const $ = (selector) => (typeof selector === 'function' ? selector() : fields[selector.slice(1)]);
  const location = { href: '' };
  const toasts = [];
  const ui = {
    toast(message) {
      toasts.push(message);
    },
    setLoading(button, busy) {
      button.disabled = busy;
    },
  };
  script.runInNewContext({ $, window: { location }, api: { post }, ui });
  return {
    ...fields,
    toasts,
    location,
    choose(price) {
      ticket.price = price;
      form.change();
    },
    submit: () => form.submit({ preventDefault() {} }),
  };
}

test('Vé có phí hiện thời hạn giữ chỗ, chỉ gửi một đơn và mở Vé của tôi khi chưa có đường dẫn thanh toán', async () => {
  const pending = Promise.withResolvers();
  const calls = [];
  const view = page((url, body) => {
    calls.push({ url, ...body });
    return pending.promise;
  });
  view.choose(50000);
  assert.equal(view.holdNotice['d-none'], false);
  assert.equal(view.registerBtn.label, 'Giữ chỗ 15 phút');
  view.quantity.val(2).change();
  const first = view.submit();
  assert.equal(view.ticketChoices[0].disabled, true);
  view.quantity.change();
  assert.equal(view.registerBtn[0].disabled, true);
  const second = view.submit();
  assert.deepEqual(calls, [{ url: '/api/tickets/register', ticket_type_id: 17, quantity: 2 }]);
  pending.resolve({ status: 'pending', ticket_ids: [] });
  await Promise.all([first, second]);
  assert.equal(view.location.href, '/me/tickets');
});

test('Gửi lỗi mở lại biểu mẫu, đổi sang vé miễn phí và thử lại dẫn đến đúng vé', async () => {
  let attempts = 0;
  const view = page(async () => {
    if (++attempts === 1) throw new Error('Hết chỗ');
    return { status: 'paid', ticket_ids: [42] };
  });
  view.choose(50000);
  await view.submit();
  assert.equal(view.ticketChoices[0].disabled, false);
  assert.equal(view.registerBtn[0].disabled, false);
  assert.equal(view.registerError.label, 'Hết chỗ');
  assert.equal(view.registerError['d-none'], false);
  assert.equal(view.location.href, '');
  view.choose(0);
  assert.equal(view.holdNotice['d-none'], true);
  assert.equal(view.registerBtn.label, 'Đăng ký vé');
  await view.submit();
  assert.equal(attempts, 2);
  assert.equal(view.location.href, '/me/tickets/42');
  assert.match(view.toasts[0], /Vé của tôi/);
  assert.doesNotMatch(view.toasts[0], /đã gửi/i);
});
