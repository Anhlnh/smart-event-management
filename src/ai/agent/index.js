// Vòng lặp function calling của SEMS Agent (AI02, P1.07).
// runAgentTurn({ user, guestKey, sessionId, message }) → AgentReply { session_id, reply, cards, handoff? }
// - Lịch sử: 10 tin user/agent gần nhất của phiên (chat_messages).
// - Tối đa MAX_TOOL_CALLS_PER_TURN lần gọi tool mỗi lượt; hết lượt thì bắt model trả lời bằng chữ (không tool).
// - Lưu tin người dùng, từng lần gọi tool (sender 'tool', payload) và câu trả lời (payload.cards) vào chat_messages.
const db = require('../../config/db');
const AppError = require('../../utils/AppError');
const gemini = require('../gemini');
const { toGeminiTools, MAX_TOOL_CALLS_PER_TURN } = require('./tools');
const { runTool } = require('./handlers');
const { agentSystemPrompt } = require('../prompts/agent');

const HISTORY = 10;
const MAX_CARDS = 5;
const FALLBACK_REPLY = 'Xin lỗi, mình chưa trả lời được câu này. Bạn thử hỏi cách khác hoặc bấm "Gặp nhân viên" nhé.';

/** Phiên agent của đúng người (user hoặc khách theo guestKey). Không có/không phải của mình → tạo mới. */
async function ensureSession({ user, guestKey, sessionId }) {
  if (sessionId) {
    const s = user
      ? await db.one("SELECT id FROM chat_sessions WHERE id = ? AND mode = 'agent' AND user_id = ?", [
          sessionId,
          user.id,
        ])
      : await db.one(
          "SELECT id FROM chat_sessions WHERE id = ? AND mode = 'agent' AND user_id IS NULL AND guest_key = ?",
          [sessionId, guestKey],
        );
    if (s) return s.id;
  }
  const r = await db.query(
    "INSERT INTO chat_sessions (user_id, guest_key, mode, status) VALUES (?, ?, 'agent', 'active')",
    [user ? user.id : null, user ? null : guestKey],
  );
  return r.insertId;
}

async function history(sessionId) {
  const rows = await db.query(
    "SELECT sender, content FROM chat_messages WHERE session_id = ? AND sender IN ('user', 'agent') ORDER BY id DESC LIMIT ?",
    [sessionId, HISTORY],
  );
  return rows.reverse().map((m) => ({ role: m.sender === 'user' ? 'user' : 'model', parts: [{ text: m.content }] }));
}

const save = (sessionId, sender, content, payload = null) =>
  db.query('INSERT INTO chat_messages (session_id, sender, content, payload) VALUES (?, ?, ?, ?)', [
    sessionId,
    sender,
    content,
    payload ? JSON.stringify(payload) : null,
  ]);

function addCards(target, cards) {
  for (const c of cards || []) {
    if (target.length < MAX_CARDS && !target.some((t) => t.type === c.type && t.id === c.id)) target.push(c);
  }
}

// AI03 đã đối chiếu số đoạn với tài liệu gốc. Số trong [n] là thứ tự đoạn, không phải số trang.
function documentReply({ answer, citations }) {
  const text = answer.replace(/ *\[\d+\](?:,? *\[\d+\])*/g, '').trim();
  const sources = citations.map(({ title, page }) => (page ? `${title}, trang ${page}` : title));
  return `${text}\n\nNguồn tham khảo\n${sources.map((s) => `• ${s}`).join('\n')}`;
}

// Giữ nguyên ID, số liệu, mã trạng thái và thẻ trên web. Chỉ bọc văn bản do bên ngoài cung cấp khi gửi Gemini.
const TEXT_FIELDS = new Set([
  'title',
  'event_title',
  'summary',
  'category',
  'venue',
  'address',
  'organizer',
  'room',
  'speakers',
  'name',
  'ticket_type',
  'content',
  'answer',
]);

// MySQL trả DATETIME theo giờ Việt Nam. Tính sẵn thứ trong tuần cho Gemini, không đổi dữ liệu thẻ và lịch sử.
const vnTime = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  weekday: 'long',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function localTime(value) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) {
    value = new Date(value.replace(' ', 'T') + '+07:00');
  }
  return value instanceof Date && Number.isFinite(value.getTime()) ? vnTime.format(value) : null;
}

