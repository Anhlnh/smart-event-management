#!/usr/bin/env node
// Chạy một file .sql vào CSDL trong .env: npm run db:schema / npm run db:seed
// Dùng kết nối riêng có multipleStatements (KHÔNG bật tuỳ chọn này cho pool của ứng dụng).
// Lưu ý: file chứa DELIMITER (procedure) thì chạy bằng MySQL Workbench / mysql CLI, không chạy bằng script này.
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const env = require('../src/config/env');

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error('Cách dùng: node scripts/db-run.js <file.sql>');
  const sql = fs.readFileSync(path.resolve(file), 'utf8');
  if (/^\s*DELIMITER\s/im.test(sql)) {
    throw new Error('File có DELIMITER: hãy chạy bằng MySQL Workbench hoặc lệnh mysql, không chạy bằng script này');
  }
  const conn = await mysql.createConnection({
    host: env.db.host,
    port: env.db.port,
    user: env.db.user,
    password: env.db.password,
    database: env.db.database,
    ssl: env.db.ssl ? { rejectUnauthorized: false } : undefined,
    allowPublicKeyRetrieval: !env.db.ssl && env.db.allowPublicKeyRetrieval,
    multipleStatements: true,
    charset: 'utf8mb4',
  });
  await conn.query("SET time_zone = '+07:00'");
  await conn.query(sql);
  await conn.end();
  console.info(`Đã chạy xong ${file}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
