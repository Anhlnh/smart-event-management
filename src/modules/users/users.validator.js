// Luật validate cho hồ sơ, đổi mật khẩu (F04), đăng ký làm ban tổ chức (F05), phản hồi (F19).
const { body, param } = require('express-validator');
const { passwordRule, confirmRule } = require('../auth/auth.validator');
const { text, integer, phone, httpUrl } = require('../../utils/inputRules');

const phoneRule = (field) => phone(body(field).optional({ values: 'falsy' }));

const profileRules = [
  text(body('full_name'), { min: 2, max: 100, message: 'Họ tên từ 2 đến 100 ký tự' }),
  phoneRule('phone'),
];

const passwordChangeRules = [
  body('current_password').isString().bail().notEmpty().withMessage('Nhập mật khẩu hiện tại'),
  passwordRule(),
  confirmRule,
];

const organizerRules = [
  text(body('name'), { min: 3, max: 150, message: 'Tên tổ chức từ 3 đến 150 ký tự' }),
  text(body('description').optional({ values: 'falsy' }), { max: 2000, message: 'Mô tả tối đa 2000 ký tự' }),
  text(body('contact_name'), { min: 2, max: 100, message: 'Tên người liên hệ từ 2 đến 100 ký tự' }),
  text(body('contact_email'), { min: 1, max: 191, message: 'Email liên hệ không hợp lệ' })
    .isEmail()
    .withMessage('Email liên hệ không hợp lệ'),
  phoneRule('contact_phone'),
  httpUrl(body('proof_url').optional({ values: 'falsy' }), 'Link minh chứng phải bắt đầu bằng http:// hoặc https://'),
];

const feedbackRules = [
  param('id').isInt({ min: 1 }).withMessage('Sự kiện không hợp lệ').toInt(),
  integer(body('rating'), { min: 1, max: 5, message: 'Chọn từ 1 đến 5 sao' }),
  text(body('comment').optional({ values: 'null' }), { max: 2000, message: 'Nhận xét tối đa 2000 ký tự' }),
];

module.exports = { profileRules, passwordChangeRules, organizerRules, feedbackRules };
