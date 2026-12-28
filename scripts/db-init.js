#!/usr/bin/env node
// P6.10 — npm run db:init chỉ tạo dữ liệu mẫu lần đầu. DB đang dùng nhận các migration theo thứ tự.
const fs = require('node:fs');
const path = require('node:path');
const { runSql } = require('./db-run');

const dir = path.join(__dirname, '..', 'database');
const schemaFile = path.join(dir, 'schema.sql');

async function initialize(db, run = runSql, reset = process.env.DB_RESET) {
  if (reset === 'true') throw new Error('Hãy bỏ DB_RESET. db:init không hỗ trợ xoá dữ liệu khi triển khai.');

  const schema = fs.readFileSync(schemaFile, 'utf8');
  const tables = [...schema.matchAll(/^CREATE TABLE\s+(\w+)\s*\(/gim)];
  if (!tables.length) throw new Error('Không đọc được danh sách bảng trong schema.sql.');
  // Bỏ phần dọn bảng ở đầu schema. Nếu có bảng vừa được tạo, CREATE TABLE phải báo lỗi.
  const createOnly = schema.slice(tables[0].index);
  if (/\b(?:DROP|TRUNCATE)\b/i.test(createOnly)) throw new Error('Phần tạo bảng trong schema.sql có lệnh xoá.');

  const conn = await db.pool.getConnection();
  try {
    // Khóa theo kết nối vì DDL tự commit. Tránh hai lần deploy cùng chạy migration, nạp seed hoặc tạo trigger.
    const lock = await db.one("SELECT GET_LOCK(CONCAT('sems:', LEFT(DATABASE(), 59)), 0) AS acquired", [], conn);
    if (lock.acquired !== 1) throw new Error('Không lấy được khoá db:init. Kiểm tra lần triển khai khác.');

    const rows = await db.query(
      'SELECT TABLE_NAME AS name, TABLE_TYPE AS kind FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()',
      [],
      conn,
    );
    const fresh = rows.every((r) => r.name === 'sessions' && r.kind === 'BASE TABLE');
    if (fresh) {
      await run(schemaFile, createOnly);
    } else {
      const existing = new Map(rows.map((r) => [r.name, r.kind]));
      const missing = tables
        .map((match) => match[1])
        // Migration 001 bổ sung bảng này cho các bản SEMS cũ.
        .filter((name) => name !== 'event_photos' || existing.has(name))
        .filter((name) => existing.get(name) !== 'BASE TABLE');
      if (missing.length) throw new Error(`Dừng trước khi cập nhật. Thiếu bảng hoặc quyền xem: ${missing.join(', ')}.`);

      const migrations = path.join(dir, 'migrations');
      for (const file of fs
        .readdirSync(migrations)
        .filter((f) => f.endsWith('.sql'))
        .sort()) {
        await run(path.join(migrations, file));
      }
    }
    await run(path.join(dir, 'procedures.sql'));
    await run(path.join(dir, 'triggers.sql'));
    if (fresh) await run(path.join(dir, 'seed.sql'));
  } finally {
    // Kết thúc kết nối để nhả GET_LOCK kể cả khi một tệp SQL bị lỗi.
    conn.destroy();
  }
}

if (require.main === module) {
  const db = require('../src/config/db');
  initialize(db)
    .finally(() => db.pool.end())
    .catch((err) => {
      console.error('[db:init]', err.code || err.message);
      process.exitCode = 1;
    });
}

module.exports = { initialize };
