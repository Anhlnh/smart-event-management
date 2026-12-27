// Q&A trực tiếp cho khán giả (P6.07, C27). Khách chưa đăng nhập cũng hỏi và thích được (nhập tên hiển thị).
// Sự kiện socket: docs/API_CONTRACT.md mục 6 (qa:join, qa:ask, qa:vote, qa:questions). Không đụng req/res.
const db = require('../../config/db');
const AppError = require('../../utils/AppError');

const room = (id) => `qa:${id}`;
const ASK_LIMIT = 3;
const ASK_WINDOW_MS = 5 * 60 * 1000;
const askLog = new Map(); // voterKey → mốc thời gian các câu đã hỏi (giới hạn 3 câu / 5 phút)

/** require trễ: src/sockets nạp qa.socket → service này (vòng require). Socket chưa có thì bỏ qua. */
function io() {
  try {
    return require('../../sockets').getIo();
  } catch {
    return null;
  }
}

async function getByCode(code) {
  const s = await db.one(
    `SELECT q.id, q.title, q.code, q.status, q.event_id, e.title AS event_title, e.slug AS event_slug, es.title AS session_title
       FROM qa_sessions q JOIN events e ON e.id = q.event_id LEFT JOIN event_sessions es ON es.id = q.session_id
      WHERE q.code = ?`,
    [String(code || '').trim()],
  );
  if (!s) throw AppError.notFound('Không tìm thấy phiên hỏi đáp');
  return s;
}

/** Danh sách câu hỏi: ghim trước rồi theo lượt thích. includeHidden cho màn hình MC (P5.10). */
function listQuestions(qaSessionId, { includeHidden = false } = {}) {
  return db.query(
    `SELECT id, content, display_name, vote_count, status, created_at FROM qa_questions
      WHERE qa_session_id = ? AND (? = 1 OR status <> 'hidden')
      ORDER BY status = 'pinned' DESC, vote_count DESC, id ASC`,
    [qaSessionId, includeHidden ? 1 : 0],
  );
}

// Một lượt đọc mới hơn đã bắt đầu thì không phát kết quả cũ, kể cả khi MySQL trả về ngược thứ tự.
const broadcasts = new Map();

/** Phát danh sách công khai sau khi đã ghi xong. MC tải lại cả câu ẩn qua API riêng. */
async function broadcast(qaSessionId) {
  const s = io();
  if (!s) return;
  const key = room(qaSessionId);
  const pending = listQuestions(qaSessionId);
  broadcasts.set(key, pending);
  try {
    const questions = await pending;
    if (broadcasts.get(key) === pending) s.to(key).emit('qa:questions', { questions });
  } finally {
    if (broadcasts.get(key) === pending) broadcasts.delete(key);
  }
}

/** P5.10: báo mở/đóng phiên cho khán giả. */
function emitStatus(qaSessionId, status) {
  const s = io();
  if (s) s.to(room(qaSessionId)).emit('qa:status', { status });
}

function checkAskRate(voterKey) {
  const now = Date.now();
  const list = (askLog.get(voterKey) || []).filter((t) => now - t < ASK_WINDOW_MS);
  if (list.length >= ASK_LIMIT) {
    const waitMin = Math.ceil((ASK_WINDOW_MS - (now - list[0])) / 60000);
    throw new AppError(
      'RATE_LIMITED',
      `Mỗi người hỏi tối đa ${ASK_LIMIT} câu trong 5 phút, thử lại sau ${waitMin} phút`,
      429,
    );
  }
  list.push(now);
  askLog.set(voterKey, list);
}

const validId = (id) => Number.isSafeInteger(id) && id > 0;

