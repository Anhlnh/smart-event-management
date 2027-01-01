const assert = require('node:assert/strict');
const test = require('node:test');
const { judge, planAgent } = require('./eval-agent');
const items = require('./datasets/agent.json');

const expected = (id) => items.find((item) => item.id === id).expect;
const correct = { toolOk: true, argsOk: true, missing: [] };
const incorrect = { toolOk: false, argsOk: false, missing: [] };

test('Chạy tiếp chỉ lấy câu chưa có, thử lại chỉ lấy câu lỗi và luôn giữ thứ tự bộ gốc', () => {
  const old = [
    { ...items[1], expected_tool: 'search_events', error: 'AI_UNAVAILABLE' },
    { ...items[0], expected_tool: 'search_events', error: '' },
  ];
  assert.deepEqual(planAgent(items, old, { resume: true }), items.slice(2));
  assert.deepEqual(planAgent(items, old, { retryErrors: true }), [items[1]]);
  assert.deepEqual(planAgent(items, [], { only: 'a02, a01' }), items.slice(0, 2));
  assert.throws(() => planAgent(items, old, { only: 'a01' }), /làm mất/);
  assert.throws(() => planAgent(items, old, { resume: true, retryErrors: true }), /Chỉ chọn/);
  for (const only of ['a02,a02', '', 'a00', 'a01,', 'a01,a99']) {
    assert.throws(() => planAgent(items, [], { only }), /mã câu/);
  }
});

test('Không ghép điểm với CSV lặp câu, thay lời nhắn, đổi người hỏi hoặc sai công cụ mong đợi', () => {
  const a40 = { ...items.at(-1), expected_tool: 'get_event_detail / null' };
  assert.equal(planAgent(items, [a40], { resume: true }).length, 39);
  for (const change of [{}, { message: 'Khác' }, { user: 'guest' }, { expected_tool: 'search_faq' }, { id: 'a99' }]) {
    const old = Object.keys(change).length ? [{ ...a40, ...change }] : [a40, a40];
    assert.throws(() => planAgent(items, old, { resume: true }), /không khớp/);
  }
});

test('40 lỗi dịch vụ phải được tính 0/40, kể cả các câu cho phép không gọi hàm', () => {
  assert.equal(items.length, 40);
  for (const item of items) {
    assert.deepEqual(judge(item.expect, null, 'AI_UNAVAILABLE'), incorrect, item.id);
  }
});

test('lượt thành công không gọi hàm chỉ đúng với a37–a40', () => {
  const ids = items.filter((it) => judge(it.expect, null, '').toolOk).map((it) => it.id);
  assert.deepEqual(ids, ['a37', 'a38', 'a39', 'a40']);
  assert.deepEqual(judge(expected('a37'), { name: 'search_faq' }), incorrect);
  assert.deepEqual(judge(expected('a37'), { name: null }), incorrect);
});

test('a40 cho phép từ chối hoặc xem chi tiết, nhưng xem chi tiết cần ID sự kiện', () => {
  const expect = expected('a40');
  assert.deepEqual(judge(expect, null), correct);
  assert.deepEqual(judge(expect, { name: 'get_event_detail', args: { event_id: 1 } }), correct);
  assert.deepEqual(judge(expect, { name: 'get_my_tickets' }), incorrect);
  for (const event_id of [undefined, null, '', 0, -1, 1.5, true, [1]]) {
    const result = judge(expect, { name: 'get_event_detail', args: { event_id } });
    assert.deepEqual(result, { toolOk: true, argsOk: false, missing: ['event_id'] });
  }
});

test('tham số động phải có nội dung, sai tham số vẫn được tính đúng hàm', () => {
  const args = { query: 'khởi nghiệp', from_date: '2026-12-21', to_date: '2026-12-27' };
  const search = (values) => judge(expected('a02'), { name: 'search_events', args: values });
  assert.deepEqual(search(args), correct);
  for (const to_date of [undefined, null, '', '  \t', [], {}]) {
    assert.deepEqual(search({ ...args, to_date }), { toolOk: true, argsOk: false, missing: ['to_date'] });
  }
});

test('so giá trị nhãn cố định và chỉ báo một lần nếu thiếu cả tham số bắt buộc', () => {
  const detail = (args) => judge(expected('a12'), { name: 'get_event_detail', args });
  assert.deepEqual(detail({ event_id: '6' }), correct);
  assert.deepEqual(detail({ event_id: 7 }), { toolOk: true, argsOk: false, missing: ['event_id'] });
  assert.deepEqual(detail({}).missing, ['event_id']);
  const args = { price: ' FREE ', query: 'hội thảo' };
  assert.deepEqual(judge(expected('a01'), { name: 'search_events', args }), correct);
});

test('ngày không tồn tại, khoảng ngược và bộ lọc tự thêm sai không được tính đúng tham số', () => {
  const search = (args) => judge(expected('a02'), { name: 'search_events', args });
  const args = { query: 'robotics', from_date: '2028-02-29', to_date: '2028-03-02' };
  assert.deepEqual(search(args), correct);
  for (const [key, value] of [
    ['from_date', '2027-02-29'],
    ['to_date', '2028-02-28'],
    ['mode', 'remote'],
    ['category_slug', ['ai']],
    ['limit', 10],
  ]) {
    assert.deepEqual(search({ ...args, [key]: value }), { toolOk: true, argsOk: false, missing: [key] });
  }
});

test('phân biệt tham số tùy chọn được bỏ trống với đối tượng tham số sai kiểu', () => {
  const expect = { tool: 'get_my_tickets' };
  assert.deepEqual(judge(expect, { name: expect.tool }), correct);
  for (const args of [false, null, 0, [], '']) {
    assert.deepEqual(judge(expect, { name: expect.tool, args }), { toolOk: true, argsOk: false, missing: ['args'] });
  }
});

test('lỗi khi đọc kết quả luôn được ưu tiên kể cả khi đã có thông tin hàm', () => {
  const first = { name: 'get_my_tickets', args: {} };
  assert.deepEqual(judge(expected('a17'), first), correct);
  assert.deepEqual(judge(expected('a17'), first, 'Lỗi đọc kết quả'), incorrect);
});
