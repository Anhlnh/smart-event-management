// Nghiệp vụ khu ban tổ chức (P5.x). Mọi truy vấn lọc theo organizerId lấy từ session, không tin id gửi từ client.
const db = require('../../config/db');
const AppError = require('../../utils/AppError');
const dayjs = require('dayjs');
const upload = require('../../services/upload');

/** Sự kiện thuộc ban tổ chức này, hoặc NOT_FOUND (không tiết lộ sự kiện của BTC khác). */
async function getOwnEvent(organizerId, eventId) {
  const ev = await db.one('SELECT id, title, status, organizer_id FROM events WHERE id = ? AND organizer_id = ?', [
    eventId,
    organizerId,
  ]);
  if (!ev) throw AppError.notFound('Không tìm thấy sự kiện');
  return ev;
}

/** P6.03: chữ ký tải video thẳng từ trình duyệt lên Cloudinary cho sự kiện của mình. */
async function videoUploadSignature(organizerId, eventId) {
  await getOwnEvent(organizerId, eventId);
  return upload.videoSignature({ eventId });
}

const STATUS_KEYS = ['draft', 'pending', 'published', 'rejected', 'ended', 'cancelled'];

/** P5.01 (F21, O01): số sự kiện theo trạng thái, vé phát hành 7 ngày qua, sự kiện sắp tới kèm lối tắt. */
async function getDashboard(organizerId) {
  const [statusRows, ticketRows, upcoming] = await Promise.all([
    db.query('SELECT status, COUNT(*) AS n FROM events WHERE organizer_id = ? GROUP BY status', [organizerId]),
    db.query(
      `SELECT DATE_FORMAT(t.issued_at, '%Y-%m-%d') AS day, COUNT(*) AS n
         FROM tickets t JOIN events e ON e.id = t.event_id
        WHERE e.organizer_id = ? AND t.status = 'valid' AND t.issued_at >= CURDATE() - INTERVAL 6 DAY
        GROUP BY day`,
      [organizerId],
    ),
    db.query(
      `SELECT e.id, e.title, e.slug, e.start_at, e.end_at,
              (SELECT COUNT(*) FROM tickets t WHERE t.event_id = e.id AND t.status = 'valid') AS tickets_valid,
              (SELECT COUNT(*) FROM checkins c WHERE c.event_id = e.id) AS checked_in,
              (SELECT q.id FROM qa_sessions q WHERE q.event_id = e.id AND q.status = 'open'
                ORDER BY q.created_at DESC LIMIT 1) AS qa_open_id
         FROM events e
        WHERE e.organizer_id = ? AND e.status = 'published' AND e.end_at >= NOW()
        ORDER BY e.start_at
        LIMIT 5`,
      [organizerId],
    ),
  ]);

  const counts = Object.fromEntries(STATUS_KEYS.map((k) => [k, 0]));
  statusRows.forEach((r) => {
    counts[r.status] = Number(r.n);
  });
  const total = Object.values(counts).reduce((a, b) => a + b, 0);

  const byDay = Object.fromEntries(ticketRows.map((r) => [r.day, Number(r.n)]));
  const ticketsWeek = [];
  for (let i = 6; i >= 0; i -= 1) {
    const d = dayjs().subtract(i, 'day');
    ticketsWeek.push({ date: d.format('DD/MM'), count: byDay[d.format('YYYY-MM-DD')] || 0 });
  }
  const weekMax = Math.max(1, ...ticketsWeek.map((d) => d.count));
  ticketsWeek.forEach((d) => {
    d.pct = Math.round((d.count / weekMax) * 100);
  });

  return {
    counts,
    total,
    ticketsWeek,
    ticketsWeekTotal: ticketsWeek.reduce((a, d) => a + d.count, 0),
    upcoming: upcoming.map((e) => ({
      ...e,
      tickets_valid: Number(e.tickets_valid),
      checked_in: Number(e.checked_in),
    })),
  };
}

module.exports = { getOwnEvent, videoUploadSignature, getDashboard };
