// Controller chat hỗ trợ (P6.05). Nhắn tin, nhận phiên, đóng phiên đi qua Socket.IO (src/sockets/support.socket.js).
const supportService = require('./support.service');

/** POST /api/support/request — gặp nhân viên ({ session_id? } là phiên agent đang chat). */
async function requestSupport(req, res) {
  const r = await supportService.requestSupport(req.session.user, { agentSessionId: req.body.session_id });
  res.ok({ support_session_id: r.support_session_id, status: r.status });
}

/** GET /api/support/current — phiên đang mở của tôi (null nếu không có). */
async function current(req, res) {
  res.ok(await supportService.getCurrent(req.session.user));
}

/** GET /api/support/sessions/:id — chủ phiên hoặc admin. */
async function getSession(req, res) {
  res.ok(await supportService.getSession(req.session.user, req.params.id));
}

/** GET /admin/support — A07 */
async function adminPage(req, res) {
  res.render('pages/support/admin', { title: 'Chat hỗ trợ', sessions: await supportService.listForAdmin() });
}

module.exports = { requestSupport, current, getSession, adminPage };
