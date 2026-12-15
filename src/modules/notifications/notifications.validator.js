// Luật validate cho thông báo (P4.11).
const { body, query } = require('express-validator');

const listRules = [
  query('page').optional().isInt({ min: 1 }).withMessage('Trang không hợp lệ'),
  query('limit').optional().isInt({ min: 1, max: 50 }).withMessage('limit từ 1 đến 50'),
  query('unread').optional().isIn(['0', '1']).withMessage('unread chỉ nhận 0 hoặc 1'),
];

const readRules = [
  body('ids').optional({ values: 'null' }).isArray({ max: 100 }).withMessage('ids phải là mảng tối đa 100 phần tử'),
  body('ids.*').isInt({ min: 1 }).withMessage('id thông báo không hợp lệ').toInt(),
];

module.exports = { listRules, readRules };
