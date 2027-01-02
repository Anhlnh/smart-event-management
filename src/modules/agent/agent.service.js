// Nghiệp vụ module agent: nối controller với src/ai (AI02 agent, AI03 hỏi tài liệu). Không dùng req/res.
const { runAgentTurn, ensureSession } = require('../../ai/agent');
const { keywordReply } = require('../../ai/agent/fallback');
const { answerQuestion } = require('../../ai/rag/answer');
const support = require('../support/support.service');

/** POST /api/agent/chat → AgentReply. Gemini quá tải thì vẫn trả lời bằng tra từ khoá thay vì báo bận. */
async function chat({ user, guestKey, sessionId, message }) {
  const sid = await ensureSession({ user, guestKey, sessionId });
  try {
    return await runAgentTurn({ user, guestKey, sessionId: sid, message });
  } catch (err) {
    if (err.code !== 'AI_UNAVAILABLE') throw err;
    return keywordReply({ user, sessionId: sid, message });
  }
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
