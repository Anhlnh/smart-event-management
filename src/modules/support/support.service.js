// Chat hỗ trợ real-time (P6.05, F40). Phiên hỗ trợ = chat_sessions mode 'staff'; tin nhắn = chat_messages.
// Phát sự kiện Socket.IO theo docs/API_CONTRACT.md mục 6. Không đụng req/res.
const db = require('../../config/db');
const AppError = require('../../utils/AppError');

const OPEN = ['waiting', 'connected'];
const room = (id) => `support:${id}`;

/**
 * Socket có thể chưa khởi tạo (chạy script, test service): bỏ qua phát sự kiện.
 * require trễ vì src/sockets nạp support.socket → service này (vòng require).
 */
function io() {
  try {
    return require('../../sockets').getIo();
  } catch {
    return null;
  }
}

function toMessage(m, sessionId) {
  return { id: m.id, support_session_id: sessionId, sender: m.sender, content: m.content, created_at: m.created_at };
}

async function addMessage(sessionId, sender, content, conn) {
  const { insertId } = await db.query(
    'INSERT INTO chat_messages (session_id, sender, content) VALUES (?, ?, ?)',
    [sessionId, sender, content],
    conn || undefined,
  );
  return { id: insertId, sender, content, created_at: new Date() };
}

/** Phiên đang mở của người dùng (chờ hoặc đã kết nối). */
function findOpenSession(userId, conn) {
  return db.one(
    `SELECT id, status FROM chat_sessions
      WHERE user_id = ? AND mode = 'staff' AND status IN ('waiting', 'connected')
      ORDER BY id DESC LIMIT 1`,
    [userId],
    conn,
  );
}

/**
 * Yêu cầu gặp nhân viên (nút "Gặp nhân viên" hoặc agent gọi handoff_to_staff).
 * agentSessionId: phiên agent của chính người dùng (nếu có) để admin xem lịch sử chat với trợ lý.
 * Đã có phiên đang mở thì trả lại phiên đó.
 */
async function requestSupport(user, { agentSessionId } = {}) {
  const { id, status, created, parentId } = await db.tx(async (conn) => {
    // Khi chưa có phiên nào, khóa theo người dùng để hai tab không cùng tạo phiên mới.
    const owner = await db.one('SELECT id FROM users WHERE id = ? FOR UPDATE', [user.id], conn);
    if (!owner) throw AppError.notFound('Không tìm thấy người dùng');
    const existing = await findOpenSession(user.id, conn);
    if (existing) return { ...existing, created: false };

    const parent = agentSessionId
      ? await db.one(
          "SELECT id FROM chat_sessions WHERE id = ? AND user_id = ? AND mode = 'agent'",
          [agentSessionId, user.id],
          conn,
        )
      : null;
    const parentId = parent?.id ?? null;
    const [r] = await conn.query(
      "INSERT INTO chat_sessions (user_id, mode, status, parent_id) VALUES (?, 'staff', 'waiting', ?)",
      [user.id, parentId],
    );
    await addMessage(r.insertId, 'system', 'Người dùng yêu cầu gặp nhân viên hỗ trợ.', conn);
    return { id: r.insertId, status: 'waiting', created: true, parentId };
  });

  const s = created && io();
  if (s) {
    s.in(`user:${user.id}`).socketsJoin(room(id));
    s.to('admins').emit('support:requested', {
      support_session_id: id,
      user: { id: user.id, full_name: user.full_name, email: user.email },
      last_messages: parentId ? await lastAgentMessages(parentId) : [],
    });
  }
  return { support_session_id: id, status, created };
}

async function lastAgentMessages(parentId, limit = 10) {
  const rows = await db.query(
    "SELECT id, sender, content, created_at FROM chat_messages WHERE session_id = ? AND sender IN ('user', 'agent') ORDER BY id DESC LIMIT ?",
    [parentId, limit],
  );
  return rows.reverse();
}

/** Lấy phiên và kiểm tra quyền: chủ phiên, hoặc admin. */
async function getAccessible(user, id, conn) {
  // Gửi tin và đóng phiên cùng khóa một bản ghi trước khi kiểm tra trạng thái.
  const cs = await db.one(
    conn
      ? "SELECT id, user_id, staff_id, status FROM chat_sessions WHERE id = ? AND mode = 'staff' FOR UPDATE"
      : `SELECT cs.id, cs.user_id, cs.staff_id, cs.status, cs.parent_id, cs.created_at, cs.updated_at,
            u.full_name AS user_name, u.email AS user_email, st.full_name AS staff_name
       FROM chat_sessions cs JOIN users u ON u.id = cs.user_id LEFT JOIN users st ON st.id = cs.staff_id
      WHERE cs.id = ? AND cs.mode = 'staff'`,
    [id],
    conn,
  );
  if (!cs) throw AppError.notFound('Không tìm thấy phiên hỗ trợ');
  if (user.role !== 'admin' && cs.user_id !== user.id) throw AppError.forbidden();
  return cs;
}

/** Chi tiết phiên + tin nhắn (admin thấy thêm lịch sử chat agent trước đó). */
async function getSession(user, id) {
  const cs = await getAccessible(user, id);
  const messages = await db.query(
    'SELECT id, sender, content, created_at FROM chat_messages WHERE session_id = ? ORDER BY id',
    [id],
  );
  return {
    id: cs.id,
    status: cs.status,
    user: { id: cs.user_id, full_name: cs.user_name, email: cs.user_email },
    staff_id: cs.staff_id,
    staff_name: cs.staff_name,
    created_at: cs.created_at,
    messages,
    agent_history: user.role === 'admin' && cs.parent_id ? await lastAgentMessages(cs.parent_id, 30) : [],
  };
}

