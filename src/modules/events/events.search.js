// AI01 — Tìm kiếm ngữ nghĩa (việc P1.05). Phần service của GET /api/search; không dùng req/res.
//
// Luồng: Node gom kho tìm kiếm từ MySQL (sự kiện đã công bố, video, diễn giả) → gửi ai-service POST /search/index
// khi khởi động và sau mỗi lần công bố/sửa. Lúc tìm: ai-service POST /search trả danh sách id đã xếp hạng
// → Node lấy chi tiết từ MySQL, lọc lại trạng thái và bộ lọc. ai-service lỗi → tự chuyển sang MySQL FULLTEXT.
const db = require('../../config/db');
const aiService = require('../../services/aiService');

const TOP_K = 50; // số ứng viên xin ai-service; lọc xong mỗi loại trả tối đa MAX_PER_TYPE
const MAX_PER_TYPE = 10;

const EVENT_CARD = `
  e.id, e.slug, e.title, e.cover_url, e.mode, e.start_at, e.end_at,
  c.name AS category, v.name AS venue, o.name AS organizer_name,
  (SELECT MIN(tt.price) FROM ticket_types tt WHERE tt.event_id = e.id) AS price_from`;
const EVENT_FROM = `
  FROM events e
  JOIN categories c ON c.id = e.category_id
  JOIN organizer_profiles o ON o.id = e.organizer_id
  LEFT JOIN venues v ON v.id = e.venue_id`;

// Video chỉ hiện khi chưa bị ẩn và sự kiện của nó đã công bố hoặc đã kết thúc.
const VIDEO_CARD = (userParam) => `
  vd.id, vd.title, vd.thumbnail_url, vd.duration_seconds, ev.title AS event_title, vd.visibility,
  CASE
    WHEN vd.visibility = 'public' THEN 1
    WHEN vd.visibility = 'attendees' AND ${userParam} IS NOT NULL AND EXISTS (
      SELECT 1 FROM tickets t WHERE t.event_id = vd.event_id AND t.user_id = ${userParam} AND t.status = 'valid') THEN 1
    ELSE 0
  END AS can_watch`;
const VIDEO_FROM = `
  FROM videos vd
  JOIN events ev ON ev.id = vd.event_id
  WHERE vd.is_hidden = 0 AND ev.status IN ('published', 'ended')`;

// ------------------------------------------------------------------ lập chỉ mục

function joinText(parts) {
  return parts.filter(Boolean).join('\n');
}

/** Gom kho tìm kiếm từ MySQL. Trả [{ id: 'event:12', type, title, text, meta }]. */
async function buildDocuments() {
  const [events, videos, speakers] = await Promise.all([
    db.query(
      `SELECT e.id, e.title, e.summary, e.description, e.mode, e.start_at, c.name AS category, c.slug AS category_slug,
              v.name AS venue, v.address, o.name AS organizer,
              (SELECT GROUP_CONCAT(DISTINCT CONCAT(s.full_name, ' – ', COALESCE(s.title, '')) SEPARATOR '; ')
                 FROM event_sessions es
                 JOIN session_speakers ss ON ss.session_id = es.id
                 JOIN speakers s ON s.id = ss.speaker_id
                WHERE es.event_id = e.id) AS speakers,
              (SELECT GROUP_CONCAT(es.title SEPARATOR '; ') FROM event_sessions es WHERE es.event_id = e.id) AS sessions,
              (SELECT MIN(tt.price) FROM ticket_types tt WHERE tt.event_id = e.id) AS price_from
         FROM events e
         JOIN categories c ON c.id = e.category_id
         JOIN organizer_profiles o ON o.id = e.organizer_id
         LEFT JOIN venues v ON v.id = e.venue_id
        WHERE e.status IN ('published', 'ended')`,
    ),
    db.query(
      `SELECT vd.id, vd.title, vd.description, ev.title AS event_title, c.name AS category
         FROM videos vd
         JOIN events ev ON ev.id = vd.event_id
         JOIN categories c ON c.id = ev.category_id
        WHERE vd.is_hidden = 0 AND ev.status IN ('published', 'ended')`,
    ),
    db.query(
      `SELECT s.id, s.full_name, s.title, s.bio, o.name AS organizer
         FROM speakers s JOIN organizer_profiles o ON o.id = s.organizer_id`,
    ),
  ]);

  const modeText = {
    offline: 'trực tiếp tại địa điểm',
    online: 'trực tuyến (online)',
    hybrid: 'kết hợp trực tiếp và online',
  };
  return [
    ...events.map((e) => ({
      id: `event:${e.id}`,
      type: 'event',
      title: e.title,
      text: joinText([
        e.summary,
        e.description,
        `Danh mục: ${e.category}. Hình thức: ${modeText[e.mode] || e.mode}.`,
        e.price_from === 0 ? 'Miễn phí, không mất phí tham dự.' : e.price_from ? `Vé từ ${e.price_from} đồng.` : null,
        e.venue ? `Địa điểm: ${e.venue}, ${e.address}.` : null,
        `Ban tổ chức: ${e.organizer}.`,
        e.speakers ? `Diễn giả: ${e.speakers}.` : null,
        e.sessions ? `Các phiên: ${e.sessions}.` : null,
      ]),
      meta: { category: e.category_slug, start_at: e.start_at },
    })),
    ...videos.map((vd) => ({
      id: `video:${vd.id}`,
      type: 'video',
      title: vd.title,
      text: joinText([vd.description, `Video ghi hình sự kiện ${vd.event_title}.`, `Danh mục: ${vd.category}.`]),
    })),
    ...speakers.map((s) => ({
      id: `speaker:${s.id}`,
      type: 'speaker',
      title: s.full_name,
      text: joinText([s.title, s.bio, `Thuộc ${s.organizer}.`]),
    })),
  ];
}

