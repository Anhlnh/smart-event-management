// MODULE MẪU — mọi module khác viết theo đúng khuôn này.
// Service: nghiệp vụ + SQL. Không dùng req/res. Nhận tham số thuần, trả dữ liệu thuần (snake_case như cột DB).
const db = require('../../config/db');
const AppError = require('../../utils/AppError');
const vodService = require('../vod/vod.service');
const { buildMeta } = require('../../utils/pagination');

// Tên cột sắp xếp đi qua whitelist — KHÔNG đưa giá trị từ query string thẳng vào SQL.
const SORTS = {
  upcoming: 'e.start_at ASC',
  newest: 'e.published_at DESC',
  recent: 'e.start_at DESC', // sự kiện đã diễn ra: gần nhất trước
};

const CARD_COLUMNS = `
  e.id, e.slug, e.title, e.cover_url, e.mode, e.start_at, e.end_at,
  c.name AS category, v.name AS venue, o.name AS organizer_name,
  (SELECT MIN(tt.price) FROM ticket_types tt WHERE tt.event_id = e.id) AS price_from`;

/** Thêm điều kiện danh mục, hình thức, giá vào where/params (dùng chung cho danh sách và tờ lịch). */
function addCardFilters(filters, where, params) {
  if (filters.category) {
    where.push('c.slug = ?');
    params.push(filters.category);
  }
  if (filters.mode) {
    where.push('e.mode = ?');
    params.push(filters.mode);
  }
  if (filters.price === 'free')
    where.push('NOT EXISTS (SELECT 1 FROM ticket_types t WHERE t.event_id = e.id AND t.price > 0)');
  if (filters.price === 'paid')
    where.push('EXISTS (SELECT 1 FROM ticket_types t WHERE t.event_id = e.id AND t.price > 0)');
}

/**
 * Danh sách sự kiện đã công bố (F07). filters: { category, from, to, mode, price: 'free'|'paid', sort, time }.
 * time = 'past' → sự kiện đã kết thúc (published hoặc ended), mặc định xếp gần nhất trước. Bỏ trống → như cũ.
 * Trả { items: EventCard[], meta }.
 */
