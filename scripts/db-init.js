#!/usr/bin/env node
// Khởi tạo database lần đầu khi deploy (P6.10): npm run db:init
// Database còn trống → chạy schema.sql, procedures.sql, triggers.sql, seed.sql. Đã có bảng events → bỏ qua (không xoá dữ liệu thật).
// Muốn nạp lại từ đầu trên server: đặt biến DB_RESET=true cho MỘT lần deploy rồi xoá biến đó đi.
// Database đã có dữ liệu → chạy các file trong database/migrations (viết để chạy lại nhiều lần không lỗi) rồi nạp lại
// procedures.sql, triggers.sql để bản sửa có hiệu lực trên server.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const env = require('../src/config/env');

async function hasTables() {
  const conn = await mysql.createConnection({
    host: env.db.host,
    port: env.db.port,
    user: env.db.user,
    password: env.db.password,
    database: env.db.database,
    ssl: env.db.ssl ? { rejectUnauthorized: false } : undefined,
    allowPublicKeyRetrieval: !env.db.ssl && env.db.allowPublicKeyRetrieval,
  });
  try {
    const [rows] = await conn.query(
      "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = ? AND table_name = 'events'",
      [env.db.database],
    );
    return rows[0].n > 0;
  } finally {
    await conn.end();
  }
}

const runSql = (file) =>
  execFileSync(process.execPath, [path.join(__dirname, 'db-run.js'), file], { stdio: 'inherit' });

function runMigrations() {
  const dir = path.join(__dirname, '..', 'database', 'migrations');
  const files = fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((f) => f.endsWith('.sql'))
        .sort()
    : [];
  for (const f of files) runSql(path.join('database', 'migrations', f));
  if (files.length) console.info(`[db:init] Đã chạy ${files.length} migration.`);
}

async function main() {
  const reset = process.env.DB_RESET === 'true';
  if (!reset && (await hasTables())) {
    console.info('[db:init] Database đã có dữ liệu, không nạp lại (đặt DB_RESET=true nếu muốn nạp lại).');
    runMigrations();
    runSql('database/procedures.sql');
    runSql('database/triggers.sql');
    return;
  }
  for (const file of ['schema.sql', 'procedures.sql', 'triggers.sql', 'seed.sql']) runSql(`database/${file}`);
  console.info('[db:init] Đã tạo bảng, procedure và dữ liệu demo.');
}

main().catch((err) => {
  console.error('[db:init]', err.message);
  process.exit(1);
});
