// Vé (P4.04 đăng ký, P4.06 email vé QR + .ics, P4.07 vé của tôi + huỷ). Ghi vé CHỈ qua stored procedure.
const QRCode = require('qrcode');
const db = require('../../config/db');
const env = require('../../config/env');
const AppError = require('../../utils/AppError');
const mailer = require('../../services/mailer');
const notify = require('../../services/notify');

// ------------------------------------------------------------------ C07: trang chọn vé

/** Sự kiện đã công bố, chưa bắt đầu + các loại vé còn bán, kèm số vé người này đang giữ của từng loại. */
async function getRegisterInfo(slug, userId) {
  const event = await db.one(
    `SELECT e.id, e.slug, e.title, e.start_at, e.end_at, e.mode, e.cover_url, v.name AS venue, v.address,
            o.name AS organizer_name, e.start_at > NOW() AS upcoming
       FROM events e
       JOIN organizer_profiles o ON o.id = e.organizer_id
       LEFT JOIN venues v ON v.id = e.venue_id
      WHERE e.slug = ? AND e.status = 'published'`,
    [slug],
  );
  if (!event) throw AppError.notFound('Không tìm thấy sự kiện');
  const types = await db.query(
    `SELECT tt.id, tt.name, tt.price, tt.quantity, tt.sold, tt.quantity - tt.sold AS remaining, tt.max_per_user,
            tt.sale_start_at, tt.sale_end_at,
            (tt.sale_start_at IS NULL OR tt.sale_start_at <= NOW()) AND (tt.sale_end_at IS NULL OR tt.sale_end_at >= NOW()) AS on_sale,
            (SELECT COUNT(*) FROM tickets t WHERE t.ticket_type_id = tt.id AND t.user_id = ? AND t.status = 'valid')
            + (SELECT COALESCE(SUM(oi.quantity), 0) FROM order_items oi JOIN orders o ON o.id = oi.order_id
                WHERE oi.ticket_type_id = tt.id AND o.user_id = ? AND o.status = 'pending' AND o.expires_at > NOW()) AS held
       FROM ticket_types tt
      WHERE tt.event_id = ?
      ORDER BY tt.price, tt.id`,
    [userId, userId, event.id],
  );
  return {
    event: { ...event, upcoming: Boolean(event.upcoming) },
    types: types.map((t) => {
      const canBuy = Math.max(0, Math.min(t.remaining, t.max_per_user - Number(t.held)));
      return {
        ...t,
        on_sale: Boolean(t.on_sale),
        held: Number(t.held),
        can_buy: t.on_sale && event.upcoming ? canBuy : 0,
      };
    }),
  };
}

// ------------------------------------------------------------------ P4.06: email vé QR + .ics

function icsEscape(s) {
  return String(s || '')
    .replace(/([\\,;])/g, '\\$1')
    .replace(/\r\n?|\n/g, '\\n');
}

// RFC 5545 §3.1: gấp theo byte UTF-8, tính cả dấu cách đầu dòng tiếp theo.
function foldIcsLine(line) {
  if (Buffer.byteLength(line) <= 75) return line;
  let result = '';
  let bytes = 0;
  for (const char of line) {
    const size = Buffer.byteLength(char);
    if (bytes + size > 75) {
      result += '\r\n ';
      bytes = 1;
    }
    result += char;
    bytes += size;
  }
  return result;
}

/** Ngày giờ DB (giờ VN, dạng 'YYYY-MM-DD HH:mm:ss') → UTC dạng iCalendar 20261220T110000Z. */
function icsTime(dt) {
  const d = new Date(`${String(dt).replace(' ', 'T')}+07:00`);
  return d
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
}

