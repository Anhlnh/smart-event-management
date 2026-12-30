const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');

// Chạy được cả khi chưa có .env. Giả lập HTTP và ghi log, vẫn đi qua aiService của ứng dụng.
const token = randomUUID();
Object.assign(process.env, {
  SESSION_SECRET: randomUUID(),
  DB_HOST: '127.0.0.1',
  DB_USER: 'offline',
  DB_NAME: 'offline',
  AI_SERVICE_URL: 'http://ai-service.invalid',
  AI_SERVICE_TOKEN: token,
});
const db = require('../src/config/db');
const env = require('../src/config/env');
const gemini = require('../src/ai/gemini');
const { run } = require('./ai-check');
const serviceOnly = ['--service-only'];
const realModels = [...serviceOnly, '--real-models'];

function setup(t, overrides = {}) {
  const requests = [];
  const output = [];
  const responses = {
    '/health': { ok: true },
    '/embed': { vectors: [[0.6, 0.8]] },
    '/rerank': { scores: [1, 0] },
    ...overrides,
  };
  const main = t.mock.method(gemini, 'generate', async () => ({ text: 'ok' }));
  const lite = t.mock.method(gemini, 'generateJson', async () => ({ city: 'Hà Nội' }));
  t.mock.method(db, 'query', async () => []);
  t.mock.method(console, 'info', (line) => output.push(line));
  t.mock.method(console, 'error', (line) => output.push(line));
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.redirect, 'error');
    const path = new URL(url).pathname;
    const header = new Headers(options.headers).get('X-AI-Token');
    requests.push([options.method || 'GET', path, header]);
    if (path === '/rerank' && !header) {
      assert.deepEqual(JSON.parse(options.body).passages, []);
      return new Response(null, { status: overrides.anonymousStatus ?? 401 });
    }
    if (path !== '/health' && header !== token) return new Response(null, { status: 401 });
    return Response.json(responses[path]);
  });
  t.after(() => {
    env.aiService.token = token;
    assert.ok(!output.join('\n').includes(token));
  });
  return { requests, main, lite, output };
}

test('kiểm tra riêng xác nhận thiếu token bị chặn trước khi thử hai POST có token, bỏ qua Gemini', async (t) => {
  const { requests, main, lite } = setup(t);
  assert.equal(await run(serviceOnly), true);
  assert.deepEqual(requests, [
    ['GET', '/health', null],
    ['POST', '/rerank', null],
    ['POST', '/embed', token],
    ['POST', '/rerank', token],
  ]);
  assert.equal(main.mock.callCount() + lite.mock.callCount(), 0);
});

test('kiểm tra mô hình thật vẫn đòi 401 và thử đủ hai mô hình qua Node', async (t) => {
  const { requests, main, lite, output } = setup(t, {
    '/health': { ok: true, embed_model: 'encoder-test', rerank_model: 'ranker-test' },
  });
  assert.equal(await run(realModels), true);
  assert.equal(main.mock.callCount() + lite.mock.callCount(), 0);
  assert.deepEqual(requests, [
    ['GET', '/health', null],
    ['POST', '/rerank', null],
    ['POST', '/embed', token],
    ['POST', '/rerank', token],
  ]);
  assert.match(output.join('\n'), /401/);
});

for (const [description, embed, rerank] of [
  ['dùng vector băm', 'hash (giả lập)', 'ranker-test'],
  ['tắt xếp hạng', 'encoder-test', null],
  ['thiếu tên bộ mã hoá', '  ', 'ranker-test'],
  ['tên bộ xếp hạng sai kiểu', 'encoder-test', true],
]) {
  test(`--real-models dừng trước khi gửi token nếu ${description}`, async (t) => {
    const { requests, output } = setup(t, {
      '/health': { ok: true, embed_model: embed, rerank_model: rerank },
    });
    assert.equal(await run(realModels), false);
    assert.deepEqual(requests, [['GET', '/health', null]]);
    assert.match(output.join('\n'), /EMBED_BACKEND.*RERANK_ENABLED/);
  });
}

