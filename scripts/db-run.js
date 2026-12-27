#!/usr/bin/env node
// Chạy một file .sql vào CSDL trong .env: npm run db:schema / npm run db:seed
// Dùng kết nối riêng có multipleStatements (KHÔNG bật tuỳ chọn này cho pool của ứng dụng).
// Procedure viết không dùng DELIMITER (database/procedures.sql) nên chạy được bằng script này.
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

// db:init truyền phần tạo bảng đã kiểm tra. Lệnh db:schema chủ động vẫn chạy cả tệp.
async function runSql(file, sql) {
  if (!file) throw new Error('Cách dùng: node scripts/db-run.js <file.sql>');
  sql ??= fs.readFileSync(path.resolve(file), 'utf8');
  if (/^\s*DELIMITER\s/im.test(sql)) {
    throw new Error('File có DELIMITER: hãy chạy bằng MySQL Workbench hoặc lệnh mysql, không chạy bằng script này');
  }
  const env = require('../src/config/env');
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
  try {
    await conn.query("SET time_zone = '+07:00'");
    const [results] = await conn.query(sql);
    // Migration báo việc cần làm tay bằng một SELECT có cột canh_bao.
    for (const row of Array.isArray(results) ? results.flat() : []) {
      if (row && row.canh_bao) console.warn(`⚠ ${row.canh_bao}`);
    }
  } catch (err) {
    // MySQL thuê ngoài có thể không cho tài khoản thường tạo trigger. Trigger chỉ là lớp chặn cuối (service đã kiểm tra
    // cùng các luật này) nên deploy vẫn đi tiếp thay vì hỏng.
    if (err.code !== 'ER_BINLOG_CREATE_ROUTINE_NEED_SUPER' || path.basename(file) !== 'triggers.sql') throw err;
    console.warn(
      '⚠ Máy chủ MySQL không cho tạo trigger (cần log_bin_trust_function_creators = 1). Bỏ qua triggers.sql.',
    );
    return;
  } finally {
    await conn.end();
  }
  console.info(`Đã chạy xong ${file}`);
}

if (require.main === module) {
  runSql(process.argv[2]).catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}

module.exports = { runSql };
