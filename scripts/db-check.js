#!/usr/bin/env node
// P6.02 — kiểm tra Aiven qua pool của SEMS, không khởi động server, tạo phiên hay chạy job.
const fs = require('node:fs');
const path = require('node:path');
const env = require('../src/config/env');
const db = require('../src/config/db');
const { getPaging } = require('../src/utils/pagination');

class CheckError extends Error {}

// Đối chiếu tên thay vì đếm tổng, vì DB dùng chung có thể có thêm bảng sessions.
function checkNames(file, pattern, rows) {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'database', file), 'utf8');
  const expected = Array.from(sql.matchAll(pattern), (match) => match[1]);
  if (!expected.length) throw new CheckError(`Không đọc được danh sách tên trong ${file}.`);
  const visible = new Set(rows.map((row) => row.name));
  const missing = expected.filter((name) => !visible.has(name));
  if (missing.length) throw new CheckError(`Thiếu hoặc chưa có quyền xem: ${missing.join(', ')}.`);
  console.info(`✔ ${file} — đủ ${expected.length} tên.`);
}

async function main() {
  if (!env.db.ssl) throw new CheckError('Đặt DB_SSL=true trong .env trước khi kiểm tra Aiven.');

  const tls = await db.one('SHOW SESSION STATUS LIKE ?', ['Ssl_cipher']);
  if (!tls?.Value) throw new CheckError('Phiên MySQL không sử dụng TLS.');
  const session = await db.one('SELECT @@session.time_zone AS tz, @@character_set_connection AS charset');
  if (session.tz !== '+07:00' || session.charset !== 'utf8mb4') {
    throw new CheckError('Kiểm tra lại múi giờ +07:00 và bảng mã utf8mb4 của kết nối.');
  }
  console.info(`✔ MySQL — TLS (${tls.Value}), ${session.tz}, ${session.charset}.`);

  const tables = await db.query(
    "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'",
  );
  checkNames('schema.sql', /^CREATE TABLE\s+(\w+)/gim, tables);
  const procedures = await db.query(
    "SELECT ROUTINE_NAME AS name FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = DATABASE() AND ROUTINE_TYPE = 'PROCEDURE'",
  );
  checkNames('procedures.sql', /^CREATE PROCEDURE\s+(\w+)/gim, procedures);

  // Cùng truy vấn với GET /api/events. Chỉ đọc một thẻ, không in nội dung ra terminal.
  const events = require('../src/modules/events/events.service');
  const { meta } = await events.listPublished({}, getPaging({ limit: 1 }));
  console.info(`✔ Đọc danh sách sự kiện thành công (${meta.total} sự kiện đã công bố).`);
}

main()
  .finally(() => db.pool.end())
  .catch((err) => {
    // Lỗi gốc của driver có thể chứa tên tài khoản, máy chủ hoặc câu SQL.
    const message = err instanceof CheckError ? err.message : `Lỗi ${err.code || 'kết nối'}. Xem README mục 7.`;
    console.error(`✘ db:check — ${message}`);
    process.exitCode = 1;
  });
