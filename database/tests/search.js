// Kiểm tra tìm kiếm dự phòng (AI01 khi ai-service tắt). Cần MySQL đã nạp schema + seed. Chạy: npm run test:search
const assert = require('node:assert/strict');
process.env.AI_SERVICE_URL = '';

const dayjs = require('dayjs');
const db = require('../../src/config/db');
const { parseIntent } = require('../../src/modules/events/events.intent');
const { search } = require('../../src/modules/events/events.search');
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

async function main() {
  testIntent();
  const titles = async (q, filters, options) => (await search(q, filters, options)).events.map((e) => e.title);

  // Bộ câu đánh giá đã dùng để chỉnh thuật toán: đây là chốt chặn hồi quy, không phải số liệu đánh giá độc lập.
  let asked = 0;
  let hits = 0;
  for (const { query, types = [], relevant } of items) {
    const wanted = relevant.filter((id) => !id.startsWith('speaker:'));
    if (!wanted.length) continue;
    asked += 1;
    const r = await search(query, { type: types.length === 1 ? types[0] : undefined });
    const top = [
      ...r.events.slice(0, 5).map((e) => `event:${e.id}`),
      ...r.videos.slice(0, 5).map((v) => `video:${v.id}`),
    ];
    if (top.some((id) => wanted.includes(id))) hits += 1;
  }
  assert.ok(hits / asked >= MIN_HIT_AT_5, `chỉ ${hits}/${asked} câu có kết quả đúng trong top 5`);
  console.info(`  ✔ ${hits}/${asked} câu đánh giá có kết quả đúng trong top 5`);

  assert.match((await titles('bong da'))[0], /bóng đá/i, 'gõ không dấu');
  assert.match((await titles('hakathon'))[0], /Hackathon/, 'gõ sai chính tả');
  assert.equal((await search('khởi nghệp')).corrected, 'khởi nghiệp');
  assert.ok(!(await titles('đêm nhạc')).some((t) => /đếm/.test(t)), 'có dấu thì không lẫn "đêm" với "đếm"');
  assert.deepEqual(await titles('mua vé concert blackpink'), []);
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
}

main()
  .then(() => console.info('Tìm kiếm: đạt'))
  .catch((err) => {
    console.error('✖', err);
    process.exitCode = 1;
  })
  .finally(() => db.pool.end());
