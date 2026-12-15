// Nghiệp vụ trang chung (P2.05, P3.01). Không đụng req/res.
const db = require('../../config/db');

/** FAQ / quy định đang bật trong kho tri thức (F41, bảng kb_documents) cho trang /faq. */
async function listFaq() {
  return db.query('SELECT id, title, content FROM kb_documents WHERE is_active = 1 ORDER BY id');
}

/**
 * Video mới cho trang chủ (F06), dạng VideoCard. Chỉ video chưa ẩn của sự kiện đã công bố/đã kết thúc.
 * can_watch chỉ để hiện biểu tượng khoá; quyền thật kiểm tra ở API stream (P3.07).
 * user: { id, role, organizer_id } trong session hoặc null.
 */
async function listLatestVideos(user, limit = 4) {
  const userId = user ? user.id : null;
  const isAdmin = user && user.role === 'admin' ? 1 : 0;
  const organizerId = (user && user.organizer_id) || null;
  const rows = await db.query(
    `SELECT vd.id, vd.title, vd.thumbnail_url, vd.duration_seconds, ev.title AS event_title, vd.visibility,
            CASE
              WHEN vd.visibility = 'public' OR ? = 1 OR ev.organizer_id = ? THEN 1
              WHEN vd.visibility = 'attendees' AND EXISTS (
                SELECT 1 FROM tickets t WHERE t.event_id = vd.event_id AND t.user_id = ? AND t.status = 'valid') THEN 1
              ELSE 0
            END AS can_watch
     FROM videos vd
     JOIN events ev ON ev.id = vd.event_id
     WHERE vd.is_hidden = 0 AND ev.status IN ('published', 'ended')
     ORDER BY vd.created_at DESC, vd.id DESC
     LIMIT ?`,
    [isAdmin, organizerId, userId, limit],
  );
  return rows.map((r) => ({ ...r, can_watch: Number(r.can_watch) === 1 }));
}

module.exports = { listFaq, listLatestVideos };