async function listPublished(filters, paging) {
  const past = filters.time === 'past';
  const where = past ? ["e.status IN ('published', 'ended')", 'e.end_at < NOW()'] : ["e.status = 'published'"];
  const params = [];

  addCardFilters(filters, where, params);
  if (filters.from) {
    where.push('e.start_at >= ?');
    params.push(`${filters.from} 00:00:00`);
  }
  if (filters.to) {
    where.push('e.start_at <= ?');
    params.push(`${filters.to} 23:59:59`);
  }

  const from = `
    FROM events e
    JOIN categories c ON c.id = e.category_id
    JOIN organizer_profiles o ON o.id = e.organizer_id
    LEFT JOIN venues v ON v.id = e.venue_id
    WHERE ${where.join(' AND ')}`;

  const orderBy = past && filters.sort !== 'newest' ? SORTS.recent : SORTS[filters.sort] || SORTS.upcoming;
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

/**
 * Sự kiện công khai bắt đầu trong khoảng ngày (tờ lịch C02), cả buổi đã qua. filters: { category, mode, price }.
 * Trả EventCard kèm summary, finished, remaining (tổng vé còn lại; null nếu chưa mở bán).
 */
async function listCalendar(filters, from, to) {
  const where = ["e.status IN ('published', 'ended')", 'e.start_at >= ?', 'e.start_at <= ?'];
  const params = [`${from} 00:00:00`, `${to} 23:59:59`];
  addCardFilters(filters, where, params);
  // where[] chỉ gồm các mảnh do chính code viết; mọi giá trị người dùng đi qua `?`.
  const sql = `SELECT ${CARD_COLUMNS}, e.summary, e.end_at < NOW() AS finished,
      (SELECT SUM(tt.quantity - tt.sold) FROM ticket_types tt WHERE tt.event_id = e.id) AS remaining
    ${CARD_FROM} WHERE ${where.join(' AND ')} ORDER BY e.start_at ASC, e.id LIMIT 200`;
  const rows = await db.query(sql, params);
  return rows.map((r) => ({
    ...r,
    finished: Boolean(r.finished),
    remaining: r.remaining === null ? null : Number(r.remaining),
  }));
}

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

  const [sessions, speakerRows, ticketTypes, videos, photos] = await Promise.all([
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
    db.query('SELECT id, url, caption FROM event_photos WHERE event_id = ? ORDER BY sort_order, id LIMIT 60', [
      event.id,
    ]),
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
  const canRegister = event.status === 'published' && upcoming && types.some((t) => t.on_sale && t.remaining > 0);

  return {
    event: { ...event, upcoming, finished: Boolean(event.finished), is_preview: !isPublic },
    sessions: sessions.map((s) => ({ ...s, speakers: bySession.get(s.id) || [] })),
    speakers: [...speakers.values()],
    ticketTypes: types,
    videos,
    photos,
    canRegister,
  };
}

/** Video chưa ẩn của một sự kiện, dạng VideoCard (kể cả khi đang xem trước sự kiện chưa công bố). */
async function listEventVideos(eventId, user) {
  return vodService.listCardsWhere('vd.event_id = ?', [eventId], user, {
    limit: 50,
    order: vodService.SORTS.oldest,
    includeHiddenEvents: true,
  });
}

// ------------------------------------------------------------------ C05, C06: diễn giả và ban tổ chức (P3.05)

/** Sự kiện công khai (published/ended) dạng EventCard theo điều kiện viết sẵn; sắp tới trước, rồi đã qua gần nhất. */
async function listPublicEventsWhere(condition, params, limit = 12) {
  const rows = await db.query(
    `SELECT ${CARD_COLUMNS}, e.end_at < NOW() AS finished ${CARD_FROM}
     WHERE e.status IN ('published', 'ended') AND ${condition}
     ORDER BY (e.end_at < NOW()), CASE WHEN e.end_at >= NOW() THEN e.start_at END ASC, e.start_at DESC
     LIMIT ?`,
    [...params, limit],
  );
  return rows.map((r) => ({ ...r, finished: Boolean(r.finished) }));
}

/** Video công khai của các sự kiện thoả điều kiện, dạng VideoCard (can_watch theo vod.service). */
async function listPublicVideosWhere(condition, params, user, limit = 8) {
  return vodService.listCardsWhere(condition, params, user, { limit });
}

/** GET /speakers/:id (F10): giới thiệu diễn giả + sự kiện và video liên quan. Chỉ diễn giả của BTC đã duyệt. */
async function getSpeaker(id, user) {
  const speaker = await db.one(
    `SELECT s.id, s.full_name, s.title, s.bio, s.avatar_url, o.name AS organizer_name, o.slug AS organizer_slug
     FROM speakers s JOIN organizer_profiles o ON o.id = s.organizer_id
     WHERE s.id = ? AND o.status = 'approved'`,
    [id],
  );
  if (!speaker) throw AppError.notFound('Không tìm thấy diễn giả');
  const inSpeakerEvents = `e.id IN (SELECT es.event_id FROM event_sessions es
                             JOIN session_speakers ss ON ss.session_id = es.id WHERE ss.speaker_id = ?)`;
  const [events, videos] = await Promise.all([
    listPublicEventsWhere(inSpeakerEvents, [id]),
    listPublicVideosWhere(
      // Video của phiên có diễn giả này, hoặc video cả sự kiện (không gắn phiên) của sự kiện có diễn giả này.
      `(vd.session_id IN (SELECT ss.session_id FROM session_speakers ss WHERE ss.speaker_id = ?)
        OR (vd.session_id IS NULL AND vd.event_id IN (SELECT es.event_id FROM event_sessions es
              JOIN session_speakers ss ON ss.session_id = es.id WHERE ss.speaker_id = ?)))`,
      [id, id],
      user,
    ),
  ]);
  return { speaker, events, videos };
}

/** GET /organizers/:slug (F10, hiện hồ sơ F33): BTC đã duyệt + sự kiện sắp tới, đã qua và video. */
async function getOrganizer(slug, user) {
  const organizer = await db.one(
    `SELECT o.id, o.name, o.slug, o.description, o.logo_url, o.contact_name, o.contact_email,
            (SELECT COUNT(*) FROM events e WHERE e.organizer_id = o.id AND e.status IN ('published', 'ended')) AS event_count,
            (SELECT COUNT(*) FROM speakers s WHERE s.organizer_id = o.id) AS speaker_count
     FROM organizer_profiles o
     WHERE o.slug = ? AND o.status = 'approved'`,
    [slug],
  );
  if (!organizer) throw AppError.notFound('Không tìm thấy ban tổ chức');
  const [events, videos] = await Promise.all([
    listPublicEventsWhere('e.organizer_id = ?', [organizer.id], 24),
    listPublicVideosWhere('ev.organizer_id = ?', [organizer.id], user),
  ]);
  return {
    organizer,
    upcoming: events.filter((e) => !e.finished),
    past: events.filter((e) => e.finished),
    videos,
  };
}

// ------------------------------------------------------------------ F11: yêu thích (P3.08)

/** Mảng id sự kiện người dùng đã thích (để partial event-card tô tim). Khách → []. */
async function favoriteIds(user) {
  if (!user) return [];
  const rows = await db.query('SELECT event_id FROM favorites WHERE user_id = ?', [user.id]);
  return rows.map((r) => r.event_id);
}

/** POST /api/favorites/:eventId — chỉ sự kiện đã công bố/đã kết thúc. Gọi lặp không lỗi. */
async function addFavorite(userId, eventId) {
  const event = await db.one("SELECT id FROM events WHERE id = ? AND status IN ('published', 'ended')", [eventId]);
  if (!event) throw AppError.notFound('Không tìm thấy sự kiện');
  await db.query('INSERT IGNORE INTO favorites (user_id, event_id) VALUES (?, ?)', [userId, eventId]);
  return { favorited: true };
}

/** DELETE /api/favorites/:eventId. Gọi lặp không lỗi. */
async function removeFavorite(userId, eventId) {
  await db.query('DELETE FROM favorites WHERE user_id = ? AND event_id = ?', [userId, eventId]);
  return { favorited: false };
}

/** Trang /me/favorites (C15): sự kiện đã thích, mới thích trước; chỉ sự kiện công khai. Trả { items, meta }. */
async function listFavorites(userId, paging) {
  const where = "f.user_id = ? AND e.status IN ('published', 'ended')";
  const [items, count] = await Promise.all([
    db.query(
      `SELECT ${CARD_COLUMNS}, e.end_at < NOW() AS finished, f.created_at AS favorited_at
       FROM favorites f JOIN events e ON e.id = f.event_id
       JOIN categories c ON c.id = e.category_id
       JOIN organizer_profiles o ON o.id = e.organizer_id
       LEFT JOIN venues v ON v.id = e.venue_id
       WHERE ${where}
       ORDER BY f.created_at DESC
       LIMIT ? OFFSET ?`,
      [userId, paging.limit, paging.offset],
    ),
    db.one(
      `SELECT COUNT(*) AS total FROM favorites f JOIN events e ON e.id = f.event_id
       WHERE f.user_id = ? AND e.status IN ('published', 'ended')`,
      [userId],
    ),
  ]);
  return { items: items.map((r) => ({ ...r, finished: Boolean(r.finished) })), meta: buildMeta(paging, count.total) };
}

async function listCategories() {
  return db.query('SELECT id, name, slug FROM categories WHERE is_active = 1 ORDER BY sort_order, name');
}

module.exports = {
  listPublished,
  listCalendar,
  listFeatured,
  listUpcoming,
  listCategoryCounts,
  listByCategory,
  listCategories,
  getDetail,
  getSpeaker,
  getOrganizer,
  favoriteIds,
  addFavorite,
  removeFavorite,
  listFavorites,
};
