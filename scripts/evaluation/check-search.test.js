const assert = require('node:assert/strict');
const test = require('node:test');
const { checkSearch } = require('./check-search');

// Các ca lỗi chỉ sửa dữ liệu giả trong bộ nhớ.
function sample() {
  return Array.from({ length: 100 }, (_, i) => ({
    query: `Hội thảo ${i + 1}`,
    types: ['event'],
    relevant: ['event:1'],
  }));
}

test('đếm nhãn theo từng câu, chấp nhận bỏ types và dùng lại ID ở câu khác', () => {
  const items = sample();
  items[0] = { query: 'Khởi nghiệp', relevant: ['event:1', 'speaker:2'] };
  items[1].relevant.push('event:2');
  const docs = [{ id: 'event:1' }, { id: 'event:2' }, { id: 'speaker:2' }];
  assert.deepEqual(checkSearch(items, docs), { queries: 100, labels: 102, unique: 3, multiple: 2, mixed: 1 });
});

test('chỉ đối chiếu với kho khi có dữ liệu và kiểm tra cả loại lẫn số ID', () => {
  const items = sample();
  assert.doesNotThrow(() => checkSearch(items));
  assert.throws(() => checkSearch(items, [{ id: 'video:1' }]), /Câu 1 thiếu event:1 trong kho/);
  assert.throws(() => checkSearch(items, []), /Câu 1 thiếu event:1 trong kho/);
});

test('phát hiện thiếu câu và câu trùng sau khi chuẩn hóa Unicode, khoảng trắng, chữ hoa', () => {
  const items = sample();
  assert.throws(() => checkSearch(items.slice(1)), /đúng 100/);
  items[99].query = '  HỘI   THẢO 1 '.normalize('NFD');
  assert.throws(() => checkSearch(items), /Câu 100 trùng câu 1/);
});

for (const [name, change, error] of [
  ['câu trống', { query: '   ' }, /1–300/],
  ['câu quá dài', { query: 'a'.repeat(301) }, /1–300/],
  ['bộ lọc rỗng', { types: [] }, /types rỗng/],
  ['loại không hỗ trợ', { types: ['user'] }, /loại kết quả không hợp lệ/],
  ['bộ lọc lặp', { types: ['event', 'event'] }, /lặp loại/],
  ['câu thiếu đáp án', { relevant: [] }, /thiếu đáp án/],
  ['ID bằng 0', { relevant: ['event:0'] }, /ID sai/],
  ['đáp án trùng', { relevant: ['event:1', 'event:1'] }, /lặp ID/],
  ['đáp án bị bộ lọc loại trừ', { relevant: ['video:1'] }, /nằm ngoài types/],
]) {
  test(`từ chối ${name}`, () => {
    const items = sample();
    Object.assign(items[0], change);
    assert.throws(() => checkSearch(items), error);
  });
}
