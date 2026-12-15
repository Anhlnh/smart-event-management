// Luật validate cho đăng ký, đăng nhập, quên/đặt lại mật khẩu (F01–F03).
const { body } = require('express-validator');

const passwordRule = (field = 'password') =>
  body(field)
    .isLength({ min: 8, max: 72 })
    .withMessage('Mật khẩu từ 8 đến 72 ký tự')
    .bail()
    .matches(/[A-Za-z]/)
    .withMessage('Mật khẩu cần có chữ cái')
    .bail()
    .matches(/\d/)
    .withMessage('Mật khẩu cần có chữ số');

const confirmRule = body('password_confirm')
  .custom((value, { req }) => value === req.body.password)
  .withMessage('Mật khẩu nhập lại không khớp');

const emailRule = body('email')
  .trim()
  .notEmpty()
  .withMessage('Nhập email')
  .bail()
  .isEmail()
  .withMessage('Email không hợp lệ')
  .bail()
  .isLength({ max: 191 })
  .withMessage('Email quá dài');

const registerRules = [
  body('full_name').trim().isLength({ min: 2, max: 100 }).withMessage('Họ tên từ 2 đến 100 ký tự'),
  emailRule,
  passwordRule(),
  confirmRule,
];

const loginRules = [emailRule, body('password').notEmpty().withMessage('Nhập mật khẩu')];

const forgotRules = [emailRule];

const resetRules = [passwordRule(), confirmRule];

module.exports = { registerRules, loginRules, forgotRules, resetRules, passwordRule, confirmRule };
