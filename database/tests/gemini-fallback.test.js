// Model chính quá tải: chuyển model dự phòng và dùng luôn trong 5 phút, không chờ model chính ở từng lượt.
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { test } = require('node:test');

Object.assign(process.env, {
  SESSION_SECRET: 'test',
  DB_HOST: '127.0.0.1',
  DB_USER: 'offline',
  DB_NAME: 'offline',
  GEMINI_API_KEY: 'test',
  GEMINI_MODEL_MAIN: 'chinh',
  GEMINI_MODEL_LITE: 'nhe',
  GEMINI_MODEL_FALLBACK: 'du-phong',
});
const env = require('../../src/config/env');
const db = require('../../src/config/db');
const gemini = require('../../src/ai/gemini');

test('Model chính lỗi 503 thì các lượt sau bỏ qua nó cho tới hết thời gian chờ', async (t) => {
  const called = [];
  let mainDown = true;
  const server = http.createServer((req, res) => {
    const model = req.url.match(/models\/([^:]+):/)[1];
    called.push(model);
    req.resume();
    const down = model === 'chinh' && mainDown;
    res.writeHead(down ? 503 : 200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify(
        down
          ? { error: { code: 503, message: 'high demand', status: 'UNAVAILABLE' } }
          : { candidates: [{ content: { role: 'model', parts: [{ text: model }] }, finishReason: 'STOP' }] },
      ),
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  env.gemini.baseUrl = `http://127.0.0.1:${server.address().port}`;
  t.mock.method(db, 'query', async () => ({}));
  const ask = async () => (await gemini.generate({ feature: 'AI02', contents: 'xin chào' })).text;

  assert.equal(await ask(), 'du-phong');
  assert.equal(await ask(), 'du-phong');
  assert.deepEqual(called, ['chinh', 'du-phong', 'du-phong']);

  mainDown = false;
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 6 * 60 * 1000);
  assert.equal(await ask(), 'chinh', 'hết 5 phút thì thử lại model chính');
});
