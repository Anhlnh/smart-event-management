// Luật kiểm tra input chat hỗ trợ (P6.05).
const { body, param } = require('express-validator');

const requestRules = [
  body('session_id').optional({ values: 'null' }).isInt({ min: 1 }).withMessage('Mã phiên không hợp lệ').toInt(),
];
const idParam = [param('id').isInt({ min: 1 }).withMessage('Mã phiên không hợp lệ').toInt()];

module.exports = { requestRules, idParam };
