// Biến và helper dùng được trong MỌI view EJS: currentUser, flash, path, fmtDate, fmtDateTime, fmtMoney, fmtDuration, eventWhen, asset,
// TOPICS, topicClass(danh mục), coverOf(sự kiện), aiExtras (có bật sinh poster và nhãn cảm xúc không).
const { randomUUID } = require('node:crypto');
const dayjs = require('dayjs');
const env = require('../config/env');
const { TOPICS, topicClass, coverOf } = require('../utils/topic');

const fmtDate = (v) => (v ? dayjs(v).format('DD/MM/YYYY') : '');
const fmtDateTime = (v) => (v ? dayjs(v).format('HH:mm DD/MM/YYYY') : '');
const fmtMoney = (n) => (Number(n) === 0 ? 'Miễn phí' : `${Number(n).toLocaleString('vi-VN')} ₫`);
const fmtDuration = (s) => {
  const total = Number(s) || 0;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};

/** Sự kiện đã bắt đầu và chưa kết thúc. DB trả chuỗi giờ Việt Nam, server có thể chạy UTC (Render) nên so theo +07:00. */
function isOngoing(event) {
  if (!event || !event.start_at || !event.end_at) return false;
  const nowVn = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');
  return String(event.start_at) <= nowVn && nowVn <= String(event.end_at);
}
/** Dòng ngày trên thẻ: '18:00 02/01/2027', hoặc 'Đang diễn ra, đến 09/01/2027' với sự kiện kéo dài nhiều ngày. */
const eventWhen = (event) =>
  isOngoing(event) ? `Đang diễn ra, đến ${fmtDate(event.end_at)}` : fmtDateTime(event.start_at);

// Phiên bản file tĩnh: public/ được cache 7 ngày ở production, nên mỗi lần deploy đổi ?v= để trình duyệt tải bản mới.
const asset = (p) => `${p}?v=${env.assetVersion}`;

function locals(req, res, next) {
  // Flash đơn giản lưu trong session: req.flash('success', 'Đã lưu'); hiển thị ở partial flash.
  req.flash = (type, message) => {
    req.session.flash = [...(req.session.flash || []), { type, message }];
  };
  res.locals.flash = req.session.flash || [];
  delete req.session.flash;

  res.locals.currentUser = req.session.user || null;
  // Chỉ dùng để phân biệt bộ nhớ chat trên trình duyệt. Đổi theo phiên, độc lập với cookie và CSRF.
  req.session.chatScope ??= randomUUID();
  res.locals.chatScope = req.session.chatScope;
  res.locals.path = req.path;
  Object.assign(res.locals, {
    fmtDate,
    fmtDateTime,
    fmtMoney,
    fmtDuration,
    eventWhen,
    asset,
    TOPICS,
    topicClass,
    coverOf,
    aiExtras: env.ai.extras,
  });
  next();
}

module.exports = locals;
module.exports.formatters = { fmtDate, fmtDateTime, fmtMoney, fmtDuration };
module.exports.asset = asset;
