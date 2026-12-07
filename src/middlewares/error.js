// 404 và xử lý lỗi tập trung. API → JSON theo API_CONTRACT; trang → views/errors/*.ejs.
const AppError = require('../utils/AppError');
const env = require('../config/env');

const isApi = (req) => req.originalUrl.startsWith('/api/');

function notFound(req, res, next) {
  next(AppError.notFound(isApi(req) ? 'Không tìm thấy API' : 'Không tìm thấy trang'));
}

function errorHandler(err, req, res, next) {
  const known = err instanceof AppError;
  const status = known ? err.status : 500;
  if (!known) console.error('[error]', req.method, req.originalUrl, err);

  if (isApi(req)) {
    return res.status(status).json({
      ok: false,
      error: {
        code: known ? err.code : 'INTERNAL',
        message: known ? err.message : 'Đã có lỗi xảy ra, vui lòng thử lại',
        ...(known && err.details ? { details: err.details } : {}),
      },
    });
  }

  if (status === 401) return res.redirect('/login');
  return res.status(status).render(status === 404 ? 'errors/404' : 'errors/500', {
    title: status === 404 ? 'Không tìm thấy' : 'Có lỗi xảy ra',
    message: known ? err.message : 'Đã có lỗi xảy ra, vui lòng thử lại',
    stack: env.isDev && !known ? err.stack : null,
  });
}

module.exports = { notFound, errorHandler };
