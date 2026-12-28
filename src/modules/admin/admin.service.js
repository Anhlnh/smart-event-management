// Nghiệp vụ quản trị (P6.08: dashboard, duyệt, người dùng; P6.09: danh mục, kiểm duyệt bình luận, kho tri thức, ai_logs). Mọi thao tác thay đổi đều ghi audit_logs.
const dayjs = require('dayjs');
const db = require('../../config/db');
const AppError = require('../../utils/AppError');
const notify = require('../../services/notify');
const { buildMeta } = require('../../utils/pagination');
const { buildSessionUser } = require('../auth/auth.service');
const { scheduleReindex } = require('../events/events.search');
const { slugify } = require('../users/users.service');
const aiService = require('../../services/aiService');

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
async function destroyUserSessions(userId, conn) {
  await db.query("DELETE FROM sessions WHERE JSON_VALID(data) AND JSON_EXTRACT(data, '$.user.id') = ?", [userId], conn);
}

function disconnectUserSockets(userId) {
  let io;
  try {
    io = require('../../sockets').getIo();
  } catch {
    // Script hoặc kiểm thử HTTP không khởi tạo Socket.IO.
    return;
  }
  io.in(`user:${userId}`).disconnectSockets(true);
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
  await db.tx(async (conn) => {
    const u = await db.one('SELECT id FROM users WHERE id = ? FOR UPDATE', [userId], conn);
    if (!u) throw AppError.notFound('Không tìm thấy người dùng');
    await db.query(
      locked
        ? 'UPDATE users SET is_locked = 1 WHERE id = ?'
        : 'UPDATE users SET is_locked = 0, failed_logins = 0, locked_until = NULL WHERE id = ?',
      [userId],
      conn,
    );
    if (locked) await destroyUserSessions(userId, conn);
    await audit(adminId, locked ? 'user.lock' : 'user.unlock', 'user', userId, null, conn);
  });
  // Chỉ ngắt socket sau khi đã thu hồi phiên HTTP để máy khách không dùng lại cookie cũ.
  if (locked) disconnectUserSockets(userId);
  return { id: userId, is_locked: locked };
}

// ---- A05 danh mục (F38) ----
async function listCategories() {
  const rows = await db.query(
    `SELECT c.id, c.name, c.slug, c.is_active, c.sort_order, COUNT(e.id) AS event_count
       FROM categories c LEFT JOIN events e ON e.category_id = c.id
      GROUP BY c.id ORDER BY c.sort_order, c.name`,
  );
  return rows.map((c) => ({ ...c, is_active: Boolean(c.is_active), event_count: Number(c.event_count) }));
}

function categoryData({ name, slug, is_active, sort_order }) {
  return {
    name: name.trim(),
    slug: slugify(slug || name),
    is_active: is_active === undefined ? 1 : Number(Boolean(is_active)),
    sort_order: Number(sort_order) || 0,
  };
}

async function slugTaken(slug, exceptId = 0) {
  return Boolean(await db.one('SELECT id FROM categories WHERE slug = ? AND id <> ?', [slug, exceptId]));
}
const slugConflict = () =>
  new AppError('CONFLICT', 'Đường dẫn (slug) đã được danh mục khác dùng', 409, [
    { field: 'slug', message: 'Slug đã tồn tại' },
  ]);

/** So tên theo collation của bảng: không phân biệt hoa thường và dấu, khớp uq_cat_name. */
async function assertNameFree(name, exceptId = 0) {
  if (await db.one('SELECT id FROM categories WHERE name = ? AND id <> ?', [name, exceptId])) {
    throw new AppError('CONFLICT', 'Đã có danh mục tên này', 409, [{ field: 'name', message: 'Tên đã tồn tại' }]);
  }
}

async function createCategory(adminId, input) {
  const d = categoryData(input);
  await assertNameFree(d.name);
  if (await slugTaken(d.slug)) throw slugConflict();
  const { insertId } = await db.query(
    'INSERT INTO categories (name, slug, is_active, sort_order) VALUES (?, ?, ?, ?)',
    [d.name, d.slug, d.is_active, d.sort_order],
  );
  await audit(adminId, 'category.create', 'category', insertId, d);
  scheduleReindex();
  return { id: insertId, ...d, is_active: Boolean(d.is_active) };
}

