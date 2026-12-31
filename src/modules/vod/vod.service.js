// Thư viện video xem lại (VOD): P3.06 thư viện + quyền xem, P3.07 trình xem, P3.08 lịch sử, P3.09 bình luận.
// Không dùng req/res. user là req.session.user ({ id, role, organizer_id }) hoặc null.
const db = require('../../config/db');
const AppError = require('../../utils/AppError');
const upload = require('../../services/upload');
const { buildMeta } = require('../../utils/pagination');

// ------------------------------------------------------------------ quyền xem (một nguồn duy nhất)

/**
 * Biểu thức SQL tính can_watch (1/0) cho danh sách video, đi kèm params theo đúng thứ tự dấu `?`.
 * Bảng phải có bí danh `vd` (videos) và `ev` (events). Luật giống canWatchVideo bên dưới.
 */
function canWatchSql(user) {
  return {
    sql: `CASE
            WHEN vd.visibility = 'public' OR ? = 1 OR ev.organizer_id = ? THEN 1
            WHEN vd.visibility = 'attendees' AND EXISTS (
              SELECT 1 FROM tickets t WHERE t.event_id = vd.event_id AND t.user_id = ? AND t.status = 'valid') THEN 1
            ELSE 0
          END`,
    params: [user && user.role === 'admin' ? 1 : 0, (user && user.organizer_id) || null, user ? user.id : null],
  };
}

/**
 * Người dùng có được xem video không (F17). video: { visibility, event_id, organizer_id }.
 * - public: mọi người (kể cả khách).
 * - admin: tất cả; BTC: video của sự kiện mình tổ chức.
 * - attendees: có vé hợp lệ (status 'valid') của sự kiện.
 * - paid: schema chưa có bảng ghi nhận mua video lẻ nên hiện chỉ admin và BTC chủ sự kiện xem được.
 */
async function canWatchVideo(user, video) {
  if (video.visibility === 'public') return true;
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (user.organizer_id && Number(user.organizer_id) === Number(video.organizer_id)) return true;
  if (video.visibility === 'attendees') {
    const row = await db.one(
      "SELECT 1 AS ok FROM tickets WHERE event_id = ? AND user_id = ? AND status = 'valid' LIMIT 1",
      [video.event_id, user.id],
    );
    return Boolean(row);
  }
  return false;
}

/** Thông điệp vì sao chưa xem được (hiện ở trình xem). */
function lockReason(user, video) {
  if (video.visibility === 'attendees') {
    return user ? 'Video dành cho người có vé của sự kiện.' : 'Đăng nhập và có vé của sự kiện để xem video này.';
  }
  return 'Video trả phí, hiện chưa mở bán lẻ.';
}

// ------------------------------------------------------------------ C12: thư viện (P3.06)

const VIDEO_FROM = `
  FROM videos vd
  JOIN events ev ON ev.id = vd.event_id
  JOIN categories c ON c.id = ev.category_id`;
// Video công khai trong thư viện: chưa ẩn, sự kiện đã công bố hoặc đã kết thúc.
const VISIBLE = "vd.is_hidden = 0 AND ev.status IN ('published', 'ended')";

const SORTS = {
  newest: 'vd.created_at DESC, vd.id DESC',
  oldest: 'vd.created_at ASC, vd.id ASC',
};

function cardColumns(user) {
  const cw = canWatchSql(user);
  return {
    sql: `vd.id, vd.title, vd.thumbnail_url, vd.duration_seconds, ev.title AS event_title, ev.slug AS event_slug,
          vd.visibility, ${cw.sql} AS can_watch`,
    params: cw.params,
  };
}

function toCard(row) {
  return { ...row, can_watch: Number(row.can_watch) === 1 };
}

/**
 * Danh sách VideoCard có lọc (F16). filters: { event: slug, category: slug, access: 'public'|'attendees'|'paid', sort }.
 * Trả { items, meta }.
 */
