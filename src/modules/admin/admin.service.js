// Nghiệp vụ quản trị (P6.08: dashboard, duyệt sự kiện/BTC, người dùng). Mọi thao tác thay đổi đều ghi audit_logs.
const dayjs = require('dayjs');
const db = require('../../config/db');
const AppError = require('../../utils/AppError');
const notify = require('../../services/notify');
const { buildMeta } = require('../../utils/pagination');
const { buildSessionUser } = require('../auth/auth.service');
const { scheduleReindex } = require('../events/events.search');

async function audit(actorId, action, targetType, targetId, detail = null, conn = null) {
  await db.query(
    'INSERT INTO audit_logs (actor_id, action, target_type, target_id, detail) VALUES (?, ?, ?, ?, ?)',
    [actorId, action, targetType, targetId, detail ? JSON.stringify(detail) : null],
    conn || undefined,
  );
}

/**
 * Phiên đăng nhập nằm trong bảng `sessions` do express-mysql-session tự tạo (cột data là JSON).
 * Khoá tài khoản → xoá mọi phiên của người đó; đổi vai trò → ghi lại session.user cho các phiên đang mở.
 */
async function destroyUserSessions(userId) {
  await db.query("DELETE FROM sessions WHERE JSON_VALID(data) AND JSON_EXTRACT(data, '$.user.id') = ?", [userId]);
}
async function refreshUserSessions(userId) {
  const user = await buildSessionUser(userId);
  if (!user) return;
  await db.query(
    "UPDATE sessions SET data = JSON_SET(data, '$.user', CAST(? AS JSON)) WHERE JSON_VALID(data) AND JSON_EXTRACT(data, '$.user.id') = ?",
    [JSON.stringify(user), userId],
  );
}

// ---- A01 dashboard (F34) ----
async function getDashboard() {
  const [users, events, tickets, pending, ai] = await Promise.all([
    db.query('SELECT role, COUNT(*) AS n FROM users GROUP BY role'),
    db.query('SELECT status, COUNT(*) AS n FROM events GROUP BY status'),
    db.query(
      `SELECT DATE_FORMAT(issued_at, '%Y-%m-%d') AS day, COUNT(*) AS n FROM tickets
        WHERE status <> 'cancelled' AND issued_at >= CURDATE() - INTERVAL 6 DAY GROUP BY day`,
    ),
    db.one(
      `SELECT (SELECT COUNT(*) FROM events WHERE status = 'pending') AS events,
              (SELECT COUNT(*) FROM organizer_profiles WHERE status = 'pending') AS organizers,
              (SELECT COUNT(*) FROM comment_reports WHERE status = 'open') AS reports`,
    ),
    db.query(
      `SELECT feature, COUNT(*) AS n, SUM(status <> 'ok') AS errors
         FROM ai_logs WHERE created_at >= CURDATE() GROUP BY feature ORDER BY feature`,
    ),
  ]);
  const roles = { attendee: 0, organizer: 0, admin: 0 };
  users.forEach((r) => {
    roles[r.role] = Number(r.n);
  });
  const statuses = { draft: 0, pending: 0, published: 0, rejected: 0, ended: 0, cancelled: 0 };
  events.forEach((r) => {
    statuses[r.status] = Number(r.n);
  });
  const byDay = Object.fromEntries(tickets.map((r) => [r.day, Number(r.n)]));
  const week = [];
  for (let i = 6; i >= 0; i -= 1) {
    const d = dayjs().subtract(i, 'day');
    week.push({ date: d.format('DD/MM'), count: byDay[d.format('YYYY-MM-DD')] || 0 });
  }
  const max = Math.max(1, ...week.map((d) => d.count));
  week.forEach((d) => {
    d.pct = Math.round((d.count / max) * 100);
  });
  return {
    roles,
    usersTotal: roles.attendee + roles.organizer + roles.admin,
    statuses,
    week,
    pending: {
      events: Number(pending.events),
      organizers: Number(pending.organizers),
      reports: Number(pending.reports),
    },
    ai: ai.map((r) => ({ feature: r.feature, n: Number(r.n), errors: Number(r.errors) })),
    aiTotal: ai.reduce((a, r) => a + Number(r.n), 0),
  };
}

