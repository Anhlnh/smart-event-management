// Biến và helper dùng được trong MỌI view EJS: currentUser, flash, path, fmtDate, fmtDateTime, fmtMoney, fmtDuration.
const dayjs = require('dayjs');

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

function locals(req, res, next) {
  // Flash đơn giản lưu trong session: req.flash('success', 'Đã lưu'); hiển thị ở partial flash.
  req.flash = (type, message) => {
    req.session.flash = [...(req.session.flash || []), { type, message }];
  };
  res.locals.flash = req.session.flash || [];
  delete req.session.flash;

  res.locals.currentUser = req.session.user || null;
  res.locals.path = req.path;
  Object.assign(res.locals, { fmtDate, fmtDateTime, fmtMoney, fmtDuration });
  next();
}

module.exports = locals;
module.exports.formatters = { fmtDate, fmtDateTime, fmtMoney, fmtDuration };