async function listVideos(filters, paging, user) {
  const where = [VISIBLE];
  const params = [];
  if (filters.event) {
    where.push('ev.slug = ?');
    params.push(filters.event);
  }
  if (filters.category) {
    where.push('c.slug = ?');
    params.push(filters.category);
  }
  if (filters.access) {
    where.push('vd.visibility = ?');
    params.push(filters.access);
  }
  const cols = cardColumns(user);
  const orderBy = SORTS[filters.sort] || SORTS.newest;
  // SQL ghép chỉ từ mảnh do code viết (cols, VIDEO_FROM, where[], SORTS); giá trị người dùng nằm trong params.
  const listSql = `SELECT ${cols.sql} ${VIDEO_FROM} WHERE ${where.join(' AND ')} ORDER BY ${orderBy} LIMIT ? OFFSET ?`;
  const countSql = `SELECT COUNT(*) AS total ${VIDEO_FROM} WHERE ${where.join(' AND ')}`;
  const [items, count] = await Promise.all([
    db.query(listSql, [...cols.params, ...params, paging.limit, paging.offset]),
    db.one(countSql, params),
  ]);
  return { items: items.map(toCard), meta: buildMeta(paging, count.total) };
}

/** VideoCard theo điều kiện viết sẵn trong code (trang chủ, chi tiết sự kiện, diễn giả, BTC). */
async function listCardsWhere(condition, params, user, { limit = 8, order = SORTS.newest, includeHiddenEvents = false } = {}) {
  const cols = cardColumns(user);
  const base = includeHiddenEvents ? 'vd.is_hidden = 0' : VISIBLE;
  const rows = await db.query(
    `SELECT ${cols.sql} ${VIDEO_FROM} WHERE ${base} AND ${condition} ORDER BY ${order} LIMIT ?`,
    [...cols.params, ...params, limit],
  );
  return rows.map(toCard);
}

/** Sự kiện có video (cho bộ lọc "Sự kiện" ở thư viện). */
async function listEventsWithVideos() {
  return db.query(
    `SELECT ev.slug, ev.title, COUNT(*) AS video_count ${VIDEO_FROM}
     WHERE ${VISIBLE}
     GROUP BY ev.id, ev.slug, ev.title, ev.start_at
     ORDER BY ev.start_at DESC`,
  );
}

// ------------------------------------------------------------------ C13: trình xem video (P3.07)

/** Video chưa ẩn của sự kiện công khai, kèm thông tin sự kiện. Không có → NOT_FOUND. */
async function findVisibleVideo(id) {
  const video = await db.one(
    `SELECT vd.id, vd.event_id, vd.session_id, vd.title, vd.description, vd.cloudinary_public_id, vd.thumbnail_url,
            vd.duration_seconds, vd.visibility, vd.price, vd.created_at,
            ev.organizer_id, ev.title AS event_title, ev.slug AS event_slug, ev.start_at AS event_start_at,
            es.title AS session_title, o.name AS organizer_name, o.slug AS organizer_slug
     FROM videos vd
     JOIN events ev ON ev.id = vd.event_id
     JOIN organizer_profiles o ON o.id = ev.organizer_id
     LEFT JOIN event_sessions es ON es.id = vd.session_id
     WHERE vd.id = ? AND ${VISIBLE}`,
    [id],
  );
  if (!video) throw AppError.notFound('Không tìm thấy video');
  return video;
}

async function listChapters(videoId) {
  return db.query('SELECT start_seconds, title FROM video_chapters WHERE video_id = ? ORDER BY start_seconds', [
    videoId,
  ]);
}

async function getResume(userId, videoId) {
  if (!userId) return 0;
  const row = await db.one('SELECT position_seconds FROM video_views WHERE user_id = ? AND video_id = ?', [
    userId,
    videoId,
  ]);
  return row ? row.position_seconds : 0;
}

// Dùng cùng một mốc cho trình phát và lịch sử. Đoạn cuối chỉ chiếm tối đa 10% với video ngắn.
function isFinished(duration, position) {
  return duration > 0 && position >= duration - Math.min(10, duration / 10);
}

