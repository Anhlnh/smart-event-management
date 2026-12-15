// Đọc và đánh dấu đã đọc thông báo (P4.11). Ghi thông báo mới thì module khác gọi src/services/notify.js.
const db = require('../../config/db');
const notify = require('../../services/notify');
const { buildMeta } = require('../../utils/pagination');

const toNotification = (row) => ({ ...row, is_read: Boolean(row.is_read) });

/** Danh sách của một người, mới nhất trước. onlyUnread = true: chỉ chưa đọc. Trả { items, meta } (meta có unread). */
async function list(userId, paging, { onlyUnread = false } = {}) {
  const unreadOnly = onlyUnread ? 1 : 0;
  const rows = await db.query(
    `SELECT id, type, title, body, link, is_read, created_at
       FROM notifications
      WHERE user_id = ? AND (? = 0 OR is_read = 0)
      ORDER BY created_at DESC, id DESC
      LIMIT ? OFFSET ?`,
    [userId, unreadOnly, paging.limit, paging.offset],
  );
  const total = await db.one('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND (? = 0 OR is_read = 0)', [
    userId,
    unreadOnly,
  ]);
  const unread = await notify.unreadCount(userId);
  return { items: rows.map(toNotification), meta: { ...buildMeta(paging, total.n), unread } };
}

/** Đánh dấu đã đọc: ids rỗng/không có = tất cả. Chỉ đụng thông báo của chính người đó. Trả { unread }. */
async function markRead(userId, ids) {
  if (Array.isArray(ids) && ids.length) {
    await db.query('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND id IN (?)', [userId, ids]);
  } else {
    await db.query('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0', [userId]);
  }
  return { unread: await notify.unreadCount(userId) };
}

module.exports = { list, markRead };