// ---- A02 duyệt sự kiện (F35) ----
const EVENT_STATUSES = ['pending', 'published', 'rejected', 'draft', 'ended', 'cancelled'];

async function listEvents({ status, q }, paging) {
  const st = status || '';
  const kw = q || '';
  const where = `(? = '' OR e.status = ?) AND (? = '' OR e.title LIKE ?)`;
  const params = [st, st, kw, `%${kw}%`];
  const [items, total] = await Promise.all([
    db.query(
      'SELECT e.id, e.title, e.slug, e.status, e.start_at, e.end_at, e.reject_reason, e.updated_at, ' +
        'o.name AS organizer_name, c.name AS category_name, ' +
        '(SELECT COUNT(*) FROM ticket_types tt WHERE tt.event_id = e.id) AS ticket_type_count ' +
        'FROM events e JOIN organizer_profiles o ON o.id = e.organizer_id JOIN categories c ON c.id = e.category_id ' +
        'WHERE ' +
        where +
        ' ORDER BY (e.status = ' +
        "'pending'" +
        ') DESC, e.updated_at DESC, e.id DESC LIMIT ? OFFSET ?',
      [...params, paging.limit, paging.offset],
    ),
    db.one('SELECT COUNT(*) AS n FROM events e WHERE ' + where, params),
  ]);
  return { items, meta: buildMeta(paging, Number(total.n)) };
}

async function reviewEvent(adminId, eventId, { decision, reason }) {
  const ev = await db.one(
    `SELECT e.id, e.title, e.slug, e.status, op.user_id AS owner_id
       FROM events e JOIN organizer_profiles op ON op.id = e.organizer_id WHERE e.id = ?`,
    [eventId],
  );
  if (!ev) throw AppError.notFound('Không tìm thấy sự kiện');
  if (ev.status !== 'pending') throw new AppError('CONFLICT', 'Sự kiện không ở trạng thái chờ duyệt', 409);
  const approve = decision === 'approve';
  await db.tx(async (conn) => {
    const [r] = await conn.query(
      approve
        ? "UPDATE events SET status = 'published', published_at = NOW(), reject_reason = NULL WHERE id = ? AND status = 'pending'"
        : "UPDATE events SET status = 'rejected', reject_reason = ? WHERE id = ? AND status = 'pending'",
      approve ? [eventId] : [reason, eventId],
    );
    if (!r.affectedRows) throw new AppError('CONFLICT', 'Sự kiện vừa được xử lý bởi người khác', 409);
    await audit(
      adminId,
      approve ? 'event.approve' : 'event.reject',
      'event',
      eventId,
      approve ? null : { reason },
      conn,
    );
  });
  await notify.send(ev.owner_id, {
    type: 'review_result',
    title: approve ? `Sự kiện đã được duyệt: ${ev.title}` : `Sự kiện bị từ chối: ${ev.title}`,
    body: approve ? 'Sự kiện đã công bố và người tham gia có thể đăng ký.' : `Lý do: ${reason}`,
    link: approve ? `/events/${ev.slug}` : '/organizer/events?status=rejected',
  });
  if (approve) scheduleReindex();
  return { status: approve ? 'published' : 'rejected' };
}

// ---- A03 duyệt ban tổ chức (F36) ----
async function listOrganizers({ status }, paging) {
  const st = status || '';
  const [items, total] = await Promise.all([
    db.query(
      `SELECT op.id, op.name, op.slug, op.description, op.contact_name, op.contact_email, op.contact_phone, op.proof_url,
              op.status, op.reject_reason, op.created_at, op.reviewed_at, u.full_name AS user_name, u.email AS user_email
         FROM organizer_profiles op JOIN users u ON u.id = op.user_id
        WHERE (? = '' OR op.status = ?)
        ORDER BY (op.status = 'pending') DESC, op.created_at DESC, op.id DESC LIMIT ? OFFSET ?`,
      [st, st, paging.limit, paging.offset],
    ),
    db.one("SELECT COUNT(*) AS n FROM organizer_profiles WHERE (? = '' OR status = ?)", [st, st]),
  ]);
  return { items, meta: buildMeta(paging, Number(total.n)) };
}

