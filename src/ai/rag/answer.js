// AI03 — trả lời câu hỏi theo tài liệu của sự kiện (P1.09).
// embed câu hỏi → cosine với đoạn của đúng sự kiện → top 10 → aiService.rerank → top 5 ≥ RAG_MIN_SCORE → Gemini.
// Dùng chung cho POST /api/events/:id/ask và tool ask_event_docs của agent (AI02).
const db = require('../../config/db');
const env = require('../../config/env');
const AppError = require('../../utils/AppError');
const aiService = require('../../services/aiService');
const gemini = require('../gemini');
const { chunkPages } = require('./indexer');
const { buildRagPrompt, NOT_FOUND_ANSWER } = require('../prompts/rag');

const CANDIDATES = 10; // tầng 1: cosine
const CONTEXT = 5; // tầng 2: sau rerank, đưa vào prompt
const WINDOW_SIZE = 280;
const WINDOW_OVERLAP = 60;
const MAX_WINDOWS = 100 / CANDIDATES; // giới hạn số cặp trong một lần gọi /rerank

async function scoreChunks(question, top, userId, minScore) {
  const opts = { feature: 'AI03', userId };
  const scores = await aiService.rerank(
    question,
    top.map((c) => c.content),
    opts,
  );
  if (scores.some((score) => score >= minScore)) return scores;

  // Một đoạn có thể chứa nhiều mục độc lập. Nếu cả đoạn không đạt, thử phần ngắn hơn đúng một lần.
  // Mỗi phần chỉ đóng góp điểm cho đoạn gốc, không thay đổi nội dung và trang dùng để trích dẫn.
  const windows = [];
  for (const [index, chunk] of top.entries()) {
    if (chunk.content.length <= WINDOW_SIZE) continue;
    const parts = chunkPages([{ page: chunk.page_number, text: chunk.content }], {
      size: WINDOW_SIZE,
      overlap: WINDOW_OVERLAP,
    });
    for (const part of parts.slice(0, MAX_WINDOWS)) windows.push({ index, text: part.content });
  }
  if (windows.length) {
    const local = await aiService.rerank(
      question,
      windows.map((w) => w.text),
      opts,
    );
    windows.forEach(({ index }, i) => {
      scores[index] = Math.max(scores[index], local[i]);
    });
  }
  return scores;
}

// MySQL có thể trả JSON dạng chuỗi hoặc mảng. Không chấm một phần tài liệu nếu chỉ mục bị hỏng hoặc đã đổi số chiều.
function toVector(embedding, dimensions) {
  let vector = embedding;
  if (typeof embedding === 'string') {
    try {
      vector = JSON.parse(embedding);
    } catch {
      vector = null;
    }
  }
  if (!aiService.isUnitVector(vector, dimensions)) {
    throw new AppError('AI_UNAVAILABLE', 'Chỉ mục tài liệu chưa tương thích. Vui lòng liên hệ ban tổ chức.', 503);
  }
  return vector;
}

/** Sự kiện công khai (published/ended). Không có → NOT_FOUND. */
async function publicEvent(eventId) {
  const event = await db.one("SELECT id, title, slug FROM events WHERE id = ? AND status IN ('published', 'ended')", [
    eventId,
  ]);
  if (!event) throw AppError.notFound('Không tìm thấy sự kiện');
  return event;
}

/**
 * Chọn đoạn liên quan. rerank = false: chỉ dùng cosine (để so sánh có/không rerank trong báo cáo).
 * Trả [{ document_id, title, page_number, content, cosine, score }] đã lọc ngưỡng, tối đa CONTEXT đoạn.
 */
