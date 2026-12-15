// Nghiệp vụ trang chung (P2.05). Không đụng req/res.
const db = require('../../config/db');

/** FAQ / quy định đang bật trong kho tri thức (F41, bảng kb_documents) cho trang /faq. */
async function listFaq() {
  return db.query('SELECT id, title, content FROM kb_documents WHERE is_active = 1 ORDER BY id');
}

module.exports = { listFaq };
