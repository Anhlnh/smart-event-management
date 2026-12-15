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

module.exports = {
  dashboardPage,
  eventsPage,
  organizersPage,
  usersPage,
  reviewEvent,
  reviewOrganizer,
  lockUser,
  unlockUser,
};
