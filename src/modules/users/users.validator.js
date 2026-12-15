// Luật validate cho hồ sơ, đổi mật khẩu (F04), đăng ký làm ban tổ chức (F05), phản hồi (F19).
const { body, param } = require('express-validator');
const { passwordRule, confirmRule } = require('../auth/auth.validator');

const phoneRule = (field) =>
  body(field)
    .optional({ values: 'falsy' })
    .trim()
    .matches(/^\+?[0-9 .-]{8,20}$/)
    .withMessage('Số điện thoại không hợp lệ');

const profileRules = [
  body('full_name').trim().isLength({ min: 2, max: 100 }).withMessage('Họ tên từ 2 đến 100 ký tự'),
  phoneRule('phone'),
];

const passwordChangeRules = [
  body('current_password').notEmpty().withMessage('Nhập mật khẩu hiện tại'),
  passwordRule(),
  confirmRule,
];

const organizerRules = [
  body('name').trim().isLength({ min: 3, max: 150 }).withMessage('Tên tổ chức từ 3 đến 150 ký tự'),
  body('description')
    .optional({ values: 'falsy' })
    .trim()
    .isLength({ max: 2000 })
    .withMessage('Mô tả tối đa 2000 ký tự'),
  body('contact_name').trim().isLength({ min: 2, max: 100 }).withMessage('Tên người liên hệ từ 2 đến 100 ký tự'),
  body('contact_email')
    .trim()
    .isEmail()
    .withMessage('Email liên hệ không hợp lệ')
    .bail()
    .isLength({ max: 191 })
    .withMessage('Email quá dài'),
  phoneRule('contact_phone'),
  body('proof_url')
    .optional({ values: 'falsy' })
    .trim()
    .isURL({ protocols: ['http', 'https'], require_protocol: true })
    .withMessage('Link minh chứng phải bắt đầu bằng http:// hoặc https://')
    .bail()
    .isLength({ max: 500 })
    .withMessage('Link quá dài'),
];

const feedbackRules = [
  param('id').isInt({ min: 1 }).withMessage('Sự kiện không hợp lệ').toInt(),
  body('rating').isInt({ min: 1, max: 5 }).withMessage('Chọn từ 1 đến 5 sao').toInt(),
  body('comment')
    .optional({ values: 'null' })
    .isString()
    .trim()
    .isLength({ max: 2000 })
    .withMessage('Nhận xét tối đa 2000 ký tự'),
];

module.exports = { profileRules, passwordChangeRules, organizerRules, feedbackRules };
