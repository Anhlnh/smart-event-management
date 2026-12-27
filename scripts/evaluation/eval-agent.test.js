const assert = require('node:assert/strict');
const test = require('node:test');
const { judge } = require('./eval-agent');
const items = require('./datasets/agent.json');

const expected = (id) => items.find((item) => item.id === id).expect;
const correct = { toolOk: true, argsOk: true, missing: [] };
const incorrect = { toolOk: false, argsOk: false, missing: [] };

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
