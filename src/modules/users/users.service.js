// Nghiệp vụ tài khoản cá nhân: hồ sơ + đổi mật khẩu (P4.08), đăng ký làm ban tổ chức (P4.09),
// phản hồi sau sự kiện (P4.10). Không dùng req/res; user_id luôn do controller lấy từ session.
const bcrypt = require('bcryptjs');
const db = require('../../config/db');
const env = require('../../config/env');
const AppError = require('../../utils/AppError');
const upload = require('../../services/upload');
const sentiment = require('../../ai/sentiment');
const { buildSessionUser } = require('../auth/auth.service');

const BCRYPT_COST = 10;
const FEEDBACK_DAYS = 7; // F19: gửi phản hồi trong 7 ngày sau khi sự kiện kết thúc

const fieldError = (field, message, code = 'VALIDATION_ERROR', status = 400) =>
  new AppError(code, message, status, [{ field, message }]);

// ---------------------------------------------------------------------------
// P4.08 — Hồ sơ (C23) và đổi mật khẩu (C24)
// ---------------------------------------------------------------------------

async function getProfile(userId) {
  const u = await db.one('SELECT id, full_name, email, phone, avatar_url, role, created_at FROM users WHERE id = ?', [
    userId,
  ]);
  if (!u) throw AppError.notFound('Không tìm thấy tài khoản');
  return u;
}

/** Sửa tên, SĐT. Trả session user mới để controller cập nhật req.session.user. */
async function updateProfile(userId, { full_name, phone }) {
  await db.query('UPDATE users SET full_name = ?, phone = ? WHERE id = ?', [
    full_name.trim(),
    phone ? phone.trim() : null,
    userId,
  ]);
  return buildSessionUser(userId);
}

/** Avatar ≤ 2 MB (multer đã kiểm tra) → Cloudinary → users.avatar_url. Trả { avatar_url, user }. */
async function updateAvatar(userId, file) {
  if (!file) throw fieldError('avatar', 'Chọn một ảnh để tải lên');
  const { url } = await upload.uploadImage(file.buffer, { folder: 'avatars' });
  await db.query('UPDATE users SET avatar_url = ? WHERE id = ?', [url, userId]);
  return { avatar_url: url, user: await buildSessionUser(userId) };
}

/** Đổi mật khẩu: phải đúng mật khẩu cũ, mật khẩu mới khác mật khẩu cũ. Huỷ các link đặt lại mật khẩu còn hạn. */
async function changePassword(userId, { current_password, password }) {
  const u = await db.one('SELECT password_hash FROM users WHERE id = ?', [userId]);
  if (!u) throw AppError.notFound('Không tìm thấy tài khoản');
  if (!(await bcrypt.compare(current_password, u.password_hash))) {
    throw fieldError('current_password', 'Mật khẩu hiện tại không đúng');
  }
  if (await bcrypt.compare(password, u.password_hash)) {
    throw fieldError('password', 'Mật khẩu mới phải khác mật khẩu hiện tại');
  }
  const hash = await bcrypt.hash(password, BCRYPT_COST);
  await db.tx(async (conn) => {
    await conn.query('UPDATE users SET password_hash = ?, failed_logins = 0, locked_until = NULL WHERE id = ?', [
      hash,
      userId,
    ]);
    await conn.query('UPDATE password_resets SET used_at = NOW() WHERE user_id = ? AND used_at IS NULL', [userId]);
  });
}

// ---------------------------------------------------------------------------
// P4.09 — Đăng ký làm ban tổ chức (C25)
// ---------------------------------------------------------------------------

const PROFILE_COLUMNS =
  'id, name, slug, description, contact_name, contact_email, contact_phone, proof_url, status, reject_reason, reviewed_at, created_at';

/** Hồ sơ BTC của người dùng (null nếu chưa gửi). */
function getOrganizerRequest(userId) {
  const sql = `SELECT ${PROFILE_COLUMNS} FROM organizer_profiles WHERE user_id = ?`; // cột là hằng, giá trị qua ?
  return db.one(sql, [userId]);
}

/** "CLB Trí tuệ nhân tạo" → "clb-tri-tue-nhan-tao" */
function slugify(text) {
  return (
    String(text)
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 150) || 'ban-to-chuc'
  );
}

async function uniqueSlug(name, exceptId = 0) {
  const base = slugify(name);
  for (let i = 1; i < 50; i += 1) {
    const slug = i === 1 ? base : `${base}-${i}`;
    const taken = await db.one('SELECT id FROM organizer_profiles WHERE slug = ? AND id <> ?', [slug, exceptId]);
    if (!taken) return slug;
  }
  return `${base}-${Date.now().toString(36)}`;
}

/**
 * F05: gửi yêu cầu (pending). Đang chờ duyệt hoặc đã được duyệt → CONFLICT.
 * Bị từ chối thì được sửa và gửi lại: cập nhật chính hồ sơ đó về pending, xoá lý do cũ.
 */
