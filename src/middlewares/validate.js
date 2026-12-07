// Chạy sau các luật express-validator. API → VALIDATION_ERROR; trang → gắn req.validationErrors để controller render lại form.
const { validationResult } = require('express-validator');
const AppError = require('../utils/AppError');

function validate(req, res, next) {
  const result = validationResult(req);
  if (result.isEmpty()) return next();
  const details = result.array().map((e) => ({ field: e.path, message: e.msg }));
  if (req.originalUrl.startsWith('/api/')) {
    return next(new AppError('VALIDATION_ERROR', details[0].message, 400, details));
  }
  req.validationErrors = Object.fromEntries(details.map((d) => [d.field, d.message]));
  return next();
}

module.exports = validate;
