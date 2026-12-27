// Nghiệp vụ khu ban tổ chức (P5.x). Mọi truy vấn lọc theo organizerId lấy từ session, không tin id gửi từ client.
const db = require('../../config/db');
const AppError = require('../../utils/AppError');
const dayjs = require('dayjs');
const upload = require('../../services/upload');
const { buildMeta } = require('../../utils/pagination');
const notify = require('../../services/notify');
const { slugify } = require('../users/users.service');
const { scheduleReindex } = require('../events/events.search');
const indexer = require('../../ai/rag/indexer');
const mailer = require('../../services/mailer');
const QRCode = require('qrcode');
const env = require('../../config/env');
const qaService = require('../qa/qa.service');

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
  const [statusRows, ticketRows, upcoming, calendar] = await Promise.all([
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
    db.one('SELECT CURDATE() AS today'),
  ]);

  const counts = Object.fromEntries(STATUS_KEYS.map((k) => [k, 0]));
  statusRows.forEach((r) => {
    counts[r.status] = Number(r.n);
  });
  const total = Object.values(counts).reduce((a, b) => a + b, 0);

  const byDay = Object.fromEntries(ticketRows.map((r) => [r.day, Number(r.n)]));
  const ticketsWeek = [];
  // Dùng cùng ngày Việt Nam với truy vấn vé, kể cả khi Node chạy ở múi giờ khác.
  const today = dayjs(calendar.today);
  for (let i = 6; i >= 0; i -= 1) {
    const d = today.subtract(i, 'day');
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
  const params = [organizerId, status || '', status || '', q || '', q || ''];
  const [rows, totalRow] = await Promise.all([
    db.query(
      `SELECT e.id, e.title, e.slug, e.status, e.reject_reason, e.start_at, e.end_at, e.cover_url, e.updated_at,
              (SELECT COUNT(*) FROM ticket_types tt WHERE tt.event_id = e.id) AS ticket_type_count,
              (SELECT COUNT(*) FROM tickets t WHERE t.event_id = e.id AND t.status = 'valid') AS tickets_valid
         FROM events e
        WHERE e.organizer_id = ? AND (? = '' OR e.status = ?) AND (? = '' OR LOCATE(?, e.title) > 0)
        ORDER BY e.updated_at DESC, e.id DESC
        LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    db.one(
      `SELECT COUNT(*) AS n FROM events e
        WHERE e.organizer_id = ? AND (? = '' OR e.status = ?) AND (? = '' OR LOCATE(?, e.title) > 0)`,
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
    `SELECT e.id, e.status, e.start_at, e.end_at, e.description, e.start_at <= NOW() AS started,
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
  if (ev.started) details.push({ field: 'start_at', message: 'Thời gian bắt đầu đã qua' });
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

// ---- P5.03 (F22, F24, O02/O03): form tạo/sửa sự kiện 4 bước ----

const EDITABLE = ['draft', 'pending', 'rejected', 'published'];
const toDb = (v) => (v ? dayjs(v).format('YYYY-MM-DD HH:mm:ss') : null);
const fieldErr = (details) => new AppError('VALIDATION_ERROR', 'Dữ liệu chưa hợp lệ', 400, details);

/** Sự kiện của BTC còn sửa được (không phải ended/cancelled). */
async function getEditableEvent(organizerId, eventId) {
  const ev = await db.one('SELECT * FROM events WHERE id = ? AND organizer_id = ?', [eventId, organizerId]);
  if (!ev) throw AppError.notFound('Không tìm thấy sự kiện');
  if (!EDITABLE.includes(ev.status))
    throw new AppError('CONFLICT', 'Sự kiện đã kết thúc hoặc đã huỷ, không sửa được', 409);
  return ev;
}

/** Danh mục, địa điểm cho bước 1. */
async function getFormOptions() {
  const [categories, venues] = await Promise.all([
    db.query('SELECT id, name FROM categories WHERE is_active = 1 ORDER BY sort_order, name'),
    db.query('SELECT id, name, address FROM venues ORDER BY name'),
  ]);
  return { categories, venues };
}

/** Toàn bộ dữ liệu form sửa: sự kiện, phiên (kèm speaker_ids), loại vé, diễn giả của BTC. */
async function getEditor(organizerId, eventId) {
  const event = await getEditableEvent(organizerId, eventId);
  const [sessions, links, tickets, speakers] = await Promise.all([
    db.query(
      'SELECT id, title, description, start_at, end_at, room FROM event_sessions WHERE event_id = ? ORDER BY start_at, sort_order, id',
      [eventId],
    ),
    db.query(
      `SELECT ss.session_id, ss.speaker_id FROM session_speakers ss
         JOIN event_sessions es ON es.id = ss.session_id WHERE es.event_id = ?`,
      [eventId],
    ),
    db.query(
      `SELECT id, name, price, quantity, sold, max_per_user, sale_start_at, sale_end_at
         FROM ticket_types WHERE event_id = ? ORDER BY price, id`,
      [eventId],
    ),
    db.query('SELECT id, full_name, title FROM speakers WHERE organizer_id = ? ORDER BY full_name', [organizerId]),
  ]);
  sessions.forEach((se) => {
    se.speaker_ids = links.filter((l) => l.session_id === se.id).map((l) => l.speaker_id);
  });
  return { event, sessions, tickets, speakers };
}

async function checkInfoRefs(data) {
  const details = [];
  const cat = await db.one('SELECT id FROM categories WHERE id = ? AND is_active = 1', [data.category_id]);
  if (!cat) details.push({ field: 'category_id', message: 'Danh mục không tồn tại' });
  if (data.venue_id) {
    const v = await db.one('SELECT id FROM venues WHERE id = ?', [data.venue_id]);
    if (!v) details.push({ field: 'venue_id', message: 'Địa điểm không tồn tại' });
  }
  if (details.length) throw fieldErr(details);
}

function infoValues(data) {
  return [
    data.category_id,
    data.mode === 'online' ? null : data.venue_id || null,
    data.title,
    data.summary || null,
    data.description || null,
    data.mode,
    data.mode === 'offline' ? null : data.online_url || null,
    toDb(data.start_at),
    toDb(data.end_at),
  ];
}

async function uniqueSlug(title) {
  const base = slugify(title).slice(0, 200) || 'su-kien';
  for (let i = 0; i < 20; i += 1) {
    const slug = i === 0 ? base : `${base}-${i + 1}`;
    if (!(await db.one('SELECT id FROM events WHERE slug = ?', [slug]))) return slug;
  }
  return `${base}-${Date.now().toString(36)}`;
}

const assertFutureStart = (startAt) => {
  if (!dayjs(startAt).isAfter(dayjs())) {
    throw fieldErr([{ field: 'start_at', message: 'Giờ bắt đầu phải ở tương lai' }]);
  }
};

/** POST /api/organizer/events — bước 1 tạo sự kiện nháp. */
async function createEvent(organizerId, data) {
  assertFutureStart(data.start_at);
  await checkInfoRefs(data);
  const slug = await uniqueSlug(data.title);
  const r = await db.query(
    `INSERT INTO events (category_id, venue_id, title, summary, description, mode, online_url, start_at, end_at,
                         organizer_id, slug, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft')`,
    [...infoValues(data), organizerId, slug],
  );
  return getEditor(organizerId, r.insertId);
}

/**
 * Đổi giờ sự kiện: các phiên phải vẫn nằm trong giờ mới. Còn vừa thì giữ nguyên; không vừa thì dời cả lịch trình theo
 * giờ bắt đầu mới (dời sự kiện sang tuần sau thì các phiên cũng sang tuần sau). Vẫn không vừa thì từ chối.
 * Trả danh sách phiên cần đổi giờ.
 */
function fitSessions(sessions, ev, data) {
  const [start, end] = [dayjs(data.start_at), dayjs(data.end_at)];
  const outside = (s) => s.start.isBefore(start) || s.end.isAfter(end);
  const current = sessions.map((s) => ({ ...s, start: dayjs(s.start_at), end: dayjs(s.end_at) }));
  if (!current.some(outside)) return [];
  const shift = start.diff(dayjs(ev.start_at));
  const moved = current.map((s) => ({ ...s, start: s.start.add(shift, 'ms'), end: s.end.add(shift, 'ms') }));
  const bad = moved.find(outside);
  if (bad) {
    const message = `Phiên "${bad.title}" không còn nằm trong giờ mới của sự kiện. Sửa lịch trình ở bước 2 trước.`;
    throw fieldErr([{ field: 'end_at', message }]);
  }
  return moved;
}

/** Bước 1 khi sửa. Sự kiện đã công bố đổi giờ → báo người có vé (F22). */
async function saveInfo(organizerId, ev, data) {
  if (!dayjs(ev.start_at).isSame(dayjs(data.start_at), 'minute')) assertFutureStart(data.start_at);
  await checkInfoRefs(data);
  await db.tx(async (conn) => {
    const sessions = await db.query(
      'SELECT id, title, start_at, end_at FROM event_sessions WHERE event_id = ? ORDER BY start_at, id FOR UPDATE',
      [ev.id],
      conn,
    );
    const moved = fitSessions(sessions, ev, data);
    // Sự kiện trước, phiên sau: trigger trg_sessions_bu so phiên với giờ mới của sự kiện.
    await conn.query(
      `UPDATE events SET category_id = ?, venue_id = ?, title = ?, summary = ?, description = ?, mode = ?,
              online_url = ?, start_at = ?, end_at = ?
        WHERE id = ? AND organizer_id = ?`,
      [...infoValues(data), ev.id, organizerId],
    );
    for (const s of moved) {
      await conn.query('UPDATE event_sessions SET start_at = ?, end_at = ? WHERE id = ?', [
        toDb(s.start),
        toDb(s.end),
        s.id,
      ]);
    }
  });
  if (ev.status !== 'published') return;
  const timeChanged =
    !dayjs(ev.start_at).isSame(dayjs(data.start_at), 'minute') ||
    !dayjs(ev.end_at).isSame(dayjs(data.end_at), 'minute');
  if (timeChanged) {
    const holders = await db.query("SELECT DISTINCT user_id FROM tickets WHERE event_id = ? AND status = 'valid'", [
      ev.id,
    ]);
    await notify.sendMany(
      holders.map((h) => h.user_id),
      {
        type: 'event_changed',
        title: `Đổi giờ: ${data.title}`,
        body: `Sự kiện chuyển sang ${dayjs(data.start_at).format('HH:mm DD/MM/YYYY')}.`,
        link: `/events/${ev.slug}`,
      },
    );
  }
  scheduleReindex();
}

/** Kiểm tra trước khi ghi để mã đã xoá hoặc thuộc sự kiện khác không bị coi là dòng mới. */
function checkRowIds(rows, existing, group, key = 'id') {
  const ids = new Set();
  const details = [];
  rows.forEach((row, i) => {
    const id = row[key];
    if (key === 'id' && (id === undefined || id === null || id === '')) return;
    const field = `${group}[${i}].${key}`;
    if (!existing.has(id)) {
      details.push({ field, message: 'Mục này không còn trong sự kiện. Hãy tải lại trang.' });
    } else if (ids.has(id)) {
      details.push({ field, message: 'Mã bị lặp trong danh sách. Hãy kiểm tra lại.' });
    }
    ids.add(id);
  });
  if (details.length) throw fieldErr(details);
  return ids;
}

/** Bước 2: thay toàn bộ lịch trình (phiên có id thì sửa, không id thì thêm, thiếu thì xoá). */
async function saveSessions(ev, sessions) {
  const evStart = dayjs(ev.start_at);
  const evEnd = dayjs(ev.end_at);
  const details = [];
  sessions.forEach((se, i) => {
    const st = dayjs(se.start_at);
    const en = dayjs(se.end_at);
    if (!en.isAfter(st)) details.push({ field: `sessions[${i}].end_at`, message: 'Giờ kết thúc phải sau giờ bắt đầu' });
    if (st.isBefore(evStart) || en.isAfter(evEnd)) {
      details.push({ field: `sessions[${i}].start_at`, message: 'Phiên phải nằm trong thời gian sự kiện' });
    }
  });
  if (details.length) throw fieldErr(details);

  await db.tx(async (conn) => {
    const existing = await db.query('SELECT id FROM event_sessions WHERE event_id = ? FOR UPDATE', [ev.id], conn);
    const ids = new Set(existing.map((r) => r.id));
    const keep = checkRowIds(sessions, ids, 'sessions');
    for (const [i, se] of sessions.entries()) {
      const vals = [se.title, se.description || null, toDb(se.start_at), toDb(se.end_at), se.room || null, i];
      if (se.id) {
        await conn.query(
          'UPDATE event_sessions SET title = ?, description = ?, start_at = ?, end_at = ?, room = ?, sort_order = ? WHERE id = ?',
          [...vals, se.id],
        );
      } else {
        await conn.query(
          'INSERT INTO event_sessions (title, description, start_at, end_at, room, sort_order, event_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [...vals, ev.id],
        );
      }
    }
    const remove = [...ids].filter((id) => !keep.has(id));
    if (remove.length) await conn.query('DELETE FROM event_sessions WHERE event_id = ? AND id IN (?)', [ev.id, remove]);
  });
}

/** Bước 3: gắn diễn giả (của chính BTC) vào phiên của sự kiện. */
async function saveSpeakers(organizerId, ev, assignments) {
  if (!assignments.length) return;
  await db.tx(async (conn) => {
    const sessions = await db.query('SELECT id FROM event_sessions WHERE event_id = ? FOR UPDATE', [ev.id], conn);
    const ids = new Set(sessions.map((s) => s.id));
    const selected = checkRowIds(assignments, ids, 'assignments', 'session_id');
    const requested = [...new Set(assignments.flatMap((a) => a.speaker_ids))];
    const speakers = requested.length
      ? await db.query(
          'SELECT id FROM speakers WHERE organizer_id = ? AND id IN (?) FOR SHARE',
          [organizerId, requested],
          conn,
        )
      : [];
    const speakerIds = new Set(speakers.map((s) => s.id));
    const details = [];
    const pairs = [];
    assignments.forEach((a, i) => {
      if (a.speaker_ids.some((id) => !speakerIds.has(id))) {
        details.push({ field: `assignments[${i}].speaker_ids`, message: 'Diễn giả không thuộc ban tổ chức' });
      }
      for (const id of new Set(a.speaker_ids)) pairs.push([a.session_id, id]);
    });
    if (details.length) throw fieldErr(details);

    // Chỉ gỡ diễn giả của phiên được gửi lên, kể cả khi người dùng bỏ chọn tất cả ở phiên đó.
    await db.query('DELETE FROM session_speakers WHERE session_id IN (?)', [[...selected]], conn);
    if (pairs.length) await conn.query('INSERT INTO session_speakers (session_id, speaker_id) VALUES ?', [pairs]);
  });
}

/** Bước 4 (F24): loại vé. Không giảm số lượng dưới số đã bán; loại đã bán không xoá, không đổi giá. */
async function saveTickets(ev, tickets) {
  await db.tx(async (conn) => {
    const [existing] = await conn.query(
      `SELECT tt.id, tt.name, tt.price, tt.sold,
              EXISTS (SELECT 1 FROM order_items oi WHERE oi.ticket_type_id = tt.id) AS has_orders
         FROM ticket_types tt WHERE tt.event_id = ? FOR UPDATE`,
      [ev.id],
    );
    const byId = new Map(existing.map((r) => [r.id, r]));
    const details = [];
    const keep = checkRowIds(tickets, byId, 'tickets');
    tickets.forEach((t, i) => {
      if (t.sale_start_at && t.sale_end_at && !dayjs(t.sale_end_at).isAfter(dayjs(t.sale_start_at))) {
        details.push({ field: `tickets[${i}].sale_end_at`, message: 'Hạn mở bán phải sau thời điểm mở bán' });
      } else if (t.sale_end_at && dayjs(t.sale_end_at).isAfter(dayjs(ev.end_at))) {
        details.push({ field: `tickets[${i}].sale_end_at`, message: 'Hạn mở bán phải trước khi sự kiện kết thúc' });
      }
      const old = t.id ? byId.get(t.id) : null;
      if (!old) return;
      if (t.quantity < old.sold) {
        details.push({ field: `tickets[${i}].quantity`, message: `Không được nhỏ hơn số đã bán (${old.sold})` });
      }
      if (old.sold > 0 && t.price !== old.price) {
        details.push({ field: `tickets[${i}].price`, message: 'Loại vé đã bán, không đổi giá được' });
      }
    });
    existing
      .filter((r) => !keep.has(r.id) && (r.sold > 0 || r.has_orders))
      .forEach((r) =>
        details.push({ field: 'tickets', message: `Loại vé "${r.name}" đã có người mua, không xoá được` }),
      );
    if (details.length) throw fieldErr(details);

    // Xoá loại bỏ đi và đặt tên tạm cho loại đổi tên trước, để đổi tên cho nhau (A ↔ B) không bị báo trùng tên.
    const remove = existing.filter((r) => !keep.has(r.id)).map((r) => r.id);
    if (remove.length) await conn.query('DELETE FROM ticket_types WHERE event_id = ? AND id IN (?)', [ev.id, remove]);
    for (const t of tickets) {
      if (t.id && byId.get(t.id).name !== t.name) {
        await conn.query("UPDATE ticket_types SET name = CONCAT('#tam-', id) WHERE id = ?", [t.id]);
      }
    }
    for (const [i, t] of tickets.entries()) {
      const vals = [t.name, t.price, t.quantity, t.max_per_user, toDb(t.sale_start_at), toDb(t.sale_end_at)];
      const sql = t.id
        ? 'UPDATE ticket_types SET name = ?, price = ?, quantity = ?, max_per_user = ?, sale_start_at = ?, sale_end_at = ? WHERE id = ?'
        : 'INSERT INTO ticket_types (name, price, quantity, max_per_user, sale_start_at, sale_end_at, event_id) VALUES (?, ?, ?, ?, ?, ?, ?)';
      try {
        await conn.query(sql, [...vals, t.id || ev.id]);
      } catch (err) {
        if (err.code !== 'ER_DUP_ENTRY') throw err;
        throw fieldErr([
          { field: `tickets[${i}].name`, message: 'Sự kiện đã có loại vé tên này (không phân biệt hoa thường, dấu)' },
        ]);
      }
    }
  });
}

/** PUT /api/organizer/events/:id — lưu một bước, trả lại dữ liệu form. */
async function updateEvent(organizerId, eventId, body) {
  const ev = await getEditableEvent(organizerId, eventId);
  if (body.step === 'info') await saveInfo(organizerId, ev, body);
  else if (body.step === 'sessions') await saveSessions(ev, body.sessions || []);
  else if (body.step === 'speakers') await saveSpeakers(organizerId, ev, body.assignments || []);
  else if (body.step === 'tickets') await saveTickets(ev, body.tickets || []);
  if (ev.status === 'published' && body.step !== 'info') scheduleReindex();
  return getEditor(organizerId, eventId);
}

/** Ảnh bìa (bước 1): tải lên Cloudinary rồi gán cover_url. */
async function updateCover(organizerId, eventId, file) {
  await getEditableEvent(organizerId, eventId);
  if (!file) throw fieldErr([{ field: 'cover', message: 'Chọn một ảnh để tải lên' }]);
  const { url } = await upload.uploadImage(file.buffer, { folder: 'covers' });
  await db.query('UPDATE events SET cover_url = ? WHERE id = ? AND organizer_id = ?', [url, eventId, organizerId]);
  return { cover_url: url };
}

// ---- P5.05 (F23, O04): diễn giả của ban tổ chức ----

const SPEAKER_SELECT = `SELECT s.id, s.full_name, s.title, s.bio, s.avatar_url,
       (SELECT COUNT(*) FROM session_speakers ss WHERE ss.speaker_id = s.id) AS session_count
  FROM speakers s WHERE s.organizer_id = ?`;
const toSpeaker = (r) => ({ ...r, session_count: Number(r.session_count) });

async function listSpeakers(organizerId) {
  const rows = await db.query(SPEAKER_SELECT + ' ORDER BY s.full_name', [organizerId]);
  return rows.map(toSpeaker);
}

async function getSpeaker(organizerId, speakerId) {
  const row = await db.one(SPEAKER_SELECT + ' AND s.id = ?', [organizerId, speakerId]);
  if (!row) throw AppError.notFound('Không tìm thấy diễn giả');
  return toSpeaker(row);
}

async function createSpeaker(organizerId, { full_name, title, bio }) {
  const r = await db.query('INSERT INTO speakers (organizer_id, full_name, title, bio) VALUES (?, ?, ?, ?)', [
    organizerId,
    full_name,
    title || null,
    bio || null,
  ]);
  return getSpeaker(organizerId, r.insertId);
}

async function updateSpeaker(organizerId, speakerId, { full_name, title, bio }) {
  await getSpeaker(organizerId, speakerId);
  await db.query('UPDATE speakers SET full_name = ?, title = ?, bio = ? WHERE id = ? AND organizer_id = ?', [
    full_name,
    title || null,
    bio || null,
    speakerId,
    organizerId,
  ]);
  scheduleReindex();
  return getSpeaker(organizerId, speakerId);
}

/** Xoá diễn giả: session_speakers tự xoá theo (ON DELETE CASCADE). */
async function deleteSpeaker(organizerId, speakerId) {
  await getSpeaker(organizerId, speakerId);
  await db.query('DELETE FROM speakers WHERE id = ? AND organizer_id = ?', [speakerId, organizerId]);
  scheduleReindex();
  return { deleted: true };
}

async function updateSpeakerAvatar(organizerId, speakerId, file) {
  await getSpeaker(organizerId, speakerId);
  if (!file) throw fieldErr([{ field: 'avatar', message: 'Chọn một ảnh để tải lên' }]);
  const { url } = await upload.uploadImage(file.buffer, { folder: 'speakers' });
  await db.query('UPDATE speakers SET avatar_url = ? WHERE id = ? AND organizer_id = ?', [url, speakerId, organizerId]);
  return getSpeaker(organizerId, speakerId);
}

// ---- P5.06 (F25, O05): người đăng ký + xuất CSV ----

// SQL cố định; bộ lọc rỗng tự bỏ qua. checked: '' | 'yes' | 'no'.
const ATTENDEE_FROM = `FROM tickets t
  JOIN users u ON u.id = t.user_id
  JOIN ticket_types tt ON tt.id = t.ticket_type_id
  LEFT JOIN checkins c ON c.ticket_id = t.id
 WHERE t.event_id = ? AND t.status IN ('valid', 'refund_pending')
   AND (? = '' OR LOCATE(?, u.full_name) > 0 OR LOCATE(?, u.email) > 0)
   AND (? = 0 OR t.ticket_type_id = ?)
   AND (? = '' OR (? = 'yes' AND c.id IS NOT NULL) OR (? = 'no' AND c.id IS NULL))`;

function attendeeParams(eventId, { q = '', ticket_type_id = 0, checked = '' }) {
  // Tìm chuỗi nguyên văn, kể cả khi địa chỉ email chứa "_" hoặc "%".
  const tt = Number(ticket_type_id) || 0;
  return [eventId, q, q, q, tt, tt, checked, checked, checked];
}

const ATTENDEE_COLS = `SELECT t.id AS ticket_id, u.full_name, u.email, u.phone, tt.name AS ticket_type, t.status,
       t.issued_at, c.checked_in_at, c.method AS checkin_method `;

async function listAttendees(organizerId, eventId, filters, paging, { errors, exportCsv } = {}) {
  const event = await getOwnEvent(organizerId, eventId);
  const ticketTypes = await db.query('SELECT id, name FROM ticket_types WHERE event_id = ? ORDER BY price, id', [
    eventId,
  ]);
  if (filters.ticket_type_id && !ticketTypes.some((t) => t.id === Number(filters.ticket_type_id))) {
    errors = { ...errors, ticket_type_id: 'Loại vé không thuộc sự kiện này' };
  }
  // Không bỏ qua bộ lọc sai rồi hiển thị hoặc tải xuống toàn bộ người đăng ký.
  if (errors) return { event, ticketTypes, errors };
  const params = attendeeParams(eventId, filters);
  if (exportCsv) return exportAttendeesCsv(event, params);
  const [items, totalRow, summary] = await Promise.all([
    db.query(ATTENDEE_COLS + ATTENDEE_FROM + ' ORDER BY t.issued_at DESC, t.id DESC LIMIT ? OFFSET ?', [
      ...params,
      paging.limit,
      paging.offset,
    ]),
    db.one('SELECT COUNT(*) AS n ' + ATTENDEE_FROM, params),
    db.one(
      `SELECT COUNT(*) AS total, COUNT(c.id) AS checked_in
         FROM tickets t LEFT JOIN checkins c ON c.ticket_id = t.id
        WHERE t.event_id = ? AND t.status = 'valid'`,
      [eventId],
    ),
  ]);
  return {
    event,
    errors: null,
    items,
    ticketTypes,
    summary: { total: Number(summary.total), checked_in: Number(summary.checked_in) },
    meta: buildMeta(paging, Number(totalRow.n)),
  };
}

// Chặn CSV/formula injection: ô bắt đầu bằng = + - @ (hoặc tab, CR) được thêm dấu ' phía trước.
function csvCell(v) {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV UTF-8 có BOM (Excel đọc đúng tiếng Việt), theo cùng bộ lọc với bảng. */
async function exportAttendeesCsv(event, params) {
  const rows = await db.query(ATTENDEE_COLS + ATTENDEE_FROM + ' ORDER BY t.issued_at DESC, t.id DESC', params);
  const fmt = (v) => (v ? dayjs(v).format('YYYY-MM-DD HH:mm') : '');
  const lines = [
    ['Mã vé', 'Họ tên', 'Email', 'Điện thoại', 'Loại vé', 'Trạng thái vé', 'Ngày đăng ký', 'Check-in lúc'],
    ...rows.map((r) => [
      r.ticket_id,
      r.full_name,
      r.email,
      r.phone,
      r.ticket_type,
      r.status === 'valid' ? 'Hợp lệ' : 'Chờ hoàn tiền',
      fmt(r.issued_at),
      fmt(r.checked_in_at),
    ]),
  ];
  const csv = '\uFEFF' + lines.map((l) => l.map(csvCell).join(',')).join('\r\n') + '\r\n';
  return { filename: `nguoi-dang-ky-${event.id}-${dayjs().format('YYYYMMDD-HHmm')}.csv`, csv };
}

// ---- P5.07 (F26, O06): check-in ----

/** Số liệu cho màn hình check-in. */
async function getCheckinInfo(organizerId, eventId) {
  const event = await getOwnEvent(organizerId, eventId);
  const c = await db.one(
    `SELECT (SELECT COUNT(*) FROM checkins WHERE event_id = ?) AS checked_in_count,
            (SELECT COUNT(*) FROM tickets WHERE event_id = ? AND status = 'valid') AS total`,
    [eventId, eventId],
  );
  return { event, checked_in_count: Number(c.checked_in_count), total: Number(c.total) };
}

/**
 * POST /api/organizer/checkin. Quét QR gửi đủ 64 ký tự; nhập tay gửi mã ngắn (16 ký tự đầu, hiện trên trang vé)
 * Chỉ dùng mã ngắn khi khớp duy nhất một vé của sự kiện. Procedure kiểm tra lại vé trước khi ghi.
 */
async function checkin(staffUserId, organizerId, { event_id, qr_token, method }) {
  await getOwnEvent(organizerId, event_id);
  let token = qr_token.toLowerCase();
  if (token.length < 64) {
    const rows = await db.query('SELECT qr_token FROM tickets WHERE event_id = ? AND qr_token LIKE ? LIMIT 2', [
      event_id,
      `${token}%`,
    ]);
    if (!rows.length) throw AppError.notFound('Không tìm thấy mã vé trong sự kiện này.');
    if (rows.length > 1) throw AppError.conflict('Mã ngắn trùng nhiều vé. Hãy nhập thêm ký tự hoặc quét mã QR.');
    token = rows[0].qr_token;
  }
  try {
    const [rows] = await db.callProc('sp_checkin_ticket', [event_id, token, staffUserId, method]);
    const r = rows[0];
    return { ...r, checked_in_count: Number(r.checked_in_count), total: Number(r.total) };
  } catch (err) {
    if (err instanceof AppError && err.code === 'CONFLICT') {
      const who = await db.one(
        'SELECT u.full_name FROM tickets t JOIN users u ON u.id = t.user_id WHERE t.event_id = ? AND t.qr_token = ?',
        [event_id, token],
      );
      if (who) err.message = `${err.message} — ${who.full_name}`;
    }
    throw err;
  }
}

// ---- P5.08 (F28, O08): video của sự kiện ----

const VIDEO_SELECT = `SELECT v.id, v.event_id, v.session_id, v.title, v.description, v.cloudinary_public_id, v.thumbnail_url,
       v.duration_seconds, v.visibility, v.price, v.is_hidden, v.created_at, es.title AS session_title,
       (SELECT COUNT(*) FROM video_views vv WHERE vv.video_id = v.id) AS view_count
  FROM videos v
  JOIN events e ON e.id = v.event_id
  LEFT JOIN event_sessions es ON es.id = v.session_id
 WHERE e.organizer_id = ?`;

async function loadChapters(videoIds) {
  if (!videoIds.length) return new Map();
  const rows = await db.query(
    'SELECT video_id, start_seconds, title FROM video_chapters WHERE video_id IN (?) ORDER BY start_seconds',
    [videoIds],
  );
  const map = new Map();
  rows.forEach((r) => {
    if (!map.has(r.video_id)) map.set(r.video_id, []);
    map.get(r.video_id).push({ start_seconds: r.start_seconds, title: r.title });
  });
  return map;
}

const toVideo = (v, chapters) => ({
  ...v,
  is_hidden: Boolean(v.is_hidden),
  view_count: Number(v.view_count),
  chapters: chapters.get(v.id) || [],
});

async function getOwnVideo(organizerId, videoId) {
  const v = await db.one(VIDEO_SELECT + ' AND v.id = ?', [organizerId, videoId]);
  if (!v) throw AppError.notFound('Không tìm thấy video');
  return toVideo(v, await loadChapters([v.id]));
}

/** Trang O08: video + phiên của sự kiện. */
async function listEventVideos(organizerId, eventId) {
  const event = await getOwnEvent(organizerId, eventId);
  const [rows, sessions] = await Promise.all([
    db.query(VIDEO_SELECT + ' AND v.event_id = ? ORDER BY v.created_at DESC, v.id DESC', [organizerId, eventId]),
    db.query('SELECT id, title FROM event_sessions WHERE event_id = ? ORDER BY start_at, sort_order', [eventId]),
  ]);
  const chapters = await loadChapters(rows.map((r) => r.id));
  return { event, sessions, videos: rows.map((r) => toVideo(r, chapters)), uploadReady: upload.configured() };
}

async function checkSession(eventId, sessionId) {
  if (!sessionId) return null;
  const s = await db.one('SELECT id FROM event_sessions WHERE id = ? AND event_id = ?', [sessionId, eventId]);
  if (!s) throw fieldErr([{ field: 'session_id', message: 'Phiên không thuộc sự kiện' }]);
  return sessionId;
}

/** POST /api/organizer/events/:id/videos — lưu video vừa tải lên Cloudinary (bằng chữ ký của P6.03). */
async function createVideo(organizerId, eventId, data) {
  await getOwnEvent(organizerId, eventId);
  // Chỉ nhận public_id nằm trong thư mục đã ký cho sự kiện này (không cho gắn video của nơi khác)
  const prefix = upload.videoFolder(eventId) + '/';
  const parts = data.cloudinary_public_id.slice(prefix.length).split('/');
  if (!data.cloudinary_public_id.startsWith(prefix) || parts.some((part) => !part || part === '.' || part === '..')) {
    throw fieldErr([{ field: 'cloudinary_public_id', message: 'Video không thuộc thư mục tải lên của sự kiện' }]);
  }
  const sessionId = await checkSession(eventId, data.session_id);
  const price = data.visibility === 'paid' ? data.price : 0;
  const r = await db.query(
    `INSERT INTO videos (event_id, session_id, title, description, cloudinary_public_id, thumbnail_url,
                         duration_seconds, visibility, price)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      eventId,
      sessionId,
      data.title,
      data.description || null,
      data.cloudinary_public_id,
      upload.videoThumbnail(data.cloudinary_public_id),
      data.duration_seconds,
      data.visibility,
      price,
    ],
  );
  scheduleReindex();
  return getOwnVideo(organizerId, r.insertId);
}

/** PUT /api/organizer/videos/:id — sửa thông tin, quyền xem, ẩn/hiện, chương (thay toàn bộ). */
async function updateVideo(organizerId, videoId, data) {
  const v = await getOwnVideo(organizerId, videoId);
  const has = (k) => Object.prototype.hasOwnProperty.call(data, k);
  const next = {
    title: has('title') ? data.title : v.title,
    description: has('description') ? data.description || null : v.description,
    session_id: has('session_id') ? await checkSession(v.event_id, data.session_id) : v.session_id,
    visibility: has('visibility') ? data.visibility : v.visibility,
    is_hidden: has('is_hidden') ? Boolean(data.is_hidden) : v.is_hidden,
  };
  next.price = next.visibility === 'paid' ? (has('price') ? data.price : v.price) : 0;
  if (next.visibility === 'paid' && !(next.price >= 1000)) {
    throw fieldErr([{ field: 'price', message: 'Giá video trả phí từ 1.000 ₫' }]);
  }
  if (has('chapters')) {
    const bad = data.chapters.findIndex((c) => v.duration_seconds > 0 && c.start_seconds >= v.duration_seconds);
    if (bad >= 0) throw fieldErr([{ field: `chapters[${bad}].start_seconds`, message: 'Mốc vượt quá độ dài video' }]);
    const starts = new Set(data.chapters.map((c) => c.start_seconds));
    if (starts.size !== data.chapters.length) {
      throw fieldErr([{ field: 'chapters', message: 'Mỗi chương cần một mốc thời gian khác nhau' }]);
    }
  }
  await db.tx(async (conn) => {
    await conn.query(
      `UPDATE videos SET title = ?, description = ?, session_id = ?, visibility = ?, price = ?, is_hidden = ?
        WHERE id = ?`,
      [next.title, next.description, next.session_id, next.visibility, next.price, next.is_hidden ? 1 : 0, videoId],
    );
    if (has('chapters')) {
      await conn.query('DELETE FROM video_chapters WHERE video_id = ?', [videoId]);
      const rows = [...data.chapters]
        .sort((a, b) => a.start_seconds - b.start_seconds)
        .map((c) => [videoId, c.start_seconds, c.title]);
      if (rows.length) await conn.query('INSERT INTO video_chapters (video_id, start_seconds, title) VALUES ?', [rows]);
    }
  });
  scheduleReindex();
  return getOwnVideo(organizerId, videoId);
}

// ---- P5.09 (F29, O09): tài liệu cho trợ lý (AI03) ----

async function listDocuments(organizerId, eventId) {
  const event = await getOwnEvent(organizerId, eventId);
  const documents = await db.query(
    `SELECT d.id, d.title, d.mime_type, d.page_count, d.status, d.error_message, d.created_at,
            (SELECT COUNT(*) FROM document_chunks c WHERE c.document_id = d.id) AS chunk_count
       FROM event_documents d WHERE d.event_id = ? ORDER BY d.created_at DESC, d.id DESC`,
    [eventId],
  );
  return { event, documents: documents.map((d) => ({ ...d, chunk_count: Number(d.chunk_count) })) };
}

/**
 * POST /api/organizer/events/:id/documents: lưu tệp lên Cloudinary, tạo bản ghi 'processing' rồi lập chỉ mục chạy nền
 * (indexer của P1.08 tự chuyển 'ready'/'failed'). Trả ngay { id, status } để trang tự làm mới trạng thái.
 */
async function uploadDocument(organizerId, userId, eventId, file) {
  await getOwnEvent(organizerId, eventId);
  if (!file) throw fieldErr([{ field: 'file', message: 'Chọn tệp PDF hoặc DOCX' }]);
  const { url } = await upload.uploadDocument(file.buffer, file.originalname);
  const title = (file.originalname || 'Tài liệu').replace(/\.[^.]+$/, '').slice(0, 200) || 'Tài liệu';
  const r = await db.query(
    `INSERT INTO event_documents (event_id, title, file_url, mime_type, status, uploaded_by)
     VALUES (?, ?, ?, ?, 'processing', ?)`,
    [eventId, title, url, file.mimetype, userId],
  );
  const id = r.insertId;
  const { buffer } = file;
  setImmediate(() => {
    indexer.indexDocument(id, buffer, { userId }).catch((err) => console.error('[AI03] index nền lỗi:', err.message));
  });
  return { id, status: 'processing' };
}

/** DELETE /api/organizer/documents/:id — xoá cả đoạn đã lập chỉ mục (document_chunks ON DELETE CASCADE). */
async function deleteDocument(organizerId, documentId) {
  const doc = await db.one(
    `SELECT d.id FROM event_documents d JOIN events e ON e.id = d.event_id
      WHERE d.id = ? AND e.organizer_id = ?`,
    [documentId, organizerId],
  );
  if (!doc) throw AppError.notFound('Không tìm thấy tài liệu');
  await db.query('DELETE FROM event_documents WHERE id = ?', [documentId]);
  return { deleted: true };
}

// ---- P5.11 (F31, O11): thống kê sự kiện ----

/** Số liệu cho 6 biểu đồ của một sự kiện. Không truyền eventId thì lấy sự kiện gần nhất đã bắt đầu
 * (có vé, check-in, phản hồi để xem); BTC chưa có sự kiện nào bắt đầu thì lấy sự kiện đầu danh sách. */
async function getStats(organizerId, eventId) {
  const events = await db.query(
    `SELECT id, title, start_at, status IN ('published', 'ended') AND start_at <= NOW() AS has_started
       FROM events WHERE organizer_id = ? AND status <> 'draft' ORDER BY start_at DESC`,
    [organizerId],
  );
  if (!events.length) return { events, event: null };
  const event = eventId ? events.find((e) => e.id === eventId) : events.find((e) => e.has_started) || events[0];
  if (!event) throw AppError.notFound('Không tìm thấy sự kiện');
  const id = event.id;

  const [daily, checkin, revenue, videoViews, feedback] = await Promise.all([
    db.query(
      `SELECT DATE_FORMAT(issued_at, '%Y-%m-%d') AS day, COUNT(*) AS n
         FROM tickets WHERE event_id = ? AND status IN ('valid', 'refund_pending')
        GROUP BY day ORDER BY day`,
      [id],
    ),
    db.one(
      `SELECT COUNT(*) AS total, COUNT(c.id) AS checked
         FROM tickets t LEFT JOIN checkins c ON c.ticket_id = t.id
        WHERE t.event_id = ? AND t.status = 'valid'`,
      [id],
    ),
    db.query(
      `SELECT tt.name, COALESCE(SUM(CASE WHEN o.status = 'paid' THEN oi.quantity * oi.unit_price END), 0) AS revenue,
              COALESCE(SUM(CASE WHEN o.status = 'paid' THEN oi.quantity END), 0) AS sold
         FROM ticket_types tt
         LEFT JOIN order_items oi ON oi.ticket_type_id = tt.id
         LEFT JOIN orders o ON o.id = oi.order_id
        WHERE tt.event_id = ?
        GROUP BY tt.id, tt.name ORDER BY tt.price, tt.id`,
      [id],
    ),
    db.query(
      `SELECT v.title, COUNT(vv.user_id) AS viewers
         FROM videos v LEFT JOIN video_views vv ON vv.video_id = v.id
        WHERE v.event_id = ? GROUP BY v.id, v.title ORDER BY viewers DESC, v.id LIMIT 10`,
      [id],
    ),
    db.query('SELECT rating, sentiment, COUNT(*) AS n FROM feedbacks WHERE event_id = ? GROUP BY rating, sentiment', [
      id,
    ]),
  ]);

  // Hai biểu đồ lấy cùng tập phản hồi, kể cả khi chưa phân tích hoặc đang cập nhật nhãn.
  const ratingCounts = [0, 0, 0, 0, 0];
  const sent = { positive: 0, neutral: 0, negative: 0, unlabeled: 0 };
  for (const row of feedback) {
    ratingCounts[row.rating - 1] += Number(row.n);
    sent[row.sentiment ?? 'unlabeled'] += Number(row.n);
  }
  const ratingTotal = ratingCounts.reduce((a, b) => a + b, 0);
  const ratingAvg = ratingTotal ? ratingCounts.reduce((a, n, i) => a + n * (i + 1), 0) / ratingTotal : 0;

  return {
    events,
    event,
    stats: {
      daily: daily.map((d) => ({ day: d.day, n: Number(d.n) })),
      checkin: { checked: Number(checkin.checked), total: Number(checkin.total) },
      revenue: revenue.map((r) => ({ name: r.name, revenue: Number(r.revenue), sold: Number(r.sold) })),
      videoViews: videoViews.map((v) => ({ title: v.title, viewers: Number(v.viewers) })),
      ratings: { counts: ratingCounts, total: ratingTotal, avg: Math.round(ratingAvg * 100) / 100 },
      sentiment: sent,
    },
  };
}

// ---- P5.12 (F31, O12, AI05): phản hồi lọc theo cảm xúc ----

/** Danh sách phản hồi + số đếm từng nhãn (counts tính trên cả sự kiện, không theo bộ lọc). */
async function listFeedback(organizerId, eventId, sentiment, paging) {
  const event = await getOwnEvent(organizerId, eventId);
  const s = sentiment || '';
  const [items, countRows] = await Promise.all([
    db.query(
      `SELECT f.id, f.event_id, f.rating, f.comment, f.sentiment, f.sentiment_score, f.sentiment_model, f.created_at,
              u.full_name AS user_name
         FROM feedbacks f JOIN users u ON u.id = f.user_id
        WHERE f.event_id = ? AND (? = '' OR f.sentiment = ?)
        ORDER BY f.created_at DESC, f.id DESC LIMIT ? OFFSET ?`,
      [eventId, s, s, paging.limit, paging.offset],
    ),
    db.query('SELECT sentiment, COUNT(*) AS n FROM feedbacks WHERE event_id = ? GROUP BY sentiment', [eventId]),
  ]);
  const counts = { positive: 0, neutral: 0, negative: 0 };
  // Nhóm NULL thuộc tab Tất cả, không phải một nhãn cảm xúc trong meta.counts.
  let allCount = 0;
  for (const row of countRows) {
    const n = Number(row.n);
    allCount += n;
    if (row.sentiment !== null) counts[row.sentiment] = n;
  }
  return {
    event,
    allCount,
    items: items.map((f) => ({ ...f, sentiment_score: f.sentiment_score === null ? null : Number(f.sentiment_score) })),
    meta: { ...buildMeta(paging, s ? counts[s] : allCount), counts },
  };
}

// ---- P5.13: email thông báo (F27, O07), đơn hàng (F32, O13), hồ sơ BTC (F33, O14) ----

const MAIL_BATCH = 20;
const MAIL_PAUSE_MS = 1000;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Đếm và gửi trên cùng nhóm tài khoản. Một người có thể có nhiều vé của cùng sự kiện.
const RECIPIENTS_FROM = `FROM tickets t JOIN users u ON u.id = t.user_id
  LEFT JOIN checkins c ON c.ticket_id = t.id
  WHERE t.event_id = ? AND t.status = 'valid' AND u.is_locked = 0`;

async function getAnnouncementInfo(organizerId, eventId) {
  const event = await getOwnEvent(organizerId, eventId);
  const [ticketTypes, counts] = await Promise.all([
    db.query(
      `SELECT tt.id, tt.name, COUNT(DISTINCT u.id) AS recipients
         FROM ticket_types tt LEFT JOIN tickets t ON t.ticket_type_id = tt.id AND t.status = 'valid'
         LEFT JOIN users u ON u.id = t.user_id AND u.is_locked = 0
        WHERE tt.event_id = ? GROUP BY tt.id, tt.name ORDER BY tt.price, tt.id`,
      [eventId],
    ),
    db.one(
      `SELECT COUNT(*) AS all_n, COUNT(CASE WHEN checked = 0 THEN 1 END) AS not_checked
         FROM (SELECT t.user_id, COUNT(c.id) AS checked ${RECIPIENTS_FROM} GROUP BY t.user_id) AS people`,
      [eventId],
    ),
  ]);
  return {
    event,
    ticketTypes: ticketTypes.map((t) => ({ ...t, recipients: Number(t.recipients) })),
    counts: { all: Number(counts.all_n), not_checked_in: Number(counts.not_checked) },
  };
}

/** Người nhận theo nhóm: all | not_checked_in | ticket_type (mỗi người một thư dù có nhiều vé). */
async function announcementRecipients(eventId, { audience, ticket_type_id }) {
  const typeId = audience === 'ticket_type' ? ticket_type_id : null;
  return db.query(
    `SELECT u.id, u.full_name, u.email ${RECIPIENTS_FROM}
        AND (? IS NULL OR t.ticket_type_id = ?)
      GROUP BY u.id, u.full_name, u.email
      HAVING ? <> 'not_checked_in' OR COUNT(c.id) = 0`,
    [eventId, typeId, typeId, audience],
  );
}

/** POST /api/organizer/events/:id/announcements → { queued }. Gửi theo lô 20 thư/giây chạy nền + thông báo trong web. */
async function sendAnnouncement(organizerId, eventId, data) {
  const event = await getOwnEvent(organizerId, eventId);
  if (data.audience === 'ticket_type') {
    const tt = await db.one('SELECT id FROM ticket_types WHERE id = ? AND event_id = ?', [
      data.ticket_type_id,
      eventId,
    ]);
    if (!tt) throw fieldErr([{ field: 'ticket_type_id', message: 'Loại vé không thuộc sự kiện' }]);
  }
  const [recipients, ev, org] = await Promise.all([
    announcementRecipients(eventId, data),
    db.one('SELECT slug FROM events WHERE id = ?', [eventId]),
    db.one('SELECT name FROM organizer_profiles WHERE id = ?', [organizerId]),
  ]);
  if (!recipients.length) throw new AppError('CONFLICT', 'Không có người nhận nào trong nhóm đã chọn', 409);

  const lines = data.body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  await notify.sendMany(
    recipients.map((r) => r.id),
    { type: 'announcement', title: data.subject, body: lines.join(' ').slice(0, 500), link: `/events/${ev.slug}` },
  );
  setImmediate(async () => {
    for (let i = 0; i < recipients.length; i += MAIL_BATCH) {
      const batch = recipients.slice(i, i + MAIL_BATCH);
      await Promise.all(
        batch.map((r) =>
          mailer
            .sendMail({
              to: r.email,
              subject: data.subject,
              template: 'announcement',
              data: { name: r.full_name, organizerName: org.name, eventTitle: event.title, eventSlug: ev.slug, lines },
            })
            .catch((err) => console.error(`[announcement] gửi ${r.email} lỗi:`, err.message)),
        ),
      );
      if (i + MAIL_BATCH < recipients.length) await wait(MAIL_PAUSE_MS);
    }
  });
  return { queued: recipients.length };
}

/** O13: đơn hàng các sự kiện của BTC, lọc sự kiện + trạng thái; tổng doanh thu (đơn paid) theo sự kiện. */
async function listOrders(organizerId, { event_id, status }, paging) {
  const ev = event_id || 0;
  if (ev) await getOwnEvent(organizerId, ev);
  const st = status || '';
  const where = `e.organizer_id = ? AND (? = 0 OR o.event_id = ?) AND (? = '' OR o.status = ?)`;
  const params = [organizerId, ev, ev, st, st];
  const [items, totalRow, revenue, events] = await Promise.all([
    db.query(
      'SELECT o.id, o.order_code, o.total_amount, o.status, o.source, o.created_at, o.paid_at, ' +
        'e.title AS event_title, u.full_name, u.email, ' +
        '(SELECT SUM(oi.quantity) FROM order_items oi WHERE oi.order_id = o.id) AS quantity ' +
        'FROM orders o JOIN events e ON e.id = o.event_id JOIN users u ON u.id = o.user_id WHERE ' +
        where +
        ' ORDER BY o.created_at DESC, o.id DESC LIMIT ? OFFSET ?',
      [...params, paging.limit, paging.offset],
    ),
    db.one('SELECT COUNT(*) AS n FROM orders o JOIN events e ON e.id = o.event_id WHERE ' + where, params),
    db.query(
      `SELECT e.id, e.title, COUNT(o.id) AS paid_orders, COALESCE(SUM(o.total_amount), 0) AS revenue
         FROM events e LEFT JOIN orders o ON o.event_id = e.id AND o.status = 'paid'
        WHERE e.organizer_id = ? AND e.status <> 'draft' AND (? = 0 OR e.id = ?)
        GROUP BY e.id, e.title HAVING revenue > 0 OR paid_orders > 0
        ORDER BY revenue DESC, e.id DESC`,
      [organizerId, ev, ev],
    ),
    db.query('SELECT id, title FROM events WHERE organizer_id = ? ORDER BY start_at DESC', [organizerId]),
  ]);
  return {
    items: items.map((o) => ({ ...o, quantity: Number(o.quantity || 0) })),
    revenue: revenue.map((r) => ({ ...r, paid_orders: Number(r.paid_orders), revenue: Number(r.revenue) })),
    revenueTotal: revenue.reduce((a, r) => a + Number(r.revenue), 0),
    events,
    meta: buildMeta(paging, Number(totalRow.n)),
  };
}

async function getProfile(organizerId) {
  return db.one(
    `SELECT id, name, slug, description, logo_url, contact_name, contact_email, contact_phone
       FROM organizer_profiles WHERE id = ?`,
    [organizerId],
  );
}

/** O14: sửa hồ sơ đã duyệt (không đổi slug để link công khai giữ nguyên, không phải duyệt lại). */
async function updateProfile(organizerId, input) {
  await db.query(
    `UPDATE organizer_profiles SET name = ?, description = ?, contact_name = ?, contact_email = ?, contact_phone = ?
      WHERE id = ?`,
    [
      input.name.trim(),
      input.description ? input.description.trim() : null,
      input.contact_name.trim(),
      input.contact_email.trim().toLowerCase(),
      input.contact_phone ? input.contact_phone.trim() : null,
      organizerId,
    ],
  );
  scheduleReindex();
  return getProfile(organizerId);
}

async function updateLogo(organizerId, file) {
  if (!file) throw fieldErr([{ field: 'logo', message: 'Chọn một ảnh để tải lên' }]);
  const { url } = await upload.uploadImage(file.buffer, { folder: 'organizers' });
  await db.query('UPDATE organizer_profiles SET logo_url = ? WHERE id = ?', [url, organizerId]);
  return { logo_url: url };
}

// ---- P5.10: phiên Q&A và màn hình MC (O10). Khán giả hỏi/thích qua module qa (P6.07). ----
const QA_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // bỏ 0/O, 1/I dễ nhầm khi đọc trên màn chiếu
const QA_STATUSES = ['open', 'pinned', 'answered', 'hidden'];

function qaCode() {
  const bytes = require('crypto').randomBytes(6);
  return Array.from(bytes, (b) => QA_CODE_CHARS[b % QA_CODE_CHARS.length]).join('');
}

/** Phiên Q&A thuộc sự kiện của ban tổ chức này. */
async function getOwnQa(organizerId, qaId) {
  const qa = await db.one(
    `SELECT q.id, q.event_id, q.session_id, q.title, q.code, q.status, q.created_at, q.closed_at,
            e.title AS event_title, es.title AS session_title
       FROM qa_sessions q JOIN events e ON e.id = q.event_id LEFT JOIN event_sessions es ON es.id = q.session_id
      WHERE q.id = ? AND e.organizer_id = ?`,
    [qaId, organizerId],
  );
  if (!qa) throw AppError.notFound('Không tìm thấy phiên hỏi đáp');
  return qa;
}

/** Trang Q&A của một sự kiện: danh sách phiên + phiên trình bày để chọn khi mở phiên mới. */
async function listQaSessions(organizerId, eventId) {
  const event = await getOwnEvent(organizerId, eventId);
  const [sessions, qaSessions] = await Promise.all([
    db.query('SELECT id, title, start_at FROM event_sessions WHERE event_id = ? ORDER BY start_at, sort_order, id', [
      eventId,
    ]),
    db.query(
      `SELECT q.id, q.title, q.code, q.status, q.created_at, q.closed_at, es.title AS session_title,
              (SELECT COUNT(*) FROM qa_questions qq WHERE qq.qa_session_id = q.id) AS question_count
         FROM qa_sessions q LEFT JOIN event_sessions es ON es.id = q.session_id
        WHERE q.event_id = ? ORDER BY q.status = 'open' DESC, q.created_at DESC`,
      [eventId],
    ),
  ]);
  return { event, sessions, qaSessions: qaSessions.map((q) => ({ ...q, question_count: Number(q.question_count) })) };
}

async function createQaSession(organizerId, userId, { event_id: eventId, session_id: sessionId, title }) {
  const ev = await getOwnEvent(organizerId, eventId);
  if (ev.status !== 'published') throw new AppError('CONFLICT', 'Chỉ mở Q&A cho sự kiện đã công bố', 409);
  if (sessionId) {
    const s = await db.one('SELECT id FROM event_sessions WHERE id = ? AND event_id = ?', [sessionId, eventId]);
    if (!s) throw fieldErr([{ field: 'session_id', message: 'Phiên trình bày không thuộc sự kiện này' }]);
  }
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = qaCode();
    try {
      const { insertId } = await db.query(
        'INSERT INTO qa_sessions (event_id, session_id, title, code, created_by) VALUES (?, ?, ?, ?, ?)',
        [eventId, sessionId || null, title.trim(), code, userId],
      );
      return { id: insertId, code, status: 'open' };
    } catch (err) {
      if (err.code !== 'ER_DUP_ENTRY') throw err; // trùng mã (rất hiếm): sinh mã khác
    }
  }
  throw new AppError('INTERNAL', 'Không tạo được mã phiên, thử lại', 500);
}

/** Câu hỏi cho màn hình MC (gồm cả câu đã ẩn). */
async function listQaQuestions(organizerId, qaId) {
  await getOwnQa(organizerId, qaId);
  return qaService.listQuestions(qaId, { includeHidden: true });
}

/** Dữ liệu màn hình MC: phiên, link + QR lớn để chiếu, câu hỏi. */
async function getQaMc(organizerId, qaId) {
  const qa = await getOwnQa(organizerId, qaId);
  const url = `${env.appUrl.replace(/\/+$/, '')}/qa/${qa.code}`;
  const [qr, questions] = await Promise.all([
    QRCode.toDataURL(url, { width: 640, margin: 1 }),
    qaService.listQuestions(qaId, { includeHidden: true }),
  ]);
  return { qa, url, qr, questions };
}

async function closeQaSession(organizerId, qaId) {
  const qa = await getOwnQa(organizerId, qaId);
  if (qa.status !== 'closed') {
    await db.query("UPDATE qa_sessions SET status = 'closed', closed_at = NOW() WHERE id = ?", [qaId]);
    qaService.emitStatus(qaId, 'closed');
  }
  return { status: 'closed' };
}

/** MC điều phối: đã trả lời / ghim / ẩn / mở lại. Phát lại danh sách cho khán giả. */
async function updateQaQuestion(organizerId, questionId, status) {
  const q = await db.one(
    `SELECT qq.id, qq.qa_session_id FROM qa_questions qq JOIN qa_sessions qs ON qs.id = qq.qa_session_id
       JOIN events e ON e.id = qs.event_id WHERE qq.id = ? AND e.organizer_id = ?`,
    [questionId, organizerId],
  );
  if (!q) throw AppError.notFound('Không tìm thấy câu hỏi');
  await db.query('UPDATE qa_questions SET status = ? WHERE id = ?', [status, questionId]);
  await qaService.broadcast(q.qa_session_id);
  return db.one('SELECT id, content, display_name, vote_count, status, created_at FROM qa_questions WHERE id = ?', [
    questionId,
  ]);
}

module.exports = {
  QA_STATUSES,
  listQaSessions,
  createQaSession,
  listQaQuestions,
  getQaMc,
  closeQaSession,
  updateQaQuestion,
  getAnnouncementInfo,
  sendAnnouncement,
  listOrders,
  getProfile,
  updateProfile,
  updateLogo,
  listFeedback,
  getStats,
  listDocuments,
  uploadDocument,
  deleteDocument,
  listEventVideos,
  createVideo,
  updateVideo,
  getCheckinInfo,
  checkin,
  listAttendees,
  listSpeakers,
  createSpeaker,
  updateSpeaker,
  deleteSpeaker,
  updateSpeakerAvatar,
  getOwnEvent,
  videoUploadSignature,
  getDashboard,
  listMyEvents,
  submitEvent,
  STATUS_KEYS,
  getFormOptions,
  getEditor,
  createEvent,
  updateEvent,
  updateCover,
};
