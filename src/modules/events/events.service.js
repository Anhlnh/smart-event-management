// MODULE MẪU — mọi module khác viết theo đúng khuôn này.
// Service: nghiệp vụ + SQL. Không dùng req/res. Nhận tham số thuần, trả dữ liệu thuần (snake_case như cột DB).
const db = require('../../config/db');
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

async function listCategories() {
  return db.query('SELECT id, name, slug FROM categories WHERE is_active = 1 ORDER BY sort_order, name');
}

module.exports = { listPublished, listFeatured, listUpcoming, listCategoryCounts, listByCategory, listCategories };