/** Phiên đang mở của chính người dùng, cho khung chat khôi phục khi tải trang. */
async function getCurrent(user) {
  const open = await findOpenSession(user.id);
  return open ? getSession(user, open.id) : null;
}

/** Admin nhận phiên đang chờ. */
async function accept(admin, id) {
  const cs = await getAccessible(admin, id);
  if (cs.status === 'connected' && cs.staff_id === admin.id)
    return { support_session_id: id, staff_name: admin.full_name };
  if (cs.status !== 'waiting') throw new AppError('CONFLICT', 'Phiên này đã có nhân viên nhận hoặc đã đóng', 409);
  const [r] = await db.tx(async (conn) => {
    const res = await conn.query(
      "UPDATE chat_sessions SET status = 'connected', staff_id = ? WHERE id = ? AND status = 'waiting'",
      [admin.id, id],
    );
    if (res[0].affectedRows) await addMessage(id, 'system', `${admin.full_name} đã vào cuộc trò chuyện.`, conn);
    return res;
  });
  if (!r.affectedRows) throw new AppError('CONFLICT', 'Phiên này vừa được nhân viên khác nhận', 409);

  const payload = { support_session_id: id, staff_name: admin.full_name };
  const s = io();
  if (s) {
    s.in(`user:${admin.id}`).socketsJoin(room(id));
    s.in(`user:${cs.user_id}`).socketsJoin(room(id));
    s.to(`user:${cs.user_id}`).emit('support:accepted', payload);
    s.to('admins').emit('support:updated', {
      support_session_id: id,
      status: 'connected',
      staff_name: admin.full_name,
    });
  }
  return payload;
}

/** Gửi tin trong phiên: chủ phiên (khi chờ hoặc đã kết nối) hoặc nhân viên đã nhận phiên. */
async function sendMessage(user, id, content) {
  const text = String(content || '').trim();
  if (!text)
    throw new AppError('VALIDATION_ERROR', 'Tin nhắn trống', 400, [{ field: 'content', message: 'Nhập nội dung' }]);
  if (text.length > 1000) {
    throw new AppError('VALIDATION_ERROR', 'Tin nhắn tối đa 1000 ký tự', 400, [
      { field: 'content', message: 'Tối đa 1000 ký tự' },
    ]);
  }
  const m = await db.tx(async (conn) => {
    const cs = await getAccessible(user, id, conn);
    if (!OPEN.includes(cs.status)) throw AppError.conflict('Phiên hỗ trợ đã đóng');
    const isOwner = cs.user_id === user.id;
    if (!isOwner && cs.staff_id !== user.id) throw AppError.forbidden('Bạn chưa nhận phiên hỗ trợ này');
    return addMessage(id, isOwner ? 'user' : 'staff', text, conn);
  });
  const msg = toMessage(m, id);
  const s = io();
  if (s) s.to(room(id)).emit('support:message', msg);
  return msg;
}

/** Đóng phiên: nhân viên hoặc chính người dùng. */
async function close(user, id) {
  const cs = await db.tx(async (conn) => {
    const session = await getAccessible(user, id, conn);
    if (session.status === 'closed') return null;
    const sender = user.role === 'admin' && session.user_id !== user.id ? 'Nhân viên' : 'Người dùng';
    await addMessage(id, 'system', `${sender} đã đóng phiên hỗ trợ.`, conn);
    await db.query("UPDATE chat_sessions SET status = 'closed' WHERE id = ?", [id], conn);
    return session;
  });
  const s = cs && io();
  if (s) {
    s.to(room(id)).to(`user:${cs.user_id}`).emit('support:closed', { support_session_id: id });
    s.to('admins').emit('support:updated', { support_session_id: id, status: 'closed' });
    s.in(room(id)).socketsLeave(room(id));
  }
  return { support_session_id: id };
}

/** Danh sách cho A07: đang chờ, đang mở, và phiên đóng gần đây. */
async function listForAdmin() {
  return db.query(
    `SELECT cs.id, cs.status, cs.created_at, cs.updated_at, cs.staff_id, u.full_name AS user_name, u.email AS user_email,
            st.full_name AS staff_name,
            (SELECT content FROM chat_messages m WHERE m.session_id = cs.id ORDER BY m.id DESC LIMIT 1) AS last_message
       FROM chat_sessions cs JOIN users u ON u.id = cs.user_id LEFT JOIN users st ON st.id = cs.staff_id
      WHERE cs.mode = 'staff' AND (cs.status IN ('waiting', 'connected') OR cs.updated_at >= NOW() - INTERVAL 1 DAY)
      ORDER BY FIELD(cs.status, 'waiting', 'connected', 'closed'), cs.updated_at DESC
      LIMIT 50`,
  );
}

/** Phòng support:<id> mà socket vừa kết nối được vào lại (người dùng: phiên đang mở; admin: phiên mình đã nhận). */
async function roomsFor(user) {
  const rows =
    user.role === 'admin'
      ? await db.query("SELECT id FROM chat_sessions WHERE mode = 'staff' AND status = 'connected' AND staff_id = ?", [
          user.id,
        ])
      : await db.query(
          "SELECT id FROM chat_sessions WHERE mode = 'staff' AND status IN ('waiting', 'connected') AND user_id = ?",
          [user.id],
        );
  return rows.map((r) => room(r.id));
}

module.exports = { requestSupport, getSession, getCurrent, accept, sendMessage, close, listForAdmin, roomsFor };
