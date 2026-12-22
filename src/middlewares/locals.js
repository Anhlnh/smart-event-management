// Biến và helper dùng được trong MỌI view EJS: currentUser, flash, path, fmtDate, fmtDateTime, fmtMoney, fmtDuration, asset, posterArt, posterTone.
const dayjs = require('dayjs');
const env = require('../config/env');
const { posterArt, posterTone } = require('../utils/posterArt');

const fmtDate = (v) => (v ? dayjs(v).format('DD/MM/YYYY') : '');
const fmtDateTime = (v) => (v ? dayjs(v).format('HH:mm DD/MM/YYYY') : '');
const WEEKDAYS = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const fmtWeekday = (v) => (v ? WEEKDAYS[dayjs(v).day()] : '');
const fmtDayMonth = (v) => (v ? dayjs(v).format('DD/MM') : '');
// "18:00–21:00"; sự kiện kéo sang ngày khác: "8:00, đến 17/01".
const fmtTimeRange = (start, end) => {
  if (!start) return '';
  const from = dayjs(start).format('H:mm');
  if (!end) return from;
  const sameDay = dayjs(start).isSame(end, 'day');
  return sameDay ? `${from}–${dayjs(end).format('H:mm')}` : `${from}, đến ${fmtDayMonth(end)}`;
};
const fmtMoney = (n) => (Number(n) === 0 ? 'Miễn phí' : `${Number(n).toLocaleString('vi-VN')} ₫`);
const fmtDuration = (s) => {
  const total = Number(s) || 0;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};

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
  res.locals.path = req.path;
  Object.assign(res.locals, {
    fmtDate,
    fmtDateTime,
    fmtWeekday,
    fmtDayMonth,
    fmtTimeRange,
    fmtMoney,
    fmtDuration,
    asset,
    posterArt,
    posterTone,
  });
  next();
}

module.exports = locals;
module.exports.formatters = { fmtDate, fmtDateTime, fmtMoney, fmtDuration };
module.exports.asset = asset;
