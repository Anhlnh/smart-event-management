// Controller MỎNG: đọc req → gọi service → render hoặc res.ok(). Không viết SQL ở đây.
// Express 5 tự chuyển lỗi của hàm async sang error middleware: không cần try/catch.
const eventsService = require('./events.service');
const eventsSearch = require('./events.search');
const AppError = require('../../utils/AppError');
const { getPaging } = require('../../utils/pagination');

function pickFilters(q) {
  const { category, from, to, mode, price, sort } = q;
  return { category, from, to, mode, price, sort };
}

/** GET /events — trang C02 */
async function listPage(req, res) {
  const filters = pickFilters(req.query);
  const paging = getPaging(req.query, 12);
  const [{ items, meta }, categories] = await Promise.all([
    req.validationErrors ? { items: [], meta: null } : eventsService.listPublished(filters, paging),
    eventsService.listCategories(),
  ]);
  res.render('pages/events/list', {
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
  const detail = await eventsService.getDetail(req.params.slug, req.session.user || null);
  res.render('pages/events/detail', { title: detail.event.title, ...detail });
}

/** GET /speakers/:id — trang diễn giả C05 (P3.05). */
async function speakerPage(req, res) {
  if (req.validationErrors) throw AppError.notFound('Không tìm thấy diễn giả');
  const data = await eventsService.getSpeaker(req.params.id, req.session.user || null);
  res.render('pages/events/speaker', { title: data.speaker.full_name, ...data });
}

/** GET /organizers/:slug — trang ban tổ chức C06 (P3.05). */
async function organizerPage(req, res) {
  if (req.validationErrors) throw AppError.notFound('Không tìm thấy ban tổ chức');
  const data = await eventsService.getOrganizer(req.params.slug, req.session.user || null);
  res.render('pages/events/organizer', { title: data.organizer.name, ...data });
}

module.exports = { listPage, listApi, searchApi, searchPage, detailPage, speakerPage, organizerPage };