/** Dữ liệu trang xem video C13 (không có link phát: link chỉ trả qua API stream sau khi kiểm tra quyền). */
async function getWatchPage(id, user) {
  const video = await findVisibleVideo(id);
  const [canWatch, chapters, related] = await Promise.all([
    canWatchVideo(user, video),
    listChapters(video.id),
    listCardsWhere('vd.event_id = ? AND vd.id <> ?', [video.event_id, video.id], user, {
      limit: 6,
      order: SORTS.oldest,
    }),
  ]);
  const publicVideo = { ...video };
  delete publicVideo.cloudinary_public_id; // link phát chỉ trả qua API stream
  let canComment = Boolean(user && canWatch);
  if (canComment) {
    try {
      assertCanComment(user, video);
    } catch {
      canComment = false;
    }
  }
  return {
    video: publicVideo,
    canWatch,
    canComment,
    lockReason: canWatch ? null : lockReason(user, video),
    chapters,
    related,
  };
}

/**
 * GET /api/videos/:id/stream (F17): kiểm tra quyền TRƯỚC khi trả link HLS.
 * Trả { hls_url, chapters: [{ start_seconds, title }], resume_seconds }.
 */
async function getStream(id, user) {
  const video = await findVisibleVideo(id);
  if (!(await canWatchVideo(user, video))) {
    if (!user) throw AppError.unauthorized('Đăng nhập để xem video này');
    throw AppError.forbidden(lockReason(user, video));
  }
  if (!upload.configured()) throw new AppError('INTERNAL', 'Video chưa sẵn sàng để phát', 500);
  const [chapters, resume] = await Promise.all([listChapters(video.id), getResume(user && user.id, video.id)]);
  return {
    hls_url: upload.hlsUrl(video.cloudinary_public_id),
    chapters,
    resume_seconds: isFinished(video.duration_seconds, resume) ? 0 : resume,
  };
}

/**
 * PUT /api/videos/:id/progress (F17): lưu vị trí đang xem (gọi mỗi 15 giây và khi dừng). Cũng là dữ liệu lịch sử xem (P3.08).
 * watched_seconds giữ vị trí xa nhất đã xem tới.
 */
async function saveProgress(id, user, positionSeconds) {
  const video = await findVisibleVideo(id);
  if (!(await canWatchVideo(user, video))) throw AppError.forbidden(lockReason(user, video));
  const pos = Math.max(0, Math.min(Math.floor(positionSeconds), video.duration_seconds || Math.floor(positionSeconds)));
  await db.query(
    `INSERT INTO video_views (user_id, video_id, position_seconds, watched_seconds) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE position_seconds = VALUES(position_seconds),
                             watched_seconds = GREATEST(watched_seconds, VALUES(watched_seconds))`,
    [user.id, video.id, pos, pos],
  );
  return { saved: true };
}

// ------------------------------------------------------------------ C14: lịch sử xem (P3.08)

/** Video người dùng đã xem (từ video_views), xem gần nhất trước. Trả { items, meta }. */
async function listHistory(user, paging) {
  const cols = cardColumns(user);
  const listSql = `SELECT ${cols.sql}, vv.position_seconds, vv.watched_seconds, vv.updated_at AS watched_at
    ${VIDEO_FROM} JOIN video_views vv ON vv.video_id = vd.id
    WHERE vv.user_id = ? AND ${VISIBLE}
    ORDER BY vv.updated_at DESC
    LIMIT ? OFFSET ?`;
  const countSql = `SELECT COUNT(*) AS total ${VIDEO_FROM} JOIN video_views vv ON vv.video_id = vd.id
    WHERE vv.user_id = ? AND ${VISIBLE}`;
  const [items, count] = await Promise.all([
    db.query(listSql, [...cols.params, user.id, paging.limit, paging.offset]),
    db.one(countSql, [user.id]),
  ]);
  return {
    items: items.map((r) => {
      const card = toCard(r);
      const pct = r.duration_seconds ? Math.min(100, Math.round((r.position_seconds / r.duration_seconds) * 100)) : 0;
      return { ...card, progress_pct: pct, finished: isFinished(r.duration_seconds, r.position_seconds) };
    }),
    meta: buildMeta(paging, count.total),
  };
}

// ------------------------------------------------------------------ F18: bình luận theo mốc (P3.09)

