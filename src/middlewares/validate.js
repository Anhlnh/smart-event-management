// Chạy sau các luật express-validator. API → VALIDATION_ERROR; trang → tham số đường dẫn sai thì 404, còn lại gắn
// req.validationErrors để controller render lại form.
const { validationResult } = require('express-validator');
const AppError = require('../utils/AppError');

function validate(req, res, next) {
  const result = validationResult(req);
  if (result.isEmpty()) return next();
  const details = result.array().map((e) => ({ field: e.path, message: e.msg }));
  if (req.originalUrl.startsWith('/api/')) {
    return next(new AppError('VALIDATION_ERROR', details[0].message, 400, details));
  }
  // Trang có tham số đường dẫn sai (vd /organizer/events/abc/edit) là trang không tồn tại, không phải lỗi form.
  if (result.array().some((e) => e.location === 'params')) {
    return next(new AppError('NOT_FOUND', 'Không tìm thấy trang', 404));
  }
  req.validationErrors = Object.fromEntries(details.map((d) => [d.field, d.message]));
  return next();
}

module.exports = validate;