function toolData(value, field) {
  if (Array.isArray(value)) return value.map((item) => toolData(item, field));
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const data = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, toolData(item, key)]));
    for (const key of ['start', 'end']) {
      const time = localTime(value[`${key}_at`]);
      if (time) data[`${key}_local`] = time;
    }
    return data;
  }
  return typeof value === 'string' && TEXT_FIELDS.has(field) ? gemini.asData(field, value) : value;
}

async function runAgentTurn({ user = null, guestKey = null, sessionId = null, message }) {
  const text = String(message || '').trim();
  if (!text)
    throw new AppError('VALIDATION_ERROR', 'Tin nhắn trống', 400, [{ field: 'message', message: 'Tin nhắn trống' }]);
  const sid = await ensureSession({ user, guestKey, sessionId });
  const contents = [...(await history(sid)), { role: 'user', parts: [{ text }] }];
  await save(sid, 'user', text);

  const ctx = { user, sessionId: sid };
  const userId = user ? user.id : null;
  const systemInstruction = agentSystemPrompt(user);
  const tools = toGeminiTools();
  const cards = [];
  let handoff = null;
  let calls = 0;
  let reply;

  for (;;) {
    const allowTools = calls < MAX_TOOL_CALLS_PER_TURN;
    const response = await gemini.generate({
      feature: 'AI02',
      userId,
      tier: 'main',
      systemInstruction,
      contents,
      ...(allowTools ? { tools } : {}),
    });
    const fnCalls = allowTools ? (response.functionCalls ?? []) : [];
    if (!Array.isArray(fnCalls) || fnCalls.some((fc) => typeof fc?.name !== 'string' || !fc.name.trim())) {
      throw new AppError('AI_UNAVAILABLE', 'Trợ lý trả yêu cầu tra cứu không hợp lệ, vui lòng thử lại.', 503);
    }
    if (!fnCalls.length) {
      reply = (response.text || '').trim();
      break;
    }
    // Giữ nguyên lượt của model (có functionCall) rồi trả kết quả từng tool trong một lượt user.
    const modelContent = response.candidates && response.candidates[0] && response.candidates[0].content;
    contents.push(modelContent || { role: 'model', parts: fnCalls.map((fc) => ({ functionCall: fc })) });
    const parts = [];
    for (const fc of fnCalls) {
      // Một phản hồi có thể yêu cầu nhiều hàm. Vẫn trả đủ cặp ID cho Gemini nhưng chỉ lưu lượt thực sự chạy.
      let result = { error: 'Đã hết số lần gọi công cụ cho lượt này' };
      if (calls < MAX_TOOL_CALLS_PER_TURN) {
        calls += 1;
        const out = await runTool(fc.name, fc.args, ctx);
        addCards(cards, out.cards);
        // Giữ nguyên cả giá trị sai kiểu để bộ đánh giá chấm đúng tham số do mô hình sinh.
        await save(sid, 'tool', fc.name, { args: fc.args === undefined ? {} : fc.args, result: out.result });
        // Phiên hỗ trợ đã mở. Không để lỗi ở lần gọi Gemini kế tiếp làm mất mã phiên của giao diện.
        if (out.handoff) {
          handoff = out.handoff;
          reply = out.result.message;
          break;
        }
        // Một câu chỉ hỏi tài liệu đã có câu trả lời kèm nguồn. Không nhờ Gemini đoán lại trang của DOCX.
        if (calls === 1 && fnCalls.length === 1 && fc.name === 'ask_event_docs' && out.result.found) {
          reply = documentReply(out.result);
          break;
        }
        result = toolData(out.result);
      }
      parts.push({
        functionResponse: { name: fc.name, response: { result }, ...(fc.id ? { id: fc.id } : {}) },
      });
    }
    if (reply) break;
    contents.push({ role: 'user', parts });
  }

  if (!reply) reply = FALLBACK_REPLY;
  await save(sid, 'agent', reply, { cards, ...(handoff ? { handoff } : {}), tool_calls: calls });
  return { session_id: sid, reply, cards, ...(handoff ? { handoff } : {}) };
}

module.exports = { runAgentTurn, ensureSession, save };
