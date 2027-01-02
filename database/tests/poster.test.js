// P1.10 — kiểm thử API poster cục bộ, không dùng MySQL, GPU hay tài khoản Cloudinary thật.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { test } = require('node:test');
const express = require('express');
const { startFakeAiService, posterFixture } = require('./_fake_ai');

Object.assign(process.env, {
  SESSION_SECRET: randomUUID(),
  DB_HOST: '127.0.0.1',
  DB_USER: 'offline',
  DB_NAME: 'offline',
  AI_SERVICE_URL: '',
  AI_SERVICE_TOKEN: randomUUID(),
  AI_RATE_LIMIT_PER_MINUTE: '100',
  GEMINI_API_KEY: '',
  AI_EXTRAS: 'true',
});
const env = require('../../src/config/env');
const db = require('../../src/config/db');
const gemini = require('../../src/ai/gemini');
const upload = require('../../src/services/upload');
const { responseHelpers } = require('../../src/utils/response');
const csrf = require('../../src/middlewares/csrf');
const { errorHandler } = require('../../src/middlewares/error');
const routes = require('../../src/routes');

const endpoint = '/api/organizer/ai/posters';
const input = { event_id: 1, title: 'Workshop AI', description: 'Sinh viên cùng lập trình', style: 'modern' };

async function setup(t) {
  const ai = startFakeAiService();
  env.aiService.url = ai.url;
  t.after(() => ai.close());
  const session = { user: { id: 2, organizer_id: 3, role: 'organizer' }, csrfToken: randomUUID() };
  const logs = [];
  t.mock.method(db, 'one', async () => ({ id: 1, category: 'Công nghệ' }));
  t.mock.method(db, 'query', async (sql, args) => {
    if (sql.includes('INSERT INTO ai_logs')) {
      const [feature, , , kind, input, output, , status, error] = args;
      logs.push({ feature, kind, input, output, status, error });
    }
    return [];
  });
  t.mock.method(gemini, 'generateJson', async () => ({ scene: 'students coding' }));
  const save = t.mock.method(upload, 'uploadDataUrl', async () => ({ url: '/covers/chosen.png' }));
  const app = express();
  app.use(express.json(), responseHelpers, (req, res, next) => {
    req.session = session;
    next();
  });
  app.use(csrf, routes, errorHandler);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const post = async (suffix = '', body = input) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${endpoint}${suffix}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': session.csrfToken },
      body: JSON.stringify(body),
    });
    return { status: response.status, ...(await response.json()) };
  };
  return { post, session, save, logs, state: ai.state };
}

test('trả đủ bốn ảnh để chọn, chỉ tải ảnh đã chọn lên một lần', async (t) => {
  const { post, session, save, logs } = await setup(t);
  const res = await post();
  assert.equal(res.status, 200);
  assert.deepEqual(
    res.data.images.map((image) => image.index),
    [0, 1, 2, 3],
  );
  assert.equal(res.data.hashes, undefined);
  assert.equal(session.posterHashes.length, 4);
  assert.equal(save.mock.callCount(), 0);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].feature, 'AI04');
  assert.equal(logs[0].kind, 'image');
  assert.equal(logs[0].status, 'ok');
  const choice = { event_id: 1, data_url: res.data.images[2].data_url };
  const saved = await post('/choose', choice);
  assert.equal(saved.status, 200);
  assert.equal(saved.data.cover_url, '/covers/chosen.png');
  assert.equal((await post('/choose', choice)).status, 400);
  assert.equal(save.mock.callCount(), 1);
  assert.equal(save.mock.calls[0].arguments[0], choice.data_url);
});

test('dịch vụ trả sai số ảnh thì báo lỗi và không ghi nhận lô lỗi trong phiên', async (t) => {
  const { post, session, save, logs, state } = await setup(t);
  const image = posterFixture();
  for (const n of [0, 1, 2, 3, 5]) {
    state.posterImages = Array(n).fill(image);
    const res = await post();
    assert.equal(res.status, 503, `${n} ảnh`);
    assert.equal(res.error.code, 'AI_UNAVAILABLE');
    assert.equal(logs.at(-1).status, 'error');
    assert.equal(session.posterHashes, undefined);
  }
  assert.equal((await post('/choose', { event_id: 1, data_url: image.data_url })).status, 400);
  assert.equal(save.mock.callCount(), 0);
});

test('chỉ một ảnh lỗi cũng không trả lô ảnh hỏng hoặc thay lô hợp lệ trước đó', async (t) => {
  const { post, session, save, logs, state } = await setup(t);
  const good = await post();
  const previous = session.posterHashes;
  const image = good.data.images[0];
  const damaged = Buffer.from(image.data_url.split(',')[1], 'base64');
  damaged[42] ^= 1;
  for (const bad of [
    null,
    {},
    { data_url: 'data:image/gif;base64,AAAA' },
    { data_url: 'data:image/png;base64,' },
    { data_url: 'data:image/png;base64,AAAA' },
    { data_url: image.data_url + '!' },
    { data_url: image.data_url.slice(0, -16) },
    { data_url: `data:image/png;base64,${damaged.toString('base64')}` },
    posterFixture(512, 512),
  ]) {
    state.posterImages = [image, image, bad, image];
    const res = await post();
    assert.equal(res.status, 503);
    assert.equal(res.error.code, 'AI_UNAVAILABLE');
    assert.equal(res.data, undefined);
    assert.equal(session.posterHashes, previous);
    assert.equal(logs.at(-1).status, 'error');
    assert.doesNotMatch(JSON.stringify(logs.at(-1)), /data:image/);
  }
  assert.equal(save.mock.callCount(), 0);
});

test('danh sách ảnh sai kiểu bị từ chối trước khi tạo lựa chọn', async (t) => {
  const { post, session, logs, state } = await setup(t);
  state.posterImages = { length: 4 };
  const res = await post();
  assert.equal(res.status, 503);
  assert.equal(res.error.code, 'AI_UNAVAILABLE');
  assert.equal(session.posterHashes, undefined);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].status, 'error');
});
