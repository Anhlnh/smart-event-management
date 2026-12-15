// Nghiệp vụ tài khoản (P4.01 đăng ký/đăng nhập, P4.03 quên mật khẩu). Không dùng req/res.
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../../config/db');
const env = require('../../config/env');
const AppError = require('../../utils/AppError');
const mailer = require('../../services/mailer');

const BCRYPT_COST = 10;
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
const RESET_MINUTES = 30;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const normalizeEmail = (email) => String(email).trim().toLowerCase();

/** Dữ liệu lưu vào req.session.user — đúng dạng ghi ở src/middlewares/auth.js. */
async function buildSessionUser(userId) {
  const u = await db.one(
    `SELECT u.id, u.full_name, u.email, u.role, u.avatar_url, op.id AS organizer_id
       FROM users u
       LEFT JOIN organizer_profiles op ON op.user_id = u.id AND op.status = 'approved'
      WHERE u.id = ?`,
    [userId],
  );
  if (!u) return null;
  return {
    id: u.id,
    full_name: u.full_name,
    email: u.email,
    role: u.role,
    avatar_url: u.avatar_url,
    organizer_id: u.role === 'organizer' ? u.organizer_id : null,
  };
}

/** F01: tạo tài khoản người tham gia. Trùng email → CONFLICT. Trả session user. */
async function register({ full_name, email, password }) {
  const mail = normalizeEmail(email);
  const exists = await db.one('SELECT id FROM users WHERE email = ?', [mail]);
  if (exists)
    throw new AppError('CONFLICT', 'Email này đã được đăng ký', 409, [
      { field: 'email', message: 'Email này đã được đăng ký' },
    ]);
  const hash = await bcrypt.hash(password, BCRYPT_COST);
  let insertId;
  try {
    ({ insertId } = await db.query(
      "INSERT INTO users (full_name, email, password_hash, role) VALUES (?, ?, ?, 'attendee')",
      [full_name.trim(), mail, hash],
    ));
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw new AppError('CONFLICT', 'Email này đã được đăng ký', 409);
    throw err;
  }
  mailer
    .sendMail({
      to: mail,
      subject: 'Chào mừng bạn đến với SEMS',
      template: 'welcome',
      data: { name: full_name.trim() },
    })
    .catch((err) => console.error('[auth] gửi mail chào mừng lỗi:', err.message));
  return buildSessionUser(insertId);
}

/**
 * F02: đăng nhập. Sai mật khẩu 5 lần liên tiếp → khoá tạm 15 phút (failed_logins, locked_until).
 * Thông báo sai email và sai mật khẩu giống nhau để không lộ email nào đã đăng ký.
 */
async function login({ email, password }) {
  const wrong = new AppError('UNAUTHORIZED', 'Email hoặc mật khẩu không đúng', 401);
  const u = await db.one(
    `SELECT id, password_hash, is_locked, failed_logins, locked_until,
            locked_until > NOW() AS temp_locked, TIMESTAMPDIFF(MINUTE, NOW(), locked_until) + 1 AS minutes_left
       FROM users WHERE email = ?`,
    [normalizeEmail(email)],
  );
  if (!u) {
    await bcrypt.compare(password, '$2b$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinva'); // giữ thời gian trả lời đồng đều
    throw wrong;
  }
  if (u.is_locked) throw new AppError('FORBIDDEN', 'Tài khoản đã bị khoá, vui lòng liên hệ quản trị viên', 403);
  if (u.temp_locked) {
    throw new AppError('FORBIDDEN', `Bạn nhập sai quá ${MAX_FAILED} lần. Thử lại sau ${u.minutes_left} phút`, 403);
  }

  const ok = await bcrypt.compare(password, u.password_hash);
  if (!ok) {
    const failed = u.failed_logins + 1;
    if (failed >= MAX_FAILED) {
      await db.query('UPDATE users SET failed_logins = 0, locked_until = NOW() + INTERVAL ? MINUTE WHERE id = ?', [
        LOCK_MINUTES,
        u.id,
      ]);
      throw new AppError(
        'FORBIDDEN',
        `Bạn nhập sai quá ${MAX_FAILED} lần. Tài khoản tạm khoá ${LOCK_MINUTES} phút`,
        403,
      );
    }
    await db.query('UPDATE users SET failed_logins = ? WHERE id = ?', [failed, u.id]);
    throw wrong;
  }

  await db.query('UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = NOW() WHERE id = ?', [u.id]);
  return buildSessionUser(u.id);
}

/**
 * F03: gửi link đặt lại mật khẩu. Luôn trả bình thường dù email có tồn tại hay không.
 * Token 32 byte ngẫu nhiên gửi qua email; DB chỉ lưu SHA-256 của token.
 */
async function requestPasswordReset(email) {
  const u = await db.one('SELECT id, full_name, email, is_locked FROM users WHERE email = ?', [normalizeEmail(email)]);
  if (!u || u.is_locked) return;
  const token = crypto.randomBytes(32).toString('hex');
  await db.query('DELETE FROM password_resets WHERE user_id = ? AND (used_at IS NOT NULL OR expires_at < NOW())', [
    u.id,
  ]);
  await db.query(
    'INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, NOW() + INTERVAL ? MINUTE)',
    [u.id, sha256(token), RESET_MINUTES],
  );
  await mailer.sendMail({
    to: u.email,
    subject: 'Đặt lại mật khẩu SEMS',
    template: 'reset-password',
    data: { name: u.full_name, link: `${env.appUrl}/reset-password/${token}`, minutes: RESET_MINUTES },
  });
}

/** Token còn hiệu lực → bản ghi; không thì null. */
async function findValidReset(token) {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  return db.one(
    'SELECT id, user_id FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > NOW()',
    [sha256(token)],
  );
}

/** Đặt mật khẩu mới bằng token, dùng một lần. Mở khoá tạm và huỷ các token khác của người đó. */
async function resetPassword(token, password) {
  const hash = await bcrypt.hash(password, BCRYPT_COST);
  return db.tx(async (conn) => {
    const [rows] = await conn.query(
      'SELECT id, user_id FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > NOW() FOR UPDATE',
      [sha256(token)],
    );
    const reset = rows[0];
    if (!reset) throw new AppError('NOT_FOUND', 'Đường dẫn đặt lại mật khẩu không hợp lệ hoặc đã hết hạn', 404);
    await conn.query('UPDATE users SET password_hash = ?, failed_logins = 0, locked_until = NULL WHERE id = ?', [
      hash,
      reset.user_id,
    ]);
    await conn.query('UPDATE password_resets SET used_at = NOW() WHERE id = ?', [reset.id]);
    await conn.query('DELETE FROM password_resets WHERE user_id = ? AND id <> ?', [reset.user_id, reset.id]);
    return reset.user_id;
  });
}

module.exports = { buildSessionUser, register, login, requestPasswordReset, findValidReset, resetPassword };
