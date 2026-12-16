// Controller agent (AI02) và hỏi tài liệu (AI03). Mỏng: đọc req → service → res.ok.
const agentService = require('./agent.service');

/** Khách chưa đăng nhập: đánh dấu session để express-session lưu lại, sessionID không đổi giữa các lượt chat. */
function guestKey(req) {
  if (req.session.user) return null;
  req.session.agentGuest = true;
  return req.sessionID;
}

async function chat(req, res) {
  res.ok(
    await agentService.chat({
      user: req.session.user || null,
      guestKey: guestKey(req),
      sessionId: req.body.session_id,
      message: req.body.message,
    }),
  );
}

async function handoff(req, res) {
  res.ok(await agentService.handoff(req.session.user, req.body.session_id));
}

async function ask(req, res) {
  res.ok(await agentService.ask(req.params.id, req.body.question, req.session.user ? req.session.user.id : null));
}

module.exports = { chat, handoff, ask };
