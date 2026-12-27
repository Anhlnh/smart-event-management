// P1.05 — chạy cả bộ xếp hạng BM25 của Node, chỉ giả lập MySQL và HTTP tới ai-service.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { setImmediate: tick } = require('node:timers/promises');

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
const hit = { id: 'event:12', type: 'event', score: 0.75 };
const query = 'robotics';
const mode = 'hybrid_rerank';
const unavailable = { code: 'AI_UNAVAILABLE', status: 503 };

function setup(t) {
  // Mỗi ca có kho BM25 và thời gian chờ thử lại riêng.
  delete require.cache[require.resolve('../../src/modules/events/events.search')];
  const events = require('../../src/modules/events/events.search');
  const rows = [{ id: 12, title: 'Robotics', category: 'Công nghệ', mode: 'offline', is_past: 0 }];
  const logs = [];
  const requests = [];
  const replies = { '/search': { mode, results: [hit] }, '/search/index': { indexed: 1 } };
  t.mock.method(db, 'query', async (sql, params) => {
    if (sql.includes('INSERT INTO ai_logs')) {
      logs.push({ feature: params[0], userId: params[1], kind: params[3], status: params[7] });
      return {};
    }
    if (sql.includes('FROM events e')) {
      return sql.includes('e.id IN (?)') ? rows.filter((e) => params.at(-1).includes(e.id)) : rows;
    }
    if (sql.includes('FROM videos vd') || sql.includes('FROM speakers s')) return [];
    throw new Error('Truy vấn ngoài dự kiến');
  });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = new URL(url).pathname;
    requests.push({ path, ...JSON.parse(options.body) });
    return Response.json(await replies[path]);
  });
  return { events, rows, requests, replies, logs };
}

test('Nhận đủ bốn chế độ, giữ thứ tự, cho phép điểm 0 và kết quả rỗng', async (t) => {
  const { requests, replies, logs } = setup(t);
  const types = ['event', 'speaker'];
  for (const algorithm of ['bm25', 'dense', 'hybrid', 'hybrid_rerank']) {
    const results = [hit, { id: 'speaker:12', type: 'speaker', score: 0 }];
    replies['/search'] = { mode: algorithm, results };
    assert.deepEqual(await aiService.search({ query, types, topK: 2, mode: algorithm }), results);
    assert.deepEqual(requests.at(-1), { path: '/search', query, types, top_k: 2, mode: algorithm });
  }
  replies['/search'] = { mode, results: [] };
  assert.deepEqual(await aiService.search({ query }), []);
  assert.ok(logs.every((log) => log.status === 'ok'));
});

test('Từ chối cả danh sách khi sai chế độ, mã tài liệu, loại, điểm hoặc số lượng', async (t) => {
  const { logs, replies } = setup(t);
  const invalid = [
    null,
    { mode: 'dense', results: [hit] },
    { mode, results: null },
    { mode, results: [hit, null] },
    { mode, results: [hit, hit] },
    { mode, results: [hit, { id: 'video:1', type: 'video', score: 1 }] },
    { mode, results: [1, 2, 3].map((id) => ({ ...hit, id: `event:${id}` })) },
    ...[null, 7, '12', 'event:0', 'event:1.2', 'event:9007199254740992', 'speaker:3', 'event:2:3'].map((id) => ({
      mode,
      results: [{ ...hit, id }],
    })),
    ...[undefined, null, '0.6', -1].map((score) => ({ mode, results: [{ ...hit, score }] })),
  ];
  for (const bad of invalid) {
    replies['/search'] = bad;
    await assert.rejects(aiService.search({ query, types: ['event', 'speaker'], topK: 2 }), unavailable);
  }
  assert.equal(logs.length, invalid.length);
  assert.ok(logs.every((log) => log.status === 'error'));
});

test('Chỉ xác nhận lập chỉ mục khi số lượng khớp chính xác, kể cả kho rỗng', async (t) => {
  const { replies, logs } = setup(t);
  const documents = [{ id: 'event:12', type: 'event', title: 'Robotics' }];
  for (const indexed of [undefined, '1', 2, 0]) {
    replies['/search/index'] = { indexed };
    await assert.rejects(aiService.indexSearch(documents), unavailable);
    assert.equal(logs.at(-1).status, 'error');
  }
  assert.deepEqual(await aiService.indexSearch([]), { indexed: 0 });
  assert.equal(logs.at(-1).status, 'ok');
});

