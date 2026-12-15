// Nghiệp vụ khu ban tổ chức (P5.x). Mọi truy vấn lọc theo organizerId lấy từ session, không tin id gửi từ client.
const db = require('../../config/db');
const AppError = require('../../utils/AppError');
const dayjs = require('dayjs');
const upload = require('../../services/upload');
const { buildMeta } = require('../../utils/pagination');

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

/** P5.02 (O02): sự kiện của BTC, lọc trạng thái + tìm theo tên, mới nhất trước. */
async function listMyEvents(organizerId, { status, q }, paging) {
  // SQL cố định: bộ lọc rỗng thì điều kiện tự bỏ qua (không ghép chuỗi vào SQL)
  const params = [organizerId, status || '', status || '', q || '', `%${q || ''}%`];
  const [rows, totalRow] = await Promise.all([
    db.query(
      `SELECT e.id, e.title, e.slug, e.status, e.reject_reason, e.start_at, e.end_at, e.cover_url, e.updated_at,
              (SELECT COUNT(*) FROM ticket_types tt WHERE tt.event_id = e.id) AS ticket_type_count,
              (SELECT COUNT(*) FROM tickets t WHERE t.event_id = e.id AND t.status = 'valid') AS tickets_valid
         FROM events e
        WHERE e.organizer_id = ? AND (? = '' OR e.status = ?) AND (? = '' OR e.title LIKE ?)
        ORDER BY e.updated_at DESC, e.id DESC
        LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    db.one(
      `SELECT COUNT(*) AS n FROM events e
        WHERE e.organizer_id = ? AND (? = '' OR e.status = ?) AND (? = '' OR e.title LIKE ?)`,
      params,
    ),
  ]);
  const items = rows.map((e) => ({
    ...e,
    ticket_type_count: Number(e.ticket_type_count),
    tickets_valid: Number(e.tickets_valid),
    can_submit: ['draft', 'rejected'].includes(e.status),
  }));
  return { items, meta: buildMeta(paging, Number(totalRow.n)) };
}

/** P5.02: gửi duyệt draft/rejected → pending. Kiểm tra đủ thông tin tối thiểu trước khi gửi. */
async function submitEvent(organizerId, eventId) {
  const ev = await db.one(
    `SELECT e.id, e.status, e.start_at, e.end_at, e.description,
            (SELECT COUNT(*) FROM ticket_types tt WHERE tt.event_id = e.id) AS ticket_type_count
       FROM events e WHERE e.id = ? AND e.organizer_id = ?`,
    [eventId, organizerId],
  );
  if (!ev) throw AppError.notFound('Không tìm thấy sự kiện');
  if (!['draft', 'rejected'].includes(ev.status)) {
    throw new AppError('CONFLICT', 'Chỉ gửi duyệt được sự kiện nháp hoặc bị từ chối', 409);
  }
  const details = [];
  if (!ev.description || !ev.description.trim()) details.push({ field: 'description', message: 'Chưa có mô tả' });
  if (dayjs(ev.start_at).isBefore(dayjs())) details.push({ field: 'start_at', message: 'Thời gian bắt đầu đã qua' });
  if (!dayjs(ev.end_at).isAfter(dayjs(ev.start_at))) {
    details.push({ field: 'end_at', message: 'Thời gian kết thúc phải sau thời gian bắt đầu' });
  }
  if (Number(ev.ticket_type_count) === 0) details.push({ field: 'tickets', message: 'Chưa có loại vé nào' });
  if (details.length) throw new AppError('VALIDATION_ERROR', 'Sự kiện chưa đủ thông tin để gửi duyệt', 400, details);

  const result = await db.query(
    `UPDATE events SET status = 'pending', reject_reason = NULL
      WHERE id = ? AND organizer_id = ? AND status IN ('draft', 'rejected')`,
    [eventId, organizerId],
  );
  if (!result.affectedRows) throw new AppError('CONFLICT', 'Trạng thái sự kiện vừa thay đổi, hãy tải lại trang', 409);
  return { status: 'pending' };
}

module.exports = { getOwnEvent, videoUploadSignature, getDashboard, listMyEvents, submitEvent, STATUS_KEYS };
