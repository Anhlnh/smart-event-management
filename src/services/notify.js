// Thông báo trong web (việc P6.06). Module khác chỉ gọi notify.send(), không tự INSERT notifications hay emit.
//   await notify.send(userId, { type: 'ticket_issued', title: 'Đã phát hành vé', body: '…', link: '/me/tickets/9' })
//   await notify.sendMany([1, 2, 3], { type: 'event_changed', … })
// Ghi bảng notifications rồi phát 'notification:new' tới phòng user:<id> (docs/API_CONTRACT.md mục 6).
// Socket.IO chưa khởi tạo (script, kiểm thử) thì chỉ ghi DB.
const db = require('../config/db');

const TYPES = new Set(['ticket_issued', 'event_changed', 'event_reminder', 'review_result', 'support', 'announcement']);

function emit(userId, notification) {
  try {
    require('../sockets').getIo().to(`user:${userId}`).emit('notification:new', notification);
  } catch {
    // Chưa có Socket.IO (chạy script/kiểm thử): bỏ qua, thông báo vẫn nằm trong DB.
  }
}

function toNotification(row) {
  return { ...row, is_read: Boolean(row.is_read) };
}

/** Gửi một thông báo. Trả Notification theo API_CONTRACT mục 7. */
async function send(userId, { type, title, body = null, link = null }) {
  if (!TYPES.has(type)) throw new Error(`Loại thông báo không hợp lệ: ${type}`);
  const { insertId } = await db.query(
    'INSERT INTO notifications (user_id, type, title, body, link) VALUES (?, ?, ?, ?, ?)',
    [userId, type, String(title).slice(0, 200), body ? String(body).slice(0, 1000) : null, link],
  );
  const row = await db.one('SELECT id, type, title, body, link, is_read, created_at FROM notifications WHERE id = ?', [
    insertId,
  ]);
  const notification = toNotification(row);
  emit(userId, notification);
  return notification;
}

/** Gửi cùng nội dung cho nhiều người (đổi giờ/huỷ sự kiện, thông báo của BTC). Trả số thông báo đã gửi. */
async function sendMany(userIds, payload) {
  const unique = [...new Set(userIds)];
  for (const id of unique) await send(id, payload);
  return unique.length;
}

/** Số thông báo chưa đọc (chuông header, P4.11). */
async function unreadCount(userId) {
  const row = await db.one('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND is_read = 0', [userId]);
  return row.n;
}

module.exports = { send, sendMany, unreadCount, TYPES };