test('vẫn thử được đường truyền với backend giả khi chỉ dùng --service-only', async (t) => {
  setup(t, { '/health': { ok: true, embed_model: 'hash (giả lập)', rerank_model: null } });
  assert.equal(await run(serviceOnly), true);
});

for (const status of [200, 307, 422, 503]) {
  test(`không gửi token nếu yêu cầu ẩn danh trả ${status} thay vì 401`, async (t) => {
    const { requests, output } = setup(t, { anonymousStatus: status });
    assert.equal(await run(serviceOnly), false);
    assert.deepEqual(requests, [
      ['GET', '/health', null],
      ['POST', '/rerank', null],
    ]);
    assert.match(output.join('\n'), new RegExp(`HTTP ${status}`));
  });
}

test('lệnh mặc định vẫn kiểm tra cả Gemini và ai-service', async (t) => {
  const { requests, main, lite } = setup(t);
  assert.equal(await run([]), true);
  assert.equal(main.mock.callCount(), 1);
  assert.equal(lite.mock.callCount(), 1);
  assert.equal(requests.length, 3);
});

test('gõ sai tùy chọn không làm phát sinh lượt gọi mô hình', async (t) => {
  const { requests, main, lite } = setup(t);
  assert.equal(await run(['--service-onl']), false);
  assert.equal(await run(['--real-models']), false);
  assert.equal(await run([...realModels, '--typo']), false);
  assert.equal(await run([...serviceOnly, ...serviceOnly]), false);
  assert.equal(requests.length + main.mock.callCount() + lite.mock.callCount(), 0);
});

test('thiếu địa chỉ dịch vụ thì báo tên biến và không gửi yêu cầu', async (t) => {
  const { requests, output } = setup(t);
  const url = env.aiService.url;
  t.after(() => {
    env.aiService.url = url;
  });
  env.aiService.url = '';
  assert.equal(await run(serviceOnly), false);
  assert.equal(requests.length, 0);
  assert.match(output.join('\n'), /AI_SERVICE_URL/);
});

test('thiếu token phải dừng sau /health dù dịch vụ vẫn hoạt động', async (t) => {
  const { requests, output } = setup(t);
  env.aiService.token = '   ';
  assert.equal(await run(serviceOnly), false);
  assert.equal(requests.length, 1);
  assert.match(output.join('\n'), /AI_SERVICE_TOKEN/);
});

test('token sai bị từ chối ở /embed, không gọi tiếp /rerank', async (t) => {
  const { requests, output } = setup(t);
  env.aiService.token = randomUUID();
  assert.equal(await run(serviceOnly), false);
  assert.deepEqual(
    requests.map((r) => r[1]),
    ['/health', '/rerank', '/embed'],
  );
  assert.ok(!output.join('\n').includes(env.aiService.token));
});

for (const [description, response] of [
  ['dịch vụ chưa sẵn sàng', { '/health': { ok: false } }],
  ['trạng thái không phải boolean', { '/health': { ok: 'false' } }],
  ['thừa vector', { '/embed': { vectors: [[1], [1]] } }],
  ['vector rỗng', { '/embed': { vectors: [[]] } }],
  ['vector chưa chuẩn hóa', { '/embed': { vectors: [[1, 1]] } }],
  ['phần tử vector không phải số', { '/embed': { vectors: [['1']] } }],
  ['thiếu điểm', { '/rerank': { scores: [0.9] } }],
  ['điểm ngoài khoảng', { '/rerank': { scores: [0.5, 1.1] } }],
  ['điểm không phải số', { '/rerank': { scores: [null, 0] } }],
]) {
  test(`báo lỗi khi ${description}`, async (t) => {
    setup(t, response);
    assert.equal(await run(serviceOnly), false);
  });
}