/** Nạp lại toàn bộ kho vào ai-service. Trả số tài liệu. Ném AI_UNAVAILABLE nếu ai-service tắt. */
async function rebuildIndex() {
  const documents = await buildDocuments();
  const { indexed } = await aiService.indexSearch(documents);
  return indexed;
}

let reindexTimer = null;
/**
 * Gọi sau khi công bố/sửa/ẩn sự kiện, video, diễn giả (P5.03, P5.05, P5.08, P6.08).
 * Gộp nhiều lần gọi sát nhau thành một lần nạp lại sau 3 giây; lỗi chỉ ghi log, không làm hỏng thao tác chính.
 */
function scheduleReindex(delayMs = 3000) {
  clearTimeout(reindexTimer);
  reindexTimer = setTimeout(() => {
    rebuildIndex().catch((err) => console.error('[AI01] nạp lại kho tìm kiếm thất bại:', err.message));
  }, delayMs);
  if (reindexTimer.unref) reindexTimer.unref();
}

// ------------------------------------------------------------------ truy vấn chi tiết + bộ lọc

function eventFilterSql(filters) {
  // Chỉ sự kiện đã công bố và chưa kết thúc mới hiện ở kết quả "Sự kiện".
  const where = ["e.status = 'published'", 'e.end_at >= NOW()'];
  const params = [];
  if (filters.category) {
    where.push('c.slug = ?');
    params.push(filters.category);
  }
  if (filters.from) {
    where.push('e.start_at >= ?');
    params.push(`${filters.from} 00:00:00`);
  }
  if (filters.to) {
    where.push('e.start_at <= ?');
    params.push(`${filters.to} 23:59:59`);
  }
  if (filters.price === 'free')
    where.push('NOT EXISTS (SELECT 1 FROM ticket_types t WHERE t.event_id = e.id AND t.price > 0)');
  if (filters.price === 'paid')
    where.push('EXISTS (SELECT 1 FROM ticket_types t WHERE t.event_id = e.id AND t.price > 0)');
  return { where, params };
}

