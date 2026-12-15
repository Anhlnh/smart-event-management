// Controller khu quản trị (P6.08): đọc req → gọi service → render/JSON.
const adminService = require('./admin.service');
const { getPaging } = require('../../utils/pagination');

/** Bộ lọc sai (validator gắn req.validationErrors) thì bỏ qua bộ lọc đó thay vì báo lỗi trang. */
function cleanFilters(req, keys) {
  const bad = new Set(Object.keys(req.validationErrors || {}));
  return Object.fromEntries(keys.map((k) => [k, bad.has(k) ? '' : String(req.query[k] || '').trim()]));
}

/** GET /admin — A01 */
async function dashboardPage(req, res) {
  res.render('pages/admin/dashboard', { title: 'Tổng quan quản trị', ...(await adminService.getDashboard()) });
}

/** GET /admin/events — A02 */
async function eventsPage(req, res) {
  const filters = cleanFilters(req, ['status', 'q']);
  const { items, meta } = await adminService.listEvents(filters, getPaging(req.query, 10));
  res.render('pages/admin/events', { title: 'Duyệt sự kiện', events: items, meta, filters });
}

/** GET /admin/organizers — A03 */
async function organizersPage(req, res) {
  const filters = cleanFilters(req, ['status']);
  const { items, meta } = await adminService.listOrganizers(filters, getPaging(req.query, 10));
  res.render('pages/admin/organizers', { title: 'Duyệt ban tổ chức', organizers: items, meta, filters });
}

/** GET /admin/users — A04 */
async function usersPage(req, res) {
  const filters = cleanFilters(req, ['q', 'role', 'locked']);
  const { items, meta } = await adminService.listUsers(filters, getPaging(req.query, 20));
  res.render('pages/admin/users', { title: 'Người dùng', users: items, meta, filters, me: req.session.user.id });
}

/** POST /api/admin/events/:id/review */
async function reviewEvent(req, res) {
  res.ok(await adminService.reviewEvent(req.session.user.id, req.params.id, req.body));
}

/** POST /api/admin/organizers/:id/review */
async function reviewOrganizer(req, res) {
  res.ok(await adminService.reviewOrganizer(req.session.user.id, req.params.id, req.body));
}

/** POST /api/admin/users/:id/lock | unlock */
async function lockUser(req, res) {
  res.ok(await adminService.setLocked(req.session.user.id, req.params.id, true));
}
async function unlockUser(req, res) {
  res.ok(await adminService.setLocked(req.session.user.id, req.params.id, false));
}

// ---- P6.09 ----
/** GET /admin/categories — A05 */
async function categoriesPage(req, res) {
  res.render('pages/admin/categories', { title: 'Danh mục', categories: await adminService.listCategories() });
}
async function createCategory(req, res) {
  res.created(await adminService.createCategory(req.session.user.id, req.body));
}
async function updateCategory(req, res) {
  res.ok(await adminService.updateCategory(req.session.user.id, req.params.id, req.body));
}
async function deleteCategory(req, res) {
  res.ok(await adminService.deleteCategory(req.session.user.id, req.params.id));
}

/** GET /admin/reports — A06 */
async function reportsPage(req, res) {
  const filters = cleanFilters(req, ['status']);
  filters.status = filters.status || 'open';
  const { items, meta } = await adminService.listReports(filters, getPaging(req.query, 10));
  res.render('pages/admin/reports', { title: 'Bình luận bị báo cáo', comments: items, meta, filters });
}
async function moderateComment(req, res) {
  res.ok(await adminService.moderateComment(req.session.user.id, req.params.id, req.body));
}

/** GET /admin/knowledge — A08 */
async function knowledgePage(req, res) {
  const filters = cleanFilters(req, ['q']);
  const { items, meta } = await adminService.listKb(filters, getPaging(req.query, 10));
  res.render('pages/admin/knowledge', { title: 'Kho tri thức', docs: items, meta, filters });
}
async function createKb(req, res) {
  res.created(await adminService.createKb(req.session.user.id, req.body));
}
async function updateKb(req, res) {
  res.ok(await adminService.updateKb(req.session.user.id, req.params.id, req.body));
}
async function deleteKb(req, res) {
  res.ok(await adminService.deleteKb(req.session.user.id, req.params.id));
}

/** GET /admin/ai-logs — A08 */
async function aiLogsPage(req, res) {
  const filters = cleanFilters(req, ['feature', 'status']);
  const { items, meta, today } = await adminService.listAiLogs(filters, getPaging(req.query, 30));
  res.render('pages/admin/ai-logs', {
    title: 'Nhật ký AI',
    logs: items,
    meta,
    today,
    filters,
    features: adminService.AI_FEATURES,
  });
}

module.exports = {
  categoriesPage,
  createCategory,
  updateCategory,
  deleteCategory,
  reportsPage,
  moderateComment,
  knowledgePage,
  createKb,
  updateKb,
  deleteKb,
  aiLogsPage,
  dashboardPage,
  eventsPage,
  organizersPage,
  usersPage,
  reviewEvent,
  reviewOrganizer,
  lockUser,
  unlockUser,
};
