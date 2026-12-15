// Thư viện video xem lại (VOD): P3.06 thư viện + quyền xem, P3.07 trình xem, P3.08 lịch sử, P3.09 bình luận.
// Không dùng req/res. user là req.session.user ({ id, role, organizer_id }) hoặc null.
const db = require('../../config/db');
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

module.exports = {
  canWatchSql,
  canWatchVideo,
  lockReason,
  listVideos,
  listCardsWhere,
  listEventsWithVideos,
  SORTS,
};
