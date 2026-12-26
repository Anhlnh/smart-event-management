// Thực thi tool của SEMS Agent (AI02, P1.07). Khai báo tool: ./tools.js.
// Quy tắc: tham số do LLM sinh được kiểm tra như input người dùng; user lấy từ ctx (session), không từ tham số;
// mọi tool chỉ ĐỌC. Mỗi handler trả { result, cards?, handoff? }: result gửi lại cho Gemini, cards hiện trên giao diện.
const db = require('../../config/db');
const events = require('../../modules/events/events.service');
const eventSearch = require('../../modules/events/events.search');
const tickets = require('../../modules/tickets/tickets.service');
const support = require('../../modules/support/support.service');
const { answerQuestion } = require('../rag/answer');
const { parseToolArgs } = require('./arguments');

/** EventCard rút gọn cho giao diện (đúng AgentReply.cards trong API_CONTRACT). */
function toCard(e) {
  return {
    type: 'event',
    id: e.id,
    slug: e.slug,
    title: e.title,
    start_at: e.start_at,
    cover_url: e.cover_url || null,
    price_from: e.price_from === null || e.price_from === undefined ? null : Number(e.price_from),
  };
}

/** Bản gọn gửi cho Gemini (ít token, không có link ảnh). */
const brief = (e) => ({
  id: e.id,
  title: e.title,
  start_at: e.start_at,
  end_at: e.end_at,
  mode: e.mode,
  category: e.category,
  venue: e.venue,
  organizer: e.organizer_name,
  price_from: e.price_from === null || e.price_from === undefined ? null : Number(e.price_from),
});

async function search_events({ query, limit = 3, from_date, to_date, category_slug, price, mode }) {
  const filters = { type: 'event' };
  if (from_date) filters.from = from_date;
  if (to_date) filters.to = to_date;
  if (category_slug) filters.category = category_slug;
  if (price) filters.price = price;
  if (mode) filters.exactMode = mode;

  const { events: found, engine } = await eventSearch.search(query, filters, { includePast: false });
  const list = found.slice(0, limit);
  return {
    result: { engine, count: list.length, events: list.map(brief) },
    cards: list.map(toCard),
  };
}

async function get_event_detail({ event_id: id }, ctx) {
  const row = await db.one("SELECT slug FROM events WHERE id = ? AND status IN ('published', 'ended')", [id]);
  if (!row) return { result: { error: 'Không tìm thấy sự kiện đã công bố với id này' } };
  const d = await events.getDetail(row.slug, ctx.user);
  const e = d.event;
  const prices = d.ticketTypes.map((t) => Number(t.price));
  const card = toCard({ ...e, price_from: prices.length ? Math.min(...prices) : null });
  return {
    result: {
      id: e.id,
      title: e.title,
      summary: e.summary,
      start_at: e.start_at,
      end_at: e.end_at,
      mode: e.mode,
      venue: e.venue,
      address: e.address,
      organizer: e.organizer_name,
      can_register: Boolean(d.canRegister),
      sessions: d.sessions.map((s) => ({
        title: s.title,
        start_at: s.start_at,
        end_at: s.end_at,
        room: s.room,
        speakers: (s.speakers || []).map((sp) => sp.full_name),
      })),
      ticket_types: d.ticketTypes.map((t) => ({
        name: t.name,
        price: Number(t.price),
        remaining: Number(t.remaining),
        on_sale: Boolean(t.on_sale),
      })),
    },
    cards: [card],
  };
}

async function get_my_tickets({ scope = 'upcoming' }, ctx) {
  if (!ctx.user) return { result: { error: 'login_required', message: 'Người dùng cần đăng nhập để xem vé.' } };
  const mine = await tickets.listMine(ctx.user.id);
  const list = scope === 'all' ? [...mine.upcoming, ...mine.past] : mine[scope];
  return {
    result: {
      scope,
      count: list.length,
      tickets: list.slice(0, 20).map((t) => ({
        event_title: t.title,
        start_at: t.start_at,
        end_at: t.end_at,
        ticket_type: t.ticket_type,
        status: t.status,
        checked_in: Boolean(t.checked_in_at),
      })),
      pending_orders: mine.pending.length,
    },
  };
}

async function ask_event_docs({ event_id: id, question }, ctx) {
  try {
    return { result: await answerQuestion(id, question, { userId: ctx.user && ctx.user.id }) };
  } catch (err) {
    if (err.code === 'NOT_FOUND') return { result: { error: err.message } };
    throw err;
  }
}

async function search_faq({ question }) {
  let rows = await db.query(
    `SELECT title, content, MATCH (title, content) AGAINST (? IN NATURAL LANGUAGE MODE) AS score
       FROM kb_documents
      WHERE is_active = 1 AND MATCH (title, content) AGAINST (? IN NATURAL LANGUAGE MODE)
      ORDER BY score DESC LIMIT 3`,
    [question, question],
  );
  if (!rows.length) {
    rows = await db.query('SELECT title, content FROM kb_documents WHERE is_active = 1 ORDER BY id LIMIT 3');
  }
  return { result: { articles: rows.map((r) => ({ title: r.title, content: String(r.content).slice(0, 1500) })) } };
}

async function handoff_to_staff(args, ctx) {
  if (!ctx.user) return { result: { error: 'login_required', message: 'Cần đăng nhập để chat với nhân viên.' } };
  const res = await support.requestSupport(ctx.user, { agentSessionId: ctx.sessionId });
  return {
    result: { ok: true, status: res.status, message: 'Đã chuyển yêu cầu tới nhân viên hỗ trợ.' },
    handoff: { support_session_id: res.support_session_id },
  };
}

const HANDLERS = { search_events, get_event_detail, get_my_tickets, ask_event_docs, search_faq, handoff_to_staff };

/** Chạy một tool. Tên lạ → lỗi trả về cho model (không ném), lỗi AI_UNAVAILABLE của tool con cũng vậy. */
async function runTool(name, args, ctx) {
  const parsed = parseToolArgs(name, args, { capLimit: true });
  if (!parsed || !Object.hasOwn(HANDLERS, name)) return { result: { error: 'Tên công cụ không hợp lệ.' } };
  const errors = Object.values(parsed.errors);
  if (errors.length) return { result: { error: errors.join(' ') } };
  try {
    return await HANDLERS[name](parsed.values, ctx);
  } catch (err) {
    if (err.code === 'AI_UNAVAILABLE') return { result: { error: 'Dịch vụ AI phụ trợ đang bận' } };
    throw err;
  }
}

module.exports = { runTool, HANDLERS, toCard };
