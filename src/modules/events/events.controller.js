// Controller MỎNG: đọc req → gọi service → render hoặc res.ok(). Không viết SQL ở đây.
// Express 5 tự chuyển lỗi của hàm async sang error middleware: không cần try/catch.
const eventsService = require('./events.service');
const eventsSearch = require('./events.search');
const AppError = require('../../utils/AppError');
const { getPaging } = require('../../utils/pagination');
const { calendarRange, buildCalendar } = require('../../utils/calendar');

function pickFilters(q) {
  const { category, from, to, mode, price, sort, time } = q;
  return { category, from, to, mode, price, sort, time };
}

/** Mặc định là tờ lịch; link có sẵn bộ lọc (vd /events?category=…) mà không nói rõ kiểu xem thì mở danh sách. */
function pickView(query, filters) {
  if (query.view) return query.view === 'list' ? 'list' : 'calendar';
  return Object.values(filters).some(Boolean) || query.page ? 'list' : 'calendar';
}

/** GET /events?view=calendar — C02 dạng tờ lịch ba tuần. */
async function calendarPage(req, res, filters) {
  const errors = req.validationErrors || {};
  const range = calendarRange(errors.week ? null : req.query.week);
  const [events, categories] = await Promise.all([
    req.validationErrors ? [] : eventsService.listCalendar(filters, range.from, range.to),
    eventsService.listCategories(),
  ]);
  const { category, mode, price } = filters;
  res.render('pages/events/calendar', {
    title: 'Lịch sự kiện',
    ...buildCalendar(events, range),
    range,
    total: events.length,
    categories,
    filters: { category, mode, price },
    errors,
  });
}

/** GET /events — trang C02: tờ lịch hoặc danh sách */
async function listPage(req, res) {
  const filters = pickFilters(req.query);
  if (pickView(req.query, filters) === 'calendar') return calendarPage(req, res, filters);
  const paging = getPaging(req.query, 12);
  const [{ items, meta }, categories, favoriteIds] = await Promise.all([
    req.validationErrors ? { items: [], meta: null } : eventsService.listPublished(filters, paging),
    eventsService.listCategories(),
    eventsService.favoriteIds(req.session.user),
  ]);
  return res.render('pages/events/list', {
    favoriteIds,
    title: 'Sự kiện',
    events: items,
    meta,
    categories,
    filters,
    errors: req.validationErrors || {},
  });
}

/** GET /api/events — JSON cho bộ lọc không tải lại trang */
async function listApi(req, res) {
  const { items, meta } = await eventsService.listPublished(pickFilters(req.query), getPaging(req.query, 12));
  res.ok(items, meta);
}

/** GET /api/search — AI01 tìm kiếm ngữ nghĩa, tự chuyển sang FULLTEXT khi ai-service tắt (P1.05) */
async function searchApi(req, res) {
  const { q, type, category, price, from, to } = req.query;
  const result = await eventsSearch.search(q, { type, category, price, from, to }, { userId: req.session.user?.id });
  res.ok(result);
}

/**
 * GET /search — trang C03 (P3.03). Chỉ render khung + bộ lọc; JS trang gọi /api/search để có trạng thái đang tải,
 * vì tìm kiếm ngữ nghĩa có thể mất ~1–2 giây.
 */
async function searchPage(req, res) {
  const { q = '', type, category, price, from, to } = req.query;
  const categories = await eventsService.listCategories();
  res.render('pages/events/search', {
    title: q ? `Tìm: ${q}` : 'Tìm kiếm',
    q,
    filters: { type: type === 'video' ? 'video' : 'event', category, price, from, to },
    categories,
    errors: req.validationErrors || {},
  });
}

/** GET /events/:slug — chi tiết sự kiện C04 (P3.04). Chưa công bố → 404 (trừ admin, BTC chủ sự kiện xem trước). */
async function detailPage(req, res) {
  if (req.validationErrors) throw AppError.notFound('Không tìm thấy sự kiện');
  const [detail, favoriteIds] = await Promise.all([
    eventsService.getDetail(req.params.slug, req.session.user || null),
    eventsService.favoriteIds(req.session.user),
  ]);
  res.render('pages/events/detail', { title: detail.event.title, ...detail, favoriteIds });
}

/** GET /speakers/:id — trang diễn giả C05 (P3.05). */
async function speakerPage(req, res) {
  if (req.validationErrors) throw AppError.notFound('Không tìm thấy diễn giả');
  const [data, favoriteIds] = await Promise.all([
    eventsService.getSpeaker(req.params.id, req.session.user || null),
    eventsService.favoriteIds(req.session.user),
  ]);
  res.render('pages/events/speaker', { title: data.speaker.full_name, ...data, favoriteIds });
}

/** GET /organizers/:slug — trang ban tổ chức C06 (P3.05). */
async function organizerPage(req, res) {
  if (req.validationErrors) throw AppError.notFound('Không tìm thấy ban tổ chức');
  const [data, favoriteIds] = await Promise.all([
    eventsService.getOrganizer(req.params.slug, req.session.user || null),
    eventsService.favoriteIds(req.session.user),
  ]);
  res.render('pages/events/organizer', { title: data.organizer.name, ...data, favoriteIds });
}

/** GET /me/favorites — sự kiện yêu thích C15 (P3.08). */
async function favoritesPage(req, res) {
  const paging = getPaging(req.query, 12);
  const { items, meta } = await eventsService.listFavorites(req.session.user.id, paging);
  res.render('pages/events/favorites', {
    title: 'Sự kiện yêu thích',
    events: items,
    meta,
    favoriteIds: items.map((e) => e.id),
  });
}

/** POST /api/favorites/:eventId → { favorited: true } */
async function addFavoriteApi(req, res) {
  res.ok(await eventsService.addFavorite(req.session.user.id, req.params.eventId));
}

/** DELETE /api/favorites/:eventId → { favorited: false } */
async function removeFavoriteApi(req, res) {
  res.ok(await eventsService.removeFavorite(req.session.user.id, req.params.eventId));
}

module.exports = {
  listPage,
  listApi,
  searchApi,
  searchPage,
  detailPage,
  speakerPage,
  organizerPage,
  favoritesPage,
  addFavoriteApi,
  removeFavoriteApi,
};
