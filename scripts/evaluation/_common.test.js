const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const { test } = require('node:test');

Object.assign(process.env, {
  SESSION_SECRET: randomUUID(),
  DB_HOST: '127.0.0.1',
  DB_USER: 'offline',
  DB_NAME: 'offline',
});
const { readCsv, writeCsv } = require('./_common');

function inMemoryCsv(t, input) {
  t.mock.method(fs, 'existsSync', () => true);
  t.mock.method(fs, 'readFileSync', () => input);
  t.mock.method(fs, 'writeFileSync', (_, text) => {
    input = text;
  });
}

test('CSV Python trên Windows không để lại ký tự CR trong tên cột cuối và giá trị 0', (t) => {
  inMemoryCsv(t, '\ufeffmode,over_1500ms\r\nhybrid,0\r\nhybrid_rerank,12\r\n');
  assert.deepEqual(readCsv('trial.csv'), [
    { mode: 'hybrid', over_1500ms: '0' },
    { mode: 'hybrid_rerank', over_1500ms: '12' },
  ]);
});

test('Nội dung nhiều dòng, dấu phẩy và dấu ngoặc kép được giữ khi lưu và chạy tiếp', (t) => {
  inMemoryCsv(t, '');
  const rows = [{ id: 'a01', reply: 'Dòng 1,\r\n"Dòng 2"\nDòng 3\rDòng 4', error: '' }];
  writeCsv('trial.csv', rows);
  assert.deepEqual(readCsv('trial.csv'), rows);
});

test('Không dùng bản lưu bị ngắt giữa câu trả lời', (t) => {
  inMemoryCsv(t, 'id,answer\r\nr01,"đang ghi...');
  assert.throws(() => readCsv('trial.csv'), /bị ngắt/);
});
