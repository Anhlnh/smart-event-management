// Nghiệp vụ trang chung (P2.05, P3.01). Không đụng req/res.
const db = require('../../config/db');
const vodService = require('../vod/vod.service');

/** FAQ / quy định đang bật trong kho tri thức (F41, bảng kb_documents) cho trang /faq. */
async function listFaq() {
  return db.query('SELECT id, title, content FROM kb_documents WHERE is_active = 1 ORDER BY id');
}

/** Video mới cho trang chủ (F06), dạng VideoCard; can_watch theo vod.service (chỉ để hiện khoá). */
async function listLatestVideos(user, limit = 4) {
  return vodService.listCardsWhere('1 = 1', [], user, { limit });
}

module.exports = { listFaq, listLatestVideos };
