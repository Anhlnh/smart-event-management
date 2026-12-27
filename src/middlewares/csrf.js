// CSRF theo kiểu synchronizer token lưu trong session.
// - Form EJS: <input type="hidden" name="_csrf" value="<%= csrfToken %>">
// - fetch/AJAX: header X-CSRF-Token (public/js/api.js tự gắn từ <meta name="csrf-token">)
// - Upload multipart: gửi qua api.upload() để có header (body multipart chưa được parse ở bước này).
const crypto = require('crypto');
const AppError = require('../utils/AppError');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function csrf(req, res, next) {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(24).toString('hex');
  res.locals.csrfToken = req.session.csrfToken;

  if (SAFE_METHODS.has(req.method)) return next();

  const sent = req.get('X-CSRF-Token') || (req.body && req.body._csrf);
  const expected = req.session.csrfToken;
  const valid =
    typeof sent === 'string' &&
    Buffer.byteLength(sent) === Buffer.byteLength(expected) &&
    crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(expected));
  if (!valid) return next(new AppError('CSRF_INVALID', 'Phiên làm việc đã hết hạn, vui lòng tải lại trang', 403));
  return next();
}

module.exports = csrf;
