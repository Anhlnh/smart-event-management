// Controller tài khoản: đọc form → gọi service → redirect hoặc render lại form kèm lỗi.
const authService = require('./auth.service');
const AppError = require('../../utils/AppError');

// Chỉ quay lại đường nội bộ (chống open redirect).
const safeReturn = (to) => (typeof to === 'string' && /^\/(?!\/)/.test(to) ? to : '/');

/** Đăng nhập: đổi session id (chống session fixation) rồi lưu người dùng. */
function startSession(req, user) {
  const returnTo = req.session.returnTo;
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.user = user;
      req.session.save((e) => (e ? reject(e) : resolve(safeReturn(returnTo))));
    });
  });
}

function render(res, view, title, extra = {}) {
  res.render(`pages/auth/${view}`, { title, errors: {}, old: {}, formError: null, ...extra });
}

// Đổi AppError của service thành lỗi hiển thị trên form; lỗi khác ném tiếp cho error middleware.
function formErrorFrom(err) {
  if (!(err instanceof AppError)) throw err;
  const errors = Object.fromEntries((err.details || []).map((d) => [d.field, d.message]));
  return { errors, formError: err.details ? null : err.message };
}

const registerPage = (req, res) => render(res, 'register', 'Đăng ký');

async function register(req, res) {
  const old = { full_name: req.body.full_name, email: req.body.email };
  if (req.validationErrors)
    return render(res.status(400), 'register', 'Đăng ký', { errors: req.validationErrors, old });
  try {
    const user = await authService.register(req.body);
    const to = await startSession(req, user);
    req.flash('success', `Chào mừng ${user.full_name}! Tài khoản đã được tạo.`);
    return res.redirect(to);
  } catch (err) {
    return render(res.status(err.status || 400), 'register', 'Đăng ký', { ...formErrorFrom(err), old });
  }
}

const loginPage = (req, res) => render(res, 'login', 'Đăng nhập');

async function login(req, res) {
  const old = { email: req.body.email };
  if (req.validationErrors) return render(res.status(400), 'login', 'Đăng nhập', { errors: req.validationErrors, old });
  try {
    const user = await authService.login(req.body);
    const to = await startSession(req, user);
    return res.redirect(to);
  } catch (err) {
    return render(res.status(err.status || 400), 'login', 'Đăng nhập', { ...formErrorFrom(err), old });
  }
}

function logout(req, res) {
  req.session.destroy(() => {
    res.clearCookie('ss.sid');
    res.redirect('/');
  });
}

const forgotPage = (req, res) => render(res, 'forgot-password', 'Quên mật khẩu', { sent: false });

async function forgot(req, res) {
  const old = { email: req.body.email };
  if (req.validationErrors) {
    return render(res.status(400), 'forgot-password', 'Quên mật khẩu', {
      errors: req.validationErrors,
      old,
      sent: false,
    });
  }
  try {
    await authService.requestPasswordReset(req.body.email);
  } catch (err) {
    console.error('[auth] gửi mail đặt lại mật khẩu lỗi:', err.message); // không lộ ra người dùng
  }
  return render(res, 'forgot-password', 'Quên mật khẩu', { sent: true, old });
}

async function resetPage(req, res) {
  const valid = Boolean(await authService.findValidReset(req.params.token));
  return render(res.status(valid ? 200 : 404), 'reset-password', 'Đặt lại mật khẩu', {
    valid,
    token: req.params.token,
  });
}

async function reset(req, res) {
  const { token } = req.params;
  if (req.validationErrors) {
    return render(res.status(400), 'reset-password', 'Đặt lại mật khẩu', {
      valid: true,
      token,
      errors: req.validationErrors,
    });
  }
  try {
    await authService.resetPassword(token, req.body.password);
  } catch (err) {
    if (err instanceof AppError && err.code === 'NOT_FOUND') {
      return render(res.status(404), 'reset-password', 'Đặt lại mật khẩu', { valid: false, token });
    }
    throw err;
  }
  req.flash('success', 'Đã đổi mật khẩu. Đăng nhập bằng mật khẩu mới nhé.');
  return res.redirect('/login');
}

module.exports = { registerPage, register, loginPage, login, logout, forgotPage, forgot, resetPage, reset };
