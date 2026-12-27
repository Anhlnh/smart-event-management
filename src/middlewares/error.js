// 404 và xử lý lỗi tập trung. API → JSON theo API_CONTRACT; trang → views/errors/*.ejs.
const AppError = require('../utils/AppError');
const env = require('../config/env');
const { toDataError } = require('../config/db');

const isApi = (req) => req.originalUrl.startsWith('/api/');

function notFound(req, res, next) {
  next(AppError.notFound(isApi(req) ? 'Không tìm thấy API' : 'Không tìm thấy trang'));
}

// Lỗi của body parser (express.json/urlencoded) là lỗi của request, không phải lỗi server.
function fromBodyParser(err) {
  if (err && err.type === 'entity.too.large') return new AppError('VALIDATION_ERROR', 'Dữ liệu gửi lên quá lớn', 413);
  if (err && err.type === 'entity.parse.failed')
    return new AppError('VALIDATION_ERROR', 'Dữ liệu gửi lên không hợp lệ', 400);
  return err;
}

function errorHandler(rawErr, req, res, next) {
  if (res.headersSent) return next(rawErr);
  const dataErr = toDataError(rawErr);
  const err = dataErr || fromBodyParser(rawErr);
  const known = err instanceof AppError;
  const status = known ? err.status : 500;
  // Lỗi ràng buộc CSDL vẫn ghi log: validator đang thiếu một luật mà schema đã có.
  if (dataErr) console.error('[error] CSDL từ chối dữ liệu:', req.method, req.originalUrl, rawErr.message);
  else if (!known) console.error('[error]', req.method, req.originalUrl, err);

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
  // Lỗi xảy ra trước middleware locals/csrf (vd mất kết nối MySQL khi đọc session): đặt giá trị mặc định để
  // view lỗi vẫn render được; render lỗi nữa thì trả chữ thuần, không để server sập vì gửi phản hồi hai lần.
  Object.assign(res.locals, {
    csrfToken: res.locals.csrfToken || '',
    currentUser: res.locals.currentUser || null,
    path: res.locals.path || req.path,
    flash: res.locals.flash || [],
  });
  return res.status(status).render(
    status === 404 ? 'errors/404' : 'errors/500',
    {
      title: status === 404 ? 'Không tìm thấy' : 'Có lỗi xảy ra',
      message: known ? err.message : 'Đã có lỗi xảy ra, vui lòng thử lại',
      stack: env.isDev && !known ? err.stack : null,
    },
    (renderErr, html) => {
      if (res.headersSent) return undefined;
      if (renderErr) {
        console.error('[error] không render được trang lỗi:', renderErr.message);
        return res.type('text').send('Đã có lỗi xảy ra, vui lòng thử lại sau.');
      }
      return res.send(html);
    },
  );
}

module.exports = { notFound, errorHandler };
