// AI01 — Tìm kiếm ngữ nghĩa (việc P1.05). Phần service của GET /api/search; không dùng req/res.
//
// Luồng: Node gom kho tìm kiếm từ MySQL (sự kiện đã công bố, video, diễn giả) → gửi ai-service POST /search/index
// khi khởi động và sau mỗi lần công bố/sửa. Lúc tìm: ai-service POST /search trả danh sách id đã xếp hạng
// → Node lấy chi tiết từ MySQL, lọc lại trạng thái và bộ lọc. ai-service lỗi → tìm theo từ khoá (BM25) ngay trong Node
// trên cùng kho tài liệu (src/utils/textSearch.js). Câu tìm có ý lọc ("miễn phí", "cuối tuần"…) → events.intent.js.
const dayjs = require('dayjs');
const db = require('../../config/db');
const aiService = require('../../services/aiService');
const { buildIndex, hasKeywords, isGeneric, searchIndex } = require('../../utils/textSearch');
const { topicOf, coverOf } = require('../../utils/topic');
const { parseIntent } = require('./events.intent');

const TOP_K = 50; // số ứng viên xin ai-service; lọc xong mỗi loại trả tối đa MAX_PER_TYPE
const MAX_PER_TYPE = 12;
const INDEX_TTL_MS = 5 * 60 * 1000; // kho từ khoá tự dựng lại sau 5 phút, hoặc ngay khi scheduleReindex được gọi
const AI_RETRY_MS = 60 * 1000; // ai-service vừa lỗi thì tìm bằng từ khoá trong 1 phút, không bắt người dùng chờ hết timeout

