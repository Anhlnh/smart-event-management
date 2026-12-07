// Controller MỎNG: đọc req → gọi service → render hoặc res.ok(). Không viết SQL ở đây.
// Express 5 tự chuyển lỗi của hàm async sang error middleware: không cần try/catch.
const eventsService = require('./events.service');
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

module.exports = { listPage, listApi };
