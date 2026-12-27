// P1.11 — kiểm thử AI05 qua aiService và lệnh gán nhãn, không cần MySQL hay mô hình thật.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');

Object.assign(process.env, {
  SESSION_SECRET: randomUUID(),
  DB_HOST: '127.0.0.1',
  DB_USER: 'offline',
  DB_NAME: 'offline',
  AI_SERVICE_URL: 'http://ai-service.invalid',
  AI_SERVICE_TOKEN: randomUUID(),
});
const db = require('../../src/config/db');
const aiService = require('../../src/services/aiService');
const { labelFeedbacks, relabelAll } = require('../../src/ai/sentiment');
const { run } = require('../../scripts/label-sentiment');

const feedbacks = [
  { id: 12, rating: 1, comment: '  Rất vui  ' },
  { id: 4, rating: 3, comment: '  ' },
  { id: 7, rating: 5, comment: 'Chờ quá lâu' },
];
const positive = { label: 'positive', score: 1 };
const negative = { label: 'negative', score: 0 };

function setup(t, rows = feedbacks, onWrite = () => ({ affectedRows: 1 })) {
  const requests = [];
  const logs = [];
  const updates = [];
  const response = { model: 'demo', results: [positive, negative] };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ path: new URL(url).pathname, ...JSON.parse(options.body) });
    return Response.json(response);
  });
  const query = t.mock.method(db, 'query', async (sql, params) => {
    if (sql.startsWith('SELECT id FROM feedbacks')) return rows.map(({ id }) => ({ id }));
    if (sql.startsWith('SELECT id, rating')) return rows;
    if (sql.includes('INSERT INTO ai_logs')) {
      logs.push({ feature: params[0], userId: params[1], kind: params[3], status: params[7] });
      return {};
    }
    if (sql.startsWith('UPDATE feedbacks')) {
      const result = onWrite(sql, params);
      updates.push(params);
      return result;
    }
    if (sql.includes('GROUP BY sentiment')) return [];
    throw new Error('Truy vấn ngoài dự kiến');
  });
  return { requests, logs, updates, response, query };
}

test('Ghép nhãn đúng thứ tự phản hồi, bỏ qua nhận xét trống và nhận điểm 0, 1', async (t) => {
  const { requests, logs, updates } = setup(t);
  assert.deepEqual(await labelFeedbacks([4, 7, 12], { userId: 10 }), { model: 2, rating: 1 });
  assert.deepEqual(requests, [{ path: '/sentiment', texts: ['Rất vui', 'Chờ quá lâu'] }]);
  assert.deepEqual(logs, [{ feature: 'AI05', userId: 10, kind: 'classify', status: 'ok' }]);
  assert.deepEqual(updates, [
    ['positive', 1, 'demo', 12],
    ['negative', 0, 'demo', 7],
    ['neutral', null, 'rating', 4],
  ]);
});

test('Chỉ có phản hồi trống thì gán theo sao và không gọi dịch vụ', async (t) => {
  const rows = [feedbacks[1], { id: 5, rating: 4, comment: null }];
  const { requests, updates } = setup(t, rows);
  assert.deepEqual(await labelFeedbacks([4, 5]), { model: 0, rating: 2 });
  assert.equal(requests.length, 0);
  assert.deepEqual(updates, [
    ['neutral', null, 'rating', 4],
    ['positive', null, 'rating', 5],
  ]);
});

test('Thiếu hoặc thừa kết quả, sai tên, nhãn hay xác suất đều ghi lỗi trước khi lưu', async (t) => {
  const { logs, response, updates } = setup(t);
  const invalid = [
    ...[null, ' ', 'rating', 42].map((model) => ({ model })),
    ...[null, [], [positive], [positive, negative, positive], [positive, null]].map((results) => ({ results })),
    { results: [positive, { label: 'unknown', score: 0.5 }] },
    ...[undefined, null, '0.9', -0.1, 1.1].map((score) => ({ results: [positive, { label: 'neutral', score }] })),
  ];
  for (const bad of invalid) {
    Object.assign(response, { model: 'demo', results: [positive, negative] }, bad);
    await assert.rejects(aiService.sentiment(['a', 'b']), { code: 'AI_UNAVAILABLE', status: 503 });
  }
  assert.equal(logs.length, invalid.length);
  assert.ok(logs.every((log) => log.status === 'error'));
  assert.equal(updates.length, 0);
});

