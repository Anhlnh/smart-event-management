// Controller tài khoản cá nhân. Mỏng: đọc req → gọi service → render/redirect/res.ok.
const usersService = require('./users.service');
const AppError = require('../../utils/AppError');

// Lỗi nghiệp vụ có field → hiện dưới ô nhập; không có field → hiện đầu form. Lỗi khác ném tiếp.
function formErrorFrom(err) {
  if (!(err instanceof AppError)) throw err;
  const errors = Object.fromEntries((err.details || []).map((d) => [d.field, d.message]));
  return { errors, formError: err.details ? null : err.message };
}

function saveSession(req, user) {
  req.session.user = user;
  return new Promise((resolve, reject) => req.session.save((e) => (e ? reject(e) : resolve())));
}

// ----- P4.08: C23 hồ sơ, C24 đổi mật khẩu -----

async function renderProfile(req, res, extra = {}) {
  const profile = await usersService.getProfile(req.session.user.id);
  res.render('pages/users/profile', {
    title: 'Hồ sơ của tôi',
    profile,
    old: { full_name: profile.full_name, phone: profile.phone },
    errors: {},
    formError: null,
    ...extra,
  });
}

const profilePage = (req, res) => renderProfile(req, res);

async function updateProfile(req, res) {
  const old = { full_name: req.body.full_name, phone: req.body.phone };
  if (req.validationErrors) return renderProfile(req, res.status(400), { errors: req.validationErrors, old });
  const user = await usersService.updateProfile(req.session.user.id, req.body);
  await saveSession(req, user);
  req.flash('success', 'Đã lưu hồ sơ');
  return res.redirect('/me/profile');
}

/** POST /api/me/avatar (multipart, field "avatar") → { avatar_url } */
async function updateAvatarApi(req, res) {
  const { avatar_url, user } = await usersService.updateAvatar(req.session.user.id, req.file);
  await saveSession(req, user);
  res.ok({ avatar_url });
}

const renderPassword = (res, extra = {}) =>
  res.render('pages/users/password', { title: 'Đổi mật khẩu', errors: {}, formError: null, ...extra });

const passwordPage = (req, res) => renderPassword(res);

async function changePassword(req, res) {
  if (req.validationErrors) return renderPassword(res.status(400), { errors: req.validationErrors });
  try {
    await usersService.changePassword(req.session.user.id, req.body);
  } catch (err) {
    return renderPassword(res.status(err.status || 400), formErrorFrom(err));
  }
  // Đổi session id sau khi đổi mật khẩu để phiên cũ bị lộ (nếu có) không dùng tiếp được.
  const { user } = req.session;
  await new Promise((resolve, reject) => req.session.regenerate((e) => (e ? reject(e) : resolve())));
  await saveSession(req, user);
  req.flash('success', 'Đã đổi mật khẩu');
  return res.redirect('/me/profile');
}

// ----- P4.09: C25 đăng ký làm ban tổ chức -----

async function renderBecome(req, res, extra = {}) {
  const request = await usersService.getOrganizerRequest(req.session.user.id);
  const user = req.session.user;
  const old = request || { contact_name: user.full_name, contact_email: user.email };
  res.render('pages/users/become-organizer', {
    title: 'Đăng ký làm ban tổ chức',
    request,
    old,
    errors: {},
    formError: null,
    ...extra,
  });
}

async function becomeOrganizerPage(req, res) {
  if (req.session.user.role !== 'attendee')
    return res.redirect(req.session.user.role === 'admin' ? '/admin' : '/organizer');
  return renderBecome(req, res);
}

async function becomeOrganizer(req, res) {
  if (req.session.user.role !== 'attendee') throw AppError.forbidden('Chỉ người tham gia mới gửi được yêu cầu này');
  const fields = ['name', 'description', 'contact_name', 'contact_email', 'contact_phone', 'proof_url'];
  const old = Object.fromEntries(fields.map((f) => [f, req.body[f]]));
  if (req.validationErrors)
    return renderBecome(req, res.status(400), { errors: req.validationErrors, old, editing: true });
  try {
    await usersService.submitOrganizerRequest(req.session.user.id, req.body);
  } catch (err) {
    return renderBecome(req, res.status(err.status || 400), { ...formErrorFrom(err), old, editing: true });
  }
  req.flash('success', 'Đã gửi yêu cầu. Quản trị viên sẽ xem xét và báo kết quả qua thông báo.');
  return res.redirect('/become-organizer');
}

// ----- P4.10: C17 phản hồi sau sự kiện -----

async function feedbackPage(req, res) {
  const state = await usersService.getFeedbackPage(req.params.slug, req.session.user.id);
  res.render('pages/users/feedback', { title: `Phản hồi · ${state.event.title}`, ...state });
}

/** POST /api/events/:id/feedback { rating, comment } → Feedback */
async function feedbackApi(req, res) {
  res.ok(await usersService.submitFeedback(req.session.user.id, req.params.id, req.body));
}

module.exports = {
  profilePage,
  updateProfile,
  updateAvatarApi,
  passwordPage,
  changePassword,
  becomeOrganizerPage,
  becomeOrganizer,
  feedbackPage,
  feedbackApi,
};
