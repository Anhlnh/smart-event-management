// Việc chạy định kỳ (node-cron, giờ Việt Nam). Khởi động một lần ở src/server.js: require('./services/jobs').start().
//   - Mỗi phút: huỷ đơn có phí quá hạn giữ chỗ 15 phút, trả số vé (F13, P4.05).
//   - Mỗi phút (và ngay khi khởi động): sự kiện published đã qua giờ kết thúc → ended (F22).
//   - 8:00 mỗi sáng: nhắc người có vé các sự kiện bắt đầu trong ngày mai (F20, P6.06).
// Hàm chạy được độc lập (kiểm thử gọi thẳng expirePendingOrders(), endFinishedEvents(), sendTomorrowReminders()).
const cron = require('node-cron');
const db = require('../config/db');
const notify = require('./notify');

/** Đơn 'pending' quá expires_at → 'expired', trả lại sold cho loại vé. Trả số đơn đã huỷ. */
async function expirePendingOrders() {
  const due = await db.query(
    "SELECT id FROM orders WHERE status = 'pending' AND expires_at IS NOT NULL AND expires_at < NOW() LIMIT 200",
  );
  let expired = 0;
  for (const { id } of due) {
    const done = await db.tx(async (conn) => {
      // Kiểm tra lại sau khi khoá đơn để hai lượt chạy đồng thời không trả chỗ hai lần.
      const [[order]] = await conn.query(
        "SELECT id FROM orders WHERE id = ? AND status = 'pending' AND expires_at < NOW() FOR UPDATE",
        [id],
      );
      if (!order) return false;
      const [items] = await conn.query('SELECT ticket_type_id, quantity FROM order_items WHERE order_id = ?', [id]);
      for (const it of items) {
        await conn.query('SELECT id FROM ticket_types WHERE id = ? FOR UPDATE', [it.ticket_type_id]);
        await conn.query('UPDATE ticket_types SET sold = GREATEST(sold - ?, 0) WHERE id = ?', [
          it.quantity,
          it.ticket_type_id,
        ]);
      }
      await conn.query("UPDATE orders SET status = 'expired' WHERE id = ?", [id]);
      return true;
    });
    if (done) expired += 1;
  }
  return expired;
}

/** Bước cuối của vòng đời sự kiện (F22): published quá end_at → ended. Trả số sự kiện vừa chuyển. */
async function endFinishedEvents() {
  const result = await db.query("UPDATE events SET status = 'ended' WHERE status = 'published' AND end_at < NOW()");
  return result.affectedRows;
}

/** Nhắc lịch: mỗi người có vé hợp lệ của sự kiện bắt đầu ngày mai nhận một thông báo (không gửi trùng). */
async function sendTomorrowReminders() {
  // Hai tiến trình có thể cùng chạy lúc chuyển bản deploy. Giữ khóa đến khi đã ghi xong thông báo.
  const conn = await db.pool.getConnection();
  try {
    const lock = await db.one("SELECT GET_LOCK(CONCAT('sems:remind:', LEFT(DATABASE(), 52)), 0) AS acquired", [], conn);
    if (lock.acquired === 0) return 0;
    if (lock.acquired !== 1) throw new Error('Không lấy được khóa nhắc lịch');
    return await sendDueReminders(conn);
  } finally {
    conn.destroy(); // Không trả kết nối còn giữ khóa về pool, kể cả khi gửi lỗi.
  }
}

async function sendDueReminders(conn) {
  const rows = await db.query(
    `SELECT DISTINCT t.user_id, e.id AS event_id, e.title, e.slug, e.start_at
       FROM tickets t
       JOIN events e ON e.id = t.event_id
      WHERE t.status = 'valid' AND e.status = 'published'
        AND e.start_at >= CURDATE() + INTERVAL 1 DAY AND e.start_at < CURDATE() + INTERVAL 2 DAY
        AND NOT EXISTS (
          SELECT 1 FROM notifications n
           WHERE n.user_id = t.user_id AND n.type = 'event_reminder' AND n.link = CONCAT('/events/', e.slug)
             AND n.created_at >= CURDATE())`,
    [],
    conn,
  );
  for (const r of rows) {
    const time = String(r.start_at).slice(11, 16);
    await notify.send(r.user_id, {
      type: 'event_reminder',
      title: `Ngày mai: ${r.title}`.slice(0, 200),
      body: `Sự kiện bắt đầu lúc ${time} ngày mai. Mở Vé của tôi để lấy mã QR check-in.`,
      link: `/events/${r.slug}`,
    });
  }
  return rows.length;
}

function safely(name, fn) {
  return async () => {
    try {
      const n = await fn();
      if (n) console.info(`[jobs] ${name}: ${n}`);
    } catch (err) {
      console.error(`[jobs] ${name} lỗi:`, err.message);
    }
  };
}

let started = false;
function start() {
  if (started) return;
  started = true;
  const opts = { timezone: 'Asia/Ho_Chi_Minh' };
  cron.schedule('* * * * *', safely('huỷ đơn quá hạn', expirePendingOrders), opts);
  const endEvents = safely('kết thúc sự kiện đã qua', endFinishedEvents);
  cron.schedule('* * * * *', endEvents, opts);
  endEvents(); // server free ngủ khi vắng khách: chuyển ngay lúc thức dậy, không đợi phút kế tiếp
  cron.schedule('0 8 * * *', safely('nhắc lịch ngày mai', sendTomorrowReminders), opts);
}

module.exports = { start, expirePendingOrders, endFinishedEvents, sendTomorrowReminders };