test('Một kết quả sai ở cuối lô khiến cả lô dùng số sao, không ghi một phần nhãn AI', async (t) => {
  const { response, updates } = setup(t);
  response.results[1] = { label: 'positive', score: 4 };
  assert.deepEqual(await labelFeedbacks([12, 4, 7]), { model: 0, rating: 3 });
  assert.deepEqual(updates, [
    ['negative', null, 'rating', 12],
    ['neutral', null, 'rating', 4],
    ['positive', null, 'rating', 7],
  ]);
});

test('Dịch vụ lỗi từ lô thứ hai thì giữ kết quả của 64 nhận xét đầu', async (t) => {
  const rows = Array.from({ length: 65 }, (_, i) => ({ id: i + 1, rating: 2, comment: 'Vui' }));
  const { response, updates, logs } = setup(t, rows);
  response.results = Array(64).fill(positive);
  globalThis.fetch.mock.mockImplementationOnce(async () => new Response(null, { status: 503 }), 1);
  assert.deepEqual(await relabelAll(), { total: 65, model: 64, rating: 1 });
  assert.equal(logs[0].status, 'ok');
  assert.equal(logs[1].status, 'error');
  assert.equal(updates.length, 65);
  assert.deepEqual(updates[63], ['positive', 1, 'demo', 64]);
  assert.deepEqual(updates[64], ['negative', null, 'rating', 65]);
});

const missingOnly = /WHERE id = \? AND \(sentiment IS NULL OR sentiment_model = 'rating'\)/;

test('Không dùng số sao ghi đè nhãn sẵn có khi gán lại toàn bộ', async (t) => {
  const { response, updates } = setup(t, [feedbacks[0]], (sql) => {
    assert.match(sql, missingOnly);
    return { affectedRows: 0 };
  });
  response.results = [];
  const result = await relabelAll({ onlyMissing: false });
  assert.deepEqual(result, { total: 1, model: 0, rating: 0 });
  assert.deepEqual(updates, [['negative', null, 'rating', 12]]);
});

test('Chỉ cho mô hình thay nhãn mới ghi bởi tiến trình khác khi yêu cầu gán lại toàn bộ', async (t) => {
  const { response } = setup(t, [feedbacks[0]], (sql) => ({ affectedRows: missingOnly.test(sql) ? 0 : 1 }));
  response.results = [positive];
  assert.deepEqual(await relabelAll(), { total: 1, model: 0, rating: 0 });
  assert.deepEqual(await relabelAll({ onlyMissing: false }), { total: 1, model: 1, rating: 0 });
});

test('Lỗi ghi MySQL không bị xử lý như lỗi mô hình', async (t) => {
  const { updates } = setup(t, feedbacks, () => {
    throw new Error('Lỗi ghi');
  });
  await assert.rejects(labelFeedbacks([12, 4, 7]), /Lỗi ghi/);
  assert.equal(updates.length, 0);
});

test('Dừng trước khi đọc hay cập nhật DB nếu mã sự kiện hoặc tùy chọn sai', async (t) => {
  const { query, requests } = setup(t);
  for (const value of ['0', '-1', 'abc', '', '1e3', '0x20', '1.5', '9007199254740992']) {
    await assert.rejects(run(['--all', '--event', value]));
  }
  for (const args of [['--event'], ['--event', '--all'], ['--event', '1', '--event', '2'], ['--evnt', '1'], ['17']]) {
    await assert.rejects(run(args));
  }
  for (const eventId of [NaN, 0, null, '', -1, 1.5, Infinity]) {
    await assert.rejects(relabelAll({ onlyMissing: false, eventId }));
  }
  assert.equal(query.mock.callCount(), 0);
  assert.equal(requests.length, 0);
});

test('Cả chọn phản hồi và thống kê chỉ xét sự kiện được yêu cầu', async (t) => {
  const { query } = setup(t, []);
  t.mock.method(console, 'info', () => {});
  await run(['--event', '17']);
  await run(['--all', '--event=23']);
  await run([]);
  const calls = query.mock.calls.map((c) => c.arguments);
  assert.equal(calls.length, 6);
  assert.match(calls[0][0], /sentiment IS NULL/);
  assert.doesNotMatch(calls[2][0], /sentiment IS NULL/);
  for (const [i, [sql, params]] of calls.entries()) {
    if (i < 4) {
      assert.match(sql, /event_id = \?/);
      assert.deepEqual(params, [i < 2 ? 17 : 23]);
    } else {
      assert.doesNotMatch(sql, /event_id/);
      assert.deepEqual(params, []);
    }
  }
});
