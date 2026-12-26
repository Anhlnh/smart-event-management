const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { evaluateItem, validateLabel } = require('./eval-poster');
const items = require('./datasets/poster_prompts.json');

const images = (n) => Array.from({ length: n }, () => ({ data_url: 'data:image/png;base64,YWJj' }));

test('nhãn chỉ là tên lần chạy, không thể trỏ ra ngoài thư mục kết quả', () => {
  for (const label of ['base', 'lora', 'base-2_a']) validateLabel(label);
  for (const label of [undefined, '', '../test', 'a/b', 'a\\b', 'C:temp', '..', 'a'.repeat(65)]) {
    assert.throws(() => validateLabel(label), /--label/);
  }
});

test('chỉ ghi khi đủ bốn ảnh và giữ độ chính xác quanh mốc 20 giây', async (t) => {
  const write = t.mock.method(fs, 'writeFileSync', () => {});
  const now = t.mock.method(Date, 'now', () => 0);
  const row = await evaluateItem(items[0], 'base', 'dir', async () => {
    now.mock.mockImplementation(() => 20001);
    return { images: images(4), prompt: 'test', prompt_source: 'template' };
  });
  assert.equal(row.error, '');
  assert.equal(row.seconds_total, '20.001');
  assert.equal(row.images, 'p01_1.png|p01_2.png|p01_3.png|p01_4.png');
  assert.deepEqual(
    write.mock.calls.map((call) => call.arguments[0]),
    row.images.split('|').map((file) => path.join('dir', file)),
  );
});

test('sai số ảnh không ghi tệp và không tính thời gian như lượt thành công', async (t) => {
  const write = t.mock.method(fs, 'writeFileSync', () => {});
  for (const n of [0, 1, 2, 3, 5]) {
    const row = await evaluateItem(items[0], 'lora', 'dir', async () => ({ images: images(n) }));
    assert.match(row.error, /đúng 4 ảnh/);
    assert.equal(row.images, '');
    assert.equal(row.seconds_total, '');
    assert.equal(row.seconds_per_image, '');
  }
  assert.equal(write.mock.callCount(), 0);
});

test('cả 20 lượt đều lỗi vẫn có đủ cột CSV để tổng hợp', async () => {
  assert.equal(items.length, 20);
  for (const item of items) {
    const row = await evaluateItem(item, 'base', 'dir', async () => {
      throw new Error('Dịch vụ chưa bật');
    });
    assert.equal(row.id, item.id);
    assert.equal(row.clip_text, item.clip_text);
    assert.equal(row.error, 'Dịch vụ chưa bật');
    assert.equal(row.images, '');
    assert.equal(row.seconds_total, '');
    assert.equal(row.seconds_per_image, '');
  }
});
