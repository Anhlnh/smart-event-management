// MODULE MẪU — mọi module khác viết theo đúng khuôn này.
// Service: nghiệp vụ + SQL. Không dùng req/res. Nhận tham số thuần, trả dữ liệu thuần (snake_case như cột DB).
const db = require('../../config/db');
const AppError = require('../../utils/AppError');
const { buildMeta } = require('../../utils/pagination');

// Tên cột sắp xếp đi qua whitelist — KHÔNG đưa giá trị từ query string thẳng vào SQL.
const SORTS = {
  upcoming: 'e.start_at ASC',
  newest: 'e.published_at DESC',
};

const CARD_COLUMNS = `
  e.id, e.slug, e.title, e.cover_url, e.mode, e.start_at, e.end_at,
  c.name AS category, v.name AS venue, o.name AS organizer_name,
  (SELECT MIN(tt.price) FROM ticket_types tt WHERE tt.event_id = e.id) AS price_from`;

/**
 * Danh sách sự kiện đã công bố (F07). filters: { category, from, to, mode, price: 'free'|'paid', sort }.
 * Trả { items: EventCard[], meta }.
 */
async function listPublished(filters, paging) {
  const where = ["e.status = 'published'"];
  const params = [];

  if (filters.category) {
    where.push('c.slug = ?');
    params.push(filters.category);
  }
  if (filters.from) {
    where.push('e.start_at >= ?');
    params.push(`${filters.from} 00:00:00`);
  }
  if (filters.to) {
    where.push('e.start_at <= ?');
    params.push(`${filters.to} 23:59:59`);
  }
  if (filters.mode) {
    where.push('e.mode = ?');
    params.push(filters.mode);
  }
  if (filters.price === 'free')
    where.push('NOT EXISTS (SELECT 1 FROM ticket_types t WHERE t.event_id = e.id AND t.price > 0)');
  if (filters.price === 'paid')
    where.push('EXISTS (SELECT 1 FROM ticket_types t WHERE t.event_id = e.id AND t.price > 0)');

  const from = `
    FROM events e
    JOIN categories c ON c.id = e.category_id
    JOIN organizer_profiles o ON o.id = e.organizer_id
    LEFT JOIN venues v ON v.id = e.venue_id
    WHERE ${where.join(' AND ')}`;

  const orderBy = SORTS[filters.sort] || SORTS.upcoming;
  // Ghép SQL CHỈ từ các mảnh do chính code viết (CARD_COLUMNS, where[], SORTS) — không có giá trị người dùng.
  // Mọi giá trị người dùng nằm trong params và đi qua `?`.
  const listSql = `SELECT ${CARD_COLUMNS} ${from} ORDER BY ${orderBy} LIMIT ? OFFSET ?`;
  const countSql = `SELECT COUNT(*) AS total ${from}`;
  const [items, countRow] = await Promise.all([
    db.query(listSql, [...params, paging.limit, paging.offset]),
    db.one(countSql, params),
  ]);
  return { items, meta: buildMeta(paging, countRow.total) };
}

/** Sự kiện nổi bật sắp diễn ra cho trang chủ (F06). */
async function listFeatured(limit = 6) {
  return db.query(
    `SELECT ${CARD_COLUMNS}
     FROM events e
     JOIN categories c ON c.id = e.category_id
     JOIN organizer_profiles o ON o.id = e.organizer_id
     LEFT JOIN venues v ON v.id = e.venue_id
     WHERE e.status = 'published' AND e.end_at >= NOW()
     ORDER BY e.is_featured DESC, e.start_at ASC
     LIMIT ?`,
    [limit],
  );
}

const CARD_FROM = `
  FROM events e
  JOIN categories c ON c.id = e.category_id
  JOIN organizer_profiles o ON o.id = e.organizer_id
  LEFT JOIN venues v ON v.id = e.venue_id`;

/** Sự kiện sắp diễn ra (chưa bắt đầu), bỏ các id đã hiện ở phần nổi bật. Trang chủ F06. */
async function listUpcoming(limit = 8, excludeIds = []) {
  const ids = excludeIds.length ? excludeIds : [0];
  return db.query(
    `SELECT ${CARD_COLUMNS} ${CARD_FROM}
     WHERE e.status = 'published' AND e.start_at >= NOW() AND e.id NOT IN (?)
     ORDER BY e.start_at ASC
     LIMIT ?`,
    [ids, limit],
  );
}

/** Danh mục đang bật kèm số sự kiện đã công bố chưa kết thúc (trang chủ, mục "Theo danh mục"). */
async function listCategoryCounts() {
  return db.query(
    `SELECT c.id, c.name, c.slug, COUNT(e.id) AS event_count
     FROM categories c
     LEFT JOIN events e ON e.category_id = c.id AND e.status = 'published' AND e.end_at >= NOW()
     WHERE c.is_active = 1
     GROUP BY c.id, c.name, c.slug, c.sort_order
     ORDER BY c.sort_order, c.name`,
  );
}

/** Vài sự kiện sắp tới của một danh mục (theo id), cho các hàng "theo danh mục" ở trang chủ. */
async function listByCategory(categoryId, limit = 3) {
  return db.query(
    `SELECT ${CARD_COLUMNS} ${CARD_FROM}
     WHERE e.status = 'published' AND e.end_at >= NOW() AND e.category_id = ?
     ORDER BY e.start_at ASC
     LIMIT ?`,
    [categoryId, limit],
  );
}

// ------------------------------------------------------------------ C04: chi tiết sự kiện (P3.04)

