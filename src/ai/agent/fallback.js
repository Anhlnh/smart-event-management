// Trả lời thay khi Gemini không dùng được (AI02): tra hướng dẫn hoặc tìm sự kiện theo từ khoá, không gọi LLM.
const db = require('../../config/db');
const { runTool } = require('./handlers');
const { save } = require('./index');

// Câu hỏi về cách dùng web thì tra kho hướng dẫn, còn lại thì tìm sự kiện.
const USAGE =
  /cách|làm sao|làm thế nào|hướng dẫn|hoàn vé|hoàn tiền|hu[ỷỹ]|hủy|đổi vé|vé của|mật khẩu|tài khoản|đăng nhập/i;
const BUSY = 'Trợ lý AI đang quá tải nên mình tra nhanh theo từ khoá.';

async function findGuide(question) {
  return db.one(
    `SELECT title, content FROM kb_documents
      WHERE is_active = 1 AND MATCH (title, content) AGAINST (? IN NATURAL LANGUAGE MODE)
      ORDER BY MATCH (title, content) AGAINST (? IN NATURAL LANGUAGE MODE) DESC LIMIT 1`,
    [question, question],
  );
}

/** Trả AgentReply giống runAgentTurn và lưu vào lịch sử phiên. Tin của người dùng đã được runAgentTurn lưu. */
async function keywordReply({ user, sessionId, message }) {
  const text = String(message).normalize('NFC').trim();
  let cards = [];
  let reply;
  const guide = USAGE.test(text) ? await findGuide(text) : null;
  if (guide) {
    const content = String(guide.content).trim();
    reply = `${BUSY}\n\n${guide.title}: ${content.length > 600 ? `${content.slice(0, 600)}…` : content}`;
  } else {
    const out = await runTool('search_events', { query: text.slice(0, 200), limit: 3 }, { user, sessionId });
    cards = out.cards || [];
    reply = cards.length
      ? `${BUSY} Đây là các sự kiện gần với câu hỏi của bạn nhất.`
      : `${BUSY} Chưa có sự kiện nào khớp. Bạn thử gõ tên hoặc chủ đề sự kiện, hoặc bấm "Gặp nhân viên".`;
  }
  await save(sessionId, 'agent', reply, { cards, tool_calls: 0, fallback: true });
  return { session_id: sessionId, reply, cards };
}

module.exports = { keywordReply };
