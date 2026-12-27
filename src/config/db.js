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

const STATUS_BY_CODE = { VALIDATION_ERROR: 400, FORBIDDEN: 403, NOT_FOUND: 404, CONFLICT: 409 };

/** Lỗi SIGNAL 'CODE:Thông điệp' của procedure/trigger → AppError; lỗi khác → null. */
function fromSignal(err) {
  if (!err || err.sqlState !== '45000' || typeof err.sqlMessage !== 'string') return null;
  const [code, ...rest] = err.sqlMessage.split(':');
  return STATUS_BY_CODE[code] ? new AppError(code, rest.join(':').trim(), STATUS_BY_CODE[code]) : null;
}

/** Lỗi do DỮ LIỆU vi phạm ràng buộc của schema, không phải do server hỏng. */
const DATA_ERRORS = {
  ER_DATA_TOO_LONG: ['VALIDATION_ERROR', 'Nội dung nhập quá dài', 400],
  ER_WARN_DATA_OUT_OF_RANGE: ['VALIDATION_ERROR', 'Số nhập vào quá lớn hoặc quá nhỏ', 400],
  ER_TRUNCATED_WRONG_VALUE: ['VALIDATION_ERROR', 'Dữ liệu nhập không đúng định dạng', 400],
  ER_TRUNCATED_WRONG_VALUE_FOR_FIELD: ['VALIDATION_ERROR', 'Dữ liệu nhập không đúng định dạng', 400],
  ER_BAD_NULL_ERROR: ['VALIDATION_ERROR', 'Thiếu thông tin bắt buộc', 400],
  ER_CHECK_CONSTRAINT_VIOLATED: ['VALIDATION_ERROR', 'Dữ liệu nhập không hợp lệ', 400],
  ER_NO_REFERENCED_ROW_2: ['CONFLICT', 'Mục được chọn không còn tồn tại. Hãy tải lại trang', 409],
  ER_ROW_IS_REFERENCED_2: ['CONFLICT', 'Mục này đang được dùng ở nơi khác nên không xoá được', 409],
  ER_DUP_ENTRY: ['CONFLICT', 'Dữ liệu bị trùng với mục đã có', 409],
  ER_LOCK_DEADLOCK: ['CONFLICT', 'Hệ thống đang bận, vui lòng thử lại', 409],
  ER_LOCK_WAIT_TIMEOUT: ['CONFLICT', 'Hệ thống đang bận, vui lòng thử lại', 409],
};

/**
 * Lớp chặn cuối, chỉ dùng ở src/middlewares/error.js: dữ liệu sai lọt qua validator mà bị MySQL từ chối thì trả 4xx.
 * Service vẫn tự bắt err.code (vd ER_DUP_ENTRY) khi cần thông báo cụ thể hơn.
 */
function toDataError(err) {
  const known = err && DATA_ERRORS[err.code];
  return fromSignal(err) || (known ? new AppError(...known) : null);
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
    throw fromSignal(err) || err;
  }
}

module.exports = { pool, query, one, tx, callProc, toDataError };
