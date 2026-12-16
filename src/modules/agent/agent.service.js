// Nghiệp vụ module agent: nối controller với src/ai (AI02 agent, AI03 hỏi tài liệu). Không dùng req/res.
const { runAgentTurn } = require('../../ai/agent');
const { answerQuestion } = require('../../ai/rag/answer');
const support = require('../support/support.service');

/** POST /api/agent/chat → AgentReply */
function chat({ user, guestKey, sessionId, message }) {
  return runAgentTurn({ user, guestKey, sessionId, message });
}

/** POST /api/agent/handoff → { support_session_id, status } (gắn phiên agent để nhân viên xem lịch sử) */
async function handoff(user, sessionId) {
  const r = await support.requestSupport(user, { agentSessionId: sessionId });
  return { support_session_id: r.support_session_id, status: r.status };
}

/** POST /api/events/:id/ask → { answer, citations, found } */
function ask(eventId, question, userId) {
  return answerQuestion(eventId, question, { userId });
}

module.exports = { chat, handoff, ask };
