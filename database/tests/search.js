// Kiểm tra tìm kiếm dự phòng AI01 và bộ lọc của agent AI02. Cần MySQL đã nạp schema + seed. Chạy: npm run test:search
const assert = require('node:assert/strict');
const { mock } = require('node:test');
process.env.AI_SERVICE_URL = '';

const dayjs = require('dayjs');
const db = require('../../src/config/db');
const { parseIntent } = require('../../src/modules/events/events.intent');
const { search } = require('../../src/modules/events/events.search');
const aiService = require('../../src/services/aiService');
const { runTool } = require('../../src/ai/agent/handlers');
const items = require('../../scripts/evaluation/datasets/search.json');

const MIN_HIT_AT_5 = 0.9;

function testIntent() {
  const thu = dayjs('2026-12-24'); // thứ Năm
  const at = (q, filters) => parseIntent(q, filters, thu);
  assert.deepEqual(at('workshop AI miễn phí cuối tuần'), {
    text: 'workshop AI',
    intent: { price: 'free', from: '2026-12-26', to: '2026-12-27' },
    labels: [
      { key: 'price', label: 'Miễn phí' },
      { key: 'range', label: 'Cuối tuần' },
    ],
  });
  assert.deepEqual(at('tháng 2 năm 2024').intent, { from: '2024-02-01', to: '2024-02-29' });
  assert.deepEqual(at('hội trại 2024').intent, { year: 2024 });
  assert.equal(at('thứ ba').intent.from, '2026-12-29', 'thứ đã qua trong tuần thì lấy tuần sau');
  assert.equal(at('thứ năm').intent.from, '2026-12-24');
  assert.deepEqual(at('sinh viên năm thứ 3').intent, {}, '"năm thứ 3" không phải thứ Ba');
  assert.deepEqual(at('hội trại CS2').intent, {});
  assert.deepEqual(at('miễn phí', { price: 'paid' }).intent, {}, 'bộ lọc tự chọn thắng ý đoán được');
  console.info('  ✔ Đọc ý lọc từ câu tìm: giá, ngày, thứ, tháng, năm');
}

async function testAgentSearch() {
  const ask = (query, mode, limit) => runTool('search_events', { query, mode, limit }, { user: null });
  const ids = (rows) => rows.map((row) => row.id);
  // Hình thức do agent chỉ định phải khớp chính xác. Trên web, sự kiện kết hợp vẫn có thể tham dự trực tuyến.
  const web = await search('sự kiện online', { type: 'event', time: 'upcoming' });
  assert.ok(web.events.some((e) => e.mode === 'hybrid'));
  assert.ok(web.events.every((e) => ['online', 'hybrid'].includes(e.mode)));
  const online = await ask('sự kiện online', 'online');
  assert.ok(online.result.count && online.result.events.every((e) => e.mode === 'online'));
  const hybrid = await ask('sự kiện hybrid', 'hybrid', 5);
  const hybridInDb = await db.query(
    "SELECT id FROM events WHERE mode = 'hybrid' AND status = 'published' AND end_at >= NOW() ORDER BY id",
  );
  assert.deepEqual(
    ids(hybrid.cards).sort((a, b) => a - b),
    ids(hybridInDb).slice(0, 5),
  );
  const keyword = await ask('AI tạo sinh hybrid', 'hybrid');
  assert.equal(keyword.result.engine, 'fulltext');
  assert.equal(keyword.cards[0].id, 3);

  // Xếp 12 sự kiện khác hình thức lên trước hai sự kiện hybrid. Dùng MySQL thật để lọc trạng thái và hình thức.
  const ranked = [1, 2, 4, 5, 6, 7, 8, 9, 10, 12, 13, 14, 11, 3, 21, 24];
  mock.method(aiService, 'isConfigured', () => true);
  mock.method(aiService, 'search', async () =>
    ranked.map((id, i) => ({ id: `event:${id}`, type: 'event', score: 1 - i / 100 })),
  );
  try {
    const { result, cards } = await ask('robotics', 'hybrid');
    assert.equal(result.engine, 'semantic');
    assert.deepEqual(ids(result.events), [11, 3]);
    assert.deepEqual(ids(cards), [11, 3]);
    const relaxed = await ask('robotics năm 2019', 'hybrid', 1);
    assert.deepEqual(ids(relaxed.cards), [11]);
    const offline = await ask('robotics', 'offline', 10);
    assert.equal(offline.result.count, 5);
    assert.ok(offline.result.events.every((e) => e.mode === 'offline'));
    aiService.search.mock.mockImplementation(async () => [{ id: 'event:8', type: 'event', score: 1 }]);
    const missing = await ask('robotics năm 2019', 'hybrid');
    assert.equal(missing.result.count, 0);
    assert.deepEqual(missing.cards, []);
  } finally {
    mock.restoreAll();
  }
  console.info('  ✔ AI02 lọc hình thức trước khi giới hạn kết quả, kể cả khi nới điều kiện thời gian');
}