/** File .ics (RFC 5545) để thêm sự kiện vào lịch điện thoại. */
function buildIcs(ev, uid) {
  const location = ev.mode === 'online' ? 'Trực tuyến' : [ev.venue, ev.address].filter(Boolean).join(', ');
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//SEMS//Smart Event Management System//VI',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}@sems`,
    `DTSTAMP:${new Date()
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d{3}/, '')}`,
    `DTSTART:${icsTime(ev.start_at)}`,
    `DTEND:${icsTime(ev.end_at)}`,
    `SUMMARY:${icsEscape(ev.title)}`,
    `LOCATION:${icsEscape(location)}`,
    `URL:${env.appUrl}/events/${ev.slug}`,
    `DESCRIPTION:${icsEscape(`Vé của bạn: ${env.appUrl}/me/tickets`)}`,
    'BEGIN:VALARM',
    'TRIGGER:-PT1H',
    'ACTION:DISPLAY',
    `DESCRIPTION:${icsEscape(ev.title)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ]
    .map(foldIcsLine)
    .join('\r\n');
}

async function sendTicketEmail(rows) {
  const first = rows[0];
  const tickets = [];
  const attachments = [];
  for (const [i, t] of rows.entries()) {
    const png = await QRCode.toBuffer(t.qr_token, { width: 360, margin: 2, errorCorrectionLevel: 'M' });
    const cid = `qr-${t.id}@sems`;
    attachments.push({
      filename: `ve-${i + 1}-${first.order_code}.png`,
      content: png,
      contentType: 'image/png',
      cid,
    });
    tickets.push({ id: t.id, type: t.ticket_type, cid, link: `${env.appUrl}/me/tickets/${t.id}` });
  }
  attachments.push({
    filename: `${first.slug}.ics`,
    content: buildIcs(first, first.order_code),
    contentType: 'text/calendar; charset=utf-8; method=PUBLISH',
  });
  return mailer.sendMail({
    to: first.email,
    subject: `Vé của bạn: ${first.title}`,
    template: 'tickets',
    data: { name: first.full_name, event: first, tickets, orderCode: first.order_code },
    attachments,
  });
}

/**
 * Phát thông báo trên web độc lập với việc tạo ảnh QR, file .ics và gửi email.
 * Chỉ gọi khi sp_register_ticket đã phát vé. Đơn giữ chỗ không có mã QR.
 * Không ném lỗi: gửi mail lỗi chỉ ghi log, vé vẫn hợp lệ.
 */
async function deliverTickets(orderId) {
  try {
    const rows = await db.query(
      `SELECT t.id, t.qr_token, tt.name AS ticket_type, u.id AS user_id, u.full_name, u.email,
              e.id AS event_id, e.title, e.slug, e.start_at, e.end_at, e.mode, e.online_url, v.name AS venue, v.address,
              o.order_code
         FROM tickets t
         JOIN orders o ON o.id = t.order_id
         JOIN users u ON u.id = t.user_id
         JOIN events e ON e.id = t.event_id
         JOIN ticket_types tt ON tt.id = t.ticket_type_id
         LEFT JOIN venues v ON v.id = e.venue_id
        WHERE t.order_id = ? AND t.status = 'valid'
        ORDER BY t.id`,
      [orderId],
    );
    if (!rows.length) return { sent: false };
    const first = rows[0];
    const [mail, notification] = await Promise.allSettled([
      sendTicketEmail(rows),
      notify.send(first.user_id, {
        type: 'ticket_issued',
        title: `Đã phát hành ${rows.length} vé: ${first.title}`.slice(0, 200),
        body: 'Mở mục Vé của tôi để xem mã QR và thông tin tham gia.',
        link: rows.length === 1 ? `/me/tickets/${first.id}` : '/me/tickets',
      }),
    ]);
    if (notification.status === 'rejected') {
      console.error(`[tickets] thông báo vé của đơn ${orderId} lỗi:`, notification.reason.message);
    }
    if (mail.status === 'rejected') throw mail.reason;
    if (mail.value.preview) return { sent: false, preview: true, tickets: rows.length };
    return { sent: true, tickets: rows.length };
  } catch (err) {
    console.error(`[tickets] gửi vé của đơn ${orderId} lỗi:`, err.message);
    return { sent: false, error: err.message };
  }
}

// ------------------------------------------------------------------ P4.04: đăng ký

/** POST /api/tickets/register. Vé miễn phí phát hành ngay, đơn có phí chỉ giữ chỗ. */
async function register(userId, ticketTypeId, quantity) {
  const [[order]] = await db.callProc('sp_register_ticket', [userId, ticketTypeId, quantity, 'web']);
  const ticketIds = order.ticket_ids ? String(order.ticket_ids).split(',').map(Number) : [];
  if (order.status === 'paid') {
    deliverTickets(order.order_id); // không chờ: trang chuyển ngay, email gửi phía sau
    return { order_code: order.order_code, status: 'paid', ticket_ids: ticketIds };
  }
  return {
    order_code: order.order_code,
    status: 'pending',
    expires_at: order.expires_at,
    ticket_ids: [],
  };
}

// ------------------------------------------------------------------ P4.07: vé của tôi, huỷ vé

const TICKET_COLUMNS = `
  t.id, t.status, t.issued_at, t.cancelled_at, tt.name AS ticket_type, oi.unit_price AS price, o.order_code,
  e.id AS event_id, e.slug, e.title, e.cover_url, e.mode, e.online_url, e.start_at, e.end_at, e.status AS event_status,
  v.name AS venue, v.address,
  c.checked_in_at,
  e.start_at >= NOW() + INTERVAL 24 HOUR AS can_cancel_time,
  (c.checked_in_at IS NOT NULL AND e.status IN ('published', 'ended')
    AND NOW() BETWEEN e.start_at AND e.end_at + INTERVAL 7 DAY
    AND NOT EXISTS (SELECT 1 FROM feedbacks f WHERE f.event_id = t.event_id AND f.user_id = t.user_id)) AS can_feedback_time`;
const TICKET_FROM = `
  FROM tickets t
  JOIN ticket_types tt ON tt.id = t.ticket_type_id
  JOIN orders o ON o.id = t.order_id
  JOIN order_items oi ON oi.order_id = o.id AND oi.ticket_type_id = t.ticket_type_id
  JOIN events e ON e.id = t.event_id
  LEFT JOIN venues v ON v.id = e.venue_id
  LEFT JOIN checkins c ON c.ticket_id = t.id`;

function shapeTicket(t) {
  return {
    ...t,
    can_cancel: t.status === 'valid' && !t.checked_in_at && Boolean(t.can_cancel_time),
    can_cancel_time: undefined,
    can_feedback: Boolean(t.can_feedback_time),
    can_feedback_time: undefined,
  };
}

/** C10: vé sắp tới, vé đã qua và đơn còn thời hạn giữ chỗ. */
async function listMine(userId) {
  const rows = await db.query(
    `SELECT ${TICKET_COLUMNS}, e.end_at >= NOW() AS is_upcoming ${TICKET_FROM}
      WHERE t.user_id = ?
      ORDER BY e.start_at DESC, t.id`,
    [userId],
  );
  const tickets = rows.map(shapeTicket);
  const pending = await db.query(
    `SELECT o.order_code, o.total_amount, o.expires_at, e.title, e.slug
       FROM orders o JOIN events e ON e.id = o.event_id
      WHERE o.user_id = ? AND o.status = 'pending' AND o.expires_at > NOW()
      ORDER BY o.created_at DESC`,
    [userId],
  );
  return {
    upcoming: tickets.filter((t) => t.is_upcoming).reverse(),
    past: tickets.filter((t) => !t.is_upcoming),
    pending,
  };
}

/** C11: một vé của chính mình, kèm ảnh QR (data URL). Vé người khác → 404 (không lộ). */
async function getMine(userId, ticketId) {
  // SQL ghép từ hằng do code viết (TICKET_COLUMNS, TICKET_FROM); giá trị người dùng đi qua ?.
  const sql = `SELECT ${TICKET_COLUMNS}, t.qr_token ${TICKET_FROM} WHERE t.id = ? AND t.user_id = ?`;
  const t = await db.one(sql, [ticketId, userId]);
  if (!t) throw AppError.notFound('Không tìm thấy vé');
  const qr = t.status === 'valid' ? await QRCode.toDataURL(t.qr_token, { width: 480, margin: 2 }) : null;
  return { ...shapeTicket(t), qr_token: t.status === 'valid' ? t.qr_token : null, qr_data_url: qr };
}

/** POST /api/tickets/:id/cancel → { ticket_id, status: 'cancelled' | 'refund_pending' } */
async function cancel(userId, ticketId) {
  const [[row]] = await db.callProc('sp_cancel_ticket', [userId, ticketId]);
  return { ticket_id: row.ticket_id, status: row.status };
}

module.exports = { getRegisterInfo, register, deliverTickets, buildIcs, listMine, getMine, cancel };
