// Controller vé: user_id luôn lấy từ session; giá, số chỗ do procedure kiểm tra.
const ticketsService = require('./tickets.service');

/** GET /events/:slug/register — C07 */
async function registerPage(req, res) {
  const { event, types } = await ticketsService.getRegisterInfo(req.params.slug, req.session.user.id);
  res.render('pages/tickets/register', { title: `Đăng ký vé · ${event.title}`, event, types });
}

/** POST /api/tickets/register */
async function registerApi(req, res) {
  const data = await ticketsService.register(req.session.user.id, req.body.ticket_type_id, req.body.quantity);
  res.ok(data);
}

/** GET /me/tickets — C10 */
async function listPage(req, res) {
  const { upcoming, past, pending } = await ticketsService.listMine(req.session.user.id);
  res.render('pages/tickets/list', { title: 'Vé của tôi', upcoming, past, pending });
}

/** GET /me/tickets/:id — C11 */
async function detailPage(req, res) {
  const ticket = await ticketsService.getMine(req.session.user.id, req.params.id);
  res.render('pages/tickets/detail', { title: `Vé · ${ticket.title}`, ticket });
}

/** POST /api/tickets/:id/cancel */
async function cancelApi(req, res) {
  res.ok(await ticketsService.cancel(req.session.user.id, req.params.id));
}

module.exports = { registerPage, registerApi, listPage, detailPage, cancelApi };