async function retrieve(eventId, question, { userId, rerank = true, minScore = env.ai.ragMinScore } = {}) {
  const chunks = await db.query(
    `SELECT c.id, c.document_id, c.page_number, c.content, c.embedding, d.title
       FROM document_chunks c
       JOIN event_documents d ON d.id = c.document_id
      WHERE c.event_id = ? AND d.status = 'ready'
      ORDER BY c.id`,
    [eventId],
  );
  if (!chunks.length) return { hasDocuments: false, chunks: [] };

  const [qVec] = await aiService.embed([question], { kind: 'query', feature: 'AI03', userId });
  const top = chunks
    .map((c) => ({ ...c, cosine: gemini.cosine(qVec, toVector(c.embedding, qVec.length)) }))
    .sort((a, b) => b.cosine - a.cosine)
    .slice(0, CANDIDATES);

  let ranked;
  if (rerank) {
    const scores = await scoreChunks(question, top, userId, minScore);
    ranked = top.map((c, i) => ({ ...c, score: scores[i] })).sort((a, b) => b.score - a.score);
  } else {
    ranked = top.map((c) => ({ ...c, score: c.cosine }));
  }
  const picked = ranked
    .filter((c) => c.score >= minScore)
    .slice(0, CONTEXT)
    .map((c) => ({
      document_id: c.document_id,
      title: c.title,
      page_number: c.page_number,
      content: c.content,
      cosine: c.cosine,
      score: c.score,
    }));
  return { hasDocuments: true, chunks: picked };
}

/**
 * Trả { answer, citations: [{ document_id, title, page }], found }.
 * Sự kiện chưa có tài liệu sẵn sàng → NOT_FOUND (giao diện báo "trợ lý tài liệu chưa sẵn sàng").
 * Không đoạn nào đạt ngưỡng → found = false, không gọi Gemini.
 */
async function answerQuestion(eventId, question, { userId, rerank = true, minScore, onRetrieved } = {}) {
  const event = await publicEvent(eventId);
  const q = String(question || '').trim();
  // minScore chỉ dùng khi đánh giá (scripts/evaluation): không rerank thì ngưỡng điểm rerank không áp được lên cosine.
  const { hasDocuments, chunks } = await retrieve(event.id, q, {
    userId,
    rerank,
    ...(minScore !== undefined ? { minScore } : {}),
  });
  if (!hasDocuments) throw AppError.notFound('Sự kiện này chưa có tài liệu cho trợ lý');
  // Bộ đánh giá cần chấm đúng các đoạn đã chọn cho lượt này, kể cả khi Gemini gặp lỗi.
  onRetrieved?.(chunks);
  if (!chunks.length) return { answer: NOT_FOUND_ANSWER, citations: [], found: false };

  const prompt = buildRagPrompt(event.title, q, chunks);
  const out = await gemini.generateJson({ feature: 'AI03', userId, tier: 'main', ...prompt });

  if (typeof out?.found !== 'boolean' || typeof out.answer !== 'string' || !Array.isArray(out.citations)) {
    throw new AppError('AI_UNAVAILABLE', 'Trợ lý trả dữ liệu không hợp lệ, vui lòng thử lại.', 503);
  }
  if (!out.found) return { answer: NOT_FOUND_ANSWER, citations: [], found: false };

  // Không tin số thứ tự do model trả: chỉ nhận số nguyên nằm trong danh sách đoạn đã gửi, bỏ trùng trang.
  const seen = new Set();
  const citations = [];
  for (const n of out.citations) {
    const c = Number.isInteger(n) ? chunks[n - 1] : undefined;
    const key = c && `${c.document_id}:${c.page_number}`;
    if (c && !seen.has(key)) {
      seen.add(key);
      citations.push({ document_id: c.document_id, title: c.title, page: c.page_number });
    }
  }
  const answer = out.answer.trim();
  if (!answer || !citations.length) {
    throw new AppError('AI_UNAVAILABLE', 'Trợ lý chưa trả lời kèm nguồn hợp lệ, vui lòng thử lại.', 503);
  }
  return { answer, citations, found: true };
}

module.exports = { answerQuestion, retrieve };