async function getOpenSession(qaSessionId, conn) {
  if (!validId(qaSessionId)) throw AppError.notFound('Không tìm thấy phiên hỏi đáp');
  // Giữ trạng thái phiên đến hết giao dịch. MC đóng phiên phải đợi các lượt ghi đã bắt đầu.
  const s = await db.one('SELECT id, status FROM qa_sessions WHERE id = ? FOR SHARE', [qaSessionId], conn);
  if (!s) throw AppError.notFound('Không tìm thấy phiên hỏi đáp');
  if (s.status !== 'open') throw new AppError('CONFLICT', 'Phiên hỏi đáp đã đóng', 409);
  return s;
}

/**
 * Gửi câu hỏi. actor = { user (session.user hoặc null), voterKey }.
 * Người đã đăng nhập dùng họ tên trong tài khoản; khách bắt buộc nhập tên hiển thị.
 */
async function ask(actor, { qa_session_id: qaSessionId, content, display_name: displayName }) {
  const text = typeof content === 'string' ? content.trim() : '';
  const details = [];
  if (!text) details.push({ field: 'content', message: 'Nhập câu hỏi' });
  else if (text.length > 300) details.push({ field: 'content', message: 'Câu hỏi tối đa 300 ký tự' });
  // Họ tên tài khoản dài tới 100 ký tự, cột display_name chỉ 60: cắt bớt thay vì không cho hỏi.
  const name = actor.user
    ? [...actor.user.full_name].slice(0, 60).join('').trim()
    : typeof displayName === 'string'
      ? displayName.trim()
      : '';
  if (!name) details.push({ field: 'display_name', message: 'Nhập tên hiển thị' });
  else if (name.length > 60) details.push({ field: 'display_name', message: 'Tên tối đa 60 ký tự' });
  if (details.length) throw new AppError('VALIDATION_ERROR', details[0].message, 400, details);

  const { insertId } = await db.tx(async (conn) => {
    await getOpenSession(qaSessionId, conn);
    checkAskRate(actor.voterKey);
    return db.query(
      'INSERT INTO qa_questions (qa_session_id, user_id, display_name, content) VALUES (?, ?, ?, ?)',
      [qaSessionId, actor.user ? actor.user.id : null, name, text],
      conn,
    );
  });
  await broadcast(qaSessionId);
  return { id: insertId };
}

/** Thích câu hỏi: mỗi người (tài khoản hoặc session khách) một lần. */
async function vote(actor, qaSessionId, questionId) {
  if (!validId(questionId)) throw AppError.notFound('Không tìm thấy câu hỏi');
  const voted = await db.tx(async (conn) => {
    await getOpenSession(qaSessionId, conn);
    // Khóa câu hỏi trước khi ghi lượt thích. Nếu chèn vào qa_votes trước, khóa ngoại
    // có thể khiến hai lượt thích cùng chờ nhau khi tăng vote_count.
    const q = await db.one(
      'SELECT status FROM qa_questions WHERE id = ? AND qa_session_id = ? FOR UPDATE',
      [questionId, qaSessionId],
      conn,
    );
    if (!q || q.status === 'hidden') throw AppError.notFound('Không tìm thấy câu hỏi');
    const [r] = await conn.query('INSERT IGNORE INTO qa_votes (question_id, voter_key) VALUES (?, ?)', [
      questionId,
      actor.voterKey,
    ]);
    if (r.affectedRows)
      await conn.query('UPDATE qa_questions SET vote_count = vote_count + 1 WHERE id = ?', [questionId]);
    return Boolean(r.affectedRows);
  });
  if (voted) await broadcast(qaSessionId);
  return { voted };
}

/** Câu hỏi mà người này đã thích trong phiên (để tô nút). */
async function votedIds(qaSessionId, voterKey) {
  const rows = await db.query(
    `SELECT v.question_id FROM qa_votes v JOIN qa_questions q ON q.id = v.question_id
      WHERE q.qa_session_id = ? AND v.voter_key = ?`,
    [qaSessionId, voterKey],
  );
  return rows.map((r) => r.question_id);
}

module.exports = { room, getByCode, listQuestions, broadcast, emitStatus, ask, vote, votedIds };