/** Ai được xem sự kiện chưa công bố (xem trước): admin và BTC chủ sự kiện. Người khác thấy 404. */
function canPreview(event, user) {
  if (!user) return false;
  return user.role === 'admin' || (user.organizer_id && Number(user.organizer_id) === Number(event.organizer_id));
}

/**
 * Chi tiết sự kiện theo slug (F09): thông tin, địa điểm, BTC, phiên kèm diễn giả, loại vé còn lại, video các phiên.
 * Sự kiện published/ended ai cũng xem; trạng thái khác chỉ admin và BTC chủ sự kiện (xem trước), còn lại NOT_FOUND.
 * user: req.session.user hoặc null.
 */
async function getDetail(slug, user) {
  const event = await db.one(
    `SELECT e.id, e.organizer_id, e.slug, e.title, e.summary, e.description, e.cover_url, e.mode, e.start_at, e.end_at,
            e.status, c.name AS category, c.slug AS category_slug,
            v.name AS venue, v.address, v.map_url,
            o.name AS organizer_name, o.slug AS organizer_slug, o.logo_url AS organizer_logo,
            o.description AS organizer_description,
            e.start_at > NOW() AS upcoming, e.end_at < NOW() AS finished
     FROM events e
     JOIN categories c ON c.id = e.category_id
     JOIN organizer_profiles o ON o.id = e.organizer_id
     LEFT JOIN venues v ON v.id = e.venue_id
     WHERE e.slug = ?`,
    [slug],
  );
  if (!event) throw AppError.notFound('Không tìm thấy sự kiện');
  const isPublic = event.status === 'published' || event.status === 'ended';
  if (!isPublic && !canPreview(event, user)) throw AppError.notFound('Không tìm thấy sự kiện');

  const [sessions, speakerRows, ticketTypes, videos] = await Promise.all([
    db.query(
      `SELECT id, title, description, start_at, end_at, room
       FROM event_sessions WHERE event_id = ? ORDER BY start_at, sort_order, id`,
      [event.id],
    ),
    db.query(
      `SELECT ss.session_id, s.id, s.full_name, s.title, s.avatar_url
       FROM session_speakers ss
       JOIN event_sessions es ON es.id = ss.session_id
       JOIN speakers s ON s.id = ss.speaker_id
       WHERE es.event_id = ?
       ORDER BY s.full_name`,
      [event.id],
    ),
    db.query(
      `SELECT id, name, price, quantity, sold, quantity - sold AS remaining, max_per_user, sale_start_at, sale_end_at,
              (sale_start_at IS NULL OR sale_start_at <= NOW()) AND (sale_end_at IS NULL OR sale_end_at >= NOW()) AS on_sale,
              sale_start_at > NOW() AS not_started
       FROM ticket_types WHERE event_id = ? ORDER BY price, id`,
      [event.id],
    ),
    listEventVideos(event.id, user),
  ]);

  // Gom diễn giả theo phiên và danh sách diễn giả không trùng của cả sự kiện.
  const bySession = new Map();
  const speakers = new Map();
  for (const r of speakerRows) {
    const sp = { id: r.id, full_name: r.full_name, title: r.title, avatar_url: r.avatar_url };
    if (!bySession.has(r.session_id)) bySession.set(r.session_id, []);
    bySession.get(r.session_id).push(sp);
    speakers.set(r.id, sp);
  }

  const upcoming = Boolean(event.upcoming);
  const types = ticketTypes.map((t) => ({
    ...t,
    on_sale: Boolean(t.on_sale),
    not_started: Boolean(t.not_started),
    sold_out: t.remaining <= 0,
  }));
  const canRegister =
    event.status === 'published' && upcoming && types.some((t) => t.on_sale && t.remaining > 0);

  return {
    event: { ...event, upcoming, finished: Boolean(event.finished), is_preview: !isPublic },
    sessions: sessions.map((s) => ({ ...s, speakers: bySession.get(s.id) || [] })),
    speakers: [...speakers.values()],
    ticketTypes: types,
    videos,
    canRegister,
  };
}

/** Video chưa ẩn của một sự kiện, dạng VideoCard (can_watch chỉ để hiện khoá; quyền thật ở API stream). */
async function listEventVideos(eventId, user) {
  const rows = await db.query(
    `SELECT vd.id, vd.title, vd.thumbnail_url, vd.duration_seconds, ev.title AS event_title, vd.visibility,
            CASE
              WHEN vd.visibility = 'public' OR ? = 1 OR ev.organizer_id = ? THEN 1
              WHEN vd.visibility = 'attendees' AND EXISTS (
                SELECT 1 FROM tickets t WHERE t.event_id = vd.event_id AND t.user_id = ? AND t.status = 'valid') THEN 1
              ELSE 0
            END AS can_watch
     FROM videos vd
     JOIN events ev ON ev.id = vd.event_id
     WHERE vd.event_id = ? AND vd.is_hidden = 0
     ORDER BY vd.created_at, vd.id`,
    [user && user.role === 'admin' ? 1 : 0, (user && user.organizer_id) || null, user ? user.id : null, eventId],
  );
  return rows.map((r) => ({ ...r, can_watch: Number(r.can_watch) === 1 }));
}

async function listCategories() {
  return db.query('SELECT id, name, slug FROM categories WHERE is_active = 1 ORDER BY sort_order, name');
}

module.exports = {
  listPublished,
  listFeatured,
  listUpcoming,
  listCategoryCounts,
  listByCategory,
  listCategories,
  getDetail,
};