/** Lấy EventCard theo danh sách id, giữ đúng thứ tự xếp hạng, gắn score. */
async function eventsByIds(ranked, filters) {
  if (!ranked.length) return [];
  const { where, params } = eventFilterSql(filters);
  const ids = ranked.map((r) => r.id);
  // SQL ghép chỉ từ mảnh do code viết (EVENT_CARD, EVENT_FROM, where[]); giá trị người dùng nằm trong params.
  const sql = `SELECT ${EVENT_CARD} ${EVENT_FROM} WHERE ${where.join(' AND ')} AND e.id IN (?)`;
  const rows = await db.query(sql, [...params, ids]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ranked
    .filter((r) => byId.has(r.id))
    .slice(0, MAX_PER_TYPE)
    .map((r) => ({ ...byId.get(r.id), score: r.score }));
}

async function videosByIds(ranked, filters, userId) {
  if (!ranked.length) return [];
  const where = [];
  const params = [userId || null, userId || null];
  if (filters.category) {
    where.push('ev.category_id = (SELECT id FROM categories WHERE slug = ?)');
    params.push(filters.category);
  }
  const ids = ranked.map((r) => r.id);
  const rows = await db.query(
    `SELECT ${VIDEO_CARD('?')} ${VIDEO_FROM} ${where.length ? `AND ${where.join(' AND ')}` : ''} AND vd.id IN (?)`,
    [...params, ids],
  );
  const byId = new Map(rows.map((r) => [r.id, { ...r, can_watch: Boolean(r.can_watch) }]));
  return ranked
    .filter((r) => byId.has(r.id))
    .slice(0, MAX_PER_TYPE)
    .map((r) => ({ ...byId.get(r.id), score: r.score }));
}

/** Diễn giả khớp truy vấn → các sự kiện của diễn giả đó (điểm giảm nhẹ để xếp sau sự kiện khớp trực tiếp). */
async function eventsOfSpeakers(speakerHits) {
  if (!speakerHits.length) return [];
  const rows = await db.query(
    `SELECT DISTINCT es.event_id, ss.speaker_id
       FROM session_speakers ss JOIN event_sessions es ON es.id = ss.session_id
      WHERE ss.speaker_id IN (?)`,
    [speakerHits.map((s) => s.id)],
  );
  const scoreOf = new Map(speakerHits.map((s) => [s.id, s.score]));
  return rows.map((r) => ({ id: r.event_id, score: scoreOf.get(r.speaker_id) * 0.9 }));
}

function mergeRanked(...lists) {
  const best = new Map();
  for (const list of lists) {
    for (const r of list) if (!best.has(r.id) || best.get(r.id) < r.score) best.set(r.id, r.score);
  }
  return [...best.entries()].map(([id, score]) => ({ id, score })).sort((a, b) => b.score - a.score);
}

// ------------------------------------------------------------------ hai cách tìm

async function semanticSearch(q, filters, userId, mode) {
  const types = filters.type === 'event' ? ['event', 'speaker'] : filters.type === 'video' ? ['video'] : undefined;
  const results = await aiService.search({ query: q, types, topK: TOP_K, mode }, { userId });
  const pick = (type) =>
    results
      .filter((r) => r.type === type)
      .map((r) => ({ id: Number(String(r.id).split(':')[1]), score: Number(r.score.toFixed(4)) }));
  const eventRanked = mergeRanked(pick('event'), await eventsOfSpeakers(pick('speaker')));
  const [events, videos] = await Promise.all([
    filters.type === 'video' ? [] : eventsByIds(eventRanked, filters),
    filters.type === 'event' ? [] : videosByIds(pick('video'), filters, userId),
  ]);
  return { events, videos, engine: 'semantic' };
}

/** Dự phòng khi ai-service tắt: MySQL FULLTEXT (NATURAL LANGUAGE MODE), thêm LIKE cho truy vấn ngắn. */
async function fulltextSearch(q, filters, userId) {
  const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const tasks = [];
  if (filters.type !== 'video') {
    const { where, params } = eventFilterSql(filters);
    tasks.push(
      db.query(
        `SELECT ${EVENT_CARD},
                MATCH (e.title, e.summary, e.description) AGAINST (? IN NATURAL LANGUAGE MODE) AS score
           ${EVENT_FROM}
          WHERE ${where.join(' AND ')}
            AND (MATCH (e.title, e.summary, e.description) AGAINST (? IN NATURAL LANGUAGE MODE) OR e.title LIKE ?)
          ORDER BY score DESC, e.start_at ASC
          LIMIT ?`,
        [q, ...params, q, like, MAX_PER_TYPE],
      ),
    );
  } else tasks.push([]);
  if (filters.type !== 'event') {
    const params = [userId || null, userId || null, q];
    let extra = '';
    if (filters.category) {
      extra = 'AND ev.category_id = (SELECT id FROM categories WHERE slug = ?)';
      params.push(filters.category);
    }
    tasks.push(
      db.query(
        `SELECT ${VIDEO_CARD('?')}, MATCH (vd.title, vd.description) AGAINST (? IN NATURAL LANGUAGE MODE) AS score
           ${VIDEO_FROM} ${extra}
            AND (MATCH (vd.title, vd.description) AGAINST (? IN NATURAL LANGUAGE MODE) OR vd.title LIKE ?)
          ORDER BY score DESC
          LIMIT ?`,
        [...params, q, like, MAX_PER_TYPE],
      ),
    );
  } else tasks.push([]);
  const [events, videos] = await Promise.all(tasks);
  const round = (r) => ({ ...r, score: Number(Number(r.score).toFixed(4)) });
  return {
    events: events.map(round),
    videos: videos.map((r) => round({ ...r, can_watch: Boolean(r.can_watch) })),
    engine: 'fulltext',
  };
}

/**
 * GET /api/search. filters: { type: 'event'|'video'|undefined, category, price: 'free'|'paid', from, to }.
 * Trả { events: [EventCard & { score }], videos: [VideoCard & { score }], engine: 'semantic'|'fulltext' }.
 * mode chỉ dùng khi đánh giá (mặc định hybrid_rerank).
 */
async function search(q, filters = {}, { userId, mode = 'hybrid_rerank' } = {}) {
  try {
    return await semanticSearch(q, filters, userId, mode);
  } catch (err) {
    if (err.code !== 'AI_UNAVAILABLE') throw err;
    return fulltextSearch(q, filters, userId);
  }
}

module.exports = { buildDocuments, rebuildIndex, scheduleReindex, search };
