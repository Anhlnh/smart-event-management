// Lỗi nghiệp vụ có mã. Chỉ dùng mã trong docs/API_CONTRACT.md mục 1.
// Ví dụ: throw new AppError('CONFLICT', 'Loại vé đã hết', 409);
class AppError extends Error {
  constructor(code, message, status = 400, details = undefined) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.details = details;
  }

  static notFound(message = 'Không tìm thấy') {
    return new AppError('NOT_FOUND', message, 404);
  }

  static forbidden(message = 'Bạn không có quyền thực hiện thao tác này') {
    return new AppError('FORBIDDEN', message, 403);
  }

  static unauthorized(message = 'Vui lòng đăng nhập') {
    return new AppError('UNAUTHORIZED', message, 401);
  }

  static conflict(message) {
    return new AppError('CONFLICT', message, 409);
  }
}

module.exports = AppError;
