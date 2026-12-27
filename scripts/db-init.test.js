// P6.10 — node --test scripts/db-init.test.js. Chỉ dùng DB giả lập, không tải cấu hình từ .env.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { initialize } = require('./db-init');

const dir = path.join(__dirname, '..', 'database');
const schema = fs.readFileSync(path.join(dir, 'schema.sql'), 'utf8');
const tables = [...schema.matchAll(/^CREATE TABLE (\w+)/gm)].map((match) => match[1]);

function fixture(names) {
  const rows = names.map((name) => ({ name, kind: 'BASE TABLE' }));
  let owner;
  const db = {
    pool: {
      getConnection: () => ({
        destroy() {
          if (owner === this) owner = null;
        },
      }),
    },
    one(sql, params, conn) {
      assert.match(sql, /GET_LOCK/);
      if (owner) return { acquired: 0 };
      owner = conn;
      return { acquired: 1 };
    },
    query(sql, params, conn) {
      assert.ok(owner && owner === conn);
      assert.match(sql, /information_schema\.TABLES/);
      return rows;
    },
  };
  const files = [];
  const run = (file, sql) => {
    assert.ok(owner);
    files.push(path.basename(file));
    if (path.basename(file) === 'schema.sql') {
      assert.match(schema, /DROP TABLE/);
      assert.match(sql, /^CREATE TABLE users/);
      assert.doesNotMatch(sql, /DROP|TRUNCATE|IF NOT EXISTS/i);
      assert.equal(sql, schema.slice(schema.indexOf('CREATE TABLE users')));
    }
  };
  return { db, files, run, rows, locked: () => Boolean(owner) };
}

test('DB trống hoặc chỉ có sessions được tạo một lần, không chạy đoạn xoá bảng', async () => {
  for (const names of [[], ['sessions']]) {
    const { db, files, run, locked } = fixture(names);
    await initialize(db, run, 'false');
    assert.deepEqual(files, ['schema.sql', 'procedures.sql', 'triggers.sql', 'seed.sql']);
    assert.equal(locked(), false);
  }
});

test('DB đã có dữ liệu chạy migration theo thứ tự rồi nạp procedure và trigger, không nạp seed', async () => {
  for (const names of [tables, [...tables.filter((name) => name !== 'event_photos'), 'sessions', 'extra']]) {
    const { db, files, run } = fixture(names);
    await initialize(db, run, 'false');
    const migrations = fs
      .readdirSync(path.join(dir, 'migrations'))
      .filter((f) => f.endsWith('.sql'))
      .sort();
    assert.deepEqual(files, [...migrations, 'procedures.sql', 'triggers.sql']);
  }
});

test('DB thiếu bảng, chỉ có bảng khác hoặc có view trùng tên phải dừng trước khi ghi', async () => {
  for (const names of [['other'], ['events'], tables.filter((name) => name !== 'events'), tables]) {
    const { db, files, run, rows, locked } = fixture(names);
    if (names === tables) rows.find((r) => r.name === 'events').kind = 'VIEW';
    await assert.rejects(initialize(db, run, 'false'), /Thiếu bảng/);
    assert.deepEqual(files, []);
    assert.equal(locked(), false);
  }
});

test('DB_RESET=true bị chặn trước khi kết nối', async () => {
  await assert.rejects(initialize({}, assert.fail, 'true'), /DB_RESET/);
});

test('hai tiến trình cùng khởi tạo không ghi chồng và không nạp seed lần hai', async () => {
  const { db, files, run, locked } = fixture([]);
  const results = await Promise.allSettled([initialize(db, run, 'false'), initialize(db, run, 'false')]);
  assert.deepEqual(
    results.map((r) => r.status),
    ['fulfilled', 'rejected'],
  );
  assert.match(results[1].reason.message, /khoá db:init/);
  assert.deepEqual(files, ['schema.sql', 'procedures.sql', 'triggers.sql', 'seed.sql']);
  assert.equal(locked(), false);
});

test('lỗi tạo bảng phải nhả khoá và dừng trước khi nạp các tệp tiếp theo', async () => {
  const { db, files, run, locked } = fixture([]);
  const fail = async (...args) => {
    run(...args);
    throw new Error('Bảng đã tồn tại');
  };
  await assert.rejects(initialize(db, fail, 'false'), /đã tồn tại/);
  assert.deepEqual(files, ['schema.sql']);
  assert.equal(locked(), false);
});