async function main() {
  testIntent();
  const titles = async (q, filters, options) => (await search(q, filters, options)).events.map((e) => e.title);

  // Bộ câu đánh giá đã dùng để chỉnh thuật toán: đây là chốt chặn hồi quy, không phải số liệu đánh giá độc lập.
  // Seed web demo đã rút gọn: chỉ hỏi các câu còn đủ đáp án trong DB đang chạy (nạp db:seed:eval thì chạy đủ bộ).
  const inDb = new Set();
  for (const [type, table] of [
    ['event', 'events'],
    ['video', 'videos'],
  ]) {
    const rows = await db.query(`SELECT id FROM ${table}`);
    rows.forEach((row) => inDb.add(`${type}:${row.id}`));
  }
  let asked = 0;
  let hits = 0;
  for (const { query, types = [], relevant } of items) {
    const wanted = relevant.filter((id) => !id.startsWith('speaker:'));
    if (!wanted.length || !wanted.every((id) => inDb.has(id))) continue;
    asked += 1;
    const r = await search(query, { type: types.length === 1 ? types[0] : undefined });
    const top = [
      ...r.events.slice(0, 5).map((e) => `event:${e.id}`),
      ...r.videos.slice(0, 5).map((v) => `video:${v.id}`),
    ];
    if (top.some((id) => wanted.includes(id))) hits += 1;
  }
  assert.ok(asked >= 40, `chỉ còn ${asked} câu dùng được, kiểm tra lại seed`);
  assert.ok(hits / asked >= MIN_HIT_AT_5, `chỉ ${hits}/${asked} câu có kết quả đúng trong top 5`);
  console.info(`  ✔ ${hits}/${asked} câu đánh giá có kết quả đúng trong top 5`);

  assert.match((await titles('bong da'))[0], /bóng đá/i, 'gõ không dấu');
  assert.match((await titles('hakathon'))[0], /Hackathon/, 'gõ sai chính tả');
  assert.equal((await search('khởi nghệp')).corrected, 'khởi nghiệp');
  assert.ok(!(await titles('đêm nhạc')).some((t) => /đếm/.test(t)), 'có dấu thì không lẫn "đêm" với "đếm"');
  assert.deepEqual(await titles('mua vé concert blackpink'), []);
  for (const q of ['học máy', 'hoc may', 'machine learning']) {
    const found = await titles(q);
    assert.match(found[0], /học máy/i, q);
    assert.ok(!found.some((t) => /bóng đá|Hội trại/.test(t)), `"${q}" không khớp vào giữa "khoa học máy tính"`);
  }
  assert.deepEqual(await titles('%'), []);
  console.info('  ✔ Không dấu, sai chính tả, đúng dấu, câu lạc đề');

  const free = await search('sự kiện miễn phí');
  assert.ok(free.events.length && free.events.every((e) => Number(e.price_from) === 0));
  assert.deepEqual(free.applied, ['Miễn phí']);
  const dropped = await search('hackathon năm 2019');
  assert.deepEqual(dropped.dropped, ['Năm 2019']);
  assert.match(dropped.events[0].title, /Hackathon/);
  assert.ok((await search('tình nguyện', { time: 'past' })).events.every((e) => e.is_past));
  assert.ok((await search('tình nguyện', {}, { includePast: false })).events.every((e) => !e.is_past));
  console.info('  ✔ Ý lọc, nới lọc khi không có kết quả, sắp/đã diễn ra');
  await testAgentSearch();
}

main()
  .then(() => console.info('Tìm kiếm: đạt'))
  .catch((err) => {
    console.error('✖', err);
    process.exitCode = 1;
  })
  .finally(() => db.pool.end());
