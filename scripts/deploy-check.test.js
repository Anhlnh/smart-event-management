// P6.02, P6.10 — kiểm tra kết quả HTTP giả lập, không cần cấu hình SEMS hay mạng.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { checkSite } = require('./deploy-check');

const site = 'https://sems.example';
const sha = '1234abcd';
const page = (v) => `<link href="/css/app.css?v=${v}"><script src="/js/api.js?v=${v}"></script>`;
function mock(overrides = {}) {
  const pages = {
    '/healthz': { ok: true, data: { status: 'up' } },
    '/api/events?limit=1': { ok: true, data: [{ id: 1, title: 'Ngày hội' }], meta: { total: 19 } },
    '/': page(sha),
    '/login': page(sha),
    ...overrides,
  };
  return async (url, options) => {
    assert.equal(options.redirect, 'manual');
    assert.equal(options.cache, 'no-store');
    const body = pages[url.pathname + url.search];
    return typeof body === 'string' ? new Response(body) : Response.json(body);
  };
}

test('đối chiếu 8 ký tự đầu của SHA trên cả hai trang và đọc được API', async () => {
  assert.deepEqual(await checkSite(site, sha.repeat(5), mock()), { version: sha, total: 19 });
});

test('máy cá nhân không cần SHA, không có sự kiện sắp tới vẫn kiểm tra được', async () => {
  const api = { ok: true, data: [], meta: { total: 0 } };
  const result = await checkSite('http://localhost:3000', undefined, mock({ '/api/events?limit=1': api }));
  assert.equal(result.total, 0);
});

test('bản cũ, HTML lỗi hoặc phiên bản CSS/JS không đồng nhất đều bị phát hiện', async () => {
  await assert.rejects(checkSite(site, 'abcd0000', mock()), /1234abcd, cần abcd0000/);
  for (const html of ['', page('deadbeef'), page(sha).replace(sha, '12345678')]) {
    await assert.rejects(checkSite(site, sha, mock({ '/login': html })), /\/login/);
  }
});

test('không chỉ dựa vào mã HTTP 200 của healthz', async () => {
  await assert.rejects(checkSite(site, sha, mock({ '/healthz': { ok: true } })), /healthz/);
  for (const data of [
    null,
    { ok: false },
    { ok: true, data: [], meta: { total: 12 } },
    { ok: true, data: [null], meta: { total: 1 } },
  ]) {
    await assert.rejects(checkSite(site, sha, mock({ '/api/events?limit=1': data })), /API sự kiện/);
  }
  await assert.rejects(
    checkSite(site, sha, async () => new Response('nội dung riêng', { status: 302 })),
    {
      message: '/healthz — HTTP 302',
    },
  );
});

test('từ chối URL có bí mật, HTTP ngoài máy và SHA không hợp lệ trước khi gọi mạng', async () => {
  for (const [url, ref] of [
    ['https://user@sems.example', sha],
    [site + '/?key=test', sha],
    ['http://sems.example', sha],
    [site],
    [site, 'main'],
  ]) {
    await assert.rejects(checkSite(url, ref, assert.fail), /Cách dùng|HTTPS/);
  }
});
