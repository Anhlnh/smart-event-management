// Controller khu ban tổ chức: organizer_id luôn lấy từ session.
const organizerService = require('./organizer.service');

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

module.exports = { videoSignature, dashboard };
