// Controller khu ban tổ chức: organizer_id luôn lấy từ session.
const organizerService = require('./organizer.service');
const { getPaging } = require('../../utils/pagination');

/** POST /api/organizer/uploads/video-signature */
async function videoSignature(req, res) {
  const data = await organizerService.videoUploadSignature(req.session.user.organizer_id, req.body.event_id);
  res.ok(data);
}

/** GET /organizer — O01 dashboard (P5.01) */
async function dashboard(req, res) {
  const data = await organizerService.getDashboard(req.session.user.organizer_id);
  res.render('pages/organizer/dashboard', { title: 'Tổng quan ban tổ chức', ...data });
}

/** GET /organizer/events — O02 danh sách sự kiện của tôi (P5.02) */
async function myEvents(req, res) {
  // Lọc sai (status lạ, q quá dài) thì bỏ qua bộ lọc đó thay vì báo lỗi trang
  const status = organizerService.STATUS_KEYS.includes(req.query.status) ? req.query.status : '';
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const filters = { status, q };
  const { items, meta } = await organizerService.listMyEvents(
    req.session.user.organizer_id,
    filters,
    getPaging(req.query, 10),
  );
  res.render('pages/organizer/events', { title: 'Sự kiện của tôi', events: items, meta, filters });
}

/** POST /api/organizer/events/:id/submit — gửi duyệt (P5.02) */
async function submitEvent(req, res) {
  res.ok(await organizerService.submitEvent(req.session.user.organizer_id, req.params.id));
}

module.exports = { videoSignature, dashboard, myEvents, submitEvent };
