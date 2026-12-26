// AI05 — Gắn nhãn cảm xúc cho phản hồi sau sự kiện (việc P1.11, phần nối vào Node).
// Phản hồi có nhận xét → ai-service POST /sentiment (mô hình nhóm fine-tune hoặc PhoBERT có sẵn, SENTIMENT_MODEL).
// Không có nhận xét, hoặc ai-service tắt/lỗi → gán theo số sao (sentiment_model = 'rating', sentiment_score = NULL).
// Chỉ ghi các cột sentiment*. Khi dịch vụ lỗi, giữ lại nhãn đã có từ mô hình.
const db = require('../config/db');
const aiService = require('../services/aiService');

const BATCH = 64; // ai-service nhận tối đa 128 nhận xét mỗi lần
const NEEDS_MODEL = "(sentiment IS NULL OR sentiment_model = 'rating')";

/** 4–5 sao tích cực, 3 sao trung tính, 1–2 sao tiêu cực. */
function labelByRating(rating) {
  if (rating >= 4) return 'positive';
  if (rating === 3) return 'neutral';
  return 'negative';
}

async function save(id, label, score, model, onlyMissing = true) {
  // Kiểm tra lại lúc ghi vì tiến trình khác có thể đã gán nhãn trong khi chờ AI.
  const guard = onlyMissing ? ` AND ${NEEDS_MODEL}` : '';
  const sql = `UPDATE feedbacks SET sentiment = ?, sentiment_score = ?, sentiment_model = ? WHERE id = ?${guard}`;
  const { affectedRows } = await db.query(sql, [label, score, model, id]);
  return affectedRows;
}

/**
 * Gắn nhãn cho các phản hồi theo id. Trả { model: số phản hồi gán bằng mô hình, rating: số gán theo sao }.
 * P4.10 gọi ngay sau khi lưu phản hồi: labelFeedbacks([feedbackId], { userId }) (có thể không await).
 */
async function labelFeedbacks(ids, { userId, onlyMissing = true } = {}) {
  const stats = { model: 0, rating: 0 };
  if (!ids.length) return stats;
  const rows = await db.query('SELECT id, rating, comment FROM feedbacks WHERE id IN (?)', [ids]);
  const withText = rows.filter((r) => r.comment && r.comment.trim());
  const labelled = new Set();

  for (let i = 0; i < withText.length; i += BATCH) {
    const batch = withText.slice(i, i + BATCH);
    let prediction;
    try {
      prediction = await aiService.sentiment(
        batch.map((r) => r.comment.trim()),
        { userId },
      );
    } catch (err) {
      if (err.code !== 'AI_UNAVAILABLE') throw err;
      break; // ai-service tắt: phần còn lại gán theo sao
    }
    const model = Array.from(prediction.model.trim()).slice(0, 80).join('');
    for (const [k, row] of batch.entries()) {
      const { label, score } = prediction.results[k];
      stats.model += await save(row.id, label, score, model, onlyMissing);
      labelled.add(row.id);
    }
  }

  for (const r of rows) {
    if (labelled.has(r.id)) continue;
    // Không dùng số sao ghi đè nhãn từ mô hình, kể cả khi chạy --all.
    stats.rating += await save(r.id, labelByRating(r.rating), null, 'rating');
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
  if (onlyMissing) where.push(NEEDS_MODEL);
  if (eventId !== undefined) {
    if (!Number.isSafeInteger(eventId) || eventId < 1) throw new Error('Mã sự kiện phải là số nguyên dương.');
    where.push('event_id = ?');
    params.push(eventId);
  }
  const sql = `SELECT id FROM feedbacks ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id`;
  const ids = (await db.query(sql, params)).map((r) => r.id);
  const stats = await labelFeedbacks(ids, { onlyMissing });
  return { total: ids.length, ...stats };
}

module.exports = { labelByRating, labelFeedbacks, relabelAll };