async function updateCategory(adminId, id, input) {
  if (!(await db.one('SELECT id FROM categories WHERE id = ?', [id])))
    throw AppError.notFound('Không tìm thấy danh mục');
  const d = categoryData(input);
  await assertNameFree(d.name, id);
  if (await slugTaken(d.slug, id)) throw slugConflict();
  await db.query('UPDATE categories SET name = ?, slug = ?, is_active = ?, sort_order = ? WHERE id = ?', [
    d.name,
    d.slug,
    d.is_active,
    d.sort_order,
    id,
  ]);
  await audit(adminId, 'category.update', 'category', id, d);
  scheduleReindex();
  return { id, ...d, is_active: Boolean(d.is_active) };
}

/** Chỉ xoá được danh mục chưa có sự kiện nào; còn sự kiện thì ẩn (is_active = 0). */
async function deleteCategory(adminId, id) {
  const c = await db.one(
    'SELECT c.id, c.name, (SELECT COUNT(*) FROM events e WHERE e.category_id = c.id) AS n FROM categories c WHERE c.id = ?',
    [id],
  );
  if (!c) throw AppError.notFound('Không tìm thấy danh mục');
  if (Number(c.n) > 0) throw new AppError('CONFLICT', `Danh mục đang có ${c.n} sự kiện, chỉ có thể ẩn`, 409);
  await db.query('DELETE FROM categories WHERE id = ?', [id]);
  await audit(adminId, 'category.delete', 'category', id, { name: c.name });
  return { id };
}

// ---- A06 bình luận bị báo cáo (F39) ----
const REPORT_STATUSES = ['open', 'hidden', 'kept'];

async function listReports({ status }, paging) {
  const st = status || 'open';
  const [items, total] = await Promise.all([
    db.query(
      `SELECT vc.id, vc.content, vc.at_seconds, vc.is_hidden, vc.created_at, u.full_name AS user_name, u.email AS user_email,
              v.id AS video_id, v.title AS video_title, COUNT(cr.id) AS report_count, MAX(cr.created_at) AS last_reported_at,
              SUBSTRING(GROUP_CONCAT(DISTINCT cr.reason ORDER BY cr.created_at DESC SEPARATOR ' | '), 1, 600) AS reasons
         FROM comment_reports cr
         JOIN video_comments vc ON vc.id = cr.comment_id
         JOIN users u ON u.id = vc.user_id
         JOIN videos v ON v.id = vc.video_id
        WHERE cr.status = ?
        GROUP BY vc.id ORDER BY report_count DESC, last_reported_at DESC LIMIT ? OFFSET ?`,
      [st, paging.limit, paging.offset],
    ),
    db.one('SELECT COUNT(DISTINCT comment_id) AS n FROM comment_reports WHERE status = ?', [st]),
  ]);
  return {
    items: items.map((r) => ({ ...r, is_hidden: Boolean(r.is_hidden), report_count: Number(r.report_count) })),
    meta: buildMeta(paging, Number(total.n)),
  };
}

/** hide → ẩn bình luận; keep → giữ (bỏ ẩn nếu đã ẩn). Mọi báo cáo của bình luận chuyển theo quyết định mới nhất. */
async function moderateComment(adminId, commentId, { action }) {
  const c = await db.one('SELECT id FROM video_comments WHERE id = ?', [commentId]);
  if (!c) throw AppError.notFound('Không tìm thấy bình luận');
  const hide = action === 'hide';
  await db.tx(async (conn) => {
    await conn.query('UPDATE video_comments SET is_hidden = ? WHERE id = ?', [hide ? 1 : 0, commentId]);
    await conn.query('UPDATE comment_reports SET status = ? WHERE comment_id = ?', [
      hide ? 'hidden' : 'kept',
      commentId,
    ]);
    await audit(adminId, hide ? 'comment.hide' : 'comment.keep', 'comment', commentId, null, conn);
  });
  return { id: commentId, is_hidden: hide };
}

// ---- A08 kho tri thức (F41) ----
async function listKb({ q }, paging) {
  const kw = q || '';
  const where = "(? = '' OR k.title LIKE ? OR k.content LIKE ?)";
  const params = [kw, `%${kw}%`, `%${kw}%`];
  const [items, total] = await Promise.all([
    db.query(
      'SELECT k.id, k.title, k.content, k.is_active, k.embedding IS NOT NULL AS has_embedding, k.updated_at, ' +
        'u.full_name AS updated_by_name FROM kb_documents k LEFT JOIN users u ON u.id = k.updated_by WHERE ' +
        where +
        ' ORDER BY k.updated_at DESC, k.id DESC LIMIT ? OFFSET ?',
      [...params, paging.limit, paging.offset],
    ),
    db.one('SELECT COUNT(*) AS n FROM kb_documents k WHERE ' + where, params),
  ]);
  return {
    items: items.map((k) => ({ ...k, is_active: Boolean(k.is_active), has_embedding: Boolean(k.has_embedding) })),
    meta: buildMeta(paging, Number(total.n)),
  };
}

