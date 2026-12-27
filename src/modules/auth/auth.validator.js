// Luật validate cho đăng ký, đăng nhập, quên/đặt lại mật khẩu (F01–F03).
const { body } = require('express-validator');
const { text } = require('../../utils/inputRules');

const passwordRule = (field = 'password') =>
  body(field)
    // bcrypt chỉ dùng 72 byte đầu: dài hơn (chữ có dấu chiếm 2–3 byte) thì phần sau bị bỏ mà người dùng không biết.
    .custom((v) => typeof v === 'string' && v.length >= 8 && Buffer.byteLength(v) <= 72)
    .withMessage('Mật khẩu từ 8 đến 72 ký tự (chữ có dấu tính 2–3 ký tự)')
    .bail()
    .matches(/[A-Za-z]/)
    .withMessage('Mật khẩu cần có chữ cái')
    .bail()
    .matches(/\d/)
    .withMessage('Mật khẩu cần có chữ số');

const confirmRule = body('password_confirm')
  .custom((value, { req }) => value === req.body.password)
  .withMessage('Mật khẩu nhập lại không khớp');

const emailRule = text(body('email'), { min: 1, max: 191, message: 'Nhập email, tối đa 191 ký tự' })
  .isEmail()
  .withMessage('Email không hợp lệ');

const registerRules = [
  text(body('full_name'), { min: 2, max: 100, message: 'Họ tên từ 2 đến 100 ký tự' }),
  emailRule,
  passwordRule(),
  confirmRule,
];

const loginRules = [emailRule, body('password').isString().bail().notEmpty().withMessage('Nhập mật khẩu')];

const forgotRules = [emailRule];

const resetRules = [passwordRule(), confirmRule];

module.exports = { registerRules, loginRules, forgotRules, resetRules, passwordRule, confirmRule };
