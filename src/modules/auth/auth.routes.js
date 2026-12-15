// Route tài khoản: C20 đăng nhập, C21 đăng ký, C22 quên/đặt lại mật khẩu (P4.01, P4.03).
const express = require('express');
const controller = require('./auth.controller');
const { registerRules, loginRules, forgotRules, resetRules } = require('./auth.validator');
const validate = require('../../middlewares/validate');
const { guestOnly } = require('../../middlewares/auth');
const { loginLimiter } = require('../../middlewares/rateLimit');

const router = express.Router();

router.get('/register', guestOnly, controller.registerPage);
router.post('/register', guestOnly, registerRules, validate, controller.register);
router.get('/login', guestOnly, controller.loginPage);
router.post('/login', guestOnly, loginLimiter, loginRules, validate, controller.login);
router.post('/logout', controller.logout);
router.get('/forgot-password', guestOnly, controller.forgotPage);
router.post('/forgot-password', guestOnly, loginLimiter, forgotRules, validate, controller.forgot);
router.get('/reset-password/:token', guestOnly, controller.resetPage);
router.post('/reset-password/:token', guestOnly, resetRules, validate, controller.reset);

module.exports = router;
