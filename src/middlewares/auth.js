// Phân quyền phía server. req.session.user có dạng:
// { id, full_name, email, role: 'attendee'|'organizer'|'admin', avatar_url, organizer_id }
const AppError = require('../utils/AppError');

const isApi = (req) => req.originalUrl.startsWith('/api/');

function requireLogin(req, res, next) {
  if (req.session.user) return next();
  if (isApi(req)) return next(AppError.unauthorized());
  req.session.returnTo = req.originalUrl;
  return res.redirect('/login');
}

/** requireRole('organizer') hoặc requireRole('organizer', 'admin'). Đã bao gồm requireLogin. */
function requireRole(...roles) {
  return (req, res, next) => {
    requireLogin(req, res, (err) => {
      if (err) return next(err);
      if (!roles.includes(req.session.user.role)) return next(AppError.forbidden());
      if (req.session.user.role === 'organizer' && !req.session.user.organizer_id) {
        return next(AppError.forbidden('Tài khoản ban tổ chức chưa được duyệt'));
      }
      return next();
    });
  };
}

/** Trang chỉ dành cho khách (đăng nhập, đăng ký). */
function guestOnly(req, res, next) {
  if (req.session.user) return res.redirect('/');
  return next();
}

module.exports = { requireLogin, requireRole, guestOnly };