/** Bình luận được gửi khi xem được video; theo SPEC mục 1: người tham gia, BTC (sự kiện của người khác); admin không. */
function assertCanComment(user, video) {
  if (user.role === 'admin') throw AppError.forbidden('Tài khoản quản trị không bình luận video');
  if (user.organizer_id && Number(user.organizer_id) === Number(video.organizer_id)) {
    throw AppError.forbidden('Ban tổ chức không bình luận video sự kiện của mình');
  }
}

function toComment(row, user) {
  return {
    id: row.id,
    user_name: row.user_name,
    content: row.content,
    at_seconds: row.at_seconds,
    created_at: row.created_at,
    is_mine: Boolean(user && Number(user.id) === Number(row.user_id)),
  };
}

/** GET /api/videos/:id/comments — chỉ người xem được video mới đọc được bình luận. Mới nhất trước. Trả { items, meta }. */
async function listComments(id, user, paging) {
  const video = await findVisibleVideo(id);
  if (!(await canWatchVideo(user, video))) {
    if (!user) throw AppError.unauthorized('Đăng nhập để xem bình luận');
    throw AppError.forbidden(lockReason(user, video));
  }
  const [rows, count] = await Promise.all([
    db.query(
      `SELECT c.id, c.user_id, u.full_name AS user_name, c.content, c.at_seconds, c.created_at
       FROM video_comments c JOIN users u ON u.id = c.user_id
       WHERE c.video_id = ? AND c.is_hidden = 0
       ORDER BY c.created_at DESC, c.id DESC
       LIMIT ? OFFSET ?`,
      [video.id, paging.limit, paging.offset],
    ),
    db.one('SELECT COUNT(*) AS total FROM video_comments WHERE video_id = ? AND is_hidden = 0', [video.id]),
  ]);
  return { items: rows.map((r) => toComment(r, user)), meta: buildMeta(paging, count.total) };
}

/** POST /api/videos/:id/comments { content, at_seconds? } → Comment. Mốc vượt thời lượng thì kẹp về cuối video. */
async function addComment(id, user, { content, at_seconds: atSeconds }) {
  const video = await findVisibleVideo(id);
  if (!(await canWatchVideo(user, video))) throw AppError.forbidden(lockReason(user, video));
  assertCanComment(user, video);
  let at = atSeconds === undefined || atSeconds === null ? null : Math.max(0, Math.floor(atSeconds));
  if (at !== null && video.duration_seconds) at = Math.min(at, video.duration_seconds);
  const result = await db.query('INSERT INTO video_comments (video_id, user_id, content, at_seconds) VALUES (?, ?, ?, ?)', [
    video.id,
    user.id,
    content,
    at,
  ]);
  const row = await db.one(
    `SELECT c.id, c.user_id, u.full_name AS user_name, c.content, c.at_seconds, c.created_at
     FROM video_comments c JOIN users u ON u.id = c.user_id WHERE c.id = ?`,
    [result.insertId],
  );
  return toComment(row, user);
}

/**
 * POST /api/comments/:id/report { reason? } → { reported: true }. Mỗi người báo một bình luận một lần (gọi lặp không lỗi);
 * không tự báo bình luận của mình. Admin xử lý ở A06 (P6.09).
 */
async function reportComment(commentId, user, reason) {
  const comment = await db.one(
    `SELECT c.id, c.user_id, c.video_id FROM video_comments c WHERE c.id = ? AND c.is_hidden = 0`,
    [commentId],
  );
  if (!comment) throw AppError.notFound('Không tìm thấy bình luận');
  const video = await findVisibleVideo(comment.video_id);
  if (!(await canWatchVideo(user, video))) throw AppError.notFound('Không tìm thấy bình luận');
  if (Number(comment.user_id) === Number(user.id)) throw AppError.conflict('Không thể báo cáo bình luận của chính bạn');
  await db.query('INSERT IGNORE INTO comment_reports (comment_id, reporter_id, reason) VALUES (?, ?, ?)', [
    comment.id,
    user.id,
    reason || null,
  ]);
  return { reported: true };
}

module.exports = {
  listComments,
  addComment,
  reportComment,
  listHistory,
  getWatchPage,
  getStream,
  saveProgress,
  canWatchSql,
  canWatchVideo,
  lockReason,
  listVideos,
  listCardsWhere,
  listEventsWithVideos,
  SORTS,
};