async function submitOrganizerRequest(userId, input) {
  const existing = await getOrganizerRequest(userId);
  if (existing && existing.status !== 'rejected') {
    throw new AppError(
      'CONFLICT',
      existing.status === 'pending' ? 'Yêu cầu của bạn đang chờ duyệt' : 'Bạn đã là ban tổ chức',
      409,
    );
  }
  const values = [
    input.name.trim(),
    input.description ? input.description.trim() : null,
    input.contact_name.trim(),
    input.contact_email.trim().toLowerCase(),
    input.contact_phone ? input.contact_phone.trim() : null,
    input.proof_url ? input.proof_url.trim() : null,
  ];
  if (existing) {
    const slug = await uniqueSlug(input.name, existing.id);
    await db.query(
      `UPDATE organizer_profiles
          SET name = ?, description = ?, contact_name = ?, contact_email = ?, contact_phone = ?, proof_url = ?,
              slug = ?, status = 'pending', reject_reason = NULL, reviewed_by = NULL, reviewed_at = NULL
        WHERE id = ?`,
      [...values, slug, existing.id],
    );
  } else {
    const slug = await uniqueSlug(input.name);
    try {
      await db.query(
        `INSERT INTO organizer_profiles
           (name, description, contact_name, contact_email, contact_phone, proof_url, slug, user_id, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
        [...values, slug, userId],
      );
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') throw new AppError('CONFLICT', 'Yêu cầu của bạn đang chờ duyệt', 409);
      throw err;
    }
  }
  return getOrganizerRequest(userId);
}

// ---------------------------------------------------------------------------
// P4.10 — Phản hồi sau sự kiện (C17), nhãn cảm xúc AI05
// ---------------------------------------------------------------------------

const FEEDBACK_COLUMNS = `f.id, f.event_id, u.full_name AS user_name, f.rating, f.comment, f.sentiment,
  f.sentiment_score, f.created_at`;

function toFeedback(row) {
  if (!env.ai.extras) return { ...row, sentiment: null, sentiment_score: null };
  return { ...row, sentiment_score: row.sentiment_score === null ? null : Number(row.sentiment_score) };
}

async function findFeedback(eventId, userId) {
  const sql = `SELECT ${FEEDBACK_COLUMNS} FROM feedbacks f JOIN users u ON u.id = f.user_id
                WHERE f.event_id = ? AND f.user_id = ?`; // cột là hằng, giá trị qua ?
  const row = await db.one(sql, [eventId, userId]);
  return row ? toFeedback(row) : null;
}

/**
 * Điều kiện gửi phản hồi của một người cho một sự kiện. Trả
 * { event, checked_in, window_open, deadline, feedback, can_submit, reason }.
 */
async function feedbackState(event, userId) {
  const row = await db.one(
    `SELECT EXISTS(SELECT 1 FROM checkins c JOIN tickets t ON t.id = c.ticket_id
                    WHERE c.event_id = ? AND t.user_id = ?) AS checked_in,
            ? <= NOW() AS started,
            NOW() <= ? + INTERVAL ? DAY AS in_window,
            ? + INTERVAL ? DAY AS deadline`,
    [event.id, userId, event.start_at, event.end_at, FEEDBACK_DAYS, event.end_at, FEEDBACK_DAYS],
  );
  const feedback = await findFeedback(event.id, userId);
  let reason = null;
  if (feedback) reason = 'Bạn đã gửi phản hồi cho sự kiện này.';
  else if (!row.checked_in) reason = 'Chỉ người đã check-in tại sự kiện mới gửi được phản hồi.';
  else if (!row.started) reason = 'Sự kiện chưa bắt đầu.';
  else if (!row.in_window) reason = `Đã quá ${FEEDBACK_DAYS} ngày kể từ khi sự kiện kết thúc.`;
  return {
    event,
    checked_in: Boolean(row.checked_in),
    deadline: row.deadline,
    feedback,
    can_submit: !reason,
    reason,
  };
}

const EVENT_COLUMNS = 'id, slug, title, cover_url, start_at, end_at, status';

async function eventBySlug(slug) {
  const sql = `SELECT ${EVENT_COLUMNS} FROM events WHERE slug = ? AND status IN ('published', 'ended')`;
  const event = await db.one(sql, [slug]);
  if (!event) throw AppError.notFound('Không tìm thấy sự kiện');
  return event;
}

async function getFeedbackPage(slug, userId) {
  return feedbackState(await eventBySlug(slug), userId);
}

/**
 * POST /api/events/:id/feedback → Feedback. Lưu trước, rồi gắn nhãn AI05 nếu bật AI_EXTRAS (labelFeedbacks đã tự rơi về theo sao
 * khi ai-service lỗi). Lỗi gắn nhãn không làm hỏng việc gửi phản hồi.
 */
async function submitFeedback(userId, eventId, { rating, comment }) {
  const sql = `SELECT ${EVENT_COLUMNS} FROM events WHERE id = ? AND status IN ('published', 'ended')`;
  const event = await db.one(sql, [eventId]);
  if (!event) throw AppError.notFound('Không tìm thấy sự kiện');
  const state = await feedbackState(event, userId);
  if (state.feedback) throw new AppError('CONFLICT', state.reason, 409);
  if (!state.can_submit) throw new AppError('FORBIDDEN', state.reason, 403);

  const text = comment && comment.trim() ? comment.trim() : null;
  let insertId;
  try {
    ({ insertId } = await db.query('INSERT INTO feedbacks (event_id, user_id, rating, comment) VALUES (?, ?, ?, ?)', [
      eventId,
      userId,
      rating,
      text,
    ]));
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw new AppError('CONFLICT', 'Bạn đã gửi phản hồi cho sự kiện này.', 409);
    throw err;
  }
  if (env.ai.extras) {
    try {
      await sentiment.labelFeedbacks([insertId], { userId });
    } catch (err) {
      console.error('[AI05] không gắn được nhãn phản hồi', insertId, err.message);
    }
  }
  return findFeedback(eventId, userId);
}

module.exports = {
  getProfile,
  updateProfile,
  updateAvatar,
  changePassword,
  getOrganizerRequest,
  submitOrganizerRequest,
  slugify,
  getFeedbackPage,
  submitFeedback,
};
