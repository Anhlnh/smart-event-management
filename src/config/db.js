// Cửa DUY NHẤT để chạm vào MySQL. Luôn dùng tham số `?`, không bao giờ nối chuỗi giá trị vào SQL.
const mysql = require('mysql2/promise');
const env = require('./env');
const AppError = require('../utils/AppError');

function createPool({ user, password, connectionLimit }) {
  const p = mysql.createPool({
    host: env.db.host,
    port: env.db.port,
    user,
    password,
    database: env.db.database,
    ssl: env.db.ssl ? { rejectUnauthorized: false } : undefined,
    allowPublicKeyRetrieval: !env.db.ssl && env.db.allowPublicKeyRetrieval,
    waitForConnections: true,
    connectionLimit,
    charset: 'utf8mb4',
    dateStrings: true, // DATETIME trả về chuỗi 'YYYY-MM-DD HH:mm:ss', không bị lệch múi giờ
    decimalNumbers: true,
  });
  // Mỗi kết nối mới đều đặt múi giờ Việt Nam (lưu ý vận hành của nhóm).
  p.pool.on('connection', (conn) => conn.query("SET time_zone = '+07:00'"));
  return p;
}

const pool = createPool({ user: env.db.user, password: env.db.password, connectionLimit: 10 });

/** Chạy câu SQL, trả về mảng dòng (SELECT) hoặc ResultSetHeader (INSERT/UPDATE/DELETE). */
async function query(sql, params = [], conn = pool) {
  const [rows] = await conn.query(sql, params);
  return rows;
}

/** Lấy một dòng hoặc null. */
async function one(sql, params = [], conn = pool) {
  const rows = await query(sql, params, conn);
  return rows[0] || null;
}

/** Chạy nhiều câu trong một transaction: await db.tx(async (conn) => { await db.query(sql, p, conn); }) */
async function tx(work) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * Gọi stored procedure: const [rows] = await db.callProc('sp_register_ticket', [userId, ticketTypeId, qty, 'web']).
 * Lỗi SIGNAL '45000' với MESSAGE_TEXT 'CODE:Thông điệp' được đổi thành AppError(CODE, Thông điệp).
 */
async function callProc(name, args = [], conn = pool) {
  if (!/^sp_[a-z0-9_]+$/.test(name)) throw new Error(`Tên procedure không hợp lệ: ${name}`);
  const placeholders = args.map(() => '?').join(', ');
  try {
    const [result] = await conn.query(`CALL ${name}(${placeholders})`, args);
    // mysql2 trả [rs1, rs2, ..., ResultSetHeader]; bỏ phần header cuối.
    return Array.isArray(result) ? result.filter(Array.isArray) : [];
  } catch (err) {
    if (err.sqlState === '45000' && typeof err.sqlMessage === 'string') {
      const [code, ...rest] = err.sqlMessage.split(':');
      const statusByCode = { VALIDATION_ERROR: 400, FORBIDDEN: 403, NOT_FOUND: 404, CONFLICT: 409 };
      if (statusByCode[code]) throw new AppError(code, rest.join(':').trim(), statusByCode[code]);
    }
    throw err;
  }
}

/** Pool chỉ đọc cho copilot (AI04). Tạo khi cần, chỉ dùng trong src/ai/copilot. */
let copilotPool = null;
function getCopilotPool() {
  if (!env.db.copilotUser) throw new AppError('AI_UNAVAILABLE', 'Copilot chưa được cấu hình tài khoản chỉ đọc', 503);
  if (!copilotPool) {
    copilotPool = createPool({ user: env.db.copilotUser, password: env.db.copilotPassword, connectionLimit: 3 });
  }
  return copilotPool;
}

module.exports = { pool, query, one, tx, callProc, getCopilotPool };
