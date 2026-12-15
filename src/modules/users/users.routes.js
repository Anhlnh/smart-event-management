// Route tài khoản cá nhân: C23–C24 hồ sơ/mật khẩu (P4.08), C25 làm ban tổ chức (P4.09), C17 phản hồi (P4.10).
const express = require('express');
const controller = require('./users.controller');
const { profileRules, passwordChangeRules, organizerRules, feedbackRules } = require('./users.validator');
const validate = require('../../middlewares/validate');
const { requireLogin } = require('../../middlewares/auth');
const { imageUpload } = require('../../services/upload');

const router = express.Router();

router.get('/me/profile', requireLogin, controller.profilePage);
router.post('/me/profile', requireLogin, profileRules, validate, controller.updateProfile);
router.post('/api/me/avatar', requireLogin, imageUpload('avatar'), controller.updateAvatarApi);
router.get('/me/password', requireLogin, controller.passwordPage);
router.post('/me/password', requireLogin, passwordChangeRules, validate, controller.changePassword);

router.get('/become-organizer', requireLogin, controller.becomeOrganizerPage);
router.post('/become-organizer', requireLogin, organizerRules, validate, controller.becomeOrganizer);

router.get('/events/:slug/feedback', requireLogin, controller.feedbackPage);
router.post('/api/events/:id/feedback', requireLogin, feedbackRules, validate, controller.feedbackApi);

module.exports = router;
