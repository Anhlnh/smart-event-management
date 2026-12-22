// AI05 — Gắn nhãn cảm xúc cho phản hồi sau sự kiện (việc P1.11, phần nối vào Node).
// Phản hồi có nhận xét → ai-service POST /sentiment (mô hình nhóm fine-tune hoặc PhoBERT có sẵn, SENTIMENT_MODEL).
// Không có nhận xét, hoặc ai-service tắt/lỗi → gán theo số sao (sentiment_model = 'rating', sentiment_score = NULL).
// Chỉ ghi các cột sentiment*, không đổi nội dung phản hồi. Không ném lỗi: lỗi chỉ làm rơi về cách gán theo sao.
const db = require('../config/db');
const aiService = require('../services/aiService');

const BATCH = 64; // ai-service nhận tối đa 128 nhận xét mỗi lần

/** 4–5 sao tích cực, 3 sao trung tính, 1–2 sao tiêu cực. */
function labelByRating(rating) {
  if (rating >= 4) return 'positive';
  if (rating === 3) return 'neutral';
  return 'negative';
}

async function save(id, label, score, model) {
  await db.query('UPDATE feedbacks SET sentiment = ?, sentiment_score = ?, sentiment_model = ? WHERE id = ?', [
    label,
    score,
    model,
    id,
  ]);
}

/**
 * Gắn nhãn cho các phản hồi theo id. Trả { model: số phản hồi gán bằng mô hình, rating: số gán theo sao }.
 * P4.10 gọi ngay sau khi lưu phản hồi: labelFeedbacks([feedbackId], { userId }) (có thể không await).
 */
async function labelFeedbacks(ids, { userId } = {}) {
  const stats = { model: 0, rating: 0 };
  if (!ids.length) return stats;
  const rows = await db.query('SELECT id, rating, comment FROM feedbacks WHERE id IN (?)', [ids]);
  const withText = rows.filter((r) => r.comment && r.comment.trim());
  const labelled = new Set();

  for (let i = 0; i < withText.length; i += BATCH) {
    const batch = withText.slice(i, i + BATCH);
    try {
      const { model, results } = await aiService.sentiment(
        batch.map((r) => r.comment.trim()),
        { userId },
      );
      for (let k = 0; k < batch.length; k += 1) {
        const r = results[k];
        if (!r || !['positive', 'neutral', 'negative'].includes(r.label)) continue;
        await save(batch[k].id, r.label, r.score, String(model).slice(0, 80));
        labelled.add(batch[k].id);
        stats.model += 1;
      }
    } catch (err) {
      if (err.code !== 'AI_UNAVAILABLE') console.error('[AI05] gắn nhãn cảm xúc lỗi:', err.message);
      break; // ai-service tắt: phần còn lại gán theo sao
    }
  }

  for (const r of rows) {
    if (labelled.has(r.id)) continue;
    await save(r.id, labelByRating(r.rating), null, 'rating');
    stats.rating += 1;
  }
  return stats;
}

/**
 * Gắn nhãn lại hàng loạt (sau khi có mô hình mới, hoặc cho dữ liệu seed). onlyMissing = true: chỉ phản hồi chưa có nhãn
 * hoặc đang gán theo sao. Trả { total, model, rating }.
 */
async function relabelAll({ onlyMissing = true, eventId } = {}) {
  const where = [];
  const params = [];
  if (onlyMissing) where.push("(sentiment IS NULL OR sentiment_model = 'rating')");
  if (eventId) {
    where.push('event_id = ?');
    params.push(eventId);
  }
  const sql = `SELECT id FROM feedbacks ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id`;
  const ids = (await db.query(sql, params)).map((r) => r.id);
  const stats = await labelFeedbacks(ids);
  return { total: ids.length, ...stats };
}

module.exports = { labelByRating, labelFeedbacks, relabelAll };