/**
 * Embedding chạy nền sau khi lưu (ai-service có thể tắt): lỗi thì để embedding NULL,
 * agent vẫn tìm được bằng FULLTEXT ft_kb.
 */
function embedKbLater(id, text, userId) {
  setImmediate(async () => {
    try {
      const [vector] = await aiService.embed([text], { kind: 'passage', feature: 'AI02', userId });
      await db.query('UPDATE kb_documents SET embedding = ? WHERE id = ?', [JSON.stringify(vector), id]);
    } catch (err) {
      console.error('[kb] embedding lỗi, dùng FULLTEXT thay thế:', err.message);
    }
  });
}

const kbData = ({ title, content, is_active }) => ({
  title: title.trim(),
  content: content.trim(),
  is_active: is_active === undefined ? 1 : Number(Boolean(is_active)),
});

async function createKb(adminId, input) {
  const d = kbData(input);
  const { insertId } = await db.query(
    'INSERT INTO kb_documents (title, content, is_active, updated_by) VALUES (?, ?, ?, ?)',
    [d.title, d.content, d.is_active, adminId],
  );
  await audit(adminId, 'kb.create', 'kb', insertId, { title: d.title });
  embedKbLater(insertId, `${d.title}\n${d.content}`, adminId);
  return { id: insertId, ...d, is_active: Boolean(d.is_active) };
}

async function updateKb(adminId, id, input) {
  if (!(await db.one('SELECT id FROM kb_documents WHERE id = ?', [id]))) throw AppError.notFound('Không tìm thấy mục');
  const d = kbData(input);
  await db.query(
    'UPDATE kb_documents SET title = ?, content = ?, is_active = ?, embedding = NULL, updated_by = ? WHERE id = ?',
    [d.title, d.content, d.is_active, adminId, id],
  );
  await audit(adminId, 'kb.update', 'kb', id, { title: d.title });
  embedKbLater(id, `${d.title}\n${d.content}`, adminId);
  return { id, ...d, is_active: Boolean(d.is_active) };
}

async function deleteKb(adminId, id) {
  const k = await db.one('SELECT id, title FROM kb_documents WHERE id = ?', [id]);
  if (!k) throw AppError.notFound('Không tìm thấy mục');
  await db.query('DELETE FROM kb_documents WHERE id = ?', [id]);
  await audit(adminId, 'kb.delete', 'kb', id, { title: k.title });
  return { id };
}

// ---- A08 nhật ký AI (F41) ----
const AI_FEATURES = ['AI01', 'AI02', 'AI03', 'AI04', 'AI05'];

async function listAiLogs({ feature, status }, paging) {
  const ft = feature || '';
  const st = status || '';
  const where = "(? = '' OR l.feature = ?) AND (? = '' OR l.status = ?)";
  const params = [ft, ft, st, st];
  const [items, total, today] = await Promise.all([
    db.query(
      'SELECT l.id, l.feature, l.model, l.kind, l.input_summary, l.output_summary, l.latency_ms, l.status, ' +
        'l.error_message, l.created_at, u.email AS user_email FROM ai_logs l LEFT JOIN users u ON u.id = l.user_id WHERE ' +
        where +
        ' ORDER BY l.id DESC LIMIT ? OFFSET ?',
      [...params, paging.limit, paging.offset],
    ),
    db.one('SELECT COUNT(*) AS n FROM ai_logs l WHERE ' + where, params),
    db.one(
      "SELECT COUNT(*) AS n, SUM(status <> 'ok') AS errors, ROUND(AVG(latency_ms)) AS avg_ms FROM ai_logs WHERE created_at >= CURDATE()",
    ),
  ]);
  return {
    items,
    meta: buildMeta(paging, Number(total.n)),
    today: { n: Number(today.n), errors: Number(today.errors || 0), avgMs: Number(today.avg_ms || 0) },
  };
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
  listCategories,
  createCategory,
  updateCategory,
  deleteCategory,
  REPORT_STATUSES,
  listReports,
  moderateComment,
  listKb,
  createKb,
  updateKb,
  deleteKb,
  AI_FEATURES,
  listAiLogs,
  audit,
};
