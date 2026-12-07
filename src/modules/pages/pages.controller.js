const eventsService = require('../events/events.service');

/** GET /healthz — kiểm tra server sống (dùng khi deploy). */
function health(req, res) {
  res.ok({ status: 'up' });
}

/** GET / — trang chủ C01 (bản tạm, P3.01 hoàn thiện). */
async function home(req, res) {
  const featured = await eventsService.listFeatured(6);
  res.render('pages/home', { title: 'Trang chủ', featured });
}

module.exports = { health, home };