const EVENT_CARD = `
  e.id, e.slug, e.title, e.cover_url, e.mode, e.start_at, e.end_at,
  c.name AS category, c.slug AS category_slug, v.name AS venue, o.name AS organizer_name,
  (e.end_at < NOW()) AS is_past,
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

let aiDownUntil = 0;
let indexFailed = false;
let indexing = null;

/** Nạp lại toàn bộ kho vào ai-service. Trả số tài liệu. Ném AI_UNAVAILABLE nếu ai-service tắt. */
async function rebuildIndex() {
  if (indexing) return indexing;
  indexing = buildDocuments()
    .then(aiService.indexSearch)
    .then(({ indexed }) => indexed);
  try {
    const count = await indexing;
    indexFailed = false;
    aiDownUntil = 0;
    return count;
  } catch (err) {
    indexFailed = true;
    aiDownUntil = Date.now() + AI_RETRY_MS;
    throw err;
  } finally {
    indexing = null;
  }
}

function rebuildInBackground() {
  rebuildIndex().catch((err) => console.error('[AI01] nạp lại kho tìm kiếm thất bại:', err.message));
}

// Dùng chung một lần dựng BM25 cho các lượt tìm đồng thời.
let lexical = null;

function buildLexicalIndex(documents) {
  return buildIndex(
    documents.map((d) => ({
      id: d.id,
      fields: [
        { text: d.title, weight: 3 },
        { text: d.text, weight: 1 },
      ],
    })),
  );
}

async function lexicalIndex() {
  if (lexical && Date.now() - lexical.builtAt < INDEX_TTL_MS) return lexical.index;
  // Lưu trước khi chờ MySQL để lượt cũ hoàn thành muộn không ghi đè kho sau khi công bố.
  const index = buildDocuments().then(buildLexicalIndex);
  lexical = { index, builtAt: Date.now() };
  try {
    return await index;
  } catch (err) {
    if (lexical?.index === index) lexical = null;
    throw err;
  }
}

let reindexTimer = null;
/**
 * Gọi sau khi công bố/sửa/ẩn sự kiện, video, diễn giả (P5.03, P5.05, P5.08, P6.08).
 * Gộp nhiều lần gọi sát nhau thành một lần nạp lại sau 3 giây; lỗi chỉ ghi log, không làm hỏng thao tác chính.
 */
function scheduleReindex(delayMs = 3000) {
  lexical = null;
  if (!aiService.isConfigured()) return;
  clearTimeout(reindexTimer);
  const timer = setTimeout(async () => {
    // Mỗi lần nạp thay toàn bộ kho. Chờ lượt trước xong rồi mới đọc các thay đổi mới hơn.
    if (indexing) await indexing.catch(() => {}); // nơi bắt đầu lượt nạp đã xử lý lỗi
    if (timer !== reindexTimer) return;
    reindexTimer = null;
    rebuildInBackground();
  }, delayMs);
  reindexTimer = timer;
  if (reindexTimer.unref) reindexTimer.unref();
}

// ------------------------------------------------------------------ truy vấn chi tiết + bộ lọc

function eventFilterSql(filters, includePast) {
  // Trang tìm kiếm hiện cả sự kiện đã diễn ra (có nhãn riêng); trợ lý AI02 chỉ gợi ý sự kiện còn tham gia được.
  const upcoming = "(e.status = 'published' AND e.end_at >= NOW())";
  const where = [includePast ? "e.status IN ('published', 'ended')" : upcoming];
  const params = [];
  if (filters.time === 'upcoming') where.push(upcoming);
  if (filters.time === 'past') where.push('e.end_at < NOW()');
  // Agent yêu cầu đúng hình thức trước khi giới hạn kết quả. Ý lọc từ câu tìm vẫn chấp nhận sự kiện kết hợp.
  if (filters.exactMode) {
    where.push('e.mode = ?');
    params.push(filters.exactMode);
  } else if (filters.mode) {
    where.push(filters.mode === 'online' ? "e.mode IN ('online', 'hybrid')" : "e.mode IN ('offline', 'hybrid')");
  }
  if (filters.year) {
    where.push('YEAR(e.start_at) = ?');
    params.push(filters.year);
  }
  if (filters.category) {
    where.push('c.slug = ?');
    params.push(filters.category);
  }
  // Sự kiện nhiều ngày tính là khớp khi có phần nằm trong khoảng chọn.
  if (filters.from) {
    where.push('e.end_at >= ?');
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

/** Dòng SQL → thẻ sự kiện: thêm màu danh mục và ảnh bìa mặc định để trang tìm kiếm giống các trang khác. */
const eventCard = (r) => ({ ...r, is_past: Boolean(r.is_past), topic: topicOf(r.category), cover_url: coverOf(r) });

/** Khớp ngang nhau thì sự kiện còn tham gia được đứng trước, rồi tới sự kiện mới diễn ra. */
function freshness(event) {
  if (!event.is_past) return 1.2;
  const years = dayjs().diff(dayjs(event.start_at), 'year', true);
  return 1 - Math.min(0.1, Math.max(0, years) * 0.02);
}

/** Lấy EventCard theo danh sách id, xếp theo điểm khớp × độ mới, gắn score. */
async function eventsByIds(ranked, filters, includePast) {
  if (!ranked.length) return [];
  const { where, params } = eventFilterSql(filters, includePast);
  const ids = ranked.map((r) => r.id);
  // SQL ghép chỉ từ mảnh do code viết (EVENT_CARD, EVENT_FROM, where[]); giá trị người dùng nằm trong params.
  const sql = `SELECT ${EVENT_CARD} ${EVENT_FROM} WHERE ${where.join(' AND ')} AND e.id IN (?)`;
  const rows = await db.query(sql, [...params, ids]);
  const byId = new Map(rows.map((r) => [r.id, eventCard(r)]));
  return ranked
    .filter((r) => byId.has(r.id))
    .map((r) => ({ ...byId.get(r.id), score: Number((r.score * freshness(byId.get(r.id))).toFixed(4)) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_PER_TYPE);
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

const typesOf = (type) => (type === 'event' ? ['event', 'speaker'] : type === 'video' ? ['video'] : undefined);

/** Cách 1 (chính): ai-service, hiểu nghĩa câu. */
async function rankSemantic(q, type, userId, mode) {
  const results = await aiService.search({ query: q, types: typesOf(type), topK: TOP_K, mode }, { userId });
  return { hits: results, corrected: null, engine: 'semantic' };
}

/** Cách 2 (dự phòng khi ai-service tắt): BM25 trong Node. engine giữ tên "fulltext" theo API_CONTRACT. */
async function rankLexical(q, type) {
  const types = typesOf(type);
  const { results, corrected } = searchIndex(await lexicalIndex(), q);
  const hits = results
    .map((r) => ({ ...r, type: r.id.split(':')[0] }))
    .filter((r) => !types || types.includes(r.type))
    .map(({ id, type: t, score }) => ({ id, type: t, score }));
  return { hits, corrected, engine: 'fulltext' };
}

async function rank(q, type, userId, mode) {
  if (!aiService.isConfigured() || reindexTimer || indexing || Date.now() < aiDownUntil) {
    return rankLexical(q, type);
  }
  // Sau lỗi nạp kho, /search vẫn có thể trả 200 với kho cũ hoặc rỗng. Thử nạp lại mà không bắt người dùng chờ.
  if (indexFailed) {
    rebuildInBackground();
    return rankLexical(q, type);
  }
  try {
    return await rankSemantic(q, type, userId, mode);
  } catch (err) {
    if (err.code !== 'AI_UNAVAILABLE') throw err;
    aiDownUntil = Date.now() + AI_RETRY_MS;
    return rankLexical(q, type);
  }
}

async function hydrate(hits, filters, userId, includePast) {
  const pick = (type) =>
    hits
      .filter((r) => r.type === type)
      .map((r) => ({ id: Number(String(r.id).split(':')[1]), score: Number(r.score.toFixed(4)) }));
  const eventRanked = mergeRanked(pick('event'), await eventsOfSpeakers(pick('speaker')));
  const [events, videos] = await Promise.all([
    filters.type === 'video' ? [] : eventsByIds(eventRanked, filters, includePast),
    filters.type === 'event' ? [] : videosByIds(pick('video'), filters, userId),
  ]);
  return { events, videos };
}

/** Câu tìm chỉ có ý lọc ("sự kiện miễn phí tuần này"): liệt kê sự kiện theo ngày, sắp diễn ra trước. */
async function browse(filters, includePast) {
  if (filters.type === 'video') return { events: [], videos: [] };
  const { where, params } = eventFilterSql(filters, includePast);
  // SQL ghép chỉ từ mảnh do code viết; giá trị người dùng nằm trong params.
  const sql = `SELECT ${EVENT_CARD} ${EVENT_FROM} WHERE ${where.join(' AND ')}
    ORDER BY is_past, ABS(TIMESTAMPDIFF(MINUTE, NOW(), e.start_at)) LIMIT ?`;
  const rows = await db.query(sql, [...params, MAX_PER_TYPE]);
  return { events: rows.map((r) => ({ ...eventCard(r), score: 1 })), videos: [] };
}

/**
 * GET /api/search. filters: { type: 'event'|'video'|undefined, category, price: 'free'|'paid', from, to,
 * time: 'upcoming'|'past' }.
 * Trả { events: [EventCard & { score, is_past, topic }], videos: [VideoCard & { score }], engine: 'semantic'|'fulltext',
 *       applied: [chuỗi], dropped: [chuỗi], corrected }.
 *   applied   ý lọc đọc được từ câu tìm và đang dùng ("Miễn phí", "Cuối tuần").
 *   dropped   ý lọc đã bỏ vì không có gì khớp, để người dùng vẫn thấy kết quả gần đúng.
 *   corrected câu đã sửa lỗi gõ, null nếu không sửa.
 * AI02 dùng includePast = false và filters.exactMode để lọc hình thức. Tuỳ chọn mode là thuật toán xếp hạng.
 */
async function search(q, filters = {}, { userId, mode = 'hybrid_rerank', includePast = true } = {}) {
  const { text, intent, labels } = parseIntent(q, filters);
  const applied = labels.map((l) => l.label);
  if (!hasKeywords(text) && (labels.length || filters.exactMode || isGeneric(q))) {
    const found = await browse({ ...filters, ...intent }, includePast);
    return { ...found, engine: 'fulltext', applied, dropped: [], corrected: null };
  }
  const { hits, corrected, engine } = await rank(text || q, filters.type, userId, mode);
  // Không có gì khớp thì nới dần: bỏ ý về thời gian trước, rồi mới bỏ ý về giá và hình thức.
  const { price, mode: eventMode } = intent;
  const isDate = (l) => !['price', 'mode'].includes(l.key);
  const attempts = [
    { narrowed: { ...filters, ...intent }, keep: () => true },
    {
      narrowed: { ...filters, ...(price && { price }), ...(eventMode && { mode: eventMode }) },
      keep: (l) => !isDate(l),
    },
    { narrowed: filters, keep: () => false },
  ];
  let found = null;
  let kept = labels;
  for (const { narrowed, keep } of attempts) {
    const stay = labels.filter(keep);
    if (found && stay.length === kept.length) continue;
    const next = await hydrate(hits, narrowed, userId, includePast);
    if (!found || next.events.length) {
      found = next;
      kept = stay;
    }
    if (found.events.length || filters.type === 'video') break;
  }
  const dropped = labels.filter((l) => !kept.includes(l)).map((l) => l.label);
  return { ...found, engine, applied: kept.map((l) => l.label), dropped, corrected };
}

module.exports = { buildDocuments, rebuildIndex, scheduleReindex, search };