test('Điểm dạng chuỗi chuyển sang BM25, sau 60 giây thử lại tìm kiếm mà không nạp lại kho', async (t) => {
  const { events, logs, requests, replies } = setup(t);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  replies['/search'] = { mode, results: [{ ...hit, score: '0.75' }] };
  const fallback = await events.search(query, { type: 'event' }, { userId: 7 });
  assert.equal(fallback.engine, 'fulltext');
  assert.deepEqual(
    fallback.events.map((e) => e.id),
    [12],
  );
  assert.deepEqual(logs, [{ feature: 'AI01', userId: 7, kind: 'search', status: 'error' }]);
  now += 59999;
  assert.equal((await events.search(query)).engine, 'fulltext');
  assert.equal(requests.length, 1);
  now++;
  replies['/search'] = { mode, results: [hit] };
  assert.equal((await events.search(query)).engine, 'semantic');
  assert.deepEqual(
    requests.map((r) => r.path),
    ['/search', '/search'],
  );
});

test('Kho thiếu tài liệu dùng BM25 đến khi nạp lại thành công, nhiều người tìm chỉ nạp một lần', async (t) => {
  const { events, requests, replies } = setup(t);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  replies['/search/index'] = { indexed: 0 };
  await assert.rejects(events.rebuildIndex(), unavailable);
  now += 59999;
  assert.equal((await events.search(query)).engine, 'fulltext');
  assert.equal(requests.length, 1);
  now++;
  const retry = Promise.withResolvers();
  replies['/search/index'] = retry.promise;
  const results = await Promise.all([events.search(query), events.search(query)]);
  assert.ok(results.every((r) => r.engine === 'fulltext' && r.events[0].id === 12));
  assert.deepEqual(
    requests.map((r) => r.path),
    ['/search/index', '/search/index'],
  );
  retry.resolve({ indexed: 1 });
  await tick();
  assert.equal((await events.search(query)).engine, 'semantic');
  assert.equal(requests.at(-1).path, '/search');
});

test('Công bố khi đang nạp kho thì tìm được ngay bằng BM25 và nạp kho mới sau lượt cũ', async (t) => {
  const { events, rows, requests, replies } = setup(t);
  const first = Promise.withResolvers();
  replies['/search/index'] = first.promise;
  const initial = events.rebuildIndex();
  await tick();
  assert.equal(requests[0].documents.length, 1);
  rows.push({ ...rows[0], id: 15, title: 'Blockchain' });
  events.scheduleReindex(0);
  events.scheduleReindex(0);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const during = await events.search('blockchain');
  assert.equal(during.engine, 'fulltext');
  assert.equal(during.events[0].id, 15);
  assert.equal(requests.length, 1);
  replies['/search/index'] = { indexed: 2 };
  first.resolve({ indexed: 1 });
  await initial;
  await tick();
  assert.equal(requests.length, 2);
  assert.deepEqual(
    requests[1].documents.map((d) => d.id),
    ['event:12', 'event:15'],
  );
  assert.equal((await events.search(query)).engine, 'semantic');
});

test('Truy vấn BM25 cũ về muộn không được ghi đè kho vừa cập nhật', async (t) => {
  const { events, rows } = setup(t);
  t.mock.method(aiService, 'isConfigured', () => false);
  const older = Promise.withResolvers();
  const snapshot = [...rows];
  db.query.mock.mockImplementationOnce(() => older.promise);
  const first = events.search(query);
  rows.push({ ...rows[0], id: 15, title: 'Blockchain' });
  events.scheduleReindex();
  assert.equal((await events.search('blockchain')).events[0].id, 15);
  older.resolve(snapshot);
  await first;
  assert.deepEqual(
    (await events.search('blockchain')).events.map((e) => e.id),
    [15],
  );
});

test('Lỗi đọc MySQL phải được báo và không giữ lại trong bộ nhớ BM25', async (t) => {
  const { events } = setup(t);
  t.mock.method(aiService, 'isConfigured', () => false);
  db.query.mock.mockImplementationOnce(async () => {
    throw new Error('Lỗi MySQL');
  });
  await assert.rejects(events.search(query), /Lỗi MySQL/);
  assert.equal((await events.search(query)).events[0].id, 12);
});