async function reviewOrganizer(adminId, profileId, { decision, reason }) {
  const op = await db.one('SELECT id, user_id, name, status FROM organizer_profiles WHERE id = ?', [profileId]);
  if (!op) throw AppError.notFound('Không tìm thấy yêu cầu');
  if (op.status !== 'pending') throw new AppError('CONFLICT', 'Yêu cầu không ở trạng thái chờ duyệt', 409);
  const approve = decision === 'approve';
  await db.tx(async (conn) => {
    const [r] = await conn.query(
      `UPDATE organizer_profiles SET status = ?, reject_reason = ?, reviewed_by = ?, reviewed_at = NOW()
        WHERE id = ? AND status = 'pending'`,
      [approve ? 'approved' : 'rejected', approve ? null : reason, adminId, profileId],
    );
    if (!r.affectedRows) throw new AppError('CONFLICT', 'Yêu cầu vừa được xử lý bởi người khác', 409);
    if (approve)
      await conn.query("UPDATE users SET role = 'organizer' WHERE id = ? AND role = 'attendee'", [op.user_id]);
    await audit(
      adminId,
      approve ? 'organizer.approve' : 'organizer.reject',
      'organizer',
      profileId,
      approve ? null : { reason },
      conn,
    );
  });
  if (approve) await refreshUserSessions(op.user_id);
  await notify.send(op.user_id, {
    type: 'review_result',
    title: approve ? 'Bạn đã trở thành ban tổ chức' : 'Yêu cầu làm ban tổ chức bị từ chối',
    body: approve ? `Hồ sơ "${op.name}" đã được duyệt.` : `Lý do: ${reason}`,
    link: approve ? '/organizer' : '/become-organizer',
  });
  return { status: approve ? 'approved' : 'rejected' };
}

// ---- A04 người dùng (F37) ----
async function listUsers({ q, role, locked }, paging) {
  const kw = q || '';
  const rl = role || '';
  const lk = locked === 'yes' ? 1 : locked === 'no' ? 0 : -1;
  const where = `(? = '' OR u.full_name LIKE ? OR u.email LIKE ?) AND (? = '' OR u.role = ?) AND (? = -1 OR u.is_locked = ?)`;
  const params = [kw, `%${kw}%`, `%${kw}%`, rl, rl, lk, lk];
  const [items, total] = await Promise.all([
    db.query(
      'SELECT u.id, u.full_name, u.email, u.phone, u.role, u.is_locked, u.created_at, ' +
        "(SELECT COUNT(*) FROM tickets t WHERE t.user_id = u.id AND t.status = 'valid') AS ticket_count " +
        'FROM users u WHERE ' +
        where +
        ' ORDER BY u.created_at DESC, u.id DESC LIMIT ? OFFSET ?',
      [...params, paging.limit, paging.offset],
    ),
    db.one('SELECT COUNT(*) AS n FROM users u WHERE ' + where, params),
  ]);
  return {
    items: items.map((u) => ({ ...u, is_locked: Boolean(u.is_locked), ticket_count: Number(u.ticket_count) })),
    meta: buildMeta(paging, Number(total.n)),
  };
}

async function setLocked(adminId, userId, locked) {
  if (adminId === userId) throw new AppError('CONFLICT', 'Không thể tự khoá tài khoản của mình', 409);
  const u = await db.one('SELECT id, is_locked FROM users WHERE id = ?', [userId]);
  if (!u) throw AppError.notFound('Không tìm thấy người dùng');
  await db.query(
    locked
      ? 'UPDATE users SET is_locked = 1 WHERE id = ?'
      : 'UPDATE users SET is_locked = 0, failed_logins = 0, locked_until = NULL WHERE id = ?',
    [userId],
  );
  if (locked) await destroyUserSessions(userId);
  await audit(adminId, locked ? 'user.lock' : 'user.unlock', 'user', userId);
  return { id: userId, is_locked: locked };
}

module.exports = {
  EVENT_STATUSES,
  getDashboard,
  listEvents,
  reviewEvent,
  listOrganizers,
  reviewOrganizer,
  listUsers,
  setLocked,
  audit,
};
